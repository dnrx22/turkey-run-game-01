// Gobble Dash — Turkey Escape.
// A turkey flees the farmhouse on Thanksgiving morning: the farmer chases from
// behind, the oven glows ahead and carving knives fly across the yard. Dodge
// them, grab corn, and reach the forest 2000 m away to escape dinner.
// Plain canvas 2D, no libraries, no network, deterministic with ?seed=.
// States: ?shot=start | play | end (screenshot poses), otherwise live play.
(function () {
  'use strict';

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var W = 1280, H = 720;
  var GROUND = 600;
  var GOAL_M = 2000;

  var params = new URLSearchParams(location.search);
  var shot = params.get('shot') || '';
  var seed = parseInt(params.get('seed') || '1', 10) || 1;

  // Deterministic RNG (mulberry32) so a given seed always plays the same yard.
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rng = mulberry32(seed);

  // ---- audio: tiny WebAudio bleeps, synthesized, no files ----
  var audioCtx = null;
  function beep(freq, dur, type) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type || 'square'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.08, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* headless / no audio: stay silent */ }
  }

  // ---- game state ----
  var state = 'start';           // start | play | end
  var endKind = 'escaped';       // escaped | caught
  var turkey = { x: 320, y: GROUND, vy: 0, lane: 1, jumping: false };
  var farmer = { x: 90, speed: 0 };
  var distance = 0, score = 0, lives = 3, speed = 6, cornCollected = 0;
  var obstacles = [];            // {kind:'oven'|'knife', x, y, w, h, hit}
  var corns = [];                // {x, y, taken}
  var spawnTimer = 0, frame = 0, shake = 0;
  var lastTime = 0;

  var LANES = [GROUND - 150, GROUND - 60, GROUND]; // air, mid, ground rows

  function resetGame() {
    rng = mulberry32(seed);
    turkey = { x: 320, y: GROUND, vy: 0, lane: 2, jumping: false };
    farmer = { x: 90, speed: 0 };
    distance = 0; score = 0; lives = 3; speed = 6; cornCollected = 0;
    obstacles = []; corns = []; spawnTimer = 0; frame = 0; shake = 0;
    state = 'play';
  }

  function spawnRow() {
    // One obstacle per row, sometimes a corn beside it. Deterministic via rng.
    var r = rng();
    var kind = r < 0.45 ? 'oven' : (r < 0.8 ? 'knife' : 'oven');
    var lane = Math.floor(rng() * 3);
    var y = kind === 'oven' ? GROUND - 70 : LANES[lane] - 20;
    obstacles.push({ kind: kind, x: W + 40, y: y, w: kind === 'oven' ? 90 : 110, h: kind === 'oven' ? 70 : 26, hit: false });
    if (rng() < 0.6) {
      var cy = LANES[Math.floor(rng() * 3)];
      corns.push({ x: W + 160, y: cy - 10, taken: false });
    }
  }

  function startGame() {
    resetGame();
    beep(660, 0.12, 'triangle');
  }

  // ---- drawing helpers ----
  function drawTurkey(x, y, scale, running) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    var bob = running ? Math.sin(frame * 0.35) * 3 : 0;
    ctx.translate(0, bob);
    // tail fan
    ctx.fillStyle = '#8b5a2b';
    for (var i = -2; i <= 2; i++) {
      ctx.save();
      ctx.rotate(i * 0.35);
      ctx.beginPath(); ctx.ellipse(0, -34, 12, 30, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#c47f3d';
    for (var j = -1; j <= 1; j++) {
      ctx.save(); ctx.rotate(j * 0.5);
      ctx.beginPath(); ctx.ellipse(0, -30, 8, 24, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    // body
    ctx.fillStyle = '#6b4423';
    ctx.beginPath(); ctx.ellipse(0, 0, 34, 28, 0, 0, Math.PI * 2); ctx.fill();
    // wing
    ctx.fillStyle = '#8b5a2b';
    ctx.beginPath(); ctx.ellipse(-6, 2, 20, 14, -0.4, 0, Math.PI * 2); ctx.fill();
    // neck + head
    ctx.fillStyle = '#a06838';
    ctx.fillRect(22, -52, 14, 34);
    ctx.fillStyle = '#8b5a2b';
    ctx.beginPath(); ctx.arc(29, -56, 16, 0, Math.PI * 2); ctx.fill();
    // wattle + beak
    ctx.fillStyle = '#d21f3c';
    ctx.beginPath(); ctx.ellipse(30, -40, 6, 10, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f5a623';
    ctx.beginPath(); ctx.moveTo(42, -60); ctx.lineTo(58, -54); ctx.lineTo(42, -48); ctx.closePath(); ctx.fill();
    // eye
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(34, -60, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.arc(36, -60, 2.5, 0, Math.PI * 2); ctx.fill();
    // legs
    ctx.strokeStyle = '#f5a623'; ctx.lineWidth = 4;
    var step = running ? Math.sin(frame * 0.5) * 8 : 0;
    ctx.beginPath(); ctx.moveTo(-8, 26); ctx.lineTo(-8 + step, 44); ctx.moveTo(10, 26); ctx.lineTo(10 - step, 44); ctx.stroke();
    ctx.restore();
  }

  function drawFarmer(x, y) {
    ctx.save();
    ctx.translate(x, y);
    var run = Math.sin(frame * 0.6) * 6;
    // legs
    ctx.strokeStyle = '#2f4f6f'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(-6, -34); ctx.lineTo(-6 + run, 0); ctx.moveTo(8, -34); ctx.lineTo(8 - run, 0); ctx.stroke();
    // overalls body
    ctx.fillStyle = '#3b6ea5';
    ctx.fillRect(-18, -78, 38, 46);
    ctx.fillStyle = '#e8d44d';
    ctx.fillRect(-18, -78, 38, 8);
    // shirt arms reaching forward
    ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(14, -66); ctx.lineTo(44, -58 + run * 0.4); ctx.moveTo(14, -56); ctx.lineTo(42, -44); ctx.stroke();
    // head + straw hat
    ctx.fillStyle = '#f2c89b';
    ctx.beginPath(); ctx.arc(2, -92, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e8c33c';
    ctx.beginPath(); ctx.ellipse(2, -102, 26, 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(-10, -116, 24, 14);
    // angry eyes
    ctx.fillStyle = '#000';
    ctx.fillRect(6, -96, 4, 3); ctx.fillRect(14, -96, 4, 3);
    ctx.restore();
  }

  function drawOven(o) {
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(0, 0, o.w, o.h);
    ctx.fillStyle = '#ff7b00';
    ctx.fillRect(8, 8, o.w - 16, 22);
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(14, 12, o.w - 28, 14);
    ctx.fillStyle = '#222';
    ctx.fillRect(8, 38, o.w - 16, 24);
    ctx.fillStyle = '#bbb';
    ctx.fillRect(14, 46, o.w - 28, 5);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText('OVEN', 26, 60);
    ctx.restore();
  }

  function drawKnife(o) {
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.rotate(Math.sin(frame * 0.1 + o.x * 0.01) * 0.15);
    // blade
    ctx.fillStyle = '#dfe6ea';
    ctx.beginPath(); ctx.moveTo(0, 6); ctx.lineTo(70, 0); ctx.lineTo(78, 10); ctx.lineTo(70, 20); ctx.lineTo(0, 16); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#8a97a3';
    ctx.beginPath(); ctx.moveTo(0, 6); ctx.lineTo(70, 0); ctx.lineTo(70, 20); ctx.lineTo(0, 16); ctx.closePath(); ctx.fill();
    // handle
    ctx.fillStyle = '#5b2d1a';
    ctx.fillRect(-34, 2, 36, 16);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText('!', 84, 16);
    ctx.restore();
  }

  function drawCorn(c) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath(); ctx.ellipse(0, 0, 12, 18, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f5a623';
    for (var i = -1; i <= 1; i++) { ctx.fillRect(i * 7 - 1, -14, 2, 28); }
    ctx.fillStyle = '#4caf50';
    ctx.beginPath(); ctx.ellipse(-10, 8, 8, 4, -0.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawBackground() {
    // sky
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#87ceeb'); g.addColorStop(0.7, '#f7d774'); g.addColorStop(1, '#e8b64c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // sun
    ctx.fillStyle = '#ffd94d';
    ctx.beginPath(); ctx.arc(1120, 90, 46, 0, Math.PI * 2); ctx.fill();
    // clouds drift with distance
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    var off = (distance * 0.3) % 1400;
    for (var i = 0; i < 3; i++) {
      var cx = ((i * 520 + 200 - off) % 1400 + 1400) % 1400 - 60;
      ctx.beginPath(); ctx.ellipse(cx, 80 + i * 46, 70, 22, 0, 0, Math.PI * 2); ctx.fill();
    }
    // farmhouse silhouette (left, receding) and forest (right goal)
    ctx.fillStyle = '#a0522d';
    ctx.fillRect(30, 420, 150, 180);
    ctx.fillStyle = '#7a3a1d';
    ctx.beginPath(); ctx.moveTo(10, 420); ctx.lineTo(105, 350); ctx.lineTo(200, 420); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2e7d32';
    for (var t = 0; t < 4; t++) {
      var tx = 1180 - t * 12;
      ctx.beginPath(); ctx.moveTo(tx - 34, 600); ctx.lineTo(tx, 470 - t * 8); ctx.lineTo(tx + 34, 600); ctx.closePath(); ctx.fill();
    }
    // ground
    ctx.fillStyle = '#8a6d3b'; ctx.fillRect(0, GROUND + 44, W, H - GROUND - 44);
    ctx.fillStyle = '#c9a86a'; ctx.fillRect(0, GROUND + 44, W, 8);
    // distance markers
    ctx.fillStyle = '#5d4037';
    for (var m = 0; m <= 2000; m += 250) {
      var mx = W - 60 - (GOAL_M - m) * 0.3 + (distance * 0.3 % 1) * 0;
      if (mx < 0 || mx > W) continue;
      ctx.fillRect(mx, GROUND + 52, 3, 18);
    }
  }

  function drawHUD() {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, W, 54);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.fillText('SCORE ' + score, 20, 36);
    ctx.fillText('DIST ' + Math.floor(distance) + ' m / ' + GOAL_M + ' m', 260, 36);
    ctx.fillStyle = '#ffd23f';
    ctx.fillText('CORN ' + cornCollected, 620, 36);
    ctx.fillStyle = '#ff6b6b';
    var hearts = '';
    for (var i = 0; i < 3; i++) hearts += (i < lives ? '♥' : '♡') + ' ';
    ctx.fillText('LIVES ' + hearts, 800, 36);
    // progress bar to the forest
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(1060, 18, 180, 16);
    ctx.fillStyle = '#2e7d32';
    ctx.fillRect(1060, 18, 180 * Math.min(1, distance / GOAL_M), 16);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText('FOREST', 1100, 46);
  }

  function drawTitle() {
    drawBackground();
    ctx.fillStyle = 'rgba(43,29,18,0.55)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd23f';
    ctx.font = 'bold 84px system-ui, sans-serif';
    ctx.fillText('GOBBLE DASH', W / 2, 190);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 40px system-ui, sans-serif';
    ctx.fillText('🦃 Turkey Escape 🦃', W / 2, 250);
    ctx.font = '26px system-ui, sans-serif';
    ctx.fillText('Thanksgiving is coming. The farmer wants dinner.', W / 2, 310);
    ctx.fillText('Dodge the oven and the carving knives. Reach the forest!', W / 2, 348);
    drawTurkey(W / 2 - 260, 470, 1.6, false);
    drawFarmer(W / 2 + 260, 560);
    ctx.fillStyle = '#ffd23f';
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.fillText('Press ENTER or CLICK to run!', W / 2, 620);
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText('W/S or ↑/↓ move lanes · SPACE jump · grab corn for points', W / 2, 660);
    ctx.textAlign = 'left';
  }

  function drawEnd() {
    drawBackground();
    ctx.fillStyle = 'rgba(43,29,18,0.6)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    if (endKind === 'escaped') {
      ctx.fillStyle = '#7CFC00';
      ctx.font = 'bold 80px system-ui, sans-serif';
      ctx.fillText('ESCAPED!', W / 2, 200);
      ctx.fillStyle = '#fff';
      ctx.font = '30px system-ui, sans-serif';
      ctx.fillText('The turkey made it to the forest. No dinner today!', W / 2, 260);
      drawTurkey(W / 2, 470, 2.0, false);
    } else {
      ctx.fillStyle = '#ff6b6b';
      ctx.font = 'bold 80px system-ui, sans-serif';
      ctx.fillText('CAUGHT!', W / 2, 200);
      ctx.fillStyle = '#fff';
      ctx.font = '30px system-ui, sans-serif';
      ctx.fillText('The farmer caught the turkey... dinner is served.', W / 2, 260);
      drawFarmer(W / 2 + 120, 560);
      drawTurkey(W / 2 - 120, 560, 1.4, false);
    }
    ctx.fillStyle = '#ffd23f';
    ctx.font = 'bold 32px system-ui, sans-serif';
    ctx.fillText('Score ' + score + '  ·  Distance ' + Math.floor(distance) + ' m', W / 2, 330);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.fillText('Press R or CLICK to play again', W / 2, 620);
    ctx.textAlign = 'left';
  }

  function drawPlay() {
    ctx.save();
    if (shake > 0) { ctx.translate((rng() - 0.5) * shake, (rng() - 0.5) * shake); shake *= 0.85; if (shake < 0.5) shake = 0; }
    drawBackground();
    corns.forEach(function (c) { if (!c.taken) drawCorn(c); });
    obstacles.forEach(function (o) { if (o.kind === 'oven') drawOven(o); else drawKnife(o); });
    drawFarmer(farmer.x, GROUND + 44);
    drawTurkey(turkey.x, turkey.y + 44, 1.0, true);
    ctx.restore();
    drawHUD();
  }

  // ---- update ----
  function overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function update(dt) {
    frame++;
    speed = 6 + distance / 400;
    distance += speed * dt * 0.55;
    score = Math.floor(distance) + cornCollected * 50;

    // farmer closes in when you stumble, falls back when you run clean
    farmer.x += (turkey.x - 260 - farmer.x) * 0.002 * dt;
    if (farmer.x > turkey.x - 60) { endKind = 'caught'; state = 'end'; beep(180, 0.4, 'sawtooth'); return; }

    spawnTimer -= dt;
    if (spawnTimer <= 0) { spawnRow(); spawnTimer = 55 - Math.min(25, distance / 120); }

    var tBox = { x: turkey.x - 26, y: turkey.y + 8, w: 62, h: 62 };
    obstacles.forEach(function (o) {
      o.x -= speed * dt;
      if (!o.hit && overlaps(tBox, { x: o.x, y: o.y + 44, w: o.w, h: o.h })) {
        o.hit = true; lives--; shake = 14; beep(140, 0.25, 'sawtooth');
        farmer.x += 70;
      }
    });
    obstacles = obstacles.filter(function (o) { return o.x > -160; });
    corns.forEach(function (c) {
      c.x -= speed * dt;
      if (!c.taken && Math.abs(c.x - turkey.x) < 40 && Math.abs((c.y + 44) - (turkey.y + 44)) < 50) {
        c.taken = true; cornCollected++; beep(880, 0.1, 'triangle');
      }
    });
    corns = corns.filter(function (c) { return c.x > -60 && !c.taken; });

    // jump physics
    if (turkey.jumping) {
      turkey.vy += 0.9 * dt * 0.16;
      turkey.y += turkey.vy * dt * 0.16;
      if (turkey.y >= LANES[turkey.lane]) { turkey.y = LANES[turkey.lane]; turkey.jumping = false; turkey.vy = 0; }
    } else {
      turkey.y += (LANES[turkey.lane] - turkey.y) * 0.25;
    }

    if (lives <= 0) { endKind = 'caught'; state = 'end'; beep(180, 0.4, 'sawtooth'); return; }
    if (distance >= GOAL_M) { endKind = 'escaped'; state = 'end'; beep(990, 0.3, 'triangle'); return; }
  }

  function render() {
    ctx.clearRect(0, 0, W, H);
    if (state === 'start') drawTitle();
    else if (state === 'end') drawEnd();
    else drawPlay();
  }

  function loop(t) {
    var dt = Math.min(3, (t - lastTime) / 16.7 || 1);
    lastTime = t;
    if (state === 'play') update(dt);
    render();
    requestAnimationFrame(loop);
  }

  // ---- deterministic screenshot poses ----
  function poseShot() {
    if (shot === 'start') { state = 'start'; }
    else if (shot === 'end') { state = 'end'; endKind = 'escaped'; score = 2140; distance = 2000; }
    else if (shot === 'play') {
      state = 'play';
      distance = 640; score = 640; lives = 3;
      obstacles = [
        { kind: 'oven', x: 760, y: GROUND - 70, w: 90, h: 70, hit: false },
        { kind: 'knife', x: 950, y: LANES[1] - 20, w: 110, h: 26, hit: false }
      ];
      corns = [{ x: 560, y: LANES[0] - 10, taken: false }, { x: 900, y: LANES[2] - 10, taken: false }];
      farmer = { x: 130, speed: 0 };
      turkey = { x: 320, y: GROUND, vy: 0, lane: 2, jumping: false };
    }
    render();
  }

  // ---- input: keyboard + mouse ----
  function moveLane(d) {
    if (state !== 'play') return;
    turkey.lane = Math.max(0, Math.min(2, turkey.lane + d));
    beep(520, 0.06, 'triangle');
  }
  function jump() {
    if (state !== 'play' || turkey.jumping) return;
    turkey.jumping = true; turkey.vy = -13;
    beep(700, 0.08, 'sine');
  }

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      if (state === 'start') { startGame(); e.preventDefault(); }
      else if (state === 'play' && e.key === ' ') { jump(); e.preventDefault(); }
    } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') { moveLane(-1); e.preventDefault(); }
    else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { moveLane(1); e.preventDefault(); }
    else if (e.key === 'r' || e.key === 'R') { if (state === 'end') startGame(); }
  });
  canvas.addEventListener('click', function () {
    if (state === 'start' || state === 'end') startGame();
    else jump();
  });

  if (shot === 'start' || shot === 'play' || shot === 'end') {
    poseShot();
  } else {
    requestAnimationFrame(loop);
  }
})();
