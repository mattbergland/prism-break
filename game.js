/* PRISM BREAK — Modal × Cognition
   Brick breaker built from Modal prism sprites and the Devin mark. */

(() => {
  'use strict';

  // ---------------------------------------------------------------- constants
  const W = 960;
  const H = 660;
  const HUD_H = 52;
  const FIELD_TOP = HUD_H;

  const BRICK_H = 54;
  const BRICK_ASPECT = 594 / 631;        // grey prism natural w/h
  const BRICK_W = Math.round(BRICK_H * BRICK_ASPECT);
  const GAP = 6;
  const COLS = 14;
  const GRID_W = COLS * BRICK_W + (COLS - 1) * GAP;
  const GRID_X = (W - GRID_W) / 2;
  const GRID_Y = FIELD_TOP + 34;

  const BALL_R = 14;
  const PADDLE_H = 26;
  const PADDLE_Y = H - 58;

  const MAX_SPEED = 700;
  const SPIN_DECAY = 1.1;
  const MAGNUS = 0.00042;
  const MIN_VY_FRAC = 0.34;
  const MIN_VX_FRAC = 0.15;

  const LEVEL_NAMES = [
    'COLD START', 'WARM POOL', 'FAN OUT', 'AUTOSCALE',
    'GPU BURST', 'CHECKPOINT', 'SHARDED', 'HOT PATH',
    'PIPELINE', 'DISTRIBUTED', 'TAIL LATENCY', 'PRISM CORE'
  ];

  const PATTERNS = ['solid', 'checker', 'pyramid', 'diamond', 'columns', 'hourglass', 'arrow', 'fortress'];

  // ---------------------------------------------------------------- utilities
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);

  // ---------------------------------------------------------------- dom setup
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const stage = document.getElementById('stage');
  const screens = {
    start: document.getElementById('screen-start'),
    level: document.getElementById('screen-level'),
    over: document.getElementById('screen-over'),
    pause: document.getElementById('screen-pause')
  };

  function fitStage() {
    const s = Math.min(window.innerWidth / W, window.innerHeight / H);
    stage.style.transform = `scale(${s})`;
    stage.style.width = W + 'px';
    stage.style.height = H + 'px';
  }
  window.addEventListener('resize', fitStage);
  fitStage();

  // ---------------------------------------------------------------- assets
  const IMG = {};
  const SOURCES = {
    green: 'assets/prism_green.png',
    grey: 'assets/prism_grey.png',
    ball: 'assets/devin_ball.png'
  };

  function loadAssets() {
    return Promise.all(Object.entries(SOURCES).map(([key, src]) => new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => { IMG[key] = im; res(); };
      im.onerror = () => rej(new Error('failed to load ' + src));
      im.src = src;
    })));
  }

  // pre-tint the grey prism at a few brightness levels (hp shading)
  const greyTints = {};
  function tintedGrey(level) {
    if (greyTints[level]) return greyTints[level];
    const src = IMG.grey;
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const g = c.getContext('2d');
    g.filter = `brightness(${level})`;
    g.drawImage(src, 0, 0);
    greyTints[level] = c;
    return c;
  }

  // ---------------------------------------------------------------- audio
  let audioCtx = null;
  let muted = false;
  function blip(freq, dur, type = 'square', vol = 0.05) {
    if (muted) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const t = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + dur);
    } catch (e) { /* audio is a nicety */ }
  }

  // ---------------------------------------------------------------- state
  const game = {
    mode: 'attract',              // attract | serve | play | paused | levelclear | over
    level: 1,
    score: 0,
    best: Number(localStorage.getItem('prismbreak.best') || 0),
    lives: 3,
    combo: 1,
    bricks: [],
    bumpers: [],
    particles: [],
    trail: [],
    shake: 0,
    flash: 0,
    ambient: [],
    time: 0
  };

  const ball = { x: W / 2, y: PADDLE_Y - 40, vx: 0, vy: 0, spin: 0, angle: 0 };
  const paddle = { x: W / 2, w: 168, vx: 0, targetX: W / 2 };

  // ---------------------------------------------------------------- level gen
  function patternMask(pattern, rows, cols, r, c) {
    const midC = (cols - 1) / 2;
    switch (pattern) {
      case 'solid': return true;
      case 'checker': return (r + c) % 2 === 0;
      case 'pyramid': return Math.abs(c - midC) <= (rows - 1 - r) + 1.5;
      case 'diamond': return Math.abs(c - midC) + Math.abs(r - (rows - 1) / 2) * 1.6 < cols / 2.4;
      case 'columns': return c % 3 !== 1 || r === 0 || r === rows - 1;
      case 'hourglass': return Math.abs(c - midC) >= Math.min(r, rows - 1 - r) * 1.2;
      case 'arrow': return c <= midC ? (Math.abs(r - (rows - 1) / 2) <= c * 0.9) : (Math.abs(r - (rows - 1) / 2) <= (cols - 1 - c) * 0.9 + 1);
      case 'fortress': return r === 0 || r === rows - 1 || c === 0 || c === cols - 1 || (r + c) % 4 === 0;
      default: return true;
    }
  }

  function buildLevel(level) {
    const rows = clamp(3 + Math.floor((level + 1) / 2), 3, 6);
    const pattern = PATTERNS[(level - 1) % PATTERNS.length];
    const hpMax = clamp(1 + Math.floor((level - 1) / 2), 1, 3);
    const bricks = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < COLS; c++) {
        if (!patternMask(pattern, rows, COLS, r, c)) continue;
        const hp = clamp(hpMax - Math.floor(r * hpMax / rows), 1, 3);
        const x = GRID_X + c * (BRICK_W + GAP);
        const y = GRID_Y + r * (BRICK_H + GAP);
        const moving = level >= 5 && r % 2 === 1;
        bricks.push({
          x, y, w: BRICK_W, h: BRICK_H, hp, maxHp: hp, row: r, col: c,
          homeX: x, alive: true, hit: 0,
          drift: moving ? (r % 4 === 1 ? 1 : -1) * (18 + level * 3) : 0,
          phase: rand(0, Math.PI * 2)
        });
      }
    }

    // green bumpers: indestructible bouncers that appear as difficulty ramps
    const bumpers = [];
    const bumperCount = level >= 8 ? 4 : level >= 5 ? 3 : level >= 3 ? 2 : 0;
    const bandTop = GRID_Y + rows * (BRICK_H + GAP) + 26;
    for (let i = 0; i < bumperCount; i++) {
      const w = 58;
      const h = Math.round(w / (556 / 576));
      const x = W * (i + 0.5) / bumperCount - w / 2 + (i % 2 ? 26 : -26);
      const y = Math.min(bandTop + (i % 2) * 58, PADDLE_Y - 120 - h);
      bumpers.push({ x: clamp(x, 30, W - 30 - w), y, w, h, glow: 0 });
    }

    game.bricks = bricks;
    game.bumpers = bumpers;
    paddle.w = clamp(178 - level * 7, 96, 178);
  }

  function levelSpeed(level) {
    return Math.min(392 + (level - 1) * 26, MAX_SPEED - 60);
  }

  function resetBall() {
    ball.x = paddle.x;
    ball.y = PADDLE_Y - BALL_R - 4;
    ball.vx = 0;
    ball.vy = 0;
    ball.spin = 0;
    ball.angle = -Math.PI / 2;
    game.trail.length = 0;
    game.mode = 'serve';
  }

  function launchBall() {
    if (game.mode !== 'serve') return;
    const speed = levelSpeed(game.level);
    const a = -Math.PI / 2 + rand(-0.38, 0.38);
    ball.vx = Math.cos(a) * speed;
    ball.vy = Math.sin(a) * speed;
    game.mode = 'play';
    blip(660, 0.08, 'triangle', 0.045);
  }

  function startGame() {
    game.level = 1;
    game.score = 0;
    game.lives = 3;
    game.combo = 1;
    game.particles.length = 0;
    buildLevel(1);
    resetBall();
    show(null);
  }

  function show(name) {
    Object.entries(screens).forEach(([k, el]) => el.classList.toggle('hidden', k !== name));
  }

  // ---------------------------------------------------------------- physics
  function reflect(nx, ny, restitution) {
    const dot = ball.vx * nx + ball.vy * ny;
    ball.vx -= (1 + restitution) * dot * nx;
    ball.vy -= (1 + restitution) * dot * ny;
  }

  // tangential contact transfers a bit of spin (rolling friction on impact)
  function applySpinFromContact(nx, ny) {
    const tx = -ny, ty = nx;
    const vt = ball.vx * tx + ball.vy * ty;
    ball.spin = clamp(ball.spin * 0.7 - vt * 0.004, -14, 14);
  }

  function circleRectHit(cx, cy, r, rect) {
    const nx = clamp(cx, rect.x, rect.x + rect.w);
    const ny = clamp(cy, rect.y, rect.y + rect.h);
    const dx = cx - nx, dy = cy - ny;
    const d2 = dx * dx + dy * dy;
    if (d2 > r * r) return null;
    let d = Math.sqrt(d2);
    if (d > 0.0001) return { nx: dx / d, ny: dy / d, depth: r - d };
    // centre inside the rect: escape along the shallowest axis
    const left = cx - rect.x, right = rect.x + rect.w - cx;
    const top = cy - rect.y, bottom = rect.y + rect.h - cy;
    const m = Math.min(left, right, top, bottom);
    if (m === left) return { nx: -1, ny: 0, depth: r + left };
    if (m === right) return { nx: 1, ny: 0, depth: r + right };
    if (m === top) return { nx: 0, ny: -1, depth: r + top };
    return { nx: 0, ny: 1, depth: r + bottom };
  }

  function clampSpeed() {
    const sp = Math.hypot(ball.vx, ball.vy);
    const target = clamp(sp, 240, MAX_SPEED);
    if (sp > 0.001 && target !== sp) {
      ball.vx *= target / sp;
      ball.vy *= target / sp;
    }
    // keep the flight path out of the two degenerate cases: a flat skim across
    // the field, and a perfectly vertical ping-pong that can never clear a level
    const s = Math.hypot(ball.vx, ball.vy);
    if (Math.abs(ball.vy) < s * MIN_VY_FRAC) {
      const sign = ball.vy >= 0 ? 1 : -1;
      ball.vy = sign * s * MIN_VY_FRAC;
      const rem = Math.sqrt(Math.max(s * s - ball.vy * ball.vy, 0));
      ball.vx = Math.sign(ball.vx || 1) * rem;
    }
    if (Math.abs(ball.vx) < s * MIN_VX_FRAC) {
      const sign = ball.vx >= 0 ? 1 : -1;
      ball.vx = sign * s * MIN_VX_FRAC;
      const rem = Math.sqrt(Math.max(s * s - ball.vx * ball.vx, 0));
      ball.vy = Math.sign(ball.vy || -1) * rem;
    }
  }

  function damageBrick(b, nx, ny) {
    b.hp -= 1;
    b.hit = 1;
    game.score += 12 * game.combo;
    if (b.hp <= 0) {
      b.alive = false;
      game.score += Math.round(60 * b.maxHp * game.combo);
      game.combo = Math.min(game.combo + 1, 9);
      game.shake = Math.min(game.shake + 5, 14);
      spawnShards(b, nx, ny);
      blip(180 + Math.random() * 90, 0.14, 'sawtooth', 0.05);
    } else {
      game.shake = Math.min(game.shake + 2, 8);
      blip(420, 0.05, 'square', 0.035);
    }
  }

  function spawnShards(b, nx, ny) {
    for (let i = 0; i < 10; i++) {
      const a = rand(0, Math.PI * 2);
      const sp = rand(70, 300);
      game.particles.push({
        x: b.x + b.w / 2, y: b.y + b.h / 2,
        vx: Math.cos(a) * sp - nx * 60,
        vy: Math.sin(a) * sp - ny * 60,
        rot: rand(0, Math.PI * 2), vrot: rand(-8, 8),
        size: rand(8, 22), life: 1, tint: rand(0.7, 1.3)
      });
    }
  }

  function loseLife() {
    game.lives -= 1;
    game.combo = 1;
    game.flash = 1;
    blip(120, 0.35, 'sine', 0.07);
    if (game.lives <= 0) {
      gameOver(false);
    } else {
      resetBall();
    }
  }

  function gameOver(won) {
    game.mode = 'over';
    if (game.score > game.best) {
      game.best = game.score;
      localStorage.setItem('prismbreak.best', String(game.best));
    }
    document.getElementById('over-eyebrow').textContent = won ? 'ALL LEVELS CLEAR' : 'GAME OVER';
    document.getElementById('over-title').textContent = won ? 'PRISM BROKEN' : 'THE STACK HELD';
    document.getElementById('over-score').textContent = game.score.toLocaleString();
    document.getElementById('over-level').textContent = String(game.level);
    document.getElementById('over-best').textContent = game.best.toLocaleString();
    show('over');
  }

  function levelClear() {
    game.mode = 'levelclear';
    const bonus = game.lives * 250 + game.level * 120;
    game.score += bonus;
    if (game.level % 3 === 0) game.lives += 1;
    document.getElementById('level-cleared').textContent = String(game.level);
    document.getElementById('level-name').textContent = LEVEL_NAMES[(game.level - 1) % LEVEL_NAMES.length];
    document.getElementById('level-score').textContent = game.score.toLocaleString();
    document.getElementById('level-bonus').textContent = bonus.toLocaleString();
    document.getElementById('level-lives').textContent = String(game.lives);
    show('level');
    blip(880, 0.18, 'triangle', 0.05);
  }

  function nextLevel() {
    game.level += 1;
    game.combo = 1;
    buildLevel(game.level);
    resetBall();
    show(null);
  }

  // ---------------------------------------------------------------- update
  function updatePaddle(dt) {
    const prev = paddle.x;
    let target = paddle.targetX;
    if (keys.left) target = paddle.x - 620 * dt;
    if (keys.right) target = paddle.x + 620 * dt;
    // smooth follow keeps the paddle feeling like it has mass
    paddle.x += (target - paddle.x) * Math.min(1, dt * 22);
    paddle.x = clamp(paddle.x, paddle.w / 2, W - paddle.w / 2);
    paddle.vx = (paddle.x - prev) / Math.max(dt, 0.0001);
  }

  function paddleRect() {
    return { x: paddle.x - paddle.w / 2, y: PADDLE_Y, w: paddle.w, h: PADDLE_H };
  }

  function stepBall(dt) {
    // Magnus force from spin curves the flight path
    const sp = Math.hypot(ball.vx, ball.vy);
    if (sp > 1) {
      const ax = -ball.vy / sp * ball.spin * MAGNUS * sp * sp;
      const ay = ball.vx / sp * ball.spin * MAGNUS * sp * sp;
      ball.vx += ax * dt;
      ball.vy += ay * dt;
    }
    ball.spin *= Math.exp(-SPIN_DECAY * dt);

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // walls
    if (ball.x - BALL_R < 0) { ball.x = BALL_R; reflect(-1, 0, 1); applySpinFromContact(-1, 0); blip(520, 0.04, 'square', 0.03); }
    if (ball.x + BALL_R > W) { ball.x = W - BALL_R; reflect(1, 0, 1); applySpinFromContact(1, 0); blip(520, 0.04, 'square', 0.03); }
    if (ball.y - BALL_R < FIELD_TOP) { ball.y = FIELD_TOP + BALL_R; reflect(0, -1, 1); applySpinFromContact(0, -1); blip(560, 0.04, 'square', 0.03); }

    // bricks — resolve the deepest overlap first
    let best = null;
    for (const b of game.bricks) {
      if (!b.alive) continue;
      const hit = circleRectHit(ball.x, ball.y, BALL_R, b);
      if (hit && (!best || hit.depth > best.hit.depth)) best = { b, hit };
    }
    if (best) {
      const { b, hit } = best;
      ball.x += hit.nx * hit.depth;
      ball.y += hit.ny * hit.depth;
      reflect(hit.nx, hit.ny, 1);
      applySpinFromContact(hit.nx, hit.ny);
      damageBrick(b, hit.nx, hit.ny);
    }

    // bumpers — springy, indestructible
    for (const bp of game.bumpers) {
      const hit = circleRectHit(ball.x, ball.y, BALL_R, bp);
      if (!hit) continue;
      ball.x += hit.nx * hit.depth;
      ball.y += hit.ny * hit.depth;
      reflect(hit.nx, hit.ny, 1.03);
      applySpinFromContact(hit.nx, hit.ny);
      bp.glow = 1;
      game.shake = Math.min(game.shake + 3, 10);
      blip(760, 0.07, 'triangle', 0.04);
    }

    // paddle
    const pr = paddleRect();
    const hit = circleRectHit(ball.x, ball.y, BALL_R, pr);
    if (hit && ball.vy > 0) {
      ball.x += hit.nx * hit.depth;
      ball.y += hit.ny * hit.depth;
      const speed = Math.min(Math.hypot(ball.vx, ball.vy) * 1.004, MAX_SPEED);
      const offset = clamp((ball.x - paddle.x) / (paddle.w / 2), -1, 1);
      const angle = -Math.PI / 2 + offset * 1.08;      // curved paddle face
      ball.vx = Math.cos(angle) * speed + paddle.vx * 0.16;
      ball.vy = -Math.abs(Math.sin(angle) * speed);
      ball.spin = clamp(ball.spin - paddle.vx * 0.016 - offset * 3, -16, 16);
      game.combo = 1;
      blip(300 + Math.abs(offset) * 260, 0.06, 'triangle', 0.045);
    }

    clampSpeed();

    if (ball.y - BALL_R > H) loseLife();
  }

  function update(dt) {
    game.time += dt;

    // ambient prisms behind menus
    if (game.ambient.length === 0) {
      for (let i = 0; i < 16; i++) {
        game.ambient.push({
          x: rand(0, W), y: rand(0, H), size: rand(40, 150),
          rot: rand(-0.5, 0.5), vrot: rand(-0.25, 0.25),
          vy: rand(-26, -8), green: Math.random() < 0.4, alpha: rand(0.05, 0.2)
        });
      }
    }
    for (const a of game.ambient) {
      a.y += a.vy * dt;
      a.rot += a.vrot * dt;
      if (a.y < -a.size) { a.y = H + a.size; a.x = rand(0, W); }
    }

    for (const p of game.particles) {
      p.vy += 900 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      p.life -= dt * 1.1;
    }
    game.particles = game.particles.filter(p => p.life > 0 && p.y < H + 60);

    for (const b of game.bricks) {
      b.hit = Math.max(0, b.hit - dt * 4);
      if (b.drift) b.x = b.homeX + Math.sin(game.time * 0.7 + b.phase) * b.drift;
    }
    for (const bp of game.bumpers) bp.glow = Math.max(0, bp.glow - dt * 3);

    game.shake = Math.max(0, game.shake - dt * 26);
    game.flash = Math.max(0, game.flash - dt * 3.4);

    if (game.mode === 'attract' || game.mode === 'levelclear' || game.mode === 'over' || game.mode === 'paused') return;

    updatePaddle(dt);

    if (game.mode === 'serve') {
      ball.x = paddle.x;
      ball.y = PADDLE_Y - BALL_R - 4;
      ball.angle = -Math.PI / 2;
      return;
    }

    // substep so a fast ball can never tunnel through a brick
    const speed = Math.hypot(ball.vx, ball.vy);
    const steps = clamp(Math.ceil(speed * dt / (BALL_R * 0.5)), 1, 8);
    const sub = dt / steps;
    for (let i = 0; i < steps && game.mode === 'play'; i++) stepBall(sub);

    if (game.mode === 'play') {
      ball.angle = Math.atan2(ball.vy, ball.vx);
      game.trail.unshift({ x: ball.x, y: ball.y, a: ball.angle });
      if (game.trail.length > 12) game.trail.pop();
      if (!game.bricks.some(b => b.alive)) levelClear();
    }
  }

  // ---------------------------------------------------------------- render
  function drawPrism(img, x, y, w, h, alpha = 1, rot = 0) {
    ctx.save();
    ctx.globalAlpha = alpha;
    if (rot) {
      ctx.translate(x + w / 2, y + h / 2);
      ctx.rotate(rot);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
    } else {
      ctx.drawImage(img, x, y, w, h);
    }
    ctx.restore();
  }

  function drawBackground() {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    // ambient drifting prisms — pushed right back during play so the field stays readable
    const ambientMul = game.mode === 'attract' ? 1 : 0.28;
    for (const a of game.ambient) {
      const img = a.green ? IMG.green : IMG.grey;
      const h = a.size;
      const w = h * (a.green ? 556 / 576 : BRICK_ASPECT);
      drawPrism(img, a.x - w / 2, a.y - h / 2, w, h, a.alpha * ambientMul, a.rot);
    }

    // field grid
    ctx.save();
    ctx.strokeStyle = 'rgba(61, 220, 110, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 48) {
      ctx.beginPath(); ctx.moveTo(x + 0.5, FIELD_TOP); ctx.lineTo(x + 0.5, H); ctx.stroke();
    }
    for (let y = FIELD_TOP; y <= H; y += 48) {
      ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke();
    }
    ctx.restore();
  }

  function drawBricks() {
    for (const b of game.bricks) {
      if (!b.alive) continue;
      const shade = b.hp === 3 ? 1.25 : b.hp === 2 ? 0.95 : 0.62;
      const img = tintedGrey(shade);
      ctx.save();
      if (b.hit > 0) {
        ctx.shadowColor = 'rgba(255,255,255,0.9)';
        ctx.shadowBlur = 22 * b.hit;
      }
      ctx.drawImage(img, b.x, b.y, b.w, b.h);
      ctx.restore();
      if (b.hp > 1) {
        // armour pips: one per remaining hit
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        for (let i = 0; i < b.hp - 1; i++) {
          ctx.beginPath();
          ctx.arc(b.x + b.w / 2 + (i - (b.hp - 2) / 2) * 8, b.y + b.h - 11, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
  }

  function drawBumpers() {
    for (const bp of game.bumpers) {
      ctx.save();
      ctx.shadowColor = 'rgba(61, 220, 110, ' + (0.5 + bp.glow * 0.5) + ')';
      ctx.shadowBlur = 18 + bp.glow * 30;
      ctx.drawImage(IMG.green, bp.x, bp.y, bp.w, bp.h);
      ctx.restore();
    }
  }

  function drawPaddle() {
    const pr = paddleRect();
    const n = Math.max(3, Math.round(pr.w / 46));
    const pw = pr.w / n;
    const ph = PADDLE_H * 1.7;
    const py = pr.y + (PADDLE_H - ph) / 2 + 2;
    ctx.save();
    ctx.shadowColor = 'rgba(61, 220, 110, 0.55)';
    ctx.shadowBlur = 22;
    for (let i = 0; i < n; i++) {
      ctx.drawImage(IMG.green, pr.x + i * pw, py, pw + 0.6, ph);
    }
    ctx.restore();
    // contact highlight along the paddle face
    const grad = ctx.createLinearGradient(pr.x, 0, pr.x + pr.w, 0);
    grad.addColorStop(0, 'rgba(61,220,110,0)');
    grad.addColorStop(0.5, 'rgba(180,255,205,0.75)');
    grad.addColorStop(1, 'rgba(61,220,110,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(pr.x, py - 2, pr.w, 2);
  }

  function drawBall() {
    const h = BALL_R * 2.55;
    const w = h * (770 / 882);
    // trail ghosts
    for (let i = game.trail.length - 1; i >= 1; i--) {
      const t = game.trail[i];
      const a = 0.16 * (1 - i / game.trail.length);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(t.x, t.y);
      ctx.rotate(t.a);
      ctx.drawImage(IMG.ball, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(ball.x, ball.y);
    ctx.rotate(ball.angle);          // the ">" always points where the ball is heading
    ctx.shadowColor = 'rgba(255,255,255,0.65)';
    ctx.shadowBlur = 20;
    ctx.drawImage(IMG.ball, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  function drawParticles() {
    for (const p of game.particles) {
      const img = tintedGrey(clamp(p.tint, 0.5, 1.4));
      ctx.save();
      ctx.globalAlpha = clamp(p.life, 0, 1) * 0.9;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.drawImage(img, -p.size / 2, -p.size / 2, p.size * BRICK_ASPECT, p.size);
      ctx.restore();
    }
  }

  function drawHud() {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    ctx.fillRect(0, 0, W, HUD_H);
    ctx.strokeStyle = 'rgba(61,220,110,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, HUD_H + 0.5); ctx.lineTo(W, HUD_H + 0.5); ctx.stroke();

    ctx.font = '700 11px Inter, Helvetica, Arial, sans-serif';
    ctx.fillStyle = '#6b7d72';
    ctx.textBaseline = 'middle';
    ctx.fillText('S C O R E', 24, 18);
    ctx.font = '800 22px Inter, Helvetica, Arial, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(game.score.toLocaleString(), 24, 35);

    ctx.textAlign = 'center';
    ctx.font = '700 11px Inter, Helvetica, Arial, sans-serif';
    ctx.fillStyle = '#6b7d72';
    ctx.fillText('L E V E L  ' + game.level, W / 2, 17);
    ctx.font = '800 17px Inter, Helvetica, Arial, sans-serif';
    ctx.fillStyle = '#3ddc6e';
    ctx.fillText(LEVEL_NAMES[(game.level - 1) % LEVEL_NAMES.length], W / 2, 35);

    if (game.combo > 1) {
      ctx.textAlign = 'left';
      ctx.font = '800 15px Inter, Helvetica, Arial, sans-serif';
      ctx.fillStyle = 'rgba(180,255,205,0.9)';
      ctx.fillText('×' + game.combo, 150, 35);
    }

    // lives as Devin marks
    ctx.textAlign = 'right';
    ctx.font = '700 11px Inter, Helvetica, Arial, sans-serif';
    ctx.fillStyle = '#6b7d72';
    ctx.fillText('L I V E S', W - 24, 16);
    const lh = 18, lw = lh * (770 / 882);
    for (let i = 0; i < game.lives; i++) {
      ctx.drawImage(IMG.ball, W - 24 - (i + 1) * (lw + 7), 26, lw, lh);
    }
    ctx.restore();
  }

  function drawServeHint() {
    if (game.mode !== 'serve') return;
    ctx.save();
    ctx.globalAlpha = 0.55 + Math.sin(game.time * 5) * 0.25;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.font = '700 13px Inter, Helvetica, Arial, sans-serif';
    ctx.fillText('PRESS SPACE OR CLICK TO LAUNCH', W / 2, PADDLE_Y - 70);
    ctx.restore();
  }

  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (game.shake > 0.1) {
      ctx.setTransform(1, 0, 0, 1, rand(-game.shake, game.shake) * 0.6, rand(-game.shake, game.shake) * 0.6);
    }
    drawBackground();

    const playing = game.mode !== 'attract';
    if (playing) {
      drawBricks();
      drawBumpers();
      drawParticles();
      drawPaddle();
      if (game.mode !== 'over') drawBall();
      drawHud();
      drawServeHint();
    }

    if (game.flash > 0) {
      ctx.save();
      ctx.globalAlpha = game.flash * 0.22;
      ctx.fillStyle = '#ff3b3b';
      ctx.fillRect(0, FIELD_TOP, W, H - FIELD_TOP);
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  // ---------------------------------------------------------------- input
  const keys = { left: false, right: false };

  window.addEventListener('keydown', e => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') { keys.left = true; e.preventDefault(); }
    if (e.code === 'ArrowRight' || e.code === 'KeyD') { keys.right = true; e.preventDefault(); }
    if (e.code === 'Space') {
      e.preventDefault();
      if (game.mode === 'attract') startGame();
      else if (game.mode === 'levelclear') nextLevel();
      else if (game.mode === 'over') startGame();
      else launchBall();
    }
    if (e.code === 'KeyP') {
      if (game.mode === 'play' || game.mode === 'serve') { game.resume = game.mode; game.mode = 'paused'; show('pause'); }
      else if (game.mode === 'paused') { game.mode = game.resume || 'serve'; show(null); }
    }
    if (e.code === 'KeyM') muted = !muted;
  });

  window.addEventListener('keyup', e => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.left = false;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = false;
  });

  function pointerX(clientX) {
    const r = stage.getBoundingClientRect();
    return (clientX - r.left) / r.width * W;
  }

  window.addEventListener('mousemove', e => { paddle.targetX = pointerX(e.clientX); });
  window.addEventListener('touchmove', e => {
    if (e.touches[0]) { paddle.targetX = pointerX(e.touches[0].clientX); e.preventDefault(); }
  }, { passive: false });
  canvas.addEventListener('mousedown', () => launchBall());
  canvas.addEventListener('touchstart', e => { if (e.touches[0]) paddle.targetX = pointerX(e.touches[0].clientX); launchBall(); });

  document.getElementById('btn-start').addEventListener('click', startGame);
  document.getElementById('btn-next').addEventListener('click', nextLevel);
  document.getElementById('btn-again').addEventListener('click', startGame);

  // ---------------------------------------------------------------- loop
  let last = 0;
  function frame(ts) {
    const t = ts / 1000;
    let dt = last ? t - last : 1 / 60;
    last = t;
    dt = Math.min(dt, 1 / 30);          // keep physics stable after a tab stall
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  window.PRISM = { game, ball, paddle, startGame, nextLevel };

  loadAssets().then(() => {
    show('start');
    requestAnimationFrame(frame);
  }).catch(err => {
    document.body.innerHTML = '<p style="color:#f66;font:14px monospace;padding:24px">' + err.message + '</p>';
  });
})();
