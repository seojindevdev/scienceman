const { generate, ground } = require('./terrain');
const physics = require('./physics');
function smoothNoise(seed, time) {
  const i = Math.floor(time), f = time - i, t = f * f * (3 - 2 * f);
  const sample = n => { const v = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
  return sample(i) * (1 - t) + sample(i + 1) * t;
}
class Game {
  constructor(id, sockets) {
    this.id = id; this.sockets = sockets; this.terrain = generate();
    this.players = [260, 1340].map((x, i) => ({ x, y: ground(this.terrain, x), hp: 100, angle: i ? 135 : 45, power: 65, vy: 0, items: { [physics.GUIDED_ITEM]: 1 } }));
    this.paths = [[], []]; this.history = [[], []]; this.windSeeds = [Math.random() * 10000, Math.random() * 10000]; this.windTime = Math.random() * 100; this.wind = { x: 0, y: 0 }; this.updateWind(0); this.moveRemaining = 1600 / 15; this.turn = 0; this.phase = 'aim'; this.deadline = Date.now() + 30000; this.projectile = null; this.explosion = null; this.winner = null;
  }
  aim(index, data) {
    if (this.phase !== 'aim' || this.turn !== index || !data || !Number.isFinite(data.angle) || !Number.isFinite(data.power)) return false;
    this.players[index].angle = Math.max(0, Math.min(180, data.angle)); this.players[index].power = Math.max(0, Math.min(100, data.power)); return true;
  }
  move(index, direction, dt) {
    if (this.phase !== 'aim' || this.turn !== index || ![-1, 1].includes(direction) || this.moveRemaining <= 0) return;
    const p = this.players[index], old = p.x;
    const distance = Math.min(this.moveRemaining, 80 * dt);
    p.x = Math.max(20, Math.min(1580, p.x + direction * distance));
    const other = this.players[1 - index];
    if (Math.abs(p.x - other.x) < 44) p.x = old;
    this.moveRemaining -= Math.abs(p.x - old);
    p.y = ground(this.terrain, p.x);
  }
  shoot(index, data) {
    if (!data || !this.players[index]) return false;
    const item = data.item == null ? null : data.item;
    if (item !== null && item !== physics.GUIDED_ITEM) return false;
    const player = this.players[index];
    if (item && player.items[item] <= 0) return false;
    if (!this.aim(index, data)) return false;
    if (item) player.items[item]--;
    physics.fire(this, player.angle, player.power, item);
    return true;
  }
  nextTurn() {
    const dead = this.players.map(p => p.hp <= 0);
    if (dead.some(Boolean)) { this.phase = 'finished'; this.winner = dead.every(Boolean) ? -1 : dead[0] ? 1 : 0; this.deadline = null; }
    else { this.turn = 1 - this.turn; this.moveRemaining = 1600 / 15; this.phase = 'aim'; this.deadline = Date.now() + 30000; }
  }
  updateWind(dt) {
    this.windTime += dt / 4;
    const clamp = value => Math.max(-60, Math.min(60, value));
    this.wind.x = clamp(this.wind.x + smoothNoise(this.windSeeds[0], this.windTime) * 4 * dt);
    this.wind.y = clamp(this.wind.y + smoothNoise(this.windSeeds[1], this.windTime) * 4 * dt);
  }
  update(dt) { this.updateWind(dt); if (this.phase === 'aim' && Date.now() >= this.deadline) this.nextTurn(); else if (physics.step(this, dt)) this.nextTurn(); }
  snapshot() { return { id: this.id, history: this.history, paths: this.paths, wind: this.wind, moveRemaining: this.moveRemaining, terrain: this.terrain, players: this.players, turn: this.turn, phase: this.phase, deadline: this.deadline, projectile: this.projectile, explosion: this.explosion, winner: this.winner, serverTime: Date.now() }; }
}
module.exports = Game;
