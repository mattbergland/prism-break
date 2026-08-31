/* PRISM BREAK — Modal × Cognition
   Brick breaker built from Modal prism sprites and the Devin mark. */

(() => {
  'use strict';

  // ---------------------------------------------------------------- constants
  const W = 960;
  const H = 660;
  const HUD_H = 52;
  const FIELD_TOP = HUD_H;

  const PRISM_ASPECT = 594 / 631;        // grey prism natural w/h

  // play pose: prisms lie flat, so bricks are wide bars
  const BRICK_W = 76;
  const BRICK_H = 34;
  const GAP = 6;
  const COLS = 11;
  const GRID_W = COLS * BRICK_W + (COLS - 1) * GAP;
  const GRID_X = (W - GRID_W) / 2;
  const GRID_Y = FIELD_TOP + 44;

  // logo pose: prisms stand upright, exactly as the Modal mark is drawn
  const STAND_H = 58;
  const STAND_W = STAND_H * PRISM_ASPECT;

  const BALL_R = 14;
  const PADDLE_H = 26;
  const PADDLE_Y = H - 58;

  const MAX_SPEED = 700;
  const SPIN_DECAY = 1.1;
  const MAGNUS = 0.00042;
  const MIN_VY_FRAC = 0.34;
  const MIN_VX_FRAC = 0.15;

  // intro timeline (seconds)
  const FLY_DUR = 0.62;
  const FLY_STAGGER = 0.34;
  const HOLD_END = 1.62;
  const UNFOLD_DUR = 0.72;
  const UNFOLD_STAGGER = 0.42;
  const INTRO_END = HOLD_END + UNFOLD_DUR + UNFOLD_STAGGER + 0.12;

  const LEVEL_NAMES = [
    'COLD START', 'WARM POOL', 'FAN OUT', 'AUTOSCALE',
    'GPU BURST', 'CHECKPOINT', 'SHARDED', 'HOT PATH',
    'PIPELINE', 'DISTRIBUTED', 'TAIL LATENCY', 'PRISM CORE'
  ];

  const PATTERNS = ['solid', 'checker', 'pyramid', 'diamond', 'columns', 'hourglass', 'arrow', 'fortress'];

  const POWERS = {
    wide:   { label: 'WIDE',  color: '#3ddc6e', dur: 16 },
    multi:  { label: 'MULTI', color: '#ffffff', dur: 0 },
    slow:   { label: 'SLOW',  color: '#5ac8fa', dur: 11 },
    grip:   { label: 'GRIP',  color: '#b06bff', dur: 13 },
    life:   { label: '+LIFE', color: '#ff5f8f', dur: 0 }
  };
  const POWER_KEYS = Object.keys(POWERS);
  const SLOW_FACTOR = 0.7;

  // ---------------------------------------------------------------- utilities
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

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
    ball: 'assets/devin_ball.png',
    icon: 'assets/cognition_icon.svg'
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
    mode: 'attract',              // attract | intro | serve | play | paused | levelclear | over
    level: 1,
    score: 0,
    best: Number(localStorage.getItem('prismbreak.best') || 0),
    lives: 3,
    combo: 1,
    bricks: [],
    bumpers: [],
    particles: [],
    powerups: [],
    effects: { wide: 0, slow: 0, grip: 0 },
    pickup: null,                 // { label, color, life }
    shake: 0,
    flash: 0,
    ambient: [],
    intro: 0,
    time: 0
  };

  const balls = [];
  const paddle = { x: W / 2, w: 168, baseW: 168, vx: 0, targetX: W / 2 };

  function newBall(x, y) {
    return { x, y, vx: 0, vy: 0, spin: 0, angle: -Math.PI / 2, trail: [], stuck: false, stuckOff: 0 };
  }

  function paddleW() {
    return paddle.baseW * (game.effects.wide > 0 ? 1.42 : 1);
  }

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

  // The Modal mark is two prisms leaning into each other — a pair of chevrons.
  // Every brick gets a slot along one of the four strokes, alternating the
  // mirrored prism face so the assembled shape reads as the logo.
  function assignLogoSlots(bricks) {
    const cx = W / 2;
    const cy = FIELD_TOP + 232;
    const top = cy - 104;
    const bottom = cy + 104;
    const xs = [cx - 262, cx - 131, cx, cx + 131, cx + 262];
    const strokes = [];
    for (let i = 0; i < 4; i++) {
      strokes.push({
        x0: xs[i], y0: i % 2 === 0 ? bottom : top,
        x1: xs[i + 1], y1: i % 2 === 0 ? top : bottom,
        mirror: i % 2 === 1,
        n: 0
      });
    }
    bricks.forEach((b, i) => strokes[i % 4].n++);
    const seen = [0, 0, 0, 0];
    bricks.forEach((b, i) => {
      const s = strokes[i % 4];
      const k = (seen[i % 4]++ + 0.5) / s.n;
      b.logoX = lerp(s.x0, s.x1, k);
      b.logoY = lerp(s.y0, s.y1, k);
      b.mirror = s.mirror;
      // fly-in start: scattered off the field, tumbling
      const edge = Math.floor(rand(0, 4));
      b.flyX = edge === 0 ? -120 : edge === 1 ? W + 120 : rand(-80, W + 80);
      b.flyY = edge === 2 ? -140 : edge === 3 ? H + 160 : rand(FIELD_TOP - 120, H + 120);
      b.flyRot = rand(-Math.PI, Math.PI);
      b.flyDelay = (i / Math.max(bricks.length - 1, 1)) * FLY_STAGGER;
      b.unfoldDelay = (b.row / 6) * UNFOLD_STAGGER * 0.55 +
                      (b.col / COLS) * UNFOLD_STAGGER * 0.45;
    });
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
    assignLogoSlots(bricks);

    // green bumpers: indestructible bouncers that appear as difficulty ramps
    const bumpers = [];
    const bumperCount = level >= 8 ? 4 : level >= 5 ? 3 : level >= 3 ? 2 : 0;
    const bandTop = GRID_Y + rows * (BRICK_H + GAP) + 40;
    for (let i = 0; i < bumperCount; i++) {
      const w = 58;
      const h = Math.round(w / (556 / 576));
      const x = W * (i + 0.5) / bumperCount - w / 2 + (i % 2 ? 26 : -26);
      const y = Math.min(bandTop + (i % 2) * 58, PADDLE_Y - 120 - h);
      bumpers.push({ x: clamp(x, 30, W - 30 - w), y, w, h, glow: 0 });
    }

    game.bricks = bricks;
    game.bumpers = bumpers;
    game.powerups.length = 0;
    game.effects.wide = game.effects.slow = game.effects.grip = 0;
    paddle.baseW = clamp(178 - level * 7, 96, 178);
    paddle.w = paddle.baseW;
    game.intro = 0;
    game.mode = 'intro';
  }

  function levelSpeed(level) {
    return Math.min(392 + (level - 1) * 26, MAX_SPEED - 60);
  }

  function resetBall() {
    balls.length = 0;
    balls.push(newBall(paddle.x, PADDLE_Y - BALL_R - 4));
    game.mode = 'serve';
  }

  function launchBall() {
    if (game.mode === 'intro') { game.intro = INTRO_END; return; }
    if (game.mode === 'serve') {
      const speed = levelSpeed(game.level) * (game.effects.slow > 0 ? SLOW_FACTOR : 1);
      const a = -Math.PI / 2 + rand(-0.38, 0.38);
      balls[0].vx = Math.cos(a) * speed;
      balls[0].vy = Math.sin(a) * speed;
      game.mode = 'play';
      blip(660, 0.08, 'triangle', 0.045);
      return;
    }
    if (game.mode === 'play') {
      for (const b of balls) if (b.stuck) releaseStuck(b);
    }
  }

  // send a ball held by the GRIP power-up back up the field
  function releaseStuck(b) {
    b.stuck = false;
    const speed = levelSpeed(game.level) * (game.effects.slow > 0 ? SLOW_FACTOR : 1);
    const a = -Math.PI / 2 + clamp(b.stuckOff, -1, 1) * 1.0;
    b.vx = Math.cos(a) * speed;
    b.vy = Math.sin(a) * speed;
    blip(700, 0.07, 'triangle', 0.04);
  }

  function startGame() {
    game.level = 1;
    game.score = 0;
    game.lives = 3;
    game.combo = 1;
    game.particles.length = 0;
    game.pickup = null;
    buildLevel(1);
    resetBall();
    game.mode = 'intro';
    show(null);
  }

  function show(name) {
    Object.entries(screens).forEach(([k, el]) => el.classList.toggle('hidden', k !== name));
  }

  // ---------------------------------------------------------------- physics
  function reflect(b, nx, ny, restitution) {
    const dot = b.vx * nx + b.vy * ny;
    b.vx -= (1 + restitution) * dot * nx;
    b.vy -= (1 + restitution) * dot * ny;
  }

  // tangential contact transfers a bit of spin (rolling friction on impact)
  function applySpinFromContact(b, nx, ny) {
    const tx = -ny, ty = nx;
    const vt = b.vx * tx + b.vy * ty;
    b.spin = clamp(b.spin * 0.7 - vt * 0.004, -14, 14);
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

  function clampSpeed(b) {
    const floor = 240 * (game.effects.slow > 0 ? SLOW_FACTOR : 1);
    const ceil = MAX_SPEED * (game.effects.slow > 0 ? SLOW_FACTOR : 1);
    const sp = Math.hypot(b.vx, b.vy);
    const target = clamp(sp, floor, ceil);
    if (sp > 0.001 && target !== sp) {
      b.vx *= target / sp;
      b.vy *= target / sp;
    }
    // keep the flight path out of the two degenerate cases: a flat skim across
    // the field, and a perfectly vertical ping-pong that can never clear a level
    const s = Math.hypot(b.vx, b.vy);
    if (Math.abs(b.vy) < s * MIN_VY_FRAC) {
      const sign = b.vy >= 0 ? 1 : -1;
      b.vy = sign * s * MIN_VY_FRAC;
      const rem = Math.sqrt(Math.max(s * s - b.vy * b.vy, 0));
      b.vx = Math.sign(b.vx || 1) * rem;
    }
    if (Math.abs(b.vx) < s * MIN_VX_FRAC) {
      const sign = b.vx >= 0 ? 1 : -1;
      b.vx = sign * s * MIN_VX_FRAC;
      const rem = Math.sqrt(Math.max(s * s - b.vx * b.vx, 0));
      b.vy = Math.sign(b.vy || -1) * rem;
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
      maybeDropPower(b);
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

  // ---------------------------------------------------------------- power-ups
  function maybeDropPower(brick) {
    if (game.powerups.length >= 3) return;
    if (Math.random() > 0.17) return;
    let key = POWER_KEYS[Math.floor(Math.random() * POWER_KEYS.length)];
    if (key === 'life' && Math.random() < 0.6) key = 'wide';        // keep lives rare
    game.powerups.push({
      key, x: brick.x + brick.w / 2, y: brick.y + brick.h / 2,
      vy: 132, vx: rand(-24, 24), spin: rand(-1.6, 1.6), rot: 0, life: 1
    });
  }

  function collectPower(pu) {
    const spec = POWERS[pu.key];
    game.pickup = { label: spec.label, color: spec.color, life: 1 };
    game.score += 150;
    blip(880, 0.12, 'triangle', 0.05);
    blip(1180, 0.16, 'triangle', 0.04);

    if (pu.key === 'life') {
      game.lives += 1;
      return;
    }
    if (pu.key === 'multi') {
      const src = balls[0];
      if (!src || balls.length >= 5) return;
      const speed = Math.max(Math.hypot(src.vx, src.vy), levelSpeed(game.level) * 0.9);
      for (const off of [-0.5, 0.5]) {
        const a = Math.atan2(src.vy, src.vx) + off;
        const nb = newBall(src.x, src.y);
        nb.vx = Math.cos(a) * speed;
        nb.vy = Math.sin(a) * speed;
        balls.push(nb);
      }
      return;
    }
    if (pu.key === 'slow' && game.effects.slow <= 0) {
      for (const b of balls) { b.vx *= SLOW_FACTOR; b.vy *= SLOW_FACTOR; }
    }
    game.effects[pu.key] = spec.dur;
  }

  function updatePowerups(dt) {
    const pr = paddleRect();
    for (const pu of game.powerups) {
      pu.vy = Math.min(pu.vy + 40 * dt, 300);
      pu.x += pu.vx * dt;
      pu.y += pu.vy * dt;
      pu.rot += pu.spin * dt;
      if (pu.x < 20 || pu.x > W - 20) pu.vx *= -1;
      const r = 19;
      if (pu.y + r > pr.y && pu.y - r < pr.y + pr.h &&
          pu.x + r > pr.x && pu.x - r < pr.x + pr.w) {
        collectPower(pu);
        pu.life = 0;
      } else if (pu.y - r > H) {
        pu.life = 0;
      }
    }
    game.powerups = game.powerups.filter(p => p.life > 0);

    for (const key of ['wide', 'slow', 'grip']) {
      if (game.effects[key] <= 0) continue;
      game.effects[key] -= dt;
      if (game.effects[key] <= 0) {
        game.effects[key] = 0;
        if (key === 'slow') for (const b of balls) { b.vx /= SLOW_FACTOR; b.vy /= SLOW_FACTOR; }
        if (key === 'grip') for (const b of balls) if (b.stuck) releaseStuck(b);
      }
    }
    if (game.pickup) {
      game.pickup.life -= dt * 0.55;
      if (game.pickup.life <= 0) game.pickup = null;
    }
  }

  // ---------------------------------------------------------------- flow
  function loseLife() {
    game.lives -= 1;
    game.combo = 1;
    game.flash = 1;
    game.effects.wide = game.effects.slow = game.effects.grip = 0;
    game.powerups.length = 0;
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
    game.mode = 'intro';
    show(null);
  }

  // ---------------------------------------------------------------- update
  function updatePaddle(dt) {
    const prev = paddle.x;
    let target = paddle.targetX;
    if (keys.left) target = paddle.x - 620 * dt;
    if (keys.right) target = paddle.x + 620 * dt;
    // smooth follow keeps the paddle feeling like it has mass
    paddle.w += (paddleW() - paddle.w) * Math.min(1, dt * 9);
    paddle.x += (target - paddle.x) * Math.min(1, dt * 22);
    paddle.x = clamp(paddle.x, paddle.w / 2, W - paddle.w / 2);
    paddle.vx = (paddle.x - prev) / Math.max(dt, 0.0001);
  }

  function paddleRect() {
    return { x: paddle.x - paddle.w / 2, y: PADDLE_Y, w: paddle.w, h: PADDLE_H };
  }

  function stepBall(b, dt) {
    // Magnus force from spin curves the flight path
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > 1) {
      const ax = -b.vy / sp * b.spin * MAGNUS * sp * sp;
      const ay = b.vx / sp * b.spin * MAGNUS * sp * sp;
      b.vx += ax * dt;
      b.vy += ay * dt;
    }
    b.spin *= Math.exp(-SPIN_DECAY * dt);

    b.x += b.vx * dt;
    b.y += b.vy * dt;

    // walls
    if (b.x - BALL_R < 0) { b.x = BALL_R; reflect(b, -1, 0, 1); applySpinFromContact(b, -1, 0); blip(520, 0.04, 'square', 0.03); }
    if (b.x + BALL_R > W) { b.x = W - BALL_R; reflect(b, 1, 0, 1); applySpinFromContact(b, 1, 0); blip(520, 0.04, 'square', 0.03); }
    if (b.y - BALL_R < FIELD_TOP) { b.y = FIELD_TOP + BALL_R; reflect(b, 0, -1, 1); applySpinFromContact(b, 0, -1); blip(560, 0.04, 'square', 0.03); }

    // bricks — resolve the deepest overlap first
    let best = null;
    for (const br of game.bricks) {
      if (!br.alive) continue;
      const hit = circleRectHit(b.x, b.y, BALL_R, br);
      if (hit && (!best || hit.depth > best.hit.depth)) best = { br, hit };
    }
    if (best) {
      const { br, hit } = best;
      b.x += hit.nx * hit.depth;
      b.y += hit.ny * hit.depth;
      reflect(b, hit.nx, hit.ny, 1);
      applySpinFromContact(b, hit.nx, hit.ny);
      damageBrick(br, hit.nx, hit.ny);
    }

    // bumpers — springy, indestructible
    for (const bp of game.bumpers) {
      const hit = circleRectHit(b.x, b.y, BALL_R, bp);
      if (!hit) continue;
      b.x += hit.nx * hit.depth;
      b.y += hit.ny * hit.depth;
      reflect(b, hit.nx, hit.ny, 1.03);
      applySpinFromContact(b, hit.nx, hit.ny);
      bp.glow = 1;
      game.shake = Math.min(game.shake + 3, 10);
      blip(760, 0.07, 'triangle', 0.04);
    }

    // paddle
    const pr = paddleRect();
    const hit = circleRectHit(b.x, b.y, BALL_R, pr);
    if (hit && b.vy > 0) {
      b.x += hit.nx * hit.depth;
      b.y += hit.ny * hit.depth;
      const offset = clamp((b.x - paddle.x) / (paddle.w / 2), -1, 1);
      game.combo = 1;
      if (game.effects.grip > 0) {
        b.stuck = true;
        b.stuckOff = offset;
        b.vx = 0; b.vy = 0; b.spin = 0;
        b.y = PADDLE_Y - BALL_R - 2;
        blip(240, 0.09, 'sine', 0.05);
        return;
      }
      const speed = Math.min(Math.hypot(b.vx, b.vy) * 1.004, MAX_SPEED);
      const angle = -Math.PI / 2 + offset * 1.08;      // curved paddle face
      b.vx = Math.cos(angle) * speed + paddle.vx * 0.16;
      b.vy = -Math.abs(Math.sin(angle) * speed);
      b.spin = clamp(b.spin - paddle.vx * 0.016 - offset * 3, -16, 16);
      blip(300 + Math.abs(offset) * 260, 0.06, 'triangle', 0.045);
    }

    clampSpeed(b);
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
      if (b.drift && game.mode !== 'intro') b.x = b.homeX + Math.sin(game.time * 0.7 + b.phase) * b.drift;
    }
    for (const bp of game.bumpers) bp.glow = Math.max(0, bp.glow - dt * 3);

    game.shake = Math.max(0, game.shake - dt * 26);
    game.flash = Math.max(0, game.flash - dt * 3.4);

    if (game.mode === 'attract' || game.mode === 'levelclear' || game.mode === 'over' || game.mode === 'paused') return;

    if (game.mode === 'intro') {
      game.intro += dt;
      paddle.targetX = W / 2;
      paddle.x = W / 2;
      if (game.intro >= INTRO_END) {
        game.intro = INTRO_END;
        resetBall();
      }
      return;
    }

    updatePaddle(dt);
    updatePowerups(dt);

    if (game.mode === 'serve') {
      const b = balls[0];
      b.x = paddle.x;
      b.y = PADDLE_Y - BALL_R - 4;
      b.angle = -Math.PI / 2;
      return;
    }

    for (const b of balls) {
      if (b.stuck) {
        b.x = clamp(paddle.x + b.stuckOff * paddle.w / 2, BALL_R, W - BALL_R);
        b.y = PADDLE_Y - BALL_R - 2;
        continue;
      }
      // substep so a fast ball can never tunnel through a brick
      const speed = Math.hypot(b.vx, b.vy);
      const steps = clamp(Math.ceil(speed * dt / (BALL_R * 0.5)), 1, 8);
      const sub = dt / steps;
      for (let i = 0; i < steps; i++) stepBall(b, sub);

      b.angle = Math.atan2(b.vy, b.vx);
      b.trail.unshift({ x: b.x, y: b.y, a: b.angle });
      if (b.trail.length > 12) b.trail.pop();
    }

    for (let i = balls.length - 1; i >= 0; i--) {
      if (balls[i].y - BALL_R > H) balls.splice(i, 1);
    }
    if (balls.length === 0) { loseLife(); return; }

    if (!game.bricks.some(b => b.alive)) levelClear();
  }

  // ---------------------------------------------------------------- render
  // One helper draws a prism in any pose: `rot` 0 stands it up like the Modal
  // mark, PI/2 lays it flat as a brick, and `mirror` flips to the other half.
  function drawSprite(img, cx, cy, dw, dh, rot, mirror, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    ctx.translate(cx, cy);
    if (rot) ctx.rotate(rot);
    if (mirror) ctx.scale(-1, 1);
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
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
      const w = h * (a.green ? 556 / 576 : PRISM_ASPECT);
      drawSprite(img, a.x, a.y, w, h, a.rot, false, a.alpha * ambientMul);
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

  // progress of a single brick through the intro, as a pose to draw
  function introPose(b) {
    const t = game.intro;
    const flyT = clamp((t - b.flyDelay) / FLY_DUR, 0, 1);
    const unfoldStart = HOLD_END + b.unfoldDelay;
    const unfoldT = clamp((t - unfoldStart) / UNFOLD_DUR, 0, 1);

    const gx = b.x + b.w / 2, gy = b.y + b.h / 2;
    if (unfoldT > 0) {
      const u = easeInOut(unfoldT);
      return {
        cx: lerp(b.logoX, gx, u),
        cy: lerp(b.logoY, gy, u),
        dw: lerp(STAND_W, BRICK_H, u),
        dh: lerp(STAND_H, BRICK_W, u),
        rot: lerp(0, Math.PI / 2, u),
        alpha: 1
      };
    }
    const f = easeOut(flyT);
    return {
      cx: lerp(b.flyX, b.logoX, f),
      cy: lerp(b.flyY, b.logoY, f),
      dw: STAND_W,
      dh: STAND_H,
      rot: lerp(b.flyRot, 0, f),
      alpha: 0.15 + 0.85 * f
    };
  }

  function drawBricks() {
    const intro = game.mode === 'intro';
    for (const b of game.bricks) {
      if (!b.alive) continue;
      const shade = b.hp === 3 ? 1.25 : b.hp === 2 ? 0.95 : 0.62;
      const img = intro ? IMG.green : tintedGrey(shade);
      ctx.save();
      if (intro) {
        ctx.shadowColor = 'rgba(61,220,110,0.5)';
        ctx.shadowBlur = 16;
      } else if (b.hit > 0) {
        ctx.shadowColor = 'rgba(255,255,255,0.9)';
        ctx.shadowBlur = 22 * b.hit;
      }
      if (intro) {
        const p = introPose(b);
        drawSprite(img, p.cx, p.cy, p.dw, p.dh, p.rot, b.mirror, p.alpha);
      } else {
        drawSprite(img, b.x + b.w / 2, b.y + b.h / 2, BRICK_H, BRICK_W, Math.PI / 2, b.mirror, 1);
      }
      ctx.restore();
      if (!intro && b.hp > 1) {
        // armour pips: one per remaining hit
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        for (let i = 0; i < b.hp - 1; i++) {
          ctx.beginPath();
          ctx.arc(b.x + b.w / 2 + (i - (b.hp - 2) / 2) * 9, b.y + b.h - 8, 2.1, 0, Math.PI * 2);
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
    const cy = pr.y + PADDLE_H / 2;
    ctx.save();
    ctx.shadowColor = game.effects.grip > 0 ? 'rgba(176,107,255,0.6)' : 'rgba(61, 220, 110, 0.55)';
    ctx.shadowBlur = 22;
    for (let i = 0; i < n; i++) {
      drawSprite(IMG.green, pr.x + (i + 0.5) * pw, cy, ph, pw + 0.6, Math.PI / 2, i % 2 === 1, 1);
    }
    ctx.restore();
    // contact highlight along the paddle face
    const grad = ctx.createLinearGradient(pr.x, 0, pr.x + pr.w, 0);
    grad.addColorStop(0, 'rgba(61,220,110,0)');
    grad.addColorStop(0.5, 'rgba(180,255,205,0.75)');
    grad.addColorStop(1, 'rgba(61,220,110,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(pr.x, cy - ph / 2 - 2, pr.w, 2);
  }

  // the paddle joins the intro: one upright prism that lies down into the bar
  function drawPaddleIntro() {
    const t = game.intro;
    const u = easeInOut(clamp((t - HOLD_END - UNFOLD_STAGGER * 0.5) / UNFOLD_DUR, 0, 1));
    const cy = PADDLE_Y + PADDLE_H / 2;
    const w = paddle.baseW;
    if (u <= 0) {
      const rise = easeOut(clamp(t / (FLY_DUR + FLY_STAGGER), 0, 1));
      drawSprite(IMG.green, W / 2, lerp(H + 90, cy, rise), STAND_W, STAND_H, 0, false, rise);
      return;
    }
    const n = Math.max(3, Math.round(w / 46));
    const pw = w / n;
    const ph = PADDLE_H * 1.7;
    ctx.save();
    ctx.shadowColor = 'rgba(61,220,110,0.55)';
    ctx.shadowBlur = 22;
    for (let i = 0; i < n; i++) {
      const targetX = W / 2 - w / 2 + (i + 0.5) * pw;
      drawSprite(
        IMG.green,
        lerp(W / 2, targetX, u), cy,
        lerp(STAND_W, ph, u), lerp(STAND_H, pw + 0.6, u),
        lerp(0, Math.PI / 2, u), i % 2 === 1, 1
      );
    }
    ctx.restore();
  }

  function drawIntroLabel() {
    const t = game.intro;
    const a = clamp(Math.min((t - 0.35) * 3, (HOLD_END + 0.25 - t) * 3), 0, 1);
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#6b7d72';
    ctx.font = '700 12px Inter, Helvetica, Arial, sans-serif';
    ctx.fillText('L E V E L  ' + game.level, W / 2, FIELD_TOP + 386);
    ctx.fillStyle = '#fff';
    ctx.font = '800 34px Inter, Helvetica, Arial, sans-serif';
    ctx.fillText(LEVEL_NAMES[(game.level - 1) % LEVEL_NAMES.length], W / 2, FIELD_TOP + 424);
    ctx.restore();
  }

  function drawBall(b) {
    const h = BALL_R * 2.55;
    const w = h * (770 / 882);
    for (let i = b.trail.length - 1; i >= 1; i--) {
      const t = b.trail[i];
      drawSprite(IMG.ball, t.x, t.y, w, h, t.a, false, 0.16 * (1 - i / b.trail.length));
    }
    ctx.save();
    ctx.shadowColor = 'rgba(255,255,255,0.65)';
    ctx.shadowBlur = 20;
    // the ">" always points where the ball is heading
    drawSprite(IMG.ball, b.x, b.y, w, h, b.angle, false, 1);
    ctx.restore();
  }

  function drawPowerups() {
    for (const pu of game.powerups) {
      const spec = POWERS[pu.key];
      const r = 19;
      ctx.save();
      ctx.translate(pu.x, pu.y);
      ctx.rotate(Math.sin(pu.rot) * 0.16);
      ctx.shadowColor = spec.color;
      ctx.shadowBlur = 20;
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-r, -r, r * 2, r * 2, 7);
      else ctx.rect(-r, -r, r * 2, r * 2);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      const ih = 22, iw = ih * (103 / 123);
      ctx.globalAlpha = 0.96;
      ctx.drawImage(IMG.icon, -iw / 2, -ih / 2, iw, ih);
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = 0.8;
      ctx.textAlign = 'center';
      ctx.fillStyle = spec.color;
      ctx.font = '800 9px Inter, Helvetica, Arial, sans-serif';
      ctx.fillText(spec.label, pu.x, pu.y + r + 12);
      ctx.restore();
    }
  }

  function drawParticles() {
    for (const p of game.particles) {
      const img = tintedGrey(clamp(p.tint, 0.5, 1.4));
      drawSprite(img, p.x, p.y, p.size * PRISM_ASPECT, p.size, p.rot, false, clamp(p.life, 0, 1) * 0.9);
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

    // active power-up timers
    ctx.textAlign = 'left';
    let px = 210;
    for (const key of ['wide', 'slow', 'grip']) {
      if (game.effects[key] <= 0) continue;
      const spec = POWERS[key];
      const label = spec.label + ' ' + Math.ceil(game.effects[key]);
      ctx.font = '800 10px Inter, Helvetica, Arial, sans-serif';
      const w = ctx.measureText(label).width + 18;
      ctx.globalAlpha = game.effects[key] < 3 ? 0.4 + 0.6 * Math.abs(Math.sin(game.time * 7)) : 1;
      ctx.strokeStyle = spec.color;
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(px, 18, w, 17, 8);
      else ctx.rect(px, 18, w, 17);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = spec.color;
      ctx.fillText(label, px + 9, 27);
      ctx.globalAlpha = 1;
      px += w + 8;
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

  function drawPickupToast() {
    if (!game.pickup) return;
    const a = clamp(game.pickup.life, 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    ctx.fillStyle = game.pickup.color;
    ctx.font = '800 26px Inter, Helvetica, Arial, sans-serif';
    ctx.fillText(game.pickup.label, W / 2, PADDLE_Y - 120 - (1 - a) * 30);
    ctx.restore();
  }

  function drawServeHint() {
    if (game.mode !== 'serve' && !(game.mode === 'play' && balls.some(b => b.stuck))) return;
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

    if (game.mode !== 'attract') {
      drawBricks();
      if (game.mode === 'intro') {
        drawPaddleIntro();
        drawIntroLabel();
      } else {
        drawBumpers();
        drawParticles();
        drawPowerups();
        drawPaddle();
        if (game.mode !== 'over') for (const b of balls) drawBall(b);
        drawPickupToast();
        drawServeHint();
      }
      drawHud();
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

  window.PRISM = { game, balls, paddle, startGame, nextLevel, POWERS };

  loadAssets().then(() => {
    show('start');
    requestAnimationFrame(frame);
  }).catch(err => {
    document.body.innerHTML = '<p style="color:#f66;font:14px monospace;padding:24px">' + err.message + '</p>';
  });
})();
