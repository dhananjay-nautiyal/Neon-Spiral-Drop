"use strict";
/* Neon Spiral Drop v2 — one-finger rotating-tower drop game (Canvas 2D, no deps, no backend)
   Modes: Levels (seeded, masterable) • Daily seeded tower • Endless (depth score, procedurally generated)
   Twist: pass 3+ discs without landing -> FIREBALL that smashes one red danger disc.
   Rewards: coins on discs, ball skins unlocked by reaching levels, share result. */

/* ---------- safe storage (works even when localStorage is blocked in iframes) ---------- */
const store = {
  mem: {},
  get(k) { try { return localStorage.getItem(k); } catch (e) { return k in this.mem ? this.mem[k] : null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { this.mem[k] = v; } },
};
const intVal = (k, d) => { const v = parseInt(store.get(k) || "", 10); return Number.isFinite(v) ? v : d; };

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const $ = (id) => document.getElementById(id);
const els = {
  level: $("levelText"), levelLabel: $("levelLabel"), best: $("bestText"), coins: $("coinText"),
  progress: $("progressFill"), progressLabel: $("progressLabel"), barWrap: $("barWrap"), bestLine: $("bestLine"),
  dragHint: $("dragHint"), dailySub: $("dailySub"),
  start: $("startOverlay"), dead: $("deadOverlay"), win: $("winOverlay"), pause: $("pauseOverlay"),
  deadText: $("deadText"), winText: $("winText"), toast: $("toast"), skins: $("skins"),
  nextBtn: $("nextBtn"),
};

const TAU = Math.PI * 2;
const FRONT = Math.PI / 2;
const LAYER_GAP = 82;
const BOUNCE_APEX = 60; // px — always below LAYER_GAP so the ball never pierces discs above

let W = 0, H = 0, DPR = 1, R = 160;
let stars = [];
function resize() {
  const r = canvas.parentElement.getBoundingClientRect();
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = Math.max(280, r.width); H = Math.max(320, r.height);
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  R = Math.min(W * 0.36, 205);
  stars = Array.from({ length: 70 }, () => ({ x: Math.random() * W, y: Math.random() * H, s: Math.random() * 1.8 + 0.4, tw: Math.random() * TAU }));
}
window.addEventListener("resize", resize);
const ry = () => R * 0.34;
const cx = () => W / 2;

/* ---------- seeded RNG (same layout every attempt at the same level/day) ---------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/* ---------- state ---------- */
let state = "menu"; // menu | playing | paused | dead | complete
let mode = "levels"; // levels | endless | daily
let level = Math.max(1, intVal("nsd_level", 1));       // stored "next level to play" (Bug 6 fix)
let best = Math.max(1, intVal("nsd_best", 1));          // highest level unlocked
let totalCoins = Math.max(0, intVal("nsd_coins", 0));
let endlessBest = Math.max(0, intVal("nsd_endless_best", 0));
let plays = Math.max(0, intVal("nsd_plays", 0));
let hintTimer = null;
let skinIdx = Math.max(0, intVal("nsd_skin", 0));
let soundOn = store.get("nsd_sound") !== "0";

const SKINS = [
  { name: "Pink",   unlock: 1, colors: ["#ffffff", "#f9a8d4", "#c026d3"] },
  { name: "Cyan",   unlock: 2, colors: ["#ffffff", "#67e8f9", "#0891b2"] },
  { name: "Gold",   unlock: 3, colors: ["#fffbe6", "#fde68a", "#d97706"] },
  { name: "Violet", unlock: 5, colors: ["#ffffff", "#c4b5fd", "#6d28d9"] },
  { name: "Rainbow", unlock: 7, colors: null }, // animated
];
if (skinIdx >= SKINS.length) skinIdx = 0;

let layers = [], finishY = Infinity, particles = [], towerRng = mulberry32(1);
let ball = null, towerAngle = 0, cameraY = 0, progress = 0;
let passStreak = 0, fireball = false, squash = 0, time = 0, bounces = 0;
let gravity = 1500, maxDepth = 0, smashBonus = 0, runCoins = 0;

const normAngle = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };
function segmentAtFront(layer) {
  const n = layer.segments.length, segA = TAU / n;
  const local = normAngle(FRONT - towerAngle - layer.offset);
  const index = Math.floor(local / segA) % n;
  return { seg: layer.segments[index], index };
}

/* ---------- tower generation ---------- */
function makeLayer(i, cfg) {
  const rng = towerRng, n = cfg.segCount;
  const segs = Array.from({ length: n }, () => ({ type: "normal", broken: false }));
  const order = Array.from({ length: n }, (_, k) => k);
  for (let k = order.length - 1; k > 0; k--) { const j = (rng() * (k + 1)) | 0; [order[k], order[j]] = [order[j], order[k]]; }
  const gaps = cfg.lv >= 5 && rng() < 0.35 ? 2 : 1;
  order.slice(0, gaps).forEach((k) => (segs[k].type = "gap"));
  const dangerP = cfg.dangerP, breakP = 0.14;
  for (let k = gaps; k < n; k++) {
    if (i < 3) break; // safe teaching discs at the top
    const idx = order[k], r = rng();
    if (r < dangerP) segs[idx].type = "danger";
    else if (r < dangerP + breakP) segs[idx].type = "break";
  }
  // coin sits on a normal segment only
  let coinSeg = null;
  if (rng() < 0.4) {
    const normals = segs.map((s, k) => (s.type === "normal" ? k : -1)).filter((k) => k >= 0);
    if (normals.length) coinSeg = normals[(rng() * normals.length) | 0];
  }
  return {
    y: i * LAYER_GAP,
    offset: rng() * TAU,
    // Safe hues stay in cyan->blue->purple range (175..290): never looks like red danger or amber breakable (Bug 2 fix)
    hue: 175 + ((i * 13 + cfg.lv * 17) % 115),
    segments: segs, coinSeg, coinTaken: false,
  };
}
function difficultyFor(lv) {
  return {
    lv,
    segCount: lv <= 2 ? 6 : lv <= 6 ? 7 : 8,
    dangerP: Math.min(0.07 + lv * 0.008, 0.3), // keeps growing (no hard plateau at 13-15)
  };
}
function buildTower(m) {
  mode = m; layers = []; particles = []; passStreak = 0; fireball = false; bounces = 0;
  maxDepth = 0; smashBonus = 0; runCoins = 0; progress = 0;
  let cfg;
  if (m === "endless") {
    level = 1;
    towerRng = mulberry32((Date.now() & 0xffffffff) >>> 0);
    cfg = difficultyFor(4);
    for (let i = 0; i < 70; i++) layers.push(makeLayer(i, cfg));
    finishY = Infinity;
    gravity = 1600;
  } else if (m === "daily") {
    level = 5;
    towerRng = mulberry32(hashStr("NSD-" + new Date().toISOString().slice(0, 10)));
    cfg = difficultyFor(6);
    for (let i = 0; i < 34; i++) layers.push(makeLayer(i, cfg));
    finishY = 34 * LAYER_GAP + 30;
    gravity = 1700;
  } else {
    level = Math.max(1, intVal("nsd_level", 1));
    towerRng = mulberry32((level * 2654435761) >>> 0); // seeded per level: same layout on retry, masterable
    cfg = difficultyFor(level);
    const count = 16 + Math.min(level * 2, 44);
    for (let i = 0; i < count; i++) layers.push(makeLayer(i, cfg));
    finishY = count * LAYER_GAP + 30;
    gravity = Math.min(1500 + (level - 1) * 40, 2300); // faster pace, same bounce height
  }
  ball = { y: -190, vy: 0, r: 15, spin: 0 };
  cameraY = ball.y - H * 0.36;
  updateHUD();
}
function ensureLayersAhead() {
  if (mode !== "endless") return;
  const cfg = difficultyFor(4 + Math.floor(maxDepth / 60)); // slowly harder the deeper you go
  const want = Math.floor(ball.y / LAYER_GAP) + 45;
  while (layers.length < want) layers.push(makeLayer(layers.length, cfg));
}
const bounceSpeed = () => Math.sqrt(2 * gravity * BOUNCE_APEX);
const endlessScore = () => maxDepth * 10 + smashBonus + runCoins * 5;

/* ---------- audio ---------- */
let actx = null;
function tone(freq, dur = 0.09, type = "sine", vol = 0.16, when = 0) {
  if (!soundOn) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime + when, o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
  } catch (e) { /* audio unavailable */ }
}
const sfxBounce = (s) => tone(Math.min(260 + s * 55, 900), 0.08, "triangle", 0.14);
const sfxBreak = () => { tone(180, 0.14, "sawtooth", 0.10); tone(90, 0.18, "square", 0.08, 0.03); };
const sfxDie = () => { tone(320, 0.3, "sawtooth", 0.16); tone(110, 0.45, "sawtooth", 0.14, 0.08); };
const sfxCoin = () => { tone(880, 0.07, "sine", 0.12); tone(1320, 0.1, "sine", 0.1, 0.05); };
const sfxSmash = () => { tone(120, 0.25, "sawtooth", 0.2); tone(60, 0.35, "square", 0.16, 0.03); };
const sfxWin = () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, "triangle", 0.15, i * 0.11));

/* ---------- helpers ---------- */
function spawnParticles(x, y, color, n = 16, power = 220) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, sp = (0.3 + Math.random() * 0.7) * power;
    particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, life: 0.5 + Math.random() * 0.5, color, r: 2 + Math.random() * 3.5 });
  }
}
function updateParticles(dt) {
  for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 500 * dt; p.life -= dt; }
  particles = particles.filter((p) => p.life > 0);
}
let toastTimer = null;
function toast(msg, ms = 1600) {
  els.toast.textContent = msg; els.toast.classList.remove("hidden");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => els.toast.classList.add("hidden"), ms);
}
function updateHUD() {
  if (mode === "endless") {
    els.levelLabel.textContent = "ENDLESS"; els.level.textContent = maxDepth;
    els.progressLabel.textContent = "SCORE " + endlessScore();
    els.barWrap.classList.add("hidden"); els.bestLine.textContent = "BEST " + endlessBest; els.bestLine.classList.remove("hidden");
  } else {
    els.levelLabel.textContent = mode === "daily" ? "DAILY" : "LEVEL"; els.level.textContent = level; els.progressLabel.textContent = "TO FINISH";
    els.barWrap.classList.remove("hidden"); els.bestLine.classList.add("hidden");
  }
  els.coins.textContent = "🪙 " + totalCoins;
  els.progress.style.width = Math.round(Math.max(0, Math.min(1, progress)) * 100) + "%";
}
function paintDailySub() {
  const done = store.get("nsd_daily_done") === new Date().toISOString().slice(0, 10);
  els.dailySub.textContent = done ? "Done today ✓" : "One new tower daily";
}
function showDragHint() {
  if (plays > 3) { els.dragHint.classList.add("hidden"); return; }
  els.dragHint.classList.remove("hidden");
  clearTimeout(hintTimer); hintTimer = setTimeout(() => els.dragHint.classList.add("hidden"), 5000);
}
function hideDragHint() { els.dragHint.classList.add("hidden"); clearTimeout(hintTimer); }
function hideOverlays() { [els.start, els.dead, els.win, els.pause].forEach((e) => e.classList.add("hidden")); }

/* ---------- skins ---------- */
function buildSkins() {
  els.skins.innerHTML = "";
  SKINS.forEach((s, i) => {
    const b = document.createElement("button");
    b.className = "skin-dot" + (i === skinIdx ? " selected" : "") + (best < s.unlock ? " locked" : "");
    b.title = best < s.unlock ? `${s.name} — reach Level ${s.unlock}` : s.name;
    b.style.background = s.colors ? `radial-gradient(circle at 35% 30%, ${s.colors[0]}, ${s.colors[2]})` : "conic-gradient(red,orange,yellow,lime,cyan,blue,violet,red)";
    b.textContent = best < s.unlock ? "🔒" : "";
    b.addEventListener("click", () => {
      if (best < s.unlock) { toast(`🔒 Reach Level ${s.unlock} to unlock ${s.name}`); return; }
      skinIdx = i; store.set("nsd_skin", String(i)); buildSkins(); tone(660, 0.07, "triangle", 0.1);
    });
    els.skins.appendChild(b);
  });
}

/* ---------- game flow ---------- */
function startGame(m) {
  buildTower(m); towerAngle = 0;
  plays++; store.set("nsd_plays", String(plays)); paintDailySub();
  state = "playing"; hideOverlays(); showDragHint();
  toast(m === "endless" ? "♾ ENDLESS — how deep can you go?" : m === "daily" ? "📅 Today's tower — same for everyone" : "LEVEL " + level);
}
function restartCurrent() { startGame(mode); }
function goMenu() {
  state = "menu"; hideOverlays(); els.start.classList.remove("hidden");
  buildTower("levels"); buildSkins(); paintDailySub();
}
function resultText() {
  if (mode === "endless") return `I scored ${endlessScore()} (depth ${maxDepth}, ${runCoins} coins) in Neon Spiral Drop! ♾ Can you beat it?`;
  if (mode === "daily") return state === "complete" ? `I cleared today's tower in Neon Spiral Drop! 📅🌀 Can you?` : `I reached ${Math.round(progress * 100)}% of today's tower in Neon Spiral Drop!`;
  return state === "complete" ? `I cleared Level ${level} in Neon Spiral Drop! 🌀🎮` : `I reached ${Math.round(progress * 100)}% of Level ${level} in Neon Spiral Drop!`;
}
async function shareResult() {
  const text = resultText();
  try {
    if (navigator.share) { await navigator.share({ title: "Neon Spiral Drop", text }); return; }
    throw new Error("no-share");
  } catch (e) {
    if (e && e.name === "AbortError") return; // user cancelled
    try { await navigator.clipboard.writeText(text); toast("📋 Result copied — paste it anywhere to share"); }
    catch (e2) { toast(text, 3000); }
  }
}
function die() {
  if (state !== "playing") return;
  state = "dead"; sfxDie();
  spawnParticles(cx(), ball.y - cameraY, "#fb2c55", 34, 320);
  if (mode === "endless") {
    const sc = endlessScore();
    if (sc > endlessBest) { endlessBest = sc; store.set("nsd_endless_best", String(sc)); }
    els.deadText.textContent = `Endless run over! Score ${sc} • Depth ${maxDepth} • Coins +${runCoins} 🪙 Best score: ${endlessBest}`;
  } else {
    els.deadText.textContent = mode === "daily"
      ? `Today's tower got you at ${Math.round(progress * 100)}%. Coins +${runCoins} 🪙`
      : `You reached ${Math.round(progress * 100)}% of Level ${level}. Coins +${runCoins} 🪙 One more try?`;
  }
  setTimeout(() => { if (state === "dead") els.dead.classList.remove("hidden"); }, 550);
}
function winLevel() {
  if (state !== "playing") return;
  state = "complete"; progress = 1; updateHUD(); sfxWin();
  spawnParticles(cx(), ball.y - cameraY, "#ffd700", 60, 380);
  spawnParticles(cx(), ball.y - cameraY, "#22d3ee", 40, 280);
  if (mode === "daily") store.set("nsd_daily_done", new Date().toISOString().slice(0, 10));
  if (mode === "levels") {
    if (level + 1 > best) { best = level + 1; store.set("nsd_best", String(best)); }
    store.set("nsd_level", String(level + 1)); // Bug 6 fix: store NEXT level, not the cleared one
  }
  els.winText.textContent = mode === "daily"
    ? `You cleared today's tower! Coins +${runCoins} 🪙 Come back tomorrow for a new one.`
    : `Level ${level} cleared! Coins +${runCoins} 🪙 Next level is faster.`;
  els.nextBtn.textContent = mode === "daily" ? "PLAY LEVELS ➜" : "NEXT LEVEL ➜";
  setTimeout(() => { if (state === "complete") els.win.classList.remove("hidden"); }, 650);
}

/* ---------- update ---------- */
function bounceAt(frontY) {
  ball.y = frontY - ball.r;
  ball.vy = -bounceSpeed(); squash = 1; bounces++;
  sfxBounce(passStreak); passStreak = 0;
  spawnParticles(cx(), frontY - cameraY, "#ffffff", 7, 130);
  updateHUD();
}
function update(dt) {
  if (keys.has("arrowleft") || keys.has("a")) towerAngle -= 3.4 * dt;
  if (keys.has("arrowright") || keys.has("d")) towerAngle += 3.4 * dt;

  const g = mode === "endless" ? Math.min(1600 + maxDepth * 2, 2400) : gravity;
  const prevBottom = ball.y + ball.r;
  ball.vy += g * dt;
  ball.y += ball.vy * dt;
  ball.spin += ball.vy * dt * 0.02;
  if (squash > 0) squash = Math.max(0, squash - dt * 6);
  if (fireball && Math.random() < 0.5) spawnParticles(cx() + (Math.random() - 0.5) * 16, ball.y - cameraY + 8, Math.random() < 0.5 ? "#fb923c" : "#facc15", 1, 40);

  if (ball.vy > 0 && state === "playing") {
    if (mode !== "endless") {
      const fFront = finishY + ry();
      if (prevBottom <= fFront && ball.y + ball.r >= fFront) { bounceAt(fFront); return winLevel(); }
    }
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i], fy = layer.y + ry();
      if (prevBottom <= fy + 2 && ball.y + ball.r >= fy) {
        const { seg, index } = segmentAtFront(layer);
        maxDepth = Math.max(maxDepth, i + 1);
        if (mode !== "endless") { progress = Math.max(progress, (i + 1) / (layers.length + 1)); }
        else { progress = ((maxDepth * 10) % 500) / 500; ensureLayersAhead(); }
        // coin pickup when the coin segment is at the front
        if (layer.coinSeg === index && !layer.coinTaken && (seg.type === "normal")) {
          layer.coinTaken = true; runCoins++; totalCoins++; store.set("nsd_coins", String(totalCoins));
          sfxCoin(); spawnParticles(cx(), fy - cameraY - 14, "#ffd700", 12, 160);
        }
        if (seg.type === "gap" || seg.broken) {
          passStreak++;
          if (passStreak === 3 && !fireball) { fireball = true; toast("🔥 FIREBALL charged! Next red will SMASH"); tone(520, 0.15, "triangle", 0.14); tone(780, 0.2, "triangle", 0.12, 0.08); }
          else if (passStreak > 3) toast("SPLASH x" + passStreak + " 🔥");
          tone(Math.min(300 + passStreak * 60, 1000), 0.05, "sine", 0.05);
          updateHUD(); continue;
        }
        if (seg.type === "danger") {
          if (fireball) { // twist: fireball smashes danger and bounces
            seg.broken = true; fireball = false; smashBonus += 50; sfxSmash();
            spawnParticles(cx(), fy - cameraY, "#fb923c", 30, 320); toast("💥 SMASH! +50");
            bounceAt(fy); break;
          }
          ball.y = fy - ball.r; return die();
        }
        if (seg.type === "break") { seg.broken = true; sfxBreak(); spawnParticles(cx(), fy - cameraY, "#fbbf24", 20, 240); }
        bounceAt(fy);
        break;
      }
    }
  }

  updateParticles(dt);

  // camera: DOWN only (never bobs back up on bounce)
  const target = ball.y - H * 0.36 + Math.min(Math.max(g * 0, ball.vy * 0.05), 60);
  if (target > cameraY) cameraY += (target - cameraY) * Math.min(1, dt * 9);
}

/* ---------- drawing ---------- */
function segFill(layer, seg) {
  if (seg.type === "danger") return "#fb2c55";
  if (seg.type === "break") return "#f59e0b";
  return `hsl(${layer.hue} 90% ${layer.y / LAYER_GAP % 2 ? 62 : 52}%)`;
}
function segSide(layer, seg, isFinish, idx) { // darker underside -> discs look like glossy 3D rings
  if (isFinish) return `hsl(48 85% ${36 + Math.sin(time * 5 + idx) * 4}%)`;
  if (seg.type === "danger") return "#9f1239";
  if (seg.type === "break") return "#b45309";
  return `hsl(${layer.hue} 85% ${layer.y / LAYER_GAP % 2 ? 40 : 32}%)`;
}
function drawSegment(layer, idx, screenBaseY, isFinish) {
  const n = isFinish ? 10 : layer.segments.length;
  const segA = TAU / n;
  const a0 = idx * segA + towerAngle + layer.offset, a1 = a0 + segA;
  const thick = 16, steps = 5;
  const seg = isFinish ? { type: "finish" } : layer.segments[idx];
  const topPts = [];
  for (let s = 0; s <= steps; s++) { const a = a0 + (a1 - a0) * (s / steps); topPts.push([cx() + R * Math.cos(a), screenBaseY + ry() * Math.sin(a)]); }
  const band = (dy) => {
    ctx.beginPath();
    topPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    for (let s = steps; s >= 0; s--) ctx.lineTo(topPts[s][0], topPts[s][1] + dy);
    ctx.closePath();
  };
  // 1) dark underside / rim
  band(thick); ctx.fillStyle = segSide(layer, seg, isFinish, idx); ctx.fill();
  // 2) glossy top face
  band(thick * 0.45);
  ctx.fillStyle = isFinish ? `hsl(48 100% ${54 + Math.sin(time * 5 + idx) * 8}%)` : segFill(layer, seg);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 1.4; ctx.stroke();
  // 3) inner sheen arc + bright top edge (front segments shine most)
  const midSin = Math.sin((a0 + a1) / 2);
  ctx.strokeStyle = `rgba(255,255,255,${0.10 + Math.max(0, midSin) * 0.22})`; ctx.lineWidth = 5; ctx.lineCap = "round";
  ctx.beginPath();
  for (let s = 0; s <= steps; s++) { const a = a0 + (a1 - a0) * (s / steps); const x = cx() + R * 0.58 * Math.cos(a), y = screenBaseY + ry() * 0.58 * Math.sin(a) + 2; s === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
  ctx.stroke();
  ctx.strokeStyle = `rgba(255,255,255,${midSin > -0.2 ? 0.6 : 0.25})`; ctx.lineWidth = 2;
  ctx.beginPath();
  topPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
  if (!isFinish && seg.type === "danger") { // stripes so danger reads without relying on color alone
    ctx.strokeStyle = "rgba(70,0,18,.6)"; ctx.lineWidth = 3;
    for (const f of [0.25, 0.5, 0.75]) {
      const a = a0 + segA * f;
      ctx.beginPath();
      ctx.moveTo(cx() + R * 0.3 * Math.cos(a), screenBaseY + ry() * 0.3 * Math.sin(a) + 3);
      ctx.lineTo(cx() + R * 0.95 * Math.cos(a), screenBaseY + ry() * 0.95 * Math.sin(a) + 10);
      ctx.stroke();
    }
  }
  if (!isFinish && seg.type === "break") {
    ctx.strokeStyle = "rgba(60,30,0,.55)"; ctx.lineWidth = 1.6;
    const am = (a0 + a1) / 2;
    ctx.beginPath();
    ctx.moveTo(cx() + R * 0.55 * Math.cos(am), screenBaseY + ry() * 0.55 * Math.sin(am) + 2);
    ctx.lineTo(cx() + R * 0.8 * Math.cos(am), screenBaseY + ry() * 0.8 * Math.sin(am) + 8);
    ctx.stroke();
  }
  return Math.sin((a0 + a1) / 2);
}
function drawCoins(toScreen) {
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (const layer of layers) {
    if (layer.coinSeg === null || layer.coinTaken) continue;
    const sy = toScreen(layer.y);
    if (sy < -60 || sy > H + 60) continue;
    const seg = layer.segments[layer.coinSeg];
    if (seg.type !== "normal" || seg.broken) continue;
    const n = layer.segments.length, segA = TAU / n;
    const a = layer.coinSeg * segA + segA / 2 + towerAngle + layer.offset;
    const x = cx() + R * 0.78 * Math.cos(a);
    const y = sy + ry() * 0.78 * Math.sin(a) - 14 + Math.sin(time * 4 + layer.y) * 2;
    const spin = Math.max(0.22, Math.abs(Math.cos(time * 3 + layer.y * 0.13))); // spinning coin
    // soft shadow on the disc below
    ctx.fillStyle = "rgba(0,0,0,.30)";
    ctx.beginPath(); ctx.ellipse(x, y + 14, 10 * spin + 2, 3, 0, 0, TAU); ctx.fill();
    ctx.save(); ctx.translate(x, y); ctx.scale(spin, 1);
    const cg2 = ctx.createRadialGradient(-4, -4, 1, 0, 0, 12);
    cg2.addColorStop(0, "#fff7cc"); cg2.addColorStop(0.45, "#fde047"); cg2.addColorStop(0.82, "#f59e0b"); cg2.addColorStop(1, "#b45309");
    ctx.fillStyle = cg2;
    ctx.beginPath(); ctx.arc(0, 0, 11, 0, TAU); ctx.fill();
    ctx.strokeStyle = "#92400e"; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.strokeStyle = "rgba(146,64,14,.65)"; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(0, 0, 7, 0, TAU); ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.75)";
    ctx.beginPath(); ctx.ellipse(-3.5, -4, 3, 1.7, -0.6, 0, TAU); ctx.fill(); // shine
    if (spin > 0.55) { ctx.font = "800 10px system-ui"; ctx.fillStyle = "#92400e"; ctx.fillText("₹", 0, 0.5); }
    ctx.restore();
  }
  ctx.textBaseline = "alphabetic";
}
function draw() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#0a0d2e"); g.addColorStop(0.55, "#070816"); g.addColorStop(1, "#160a2e");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#ffffff";
  for (const s of stars) { ctx.globalAlpha = 0.25 + 0.55 * Math.abs(Math.sin(time * 0.7 + s.tw)); ctx.fillRect(s.x, (s.y + time * 4) % H, s.s, s.s); }
  ctx.globalAlpha = 1;
  if (state === "menu") towerAngle += 0.0016;

  const toScreen = (wy) => wy - cameraY;
  const topY = toScreen((layers[0]?.y ?? 0) - 260), botY = toScreen(Math.min(finishY, (layers[layers.length - 1]?.y ?? 0) + 160));
  // central pipe: metallic cylinder with a bright highlight stripe + ring bands between discs
  const cg = ctx.createLinearGradient(cx() - 23, 0, cx() + 23, 0);
  cg.addColorStop(0, "#171233"); cg.addColorStop(0.18, "#3730a3"); cg.addColorStop(0.36, "#a5b4fc");
  cg.addColorStop(0.52, "#6366f1"); cg.addColorStop(0.78, "#312e81"); cg.addColorStop(1, "#12102b");
  ctx.fillStyle = cg;
  const colTop = Math.max(-80, topY);
  if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(cx() - 23, colTop, 46, botY - colTop, 14); ctx.fill(); }
  else ctx.fillRect(cx() - 23, colTop, 46, botY - colTop);
  ctx.fillStyle = "rgba(5,5,20,.5)";
  for (const layer of layers) {
    const by = toScreen(layer.y + LAYER_GAP / 2);
    if (by < -20 || by > H + 20) continue;
    ctx.fillRect(cx() - 23, by - 3, 46, 6);
    ctx.fillStyle = "rgba(255,255,255,.22)"; ctx.fillRect(cx() - 23, by - 3, 46, 1.5); ctx.fillStyle = "rgba(5,5,20,.5)";
  }
  if (topY > -79) { // pipe opening cap, only when the real top is on screen
    ctx.fillStyle = "#818cf8"; ctx.beginPath(); ctx.ellipse(cx(), colTop + 5, 23, 7, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.lineWidth = 1.2; ctx.stroke();
  }

  const drawLayer = (layer, isFinish, wy) => {
    const sy = toScreen(wy);
    if (sy < -140 || sy > H + 140) return;
    const n = isFinish ? 10 : layer.segments.length;
    const order = Array.from({ length: n }, (_, i) => i)
      .filter((i) => isFinish || (!layer.segments[i].broken && layer.segments[i].type !== "gap"))
      .map((i) => { const segA = TAU / n, mid = i * segA + segA / 2 + towerAngle + layer.offset; return { i, z: Math.sin(mid) }; })
      .sort((a, b) => a.z - b.z);
    for (const { i } of order) drawSegment(layer, i, sy, isFinish);
  };
  for (const layer of layers) drawLayer(layer, false, layer.y);
  if (mode !== "endless") {
    drawLayer({ offset: 0, segments: [] }, true, finishY);
    ctx.font = "800 13px system-ui"; ctx.textAlign = "center"; ctx.fillStyle = "#ffd700";
    ctx.fillText("★ FINISH ★", cx(), toScreen(finishY) - ry() - 12);
  }
  drawCoins(toScreen);

  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // ghost-hand tutorial on the very first level until the player gets the hang of it
  if (state === "playing" && mode === "levels" && level === 1 && bounces < 3) {
    const hx = cx() + Math.sin(time * 2.4) * 75, hy = toScreen(ball.y) + 84;
    ctx.globalAlpha = 0.55 + 0.45 * Math.sin(time * 5);
    ctx.font = "34px system-ui"; ctx.textAlign = "center";
    ctx.fillText("👆", hx, hy);
    ctx.globalAlpha = 1; ctx.font = "800 13px system-ui"; ctx.fillStyle = "#e0e7ff";
    ctx.fillText("DRAG TO ROTATE", cx(), hy + 28);
  }

  if (ball && state !== "dead") {
    const by = toScreen(ball.y);
    const sq = 1 - squash * 0.32; // flatten on impact (Bug fix: was inverted)
    ctx.save(); ctx.translate(cx(), by); ctx.scale(2 - sq, sq);
    // cheap glow (no shadowBlur every frame)
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, ball.r * 2.4);
    glow.addColorStop(0, fireball ? "rgba(251,146,60,.55)" : "rgba(244,114,182,.35)"); glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, ball.r * 2.4, 0, TAU); ctx.fill();
    let cols;
    if (fireball) cols = ["#ffffff", "#fdba74", "#ea580c"];
    else if (SKINS[skinIdx].colors) cols = SKINS[skinIdx].colors;
    else { const h = (time * 160) % 360; cols = ["#ffffff", `hsl(${h} 95% 70%)`, `hsl(${(h + 140) % 360} 95% 55%)`]; }
    const bgGrad = ctx.createRadialGradient(-5, -6, 2, 0, 0, ball.r + 2);
    bgGrad.addColorStop(0, cols[0]); bgGrad.addColorStop(0.5, cols[1]); bgGrad.addColorStop(1, cols[2]);
    ctx.fillStyle = bgGrad;
    ctx.beginPath(); ctx.arc(0, 0, ball.r, 0, TAU); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, ball.r - 5, ball.spin, ball.spin + 1.5); ctx.stroke();
    ctx.restore();
  }
}

/* ---------- loop ---------- */
let lastT = performance.now();
function frame(now) {
  const dt = Math.min((now - lastT) / 1000, 0.033); lastT = now; time += dt;
  if (state === "playing") update(dt);
  else if (state !== "paused") updateParticles(dt); // particles keep moving on death/win screens
  else if (state === "menu") towerAngle += dt * 0.5;
  draw();
  requestAnimationFrame(frame);
}

/* ---------- input ---------- */
const keys = new Set();
let dragging = false, lastX = 0;
canvas.addEventListener("pointerdown", (e) => {
  if (actx && actx.state === "suspended") actx.resume();
  dragging = true; lastX = e.clientX; canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointermove", (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastX; lastX = e.clientX;
  towerAngle += dx * 0.011;
  if (Math.abs(dx) > 2) hideDragHint();
});
const endDrag = () => (dragging = false);
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);
canvas.addEventListener("wheel", (e) => { if (state === "playing") towerAngle += Math.sign(e.deltaY) * 0.12; }, { passive: true });
window.addEventListener("blur", () => keys.clear()); // stuck-keys fix

window.addEventListener("keydown", (e) => {
  const t = e.target;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) { keys.delete(e.key.toLowerCase()); return; } // Bug 1 fix: typing in a box never starts the game / blocks space
  const k = e.key.toLowerCase();
  if (["arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
  keys.add(k);
  if (k === "p" || k === "escape") togglePause();
  if (k === "r" && state !== "menu") restartCurrent();
  if (k === "enter" || k === " ") {
    if (state === "menu") startGame("levels");
    else if (state === "dead") restartCurrent();
    else if (state === "complete") startGame("levels");
  }
});
window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

/* ---------- UI wiring ---------- */
function togglePause() {
  if (state === "playing") { state = "paused"; els.pause.classList.remove("hidden"); }
  else if (state === "paused") { state = "playing"; els.pause.classList.add("hidden"); }
}
$("startBtn").addEventListener("click", () => { tone(660, 0.08, "triangle", 0.12); startGame("levels"); });
$("endlessBtn").addEventListener("click", () => { tone(660, 0.08, "triangle", 0.12); startGame("endless"); });
$("dailyBtn").addEventListener("click", () => { tone(660, 0.08, "triangle", 0.12); startGame("daily"); });
$("retryBtn").addEventListener("click", restartCurrent);
$("nextBtn").addEventListener("click", () => startGame("levels"));
$("resumeBtn").addEventListener("click", togglePause);
$("pauseBtn").addEventListener("click", togglePause);
$("restartBtn").addEventListener("click", restartCurrent);
$("shareBtn1").addEventListener("click", shareResult);
$("shareBtn2").addEventListener("click", shareResult);
["menuBtn1", "menuBtn2", "menuBtn3"].forEach((id) => $(id).addEventListener("click", goMenu));
const soundBtnStart = $("soundBtnStart"), soundToggleBtn = $("soundToggleBtn");
function paintSound() {
  soundBtnStart.textContent = soundOn ? "♪" : "✕"; soundBtnStart.style.opacity = soundOn ? 1 : 0.5;
  soundToggleBtn.textContent = soundOn ? "SOUND ON 🔊" : "SOUND OFF 🔇";
}
function toggleSound() { soundOn = !soundOn; store.set("nsd_sound", soundOn ? "1" : "0"); paintSound(); if (soundOn) tone(660, 0.08, "triangle", 0.12); }
soundBtnStart.addEventListener("click", toggleSound);
soundToggleBtn.addEventListener("click", toggleSound);
paintSound();

/* ---------- boot ---------- */
resize();
buildTower("levels");
buildSkins();
paintDailySub();
updateHUD();
requestAnimationFrame((t) => { lastT = t; frame(t); });
