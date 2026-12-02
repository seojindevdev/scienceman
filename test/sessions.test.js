const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { io } = require('socket.io-client');
const { createServer } = require('../server');

function next(socket, name, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(name, listener);
      reject(new Error(`Timed out waiting for ${name}`));
    }, 4000);
    function listener(data) {
      if (!predicate(data)) return;
      clearTimeout(timer);
      socket.off(name, listener);
      resolve(data);
    }
    socket.on(name, listener);
  });
}

async function fixture(t) {
  const instance = createServer();
  const clients = [];
  t.after(async () => {
    clients.forEach(socket => socket.disconnect());
    await new Promise(resolve => instance.io.close(resolve));
  });
  instance.server.listen(0, '127.0.0.1');
  await once(instance.server, 'listening');
  return {
    ...instance,
    async connect() {
      const socket = io(`http://127.0.0.1:${instance.server.address().port}`, {
        autoConnect: false, forceNew: true, reconnection: false
      });
      clients.push(socket);
      const connected = next(socket, 'connect');
      socket.connect();
      await connected;
      return socket;
    },
    serverSocket(socket) { return instance.io.sockets.sockets.get(socket.id); }
  };
}

async function createSession(socket) {
  const created = next(socket, 'session');
  socket.emit('session:join', { mode: 'create' });
  const info = await created;
  assert.equal(info.mode, 'private');
  assert.match(info.code, /^[A-Z0-9]{6}$/);
  return info.code;
}

async function privatePair(f) {
  const a = await f.connect(), b = await f.connect();
  const code = await createSession(a);
  const matches = [next(a, 'matched'), next(b, 'matched')];
  b.emit('session:join', { mode: 'private', code: ` ${code.toLowerCase()} ` });
  const [first, second] = await Promise.all(matches);
  assert.equal(first.index, 0);
  assert.equal(second.index, 1);
  assert.equal(first.state.id, second.state.id);
  return { a, b, code, id: first.state.id };
}

async function quickPair(f, a = null) {
  a = a || await f.connect();
  const b = await f.connect();
  const matches = [next(a, 'matched'), next(b, 'matched')];
  a.emit('session:join', { mode: 'quick' });
  b.emit('session:join', { mode: 'quick' });
  const [first, second] = await Promise.all(matches);
  assert.equal(first.state.id, second.state.id);
  return { a, b, id: first.state.id };
}

test('private sessions and quick matches simulate and broadcast independently', async t => {
  const f = await fixture(t);
  const pairs = [await privatePair(f), await privatePair(f), await quickPair(f)];
  assert.equal(new Set(pairs.map(pair => pair.id)).size, 3);
  assert.equal(f.sessions.games.size, 3);
  const seen = new Map();
  for (const pair of pairs) for (const socket of [pair.a, pair.b]) {
    seen.set(socket, []);
    socket.on('state', state => seen.get(socket).push(state.id));
  }
  const [first, second, third] = pairs;
  const changed = next(first.b, 'state', state => state.players[0].angle === 27);
  first.a.emit('aim', { angle: 27, power: 83, gameId: second.id });
  await changed;
  assert.equal(f.sessions.games.get(second.id).players[0].angle, 45);
  assert.equal(f.sessions.games.get(third.id).players[0].power, 65);

  const initialX = f.sessions.games.get(second.id).players[0].x;
  const moved = next(second.b, 'state', state => state.players[0].x < initialX);
  second.a.emit('move', -1);
  await moved;
  second.a.emit('move', 0);
  const fired = next(first.b, 'state', state => state.phase === 'flight');
  first.a.emit('fire', { angle: 27, power: 83, item: 'guided-cannon', target: 0 });
  const firingState = await fired;
  assert.equal(firingState.projectile.item, 'guided-cannon');
  assert.equal(firingState.projectile.target, 1);
  assert.equal(firingState.players[0].items['guided-cannon'], 0);
  assert.equal(firingState.players[1].items['guided-cannon'], 1);
  const quickState = next(third.b, 'state');
  await quickState;
  assert.equal(f.sessions.games.get(second.id).phase, 'aim');
  assert.equal(f.sessions.games.get(third.id).projectile, null);
  assert.notEqual(f.sessions.games.get(first.id).terrain, f.sessions.games.get(second.id).terrain);
  assert.equal(f.sessions.games.get(first.id).history[0].length, 1);
  assert.equal(f.sessions.games.get(second.id).history[0].length, 0);
  assert.equal(f.sessions.games.get(second.id).players[0].items['guided-cannon'], 1);
  assert.equal(f.sessions.games.get(third.id).players[0].items['guided-cannon'], 1);
  for (const pair of pairs) for (const socket of [pair.a, pair.b]) {
    assert.ok(seen.get(socket).length > 0);
    assert.deepEqual([...new Set(seen.get(socket))], [pair.id]);
  }
});

test('a private waiter cannot be matched with a quick-match player', async t => {
  const f = await fixture(t);
  const host = await f.connect(), quick = await f.connect();
  const code = await createSession(host);
  const waiting = next(quick, 'waiting');
  quick.emit('session:join', { mode: 'quick' });
  assert.equal((await waiting).mode, 'quick');
  assert.equal(f.sessions.games.size, 0);
  assert.equal(f.sessions.waiting.size, 1);
  assert.equal(f.sessions.sessions.get(code).sockets.length, 1);
  const guest = await f.connect();
  const matched = next(host, 'matched');
  guest.emit('session:join', { mode: 'private', code });
  await matched;
  assert.equal(f.serverSocket(quick).gameId, undefined);
  assert.equal(f.sessions.waiting.size, 1);
});

test('invalid and full-session joins preserve the current match', async t => {
  const f = await fixture(t);
  const first = await privatePair(f), second = await privatePair(f);
  for (const data of [null, { mode: 'unknown' }, { mode: 'private', code: {} }, { mode: 'private', code: second.code }]) {
    const error = next(first.a, 'session:error');
    first.a.emit('session:join', data);
    assert.equal(typeof (await error).message, 'string');
    assert.equal(f.serverSocket(first.a).gameId, first.id);
    assert.equal(f.sessions.games.size, 2);
    assert.equal(f.sessions.sessions.get(first.code).sockets.length, 2);
  }
  const updated = next(first.b, 'state', state => state.players[0].power === 71);
  first.a.emit('aim', { angle: 42, power: 71 });
  await updated;
  assert.equal(f.sessions.games.get(second.id).players[0].power, 65);
});

test('switching sessions leaves old rooms and allows a new match without refreshing', async t => {
  const f = await fixture(t);
  const old = await quickPair(f);
  const host = await f.connect();
  const code = await createSession(host);
  const left = next(old.b, 'opponentLeft');
  const matches = [next(host, 'matched'), next(old.a, 'matched')];
  old.a.emit('session:join', { mode: 'private', code });
  const [hostMatch] = await Promise.all(matches);
  await left;
  assert.equal(f.sessions.games.has(old.id), false);
  for (const socket of [old.a, old.b]) assert.equal(f.serverSocket(socket).rooms.has(old.id), false);
  assert.equal(f.serverSocket(old.b).gameId, null);
  old.b.emit('aim', { angle: 0, power: 0 });
  old.b.emit('move', 1);
  old.b.emit('fire', { angle: 0, power: 0 });
  const replacement = await quickPair(f, old.b);
  assert.notEqual(replacement.id, old.id);
  assert.notEqual(replacement.id, hostMatch.state.id);
  const received = [];
  old.b.on('state', state => received.push(state.id));
  const changed = next(old.b, 'state', state => state.players[0].angle === 63);
  old.b.emit('aim', { angle: 63, power: 55 });
  await changed;
  assert.deepEqual([...new Set(received)], [replacement.id]);
  assert.equal(f.sessions.games.get(hostMatch.state.id).players[0].angle, 45);
  assert.equal(f.sessions.games.get(hostMatch.state.id).players[1].angle, 135);
});

test('private rematches require both players and reset game state in the same session', async t => {
  const f = await fixture(t);
  const pair = await privatePair(f);
  const old = f.sessions.games.get(pair.id);
  old.players[1].hp = 0;
  old.players[0].items['guided-cannon'] = 0;
  old.history[0].push({ angle: 45, power: 65, wind: { x: 0, y: 0 }, path: [] });
  const finished = next(pair.a, 'state', state => state.phase === 'finished');
  old.nextTurn();
  f.sessions.publish(old);
  await finished;
  for (let i = 0; i < 2; i++) {
    const waiting = next(pair.a, 'replayWaiting');
    pair.a.emit('session:replay');
    await waiting;
    assert.equal(f.sessions.games.get(pair.id), old);
    assert.equal(f.sessions.sessions.get(pair.code).ready.size, 1);
  }
  const matches = [next(pair.a, 'matched'), next(pair.b, 'matched')];
  pair.b.emit('session:replay');
  const [a, b] = await Promise.all(matches);
  assert.notEqual(a.state.id, pair.id);
  assert.equal(a.state.id, b.state.id);
  assert.equal(a.state.phase, 'aim');
  assert.deepEqual(a.state.players.map(player => player.hp), [100, 100]);
  assert.deepEqual(a.state.players.map(player => player.items['guided-cannon']), [1, 1]);
  assert.deepEqual(a.state.history, [[], []]);
  assert.equal(a.state.projectile, null);
  assert.equal(f.sessions.games.has(pair.id), false);
  assert.equal(f.sessions.games.size, 1);
  assert.equal(f.sessions.sessions.get(pair.code).game.id, a.state.id);
  for (const socket of [pair.a, pair.b]) {
    assert.equal(f.serverSocket(socket).rooms.has(pair.id), false);
    assert.equal(f.serverSocket(socket).sessionCode, pair.code);
  }
});

test('disconnects clean up queues and sessions while an occupied invite remains usable', async t => {
  const f = await fixture(t);
  const pair = await privatePair(f);
  const survivorWaiting = next(pair.b, 'waiting');
  pair.a.disconnect();
  assert.equal((await survivorWaiting).code, pair.code);
  assert.equal(f.sessions.games.size, 0);
  assert.equal(f.sessions.sessions.get(pair.code).sockets.length, 1);
  const replacement = await f.connect();
  const match = next(pair.b, 'matched');
  replacement.emit('session:join', { mode: 'private', code: pair.code });
  assert.notEqual((await match).state.id, pair.id);
  const remaining = next(replacement, 'waiting');
  pair.b.disconnect();
  await remaining;
  const removed = once(f.serverSocket(replacement), 'disconnect');
  replacement.disconnect();
  await removed;
  assert.equal(f.sessions.sessions.size, 0);
  assert.equal(f.sessions.games.size, 0);
  const waiter = await f.connect();
  const waiting = next(waiter, 'waiting');
  waiter.emit('session:join', { mode: 'quick' });
  await waiting;
  assert.equal(f.sessions.waiting.size, 1);
  const disconnected = once(f.serverSocket(waiter), 'disconnect');
  waiter.disconnect();
  await disconnected;
  assert.equal(f.sessions.waiting.size, 0);
});
