const { WIDTH, HEIGHT, ground, crater } = require('./terrain');
const GRAVITY = 360, RADIUS = 55;
const GUIDED_ITEM = 'guided-cannon', GUIDANCE_DELAY = 0.35, GUIDED_TURN_RATE = 3.5;
function muzzle(tank, angle) { const a = angle * Math.PI / 180; return { x: tank.x + Math.cos(a) * 31, y: tank.y - 16 - Math.sin(a) * 31 }; }
function fire(game, angle, power, item = null) {
  const tank = game.players[game.turn], p = muzzle(tank, angle), a = angle * Math.PI / 180;
  const speed = Math.max(item === GUIDED_ITEM ? 360 : 0, 180 + power * 5);
  game.paths[game.turn] = [{ x: p.x, y: p.y }];
  game.history[game.turn].unshift({ angle, power, item, wind: { ...game.wind }, path: game.paths[game.turn] });
  game.history[game.turn].length = Math.min(game.history[game.turn].length, 10);
  game.projectile = { ...p, vx: Math.cos(a) * speed, vy: -Math.sin(a) * speed, owner: game.turn, age: 0, item, target: item === GUIDED_ITEM ? 1 - game.turn : null };
  game.phase = 'flight';
}
function steer(game, projectile, dt) {
  if (projectile.age < GUIDANCE_DELAY) return;
  // Read the live enemy position on every substep; clients cannot choose a target.
  const target = game.players[projectile.target];
  const heading = Math.atan2(projectile.vy, projectile.vx);
  const desired = Math.atan2(target.y - 16 - projectile.y, target.x - projectile.x);
  const difference = Math.atan2(Math.sin(desired - heading), Math.cos(desired - heading));
  const limit = GUIDED_TURN_RATE * dt;
  const direction = heading + Math.max(-limit, Math.min(limit, difference));
  const speed = Math.hypot(projectile.vx, projectile.vy);
  projectile.vx = Math.cos(direction) * speed;
  projectile.vy = Math.sin(direction) * speed;
}
function explode(game, x, y) {
  crater(game.terrain, x, y, RADIUS);
  for (const p of game.players) {
    const distance = Math.hypot(p.x - x, p.y - 14 - y);
    if (distance < RADIUS + 18) p.hp = Math.max(0, p.hp - Math.max(15, Math.round(55 * (1 - distance / (RADIUS + 18)))));
  }
  game.explosion = { x, y, radius: RADIUS, id: Date.now() };
  game.projectile = null; game.phase = 'settling'; game.settleTime = 0;
}
function step(game, dt) {
  if (game.phase === 'flight') {
    const p = game.projectile;
    // Substeps prevent fast shells from passing through thin tank bodies or terrain.
    const count = Math.max(1, Math.ceil(Math.hypot(p.vx, p.vy) * dt / 3));
    for (let i = 0; i < count && game.projectile; i++) {
      const t = dt / count;
      if (p.item === GUIDED_ITEM) steer(game, p, t);
      else { p.vx += game.wind.x * t; p.vy += (GRAVITY - game.wind.y) * t; }
      p.x += p.vx * t; p.y += p.vy * t; p.age += t;
      const path = game.paths[p.owner];
      const last = path[path.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= 12 && path.length < 500) path.push({ x: Math.round(p.x), y: Math.round(p.y) });
      if (p.x < 0 || p.x > WIDTH || p.y > HEIGHT + 50 || p.age > 15) { game.projectile = null; game.phase = 'settling'; game.settleTime = 0; break; }
      const hitTank = game.players.some((tank, index) => (index !== p.owner || p.age > 0.25) && Math.abs(p.x - tank.x) <= 19 && p.y >= tank.y - 28 && p.y <= tank.y + 2);
      if (hitTank || (p.y >= 0 && p.y >= ground(game.terrain, p.x))) explode(game, p.x, p.y);
    }
  }
  if (game.phase === 'settling') {
    game.settleTime += dt; let moving = false;
    for (const p of game.players) {
      const target = ground(game.terrain, p.x); p.vy = (p.vy || 0) + GRAVITY * dt;
      if (p.y < target) { p.y = Math.min(target, p.y + p.vy * dt); if (p.y < target - 0.1) moving = true; }
      else { p.y = target; p.vy = 0; }
    }
    if (!moving && game.settleTime > 0.7) return true;
  }
  return false;
}
module.exports = { fire, step, muzzle, GUIDED_ITEM };
