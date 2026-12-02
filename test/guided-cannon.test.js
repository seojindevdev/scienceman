const { test } = require('node:test');
const assert = require('node:assert/strict');
const Game = require('../game/game');
const physics = require('../game/physics');
const { GUIDED_ITEM } = physics;

function flatGame(turn = 0) {
  const game = new Game('guided-test', []);
  game.terrain.fill(560);
  game.players.forEach(player => { player.y = 560; });
  game.turn = turn;
  game.wind = { x: 0, y: 0 };
  return game;
}

function finishFlight(game) {
  for (let i = 0; i < 60 * 16 && game.phase === 'flight'; i++) physics.step(game, 1 / 60);
  assert.notEqual(game.phase, 'flight', 'the projectile must resolve within its lifetime');
}

test('guided cannon hits the enemy from either side at minimum, default, and maximum power', () => {
  for (const owner of [0, 1]) for (const power of [0, 65, 100]) {
    const game = flatGame(owner), enemy = 1 - owner;
    assert.equal(game.shoot(owner, { angle: owner ? 135 : 45, power, item: GUIDED_ITEM, target: owner }), true);
    assert.equal(game.projectile.target, enemy, 'the server chooses the enemy, ignoring a client target');
    finishFlight(game);
    assert.ok(game.players[enemy].hp < 100, `owner ${owner}, power ${power} must hit the enemy`);
    assert.equal(game.players[owner].hp, 100);
    assert.ok(Math.abs(game.explosion.x - game.players[enemy].x) < 25);
    assert.equal(game.history[owner][0].item, GUIDED_ITEM);
    assert.ok(game.paths[owner].length > 10, 'the homing path is recorded');
  }
});

test('guidance follows the live enemy position rather than the position at launch', () => {
  const game = flatGame();
  game.shoot(0, { angle: 45, power: 65, item: GUIDED_ITEM });
  for (let i = 0; i < 48; i++) physics.step(game, 1 / 60);
  assert.ok(game.projectile);
  const originalX = game.players[1].x;
  game.players[1].x = 900;
  finishFlight(game);
  assert.ok(game.players[1].hp < 100);
  assert.ok(Math.abs(game.explosion.x - 900) < 25);
  assert.ok(Math.abs(game.explosion.x - originalX) > 300);
});

test('guided cannon uses normal terrain collisions and cannot shoot through a hill', () => {
  const game = flatGame();
  for (let x = 600; x <= 680; x++) game.terrain[x] = 100;
  game.shoot(0, { angle: 45, power: 65, item: GUIDED_ITEM });
  finishFlight(game);
  assert.equal(game.players[1].hp, 100);
  assert.ok(game.explosion.x >= 600 && game.explosion.x < 610);
  assert.equal(game.players[0].items[GUIDED_ITEM], 0);
});

test('only an accepted shot consumes an item, and exhausted inventory cannot be forged', () => {
  const game = flatGame();
  const shot = { angle: 45, power: 65, item: GUIDED_ITEM };
  for (const data of [null, { ...shot, item: 'unknown' }, { ...shot, item: {} }, { ...shot, angle: NaN }, { ...shot, power: Infinity }]) {
    assert.equal(game.shoot(0, data), false);
    assert.equal(game.players[0].items[GUIDED_ITEM], 1);
    assert.equal(game.projectile, null);
  }
  assert.equal(game.shoot(1, shot), false);
  assert.equal(game.players[1].items[GUIDED_ITEM], 1);
  assert.equal(game.shoot(0, shot), true);
  const projectile = game.projectile;
  assert.equal(game.shoot(0, shot), false);
  assert.equal(game.projectile, projectile);
  assert.equal(game.players[0].items[GUIDED_ITEM], 0);
  finishFlight(game);
  // Advance through the opponent's turn to try reusing the spent item.
  game.nextTurn(); game.nextTurn();
  const previousAngle = game.players[0].angle;
  assert.equal(game.shoot(0, { ...shot, angle: 90, items: { [GUIDED_ITEM]: 99 } }), false);
  assert.equal(game.players[0].angle, previousAngle);
  assert.equal(game.players[0].items[GUIDED_ITEM], 0);
  assert.equal(game.shoot(0, { angle: 45, power: 65 }), true, 'ordinary shots remain available');
  assert.equal(game.projectile.item, null);
});

test('powered homing is stable in wind while ordinary shots retain ballistic physics', () => {
  const normal = flatGame(), guided = flatGame();
  normal.wind = guided.wind = { x: 60, y: -60 };
  normal.shoot(0, { angle: 45, power: 65 });
  guided.shoot(0, { angle: 45, power: 65, item: GUIDED_ITEM });
  const normalStart = { ...normal.projectile }, guidedStart = { ...guided.projectile };
  for (let i = 0; i < 30; i++) { physics.step(normal, 1 / 60); physics.step(guided, 1 / 60); }
  assert.ok(normal.projectile.vx > normalStart.vx);
  assert.ok(normal.projectile.vy > normalStart.vy);
  assert.ok(Math.abs(Math.hypot(guided.projectile.vx, guided.projectile.vy) - Math.hypot(guidedStart.vx, guidedStart.vy)) < 1e-6);
  assert.equal(normal.players[0].items[GUIDED_ITEM], 1);
});
