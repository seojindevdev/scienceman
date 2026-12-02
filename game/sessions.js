const { randomBytes } = require('crypto');
const Game = require('./game');

class Sessions {
  constructor(io) {
    this.io = io;
    this.waiting = new Set();
    this.sessions = new Map();
    this.games = new Map();
    this.serial = 0;
  }

  connect(socket) {
    socket.moveDirection = 0;
    socket.on('session:join', data => this.join(socket, data));
    socket.on('session:replay', () => this.replay(socket));
    socket.on('aim', data => {
      const game = this.games.get(socket.gameId);
      if (game && game.aim(socket.playerIndex, data)) this.publish(game);
    });
    socket.on('move', direction => {
      const game = this.games.get(socket.gameId);
      socket.moveDirection = game && game.phase === 'aim' && game.turn === socket.playerIndex && (direction === -1 || direction === 1) ? direction : 0;
    });
    socket.on('fire', data => {
      const game = this.games.get(socket.gameId);
      if (game && game.shoot(socket.playerIndex, data)) {
        socket.moveDirection = 0;
        this.publish(game);
      }
    });
    socket.on('disconnect', () => this.leave(socket));
  }

  join(socket, data) {
    if (!data || !['quick', 'create', 'private'].includes(data.mode)) {
      socket.emit('session:error', { message: '대전 참가 방식을 선택하세요.' });
      return;
    }
    let session = null;
    if (data.mode === 'private') {
      const code = typeof data.code === 'string' ? data.code.trim().toUpperCase() : '';
      session = this.sessions.get(code);
      if (!session) {
        socket.emit('session:error', { message: '세션을 찾을 수 없습니다. 초대 코드를 확인하세요.' });
        return;
      }
      if (session.sockets.includes(socket)) return;
      if (session.sockets.length >= 2) {
        socket.emit('session:error', { message: '이미 두 명이 참가한 세션입니다.' });
        return;
      }
    }
    // Validate the destination before leaving an existing match.
    this.leave(socket);
    if (data.mode === 'create') {
      let code;
      do { code = randomBytes(3).toString('hex').toUpperCase(); } while (this.sessions.has(code));
      session = { code, sockets: [], game: null, ready: new Set() };
      this.sessions.set(code, session);
    }
    socket.sessionCode = session ? session.code : null;
    socket.matchmakingMode = session ? 'private' : 'quick';
    const info = this.info(socket);
    socket.emit('session', info);
    if (session) {
      session.sockets.push(socket);
      if (session.sockets.length === 2) this.start(session.sockets, session);
      else socket.emit('waiting', info);
    } else {
      const other = this.waiting.values().next().value;
      if (other) {
        this.waiting.delete(other);
        this.start([other, socket]);
      } else {
        this.waiting.add(socket);
        socket.emit('waiting', info);
      }
    }
  }

  info(socket) {
    return { mode: socket.matchmakingMode, code: socket.sessionCode };
  }

  start(sockets, session = null) {
    const id = `game-${++this.serial}`;
    const game = new Game(id, [...sockets]);
    this.games.set(id, game);
    if (session) { session.game = game; session.ready.clear(); }
    game.sockets.forEach((socket, index) => {
      socket.gameId = id;
      socket.playerIndex = index;
      socket.moveDirection = 0;
      socket.join(id);
      socket.emit('matched', { index, state: game.snapshot() });
    });
  }

  end(game) {
    this.games.delete(game.id);
    game.sockets.forEach(socket => {
      socket.leave(game.id);
      socket.gameId = null;
      socket.playerIndex = null;
      socket.moveDirection = 0;
    });
  }

  leave(socket) {
    this.waiting.delete(socket);
    const session = this.sessions.get(socket.sessionCode);
    if (session) {
      session.sockets = session.sockets.filter(other => other !== socket);
      session.game = null;
      session.ready.clear();
      if (!session.sockets.length) this.sessions.delete(session.code);
    }
    const game = this.games.get(socket.gameId);
    if (game) {
      this.end(game);
      game.sockets.forEach(other => {
        if (other !== socket && other.connected) {
          other.emit('opponentLeft');
          if (session) other.emit('waiting', this.info(other));
        }
      });
    }
    socket.sessionCode = null;
    socket.matchmakingMode = null;
    socket.moveDirection = 0;
  }

  replay(socket) {
    const session = this.sessions.get(socket.sessionCode);
    if (!session) {
      this.join(socket, { mode: 'quick' });
      return;
    }
    if (!session.game || session.game.phase !== 'finished') return;
    session.ready.add(socket.id);
    socket.emit('replayWaiting');
    if (session.ready.size === 2) {
      this.end(session.game);
      this.start(session.sockets, session);
    }
  }

  publish(game) {
    this.io.to(game.id).emit('state', game.snapshot());
  }

  update(dt) {
    for (const game of this.games.values()) {
      if (game.phase === 'finished') continue;
      game.sockets.forEach((socket, index) => game.move(index, socket.moveDirection, dt));
      const previousTurn = game.turn;
      game.update(dt);
      if (game.turn !== previousTurn || game.phase === 'finished') game.sockets.forEach(socket => { socket.moveDirection = 0; });
      if (game.phase === 'finished') this.publish(game);
    }
  }

  broadcast() {
    for (const game of this.games.values()) if (game.phase !== 'finished') this.publish(game);
  }
}

module.exports = Sessions;
