const socket = io();
const canvas = document.getElementById('game'), ctx = canvas.getContext('2d');
const angle = document.getElementById('angle'), power = document.getElementById('power'), fireButton = document.getElementById('fire');
let state = null, me = null, explosionSeen = null, explosionAt = 0, clockOffset = 0;
let trail = [];
let renderedPlayers = null, lastRenderTime = performance.now();
let dragging = false;
let historyKey = "";
let displayedFuel = null, targetFuel = 0, fuelFrameTime = performance.now();
const $ = id => document.getElementById(id);
const GUIDED_ITEM = 'guided-cannon';
let selectedItem = null;
let session = null, replayPending = false;
function overlay(title, subtitle, loading = true, replay = false) {
  $('overlay').classList.remove('hidden'); $('message').textContent = title; $('submessage').textContent = subtitle;
  document.querySelector('.spinner').style.display = loading ? 'block' : 'none';
  $('playAgain').hidden = !replay; $('playAgain').disabled = replayPending;
  $('playAgain').textContent = replayPending ? '상대방의 재대전 동의 대기 중' : '다시 대전';
}
function resetGame() {
  dragging = false; renderedPlayers = null; state = null; me = null; trail = []; moveKey = 0;
  explosionSeen = null; explosionAt = 0; clockOffset = 0; historyKey = ''; replayPending = false; displayedFuel = null; selectedItem = null;
  $('shotHistory').replaceChildren();
  const empty = document.createElement('p'); empty.className = 'empty-history'; empty.textContent = '아직 발사 기록이 없습니다.'; $('shotHistory').appendChild(empty);
  for (let i = 0; i < 2; i++) { $('hp' + i).style.width = '100%'; $('hptext' + i).textContent = '100 / 100'; }
  updateUI();
}
function updateSessionControls() {
  for (const id of ['quickMatch', 'createSession', 'joinButton']) $(id).disabled = !socket.connected;
  $('copyInvite').disabled = !socket.connected || !session || session.mode !== 'private';
}
function joinSession(data) { if (socket.connected) socket.emit('session:join', data); }
socket.on('connect', () => {
  $('connection').textContent = '서버 연결됨'; updateSessionControls();
  const code = new URL(location.href).searchParams.get('session');
  joinSession(code ? { mode: 'private', code } : { mode: 'quick' });
});
socket.on('disconnect', () => { resetGame(); updateSessionControls(); $('connection').textContent = '연결 끊김'; overlay('서버와 연결이 끊어졌습니다', '서버 연결을 다시 시도합니다.'); });
socket.on('connect_error', () => { $('connection').textContent = '서버 연결 재시도 중'; });
socket.on('session', info => {
  resetGame(); session = info;
  const url = new URL(location.href);
  if (info.code) url.searchParams.set('session', info.code); else url.searchParams.delete('session');
  window.history.replaceState(null, '', url);
  $('sessionLabel').textContent = info.code ? '비공개 세션 · ' + info.code : '빠른 대전';
  $('sessionCode').value = info.code || '';
  $('sessionStatus').textContent = info.code ? '초대 링크 또는 코드를 공유하면 같은 세션에서 대전합니다.' : '접속한 플레이어와 자동으로 매칭됩니다.';
  updateSessionControls();
});
socket.on('session:error', data => {
  $('sessionStatus').textContent = data.message;
  if (!state) overlay('세션에 참가할 수 없습니다', data.message + ' 위의 빠른 대전 또는 새 세션을 선택하세요.', false);
});
socket.on('waiting', info => overlay('상대 플레이어를 기다리는 중', info.code ? `세션 ${info.code}의 초대 링크 또는 코드를 친구에게 공유하세요.` : '다른 브라우저 탭에서 빠른 대전으로 접속하면 게임이 시작됩니다.'));
socket.on('matched', data => { resetGame(); me = data.index; state = data.state; clockOffset = state.serverTime - Date.now(); renderedPlayers = state.players.map(p => ({ x: p.x, y: p.y })); angle.value = state.players[me].angle; power.value = state.players[me].power; $('overlay').classList.add('hidden'); updateUI(); });
socket.on('state', data => { if (!state || data.id !== state.id) return; if (data.projectile) { trail.push({ x: data.projectile.x, y: data.projectile.y, time: performance.now() }); } else { trail = []; } state = data; clockOffset = data.serverTime - Date.now(); if (data.explosion && data.explosion.id !== explosionSeen) { explosionSeen = data.explosion.id; explosionAt = performance.now(); } updateUI(); });
socket.on('opponentLeft', () => { resetGame(); overlay('상대 플레이어가 나갔습니다', session && session.code ? '같은 초대 링크로 새 상대가 참가할 수 있습니다.' : '다시 대전을 눌러 새 상대를 찾으세요.', false, !session || !session.code); });
socket.on('replayWaiting', () => { replayPending = true; updateUI(); });
$('quickMatch').addEventListener('click', () => joinSession({ mode: 'quick' }));
$('createSession').addEventListener('click', () => joinSession({ mode: 'create' }));
$('joinSession').addEventListener('submit', event => { event.preventDefault(); joinSession({ mode: 'private', code: $('sessionCode').value }); });
$('playAgain').addEventListener('click', () => { if (socket.connected && !replayPending) socket.emit('session:replay'); });
$('copyInvite').addEventListener('click', async () => {
  if (!session || !session.code) return;
  const url = new URL(location.href); url.searchParams.set('session', session.code);
  try { await navigator.clipboard.writeText(url.href); $('sessionStatus').textContent = '초대 링크를 복사했습니다.'; }
  catch { window.prompt('초대 링크를 복사하세요.', url.href); }
});
function updateUI() {
  const active = state && state.phase === 'aim' && state.turn === me;
  const guidedRemaining = state && me !== null ? state.players[me].items[GUIDED_ITEM] : 0;
  if (!active || guidedRemaining <= 0) selectedItem = null;
  $('guidedCannon').disabled = !active || guidedRemaining <= 0;
  $('guidedCannon').classList.toggle('selected', selectedItem === GUIDED_ITEM);
  $('guidedCannon').setAttribute('aria-pressed', String(selectedItem === GUIDED_ITEM));
  $('guidedCount').textContent = state ? guidedRemaining : '--';
  $('itemStatus').textContent = selectedItem === GUIDED_ITEM ? '다음 발사는 적 탱크를 자동 추적합니다. 다시 누르면 해제합니다.' : !state ? '대전이 시작되면 유도탄을 사용할 수 있습니다.' : guidedRemaining > 0 ? '경기당 1회 · 선택 후 발사 · 지형에 막힐 수 있습니다.' : '이번 경기의 유도탄을 모두 사용했습니다.';
  angle.disabled = power.disabled = fireButton.disabled = !active;
  $('moveLeft').disabled = $('moveRight').disabled = !active || state.moveRemaining <= 0;
  targetFuel = state ? Math.max(0, state.moveRemaining / (1600 / 15) * 100) : 0;
  if (displayedFuel === null) displayedFuel = targetFuel;
  $('windInfo').textContent = state ? `x ${state.wind.x > 0 ? '+' : ''}${Math.round(state.wind.x)} / y ${state.wind.y > 0 ? '+' : ''}${Math.round(state.wind.y)}` : '--';
  drawWind(state && state.wind);
  $('angleValue').textContent = angle.value + '°'; $('powerValue').textContent = power.value + '%';
  updateAimGauges();
  $('you0').textContent = me === 0 ? '· YOU' : ''; $('you1').textContent = me === 1 ? '· YOU' : '';
  if (!state) { $('turnLabel').textContent = '대전 준비 중'; $('timer').innerHTML = '--<span> SEC</span>'; $('controlStatus').textContent = '매칭을 기다리는 중입니다'; return; }
  renderHistory();
  state.players.forEach((p,i) => { $('hp'+i).style.width = p.hp + '%'; $('hptext'+i).textContent = p.hp + ' / 100'; });
  $('turnLabel').textContent = state.phase === 'finished' ? '게임 종료' : state.turn === me ? '나의 턴' : '상대방의 턴';
  $('controlStatus').textContent = active ? selectedItem === GUIDED_ITEM ? '유도탄 장전 완료 · 발사하면 적 탱크를 추적합니다' : '조준 후 발사하세요' : state.phase === 'finished' ? '대전이 종료되었습니다' : '상대방의 차례 또는 포탄 이동 중';
  if (state.phase === 'finished') overlay(state.winner === -1 ? '무승부!' : state.winner === me ? '승리했습니다!' : '패배했습니다', session && session.code ? '두 플레이어가 다시 대전을 누르면 같은 세션에서 새 게임이 시작됩니다.' : '다시 대전을 눌러 새 상대를 찾으세요.', false, true);
}
function drawWind(wind) {
  const c = $('windCanvas'), g = c.getContext('2d'); g.clearRect(0,0,100,100);
  g.strokeStyle='#819b83'; g.lineWidth=1; g.beginPath(); g.moveTo(8,50); g.lineTo(92,50); g.moveTo(50,8); g.lineTo(50,92); g.stroke();
  g.fillStyle='#526d58'; g.font='10px sans-serif'; g.fillText('x',90,47); g.fillText('y',54,12);
  g.fillStyle='#526d58'; g.beginPath(); g.arc(50,50,2,0,Math.PI*2); g.fill();
  if (!wind || (!wind.x && !wind.y)) return;
  const magnitude = Math.hypot(wind.x, wind.y);
  const dx = wind.x / magnitude * 36, dy = -wind.y / magnitude * 36, x=50+dx, y=50+dy, a=Math.atan2(dy,dx);
  g.strokeStyle='#285a3a'; g.fillStyle='#285a3a'; g.lineWidth=3; g.beginPath(); g.moveTo(50,50); g.lineTo(x,y); g.stroke();
  g.beginPath(); g.moveTo(x,y); g.lineTo(x-8*Math.cos(a-.5),y-8*Math.sin(a-.5)); g.lineTo(x-8*Math.cos(a+.5),y-8*Math.sin(a+.5)); g.closePath(); g.fill();
}
function renderHistory() {
  const shots = state && me !== null && state.history ? state.history[me] : [];
  const key = JSON.stringify(shots);
  if (key === historyKey) return;
  historyKey = key;
  const list = $('shotHistory'); list.replaceChildren();
  if (!shots.length) { const empty = document.createElement('p'); empty.className = 'empty-history'; empty.textContent = '아직 발사 기록이 없습니다.'; list.appendChild(empty); return; }
  shots.forEach((shot, index) => {
    const card = document.createElement('div'); card.className = 'shot-card';
    const title = document.createElement('strong'); title.textContent = '#' + (shots.length - index);
    const wind = document.createElement('small'); wind.textContent = `바람 (${Math.round(shot.wind.x)}, ${Math.round(shot.wind.y)})`;
    const graph = document.createElement('canvas'); graph.width = 380; graph.height = 200;
    const gc = graph.getContext('2d'), points = shot.path;
    const left=42, right=365, top=12, bottom=170;
    // Fixed world coordinates make every shot comparable. Positive y points upward.
    const mapX = x => left + x / 1600 * (right-left);
    const mapY = y => bottom - (720-y) / 1000 * (bottom-top);
    gc.strokeStyle='#526b59'; gc.lineWidth=1; gc.fillStyle='#afc2ad'; gc.font='16px sans-serif';
    for (let x=0; x<=1600; x+=400) { const px=mapX(x); gc.beginPath();gc.moveTo(px,top);gc.lineTo(px,bottom);gc.stroke();gc.fillText(String(x),px-9,190); }
    for (let y=0; y<=1000; y+=250) { const py=bottom-y/1000*(bottom-top);gc.beginPath();gc.moveTo(left,py);gc.lineTo(right,py);gc.stroke();gc.fillText(String(y),2,py+5); }
    gc.strokeStyle='#c9e983'; gc.lineWidth=3; gc.beginPath();
    points.forEach((point,i) => { const x=mapX(point.x), y=mapY(point.y); if(i)gc.lineTo(x,y);else gc.moveTo(x,y); }); gc.stroke();
    gc.fillStyle='#e7f2d2'; gc.fillText('x',352,190); gc.fillText('y',28,12);
    const detail = document.createElement('p'); detail.textContent = (shot.item === GUIDED_ITEM ? '유도탄 · ' : '') + '각도 ' + shot.angle + '°  ·  세기 ' + shot.power + '%';
    card.append(title, wind, graph, detail); list.appendChild(card);
  });
}
function updateAimGauges() {
  $('angleFill').style.width = Math.max(0, Math.min(100, Number(angle.value) / 180 * 100)) + '%';
  $('powerFill').style.width = Math.max(0, Math.min(100, Number(power.value))) + '%';
}
function sendAim() { updateAimGauges(); $('angleValue').textContent = angle.value + '°'; $('powerValue').textContent = power.value + '%'; socket.emit('aim', { angle: +angle.value, power: +power.value }); }

function shoot() { if (!fireButton.disabled) { fireButton.disabled = true; socket.emit('fire', { angle: +angle.value, power: +power.value, item: selectedItem }); } }
fireButton.addEventListener('click', shoot);
$('guidedCannon').addEventListener('click', event => {
  if ($('guidedCannon').disabled) return;
  selectedItem = selectedItem === GUIDED_ITEM ? null : GUIDED_ITEM;
  updateUI();
  if (event.detail > 0) fireButton.focus({ preventScroll: true });
});
// The drag vector points from the tank toward the desired firing direction.
function dragAim(event) {
  if (!dragging || !state || state.phase !== 'aim' || state.turn !== me) return;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * canvas.width / rect.width;
  const y = (event.clientY - rect.top) * canvas.height / rect.height;
  const tank = renderedPlayers?.[me] || state.players[me];
  const dx = x - tank.x, dy = y - (tank.y - 16);
  const magnitude = Math.hypot(dx, dy);
  if (magnitude < 1) return;
  const unit = { x: dx / magnitude, y: dy / magnitude };
  const degrees = Math.atan2(-unit.y, unit.x) * 180 / Math.PI;
  angle.value = Math.round(Math.max(0, Math.min(180, degrees)));
  power.value = Math.round(Math.min(100, magnitude / 3));
  sendAim();
}
canvas.addEventListener('pointerdown', event => {
  if (!state || state.phase !== 'aim' || state.turn !== me) return;
  const rect = canvas.getBoundingClientRect(), tank = renderedPlayers?.[me] || state.players[me];
  const x = (event.clientX - rect.left) * canvas.width / rect.width;
  const y = (event.clientY - rect.top) * canvas.height / rect.height;
  if (Math.hypot(x - tank.x, y - (tank.y - 16)) > 55) return;
  dragging = true; canvas.setPointerCapture(event.pointerId); event.preventDefault();
});
canvas.addEventListener('pointermove', dragAim);
canvas.addEventListener('pointerup', event => { if (dragging) dragAim(event); dragging = false; });
canvas.addEventListener('pointercancel', () => { dragging = false; });

let moveKey = 0;
function setMove(direction) { moveKey = direction; socket.emit('move', direction); }
for (const [id, direction] of [['moveLeft', -1], ['moveRight', 1]]) {
  const button = $(id);
  button.addEventListener('pointerdown', e => { if (!button.disabled) { button.setPointerCapture(e.pointerId); setMove(direction); e.preventDefault(); } });
  button.addEventListener('pointerup', () => setMove(0));
  button.addEventListener('pointercancel', () => setMove(0));
  button.addEventListener('lostpointercapture', () => setMove(0));
}
window.addEventListener('keyup', e => { if ((e.code === 'KeyA' && moveKey === -1) || (e.code === 'KeyD' && moveKey === 1)) setMove(0); });
window.addEventListener('blur', () => setMove(0));
function isTyping(event) { return event.target.matches('input, textarea, select, [contenteditable]'); }
window.addEventListener('keydown', e => { if (!isTyping(e) && (e.code === 'KeyA' || e.code === 'KeyD') && state && state.phase === 'aim' && state.turn === me) { e.preventDefault(); const direction = e.code === 'KeyA' ? -1 : 1; if (moveKey !== direction) setMove(direction); } });
window.addEventListener('keydown', e => { if (!isTyping(e) && !e.target.closest('button') && e.code === 'Space' && !e.repeat && state && state.phase === 'aim' && state.turn === me) { e.preventDefault(); shoot(); } });
function drawTargetLock() {
  const guided = state.projectile && state.projectile.item === GUIDED_ITEM;
  const targetIndex = guided ? state.projectile.target : selectedItem === GUIDED_ITEM ? 1 - me : null;
  if (targetIndex === null) return;
  const target = renderedPlayers?.[targetIndex] || state.players[targetIndex];
  ctx.save(); ctx.translate(target.x, target.y - 16);
  ctx.strokeStyle = '#247c75'; ctx.fillStyle = '#185a55'; ctx.lineWidth = 2.5;
  ctx.setLineDash([7, 5]); ctx.beginPath(); ctx.arc(0, 0, 34, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  for (const sign of [-1, 1]) { ctx.beginPath(); ctx.moveTo(sign * 25, 0); ctx.lineTo(sign * 43, 0); ctx.moveTo(0, sign * 25); ctx.lineTo(0, sign * 43); ctx.stroke(); }
  ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('TARGET LOCK', 0, -51); ctx.restore();
}
function drawProjectile() {
  const p = state.projectile, guided = p.item === GUIDED_ITEM, now = performance.now();
  trail = trail.filter(point => now - point.time < 350);
  ctx.save();
  trail.forEach(point => { const fade = 1 - (now - point.time) / 350; ctx.globalAlpha = fade * .6; ctx.fillStyle = guided ? '#5de4dc' : '#fff6c2'; ctx.beginPath(); ctx.arc(point.x, point.y, 2 + fade * 2, 0, Math.PI * 2); ctx.fill(); });
  ctx.globalAlpha = 1; ctx.shadowColor = guided ? '#5de4dc' : '#ffcc6a'; ctx.shadowBlur = 18;
  if (guided) {
    ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.vy, p.vx));
    ctx.fillStyle = '#5de4dc'; ctx.beginPath(); ctx.moveTo(-9, -3); ctx.lineTo(-19, 0); ctx.lineTo(-9, 3); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#effffc'; ctx.strokeStyle = '#247c75'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-7, -5); ctx.lineTo(-10, 0); ctx.lineTo(-7, 5); ctx.closePath(); ctx.fill(); ctx.stroke();
  } else { ctx.fillStyle = '#fff6c2'; ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}
function draw() {
  const nowFuel = performance.now();
  const fuelDt = Math.min((nowFuel - fuelFrameTime) / 1000, 0.1); fuelFrameTime = nowFuel;
  if (displayedFuel !== null) {
    displayedFuel += (targetFuel - displayedFuel) * (1 - Math.exp(-12 * fuelDt));
    if (Math.abs(targetFuel - displayedFuel) < 0.02) displayedFuel = targetFuel;
    $('fuelFill').style.width = displayedFuel + '%';
    $('moveRemaining').textContent = state ? Math.ceil(displayedFuel) + '%' : '--';
  }
  const renderNow = performance.now(), renderDt = Math.min((renderNow - lastRenderTime) / 1000, 0.1); lastRenderTime = renderNow;
  if (state && renderedPlayers) state.players.forEach((p, i) => {
    const shown = renderedPlayers[i], blend = 1 - Math.exp(-14 * renderDt);
    shown.x += (p.x - shown.x) * blend; shown.y += (p.y - shown.y) * blend;
  });
  const w = canvas.width, h = canvas.height; ctx.clearRect(0,0,w,h);
  const sky = ctx.createLinearGradient(0,0,0,h); sky.addColorStop(0,'#b8d7c4'); sky.addColorStop(1,'#e2e7c8'); ctx.fillStyle = sky; ctx.fillRect(0,0,w,h);
  ctx.fillStyle='#f2edc9'; ctx.beginPath(); ctx.arc(1280,120,48,0,Math.PI*2); ctx.fill();
  ctx.fillStyle='#a9c6ad'; ctx.beginPath(); ctx.moveTo(0,490); for(let x=0;x<=w;x+=20) ctx.lineTo(x,410+55*Math.sin(x/150)+25*Math.sin(x/67)); ctx.lineTo(w,h);ctx.lineTo(0,h);ctx.fill();
  if (state) {
    const t=state.terrain; ctx.fillStyle='#697e4f';ctx.beginPath();ctx.moveTo(0,h);for(let x=0;x<=w;x+=2)ctx.lineTo(x,t[x]);ctx.lineTo(w,h);ctx.closePath();ctx.fill();
    ctx.strokeStyle='#a5ba73';ctx.lineWidth=7;ctx.beginPath();for(let x=0;x<=w;x+=2) x?ctx.lineTo(x,t[x]):ctx.moveTo(x,t[x]);ctx.stroke();
    if (me !== null && state.paths && state.paths[me] && !(state.phase === 'flight' && state.turn === me)) {
      const path = state.paths[me]; ctx.save(); ctx.strokeStyle = me === 0 ? '#39889a' : '#b75d45'; ctx.globalAlpha = 0.55; ctx.lineWidth = 3; ctx.setLineDash([4, 12]); ctx.beginPath(); path.forEach((point, i) => i ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke(); ctx.restore();
    }
    if (me !== null && state.phase === 'aim' && state.turn === me && selectedItem !== GUIDED_ITEM) {
      const tank = renderedPlayers?.[me] || state.players[me], a = (+angle.value) * Math.PI / 180, speed = 180 + (+power.value) * 5;
      let x = tank.x + Math.cos(a)*31, y = tank.y - 16 - Math.sin(a)*31, vx = Math.cos(a)*speed, vy = -Math.sin(a)*speed;
      ctx.save(); ctx.fillStyle = '#fffbe5'; ctx.strokeStyle = '#365c45'; ctx.lineWidth = 2.5; ctx.globalAlpha = 1;
      for (let i=0; i<32; i++) { const dt=1/60; vx += state.wind.x*dt; vy += (360-state.wind.y)*dt; x += vx*dt; y += vy*dt; if (x<0 || x>1600 || y>720 || (y>=0 && y>=state.terrain[Math.round(x)])) break; if (i%4===0) { ctx.beginPath(); ctx.arc(x,y,5-i/24,0,Math.PI*2); ctx.fill(); ctx.stroke(); } }
      ctx.restore();
    }
    state.players.forEach((p,i)=>{ctx.save();const position = renderedPlayers?.[i] || p;ctx.translate(position.x,position.y);ctx.fillStyle='#253a31';ctx.beginPath();ctx.roundRect(-22,-10,44,12,6);ctx.fill();ctx.fillStyle=i?'#d67e60':'#5faaba';ctx.beginPath();ctx.roundRect(-18,-24,36,16,5);ctx.fill();ctx.beginPath();ctx.arc(0,-23,10,Math.PI,0);ctx.fill();let a=p.angle*Math.PI/180;ctx.strokeStyle=i?'#a95843':'#357f8e';ctx.lineWidth=7;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(0,-16);ctx.lineTo(Math.cos(a)*31,-16-Math.sin(a)*31);ctx.stroke();ctx.fillStyle='#eff6dd';ctx.font='bold 12px sans-serif';ctx.textAlign='center';ctx.fillText(i?'P2':'P1',0,-42);ctx.restore();});
    drawTargetLock();
    if (state.projectile) drawProjectile();
    if(state.explosion && performance.now()-explosionAt<650){let p=(performance.now()-explosionAt)/650;ctx.globalAlpha=1-p;ctx.fillStyle='#ffe4a0';ctx.beginPath();ctx.arc(state.explosion.x,state.explosion.y,state.explosion.radius*(.3+p*.9),0,Math.PI*2);ctx.fill();ctx.fillStyle='#ed9860';ctx.beginPath();ctx.arc(state.explosion.x,state.explosion.y,state.explosion.radius*(.2+p*.6),0,Math.PI*2);ctx.fill();ctx.globalAlpha=1;}
    $('timer').innerHTML = (state.phase === 'aim' ? Math.max(0,Math.ceil((state.deadline-(Date.now()+clockOffset))/1000)) : '--')+'<span> SEC</span>';
  }
  requestAnimationFrame(draw);
} draw();
