const WIDTH = 1600, HEIGHT = 720;
function generate() {
  const phases = Array.from({length: 3}, () => Math.random() * Math.PI * 2);
  return Array.from({length: WIDTH + 1}, (_, x) => Math.round(510 + 65 * Math.sin(x / 210 + phases[0]) + 34 * Math.sin(x / 93 + phases[1]) + 13 * Math.sin(x / 41 + phases[2])));
}
function ground(terrain, x) { return terrain[Math.max(0, Math.min(WIDTH, Math.round(x)))]; }
function crater(terrain, x, y, radius) {
  for (let i = Math.max(0, Math.floor(x - radius)); i <= Math.min(WIDTH, Math.ceil(x + radius)); i++) {
    const dx = i - x, inside = radius * radius - dx * dx;
    if (inside >= 0) { const bottom = y + Math.sqrt(inside); if (terrain[i] <= bottom && terrain[i] >= y - Math.sqrt(inside)) terrain[i] = Math.min(HEIGHT, Math.max(terrain[i], bottom)); }
  }
}
module.exports = { WIDTH, HEIGHT, generate, ground, crater };
