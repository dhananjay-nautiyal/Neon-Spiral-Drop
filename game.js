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
  remove(k) { try { localStorage.removeItem(k); } catch (e) { delete this.mem[k]; } },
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
  levelsOv: $("levelsOverlay"), shopOv: $("shopOverlay"), settingsOv: $("settingsOverlay"),
  deadText: $("deadText"), winText: $("winText"), toast: $("toast"),
  progressPct: $("progressPct"), winStars: $("winStars"), winScore: $("winScore"), winCoins: $("winCoins"),
  levelGrid: $("levelGrid"), lvlDots: $("lvlDots"), levelsCoins: $("levelsCoins"), shopCoins: $("shopCoins"), shopGrid: $("shopGrid"),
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
  { name: "Pink",   price: 0,   colors: ["#ffffff", "#FF55CF", "#c026d3"] },
  { name: "Cyan",   price: 100, colors: ["#ffffff", "#67e8f9", "#0891b2"] },
  { name: "Gold",   price: 200, colors: ["#fffbe6", "#fde68a", "#d97706"] },
  { name: "Violet", price: 300, colors: ["#ffffff", "#c4b5fd", "#6d28d9"] },
  { name: "Rainbow", price: 500, colors: null }, // animated
];
if (skinIdx >= SKINS.length) skinIdx = 0;
/* owned skins: bought with coins; legacy level-unlocks migrate to owned */
const LEGACY_UNLOCK = [1, 2, 3, 5, 7];
let ownedSkins = new Set([0]);
(store.get("nsd_owned") || "").split(",").forEach((s) => { const i = parseInt(s, 10); if (Number.isFinite(i)) ownedSkins.add(i); });
SKINS.forEach((s, i) => { if (best >= LEGACY_UNLOCK[i]) ownedSkins.add(i); });
if (!ownedSkins.has(skinIdx)) skinIdx = 0;
function saveOwned() { store.set("nsd_owned", [...ownedSkins].join(",")); }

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
function buildTower(m, forcedLevel) {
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
    level = forcedLevel ? Math.max(1, Math.min(forcedLevel, best)) : Math.max(1, intVal("nsd_level", 1));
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
    els.barWrap.classList.add("hidden"); els.bestLine.textContent = "BEST " + endlessBest; els.bestLine.classList.remove("hidden");
    els.progressPct.textContent = endlessScore();
  } else {
    els.levelLabel.textContent = mode === "daily" ? "DAILY" : "Level"; els.level.textContent = String(level).padStart(2, "0");
    els.barWrap.classList.remove("hidden"); els.bestLine.classList.add("hidden");
    els.progressPct.textContent = Math.round(progress * 100) + "%";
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
function hideOverlays() { [els.start, els.dead, els.win, els.pause, els.levelsOv, els.shopOv, els.settingsOv].forEach((e) => e.classList.add("hidden")); }

/* ---------- shop (buy balls with coins) ---------- */
function skinBg(s) {
  return s.colors ? `radial-gradient(circle at 35% 30%, ${s.colors[0]}, ${s.colors[1]} 45%, ${s.colors[2]})`
    : "conic-gradient(red,orange,yellow,lime,cyan,blue,violet,red)";
}
function buildShop() {
  els.shopCoins.textContent = totalCoins; els.levelsCoins.textContent = totalCoins;
  els.shopGrid.innerHTML = "";
  SKINS.forEach((s, i) => {
    const owned = ownedSkins.has(i);
    const wrap = document.createElement("div"); wrap.className = "shop-item";
    const b = document.createElement("button");
    b.className = "shop-ball" + (i === skinIdx ? " selected" : "");
    b.title = s.name; b.style.background = skinBg(s);
    if (i === skinIdx) b.innerHTML = '<span class="shop-check">✓</span>';
    b.addEventListener("click", () => {
      if (ownedSkins.has(i)) { skinIdx = i; store.set("nsd_skin", String(i)); pgSave(); buildShop(); tone(660, 0.07, "triangle", 0.1); return; }
      if (totalCoins >= s.price) {
        totalCoins -= s.price; store.set("nsd_coins", String(totalCoins));
        ownedSkins.add(i); saveOwned(); skinIdx = i; store.set("nsd_skin", String(i)); pgSave();
        sfxCoin(); toast(`🎉 ${s.name} ball unlocked!`); buildShop(); updateHUD();
      } else toast(`🪙 ${s.name} costs ${s.price} coins — you have ${totalCoins}`);
    });
    const p = document.createElement("div");
    p.className = "shop-price" + (owned ? " owned" : "");
    p.textContent = owned ? (i === skinIdx ? "EQUIPPED" : "OWNED ✓") : `🪙 ${s.price}`;
    wrap.appendChild(b); wrap.appendChild(p);
    els.shopGrid.appendChild(wrap);
  });
}

/* ---------- level select ---------- */
const LEVELS_PER_PAGE = 12, TOTAL_LEVELS = 24;
let lvlPage = 0;
function buildLevels() {
  els.levelsCoins.textContent = totalCoins;
  const pages = Math.ceil(TOTAL_LEVELS / LEVELS_PER_PAGE);
  lvlPage = Math.max(0, Math.min(lvlPage, pages - 1));
  els.levelGrid.innerHTML = "";
  for (let k = 0; k < LEVELS_PER_PAGE; k++) {
    const n = lvlPage * LEVELS_PER_PAGE + k + 1;
    const b = document.createElement("button");
    const locked = n > best, done = n < best, current = n === best;
    b.className = "lvl-btn" + (done ? " done" : "") + (current ? " current" : "") + (locked ? " locked" : "");
    b.innerHTML = locked ? `${n}<span class="lvl-lock">🔒</span>` : `${n}<span class="lvl-stars">${done ? "★★★" : current ? "★☆☆" : ""}</span>`;
    b.addEventListener("click", () => {
      if (locked) { toast(`🔒 Clear Level ${n - 1} to unlock Level ${n}`); return; }
      hideOverlays(); startGame("levels", n);
    });
    els.levelGrid.appendChild(b);
  }
  els.lvlDots.innerHTML = Array.from({ length: pages }, (_, i) => `<span class="${i === lvlPage ? "on" : ""}"></span>`).join("");
  $("lvlPrev").style.opacity = lvlPage === 0 ? 0.35 : 1;
  $("lvlNext").style.opacity = lvlPage === pages - 1 ? 0.35 : 1;
}

/* ---------- game flow ---------- */
function startGame(m, forcedLevel) {
  buildTower(m, forcedLevel); towerAngle = 0;
  plays++; store.set("nsd_plays", String(plays)); paintDailySub();
  state = "playing"; hideOverlays(); showDragHint();
  if (window.NSDAds) window.NSDAds.banner(false);
  toast(m === "endless" ? "♾ ENDLESS — how deep can you go?" : m === "daily" ? "📅 Today's tower — same for everyone" : "LEVEL " + level);
}
function restartCurrent() { startGame(mode); }
function goMenu() {
  state = "menu"; hideOverlays(); els.start.classList.remove("hidden");
  buildTower("levels"); buildShop(); buildLevels(); paintDailySub(); hideDragHint();
  if (window.NSDAds) window.NSDAds.banner(true);
}
function resultText() {
  if (mode === "endless") return `I scored ${endlessScore()} (depth ${maxDepth}, ${runCoins} coins) in Neon Spiral Drop! ♾ Can you beat it?`;
  if (mode === "daily") return state === "complete" ? `I cleared today's tower in Neon Spiral Drop! 📅🌀 Can you?` : `I reached ${Math.round(progress * 100)}% of today's tower in Neon Spiral Drop!`;
  return state === "complete" ? `I cleared Level ${level} in Neon Spiral Drop! 🌀🎮` : `I reached ${Math.round(progress * 100)}% of Level ${level} in Neon Spiral Drop!`;
}
/* ---------- Playgama Bridge (required steps; safe no-op/mock outside Playgama) ---------- */
const PG_KEYS = ["nsd_level", "nsd_best", "nsd_coins", "nsd_skin", "nsd_owned", "nsd_endless_best", "nsd_daily_done", "nsd_plays", "nsd_sound"];
function pgSave() {
  try {
    if (!window.bridge || !bridge.storage) return;
    const o = {};
    PG_KEYS.forEach((k) => { const v = store.get(k); if (v !== null) o[k] = v; });
    bridge.storage.set(o);
  } catch (e) { }
}
async function pgRestore() {
  try {
    if (!window.bridge) return;
    const lang = bridge.platform && bridge.platform.language; // required: read platform language once
    if (lang) document.documentElement.lang = lang;
    const saved = await bridge.storage.get(PG_KEYS);
    if (saved) for (const k of PG_KEYS) if (saved[k] !== undefined) store.set(k, String(saved[k]));
    // refresh globals that were read at load time, before the restore
    level = Math.max(1, intVal("nsd_level", 1)); best = Math.max(1, intVal("nsd_best", 1));
    totalCoins = Math.max(0, intVal("nsd_coins", 0)); endlessBest = Math.max(0, intVal("nsd_endless_best", 0));
    plays = Math.max(0, intVal("nsd_plays", 0));
    ownedSkins = new Set([0]);
    (store.get("nsd_owned") || "").split(",").forEach((s) => { const i = parseInt(s, 10); if (Number.isFinite(i)) ownedSkins.add(i); });
    SKINS.forEach((s, i) => { if (best >= LEGACY_UNLOCK[i]) ownedSkins.add(i); });
    skinIdx = intVal("nsd_skin", 0); if (!ownedSkins.has(skinIdx)) skinIdx = 0;
    if (store.get("nsd_sound") !== null) soundOn = store.get("nsd_sound") !== "0";
    if (bridge.platform && bridge.platform.isAudioEnabled === false) soundOn = false; // required: start muted if platform forbids audio
  } catch (e) { }
}
function pgInterstitial() {
  try {
    if (window.bridge && bridge.advertisement && bridge.advertisement.showInterstitial) {
      const p = bridge.advertisement.showInterstitial("level_completed");
      if (p && p.catch) p.catch(() => { });
    }
  } catch (e) { }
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
  setTimeout(() => { if (state === "dead") { els.dead.classList.remove("hidden"); pgSave(); if (window.NSDAds) window.NSDAds.interstitial(); pgInterstitial(); } }, 550);
}
function winLevel() {
  if (state !== "playing") return;
  state = "complete"; progress = 1; updateHUD(); sfxWin();
  spawnParticles(cx(), ball.y - cameraY, "#ffd700", 60, 380);
  spawnParticles(cx(), ball.y - cameraY, "#22d3ee", 40, 280);
  spawnParticles(cx(), ball.y - cameraY, "#FF55CF", 30, 320);
  spawnParticles(cx(), ball.y - cameraY, "#A45BFF", 30, 300);
  if (mode === "daily") store.set("nsd_daily_done", new Date().toISOString().slice(0, 10));
  if (mode === "levels") {
    if (level + 1 > best) { best = level + 1; store.set("nsd_best", String(best)); }
    store.set("nsd_level", String(Math.max(intVal("nsd_level", 1), level + 1))); // next level, never regresses on replay
  }
  const score = 500 + level * 100 + runCoins * 10;
  const stars = runCoins >= 5 ? 3 : runCoins >= 2 ? 2 : 1;
  els.winStars.innerHTML = [1, 2, 3].map((i) => `<span class="${i <= stars ? "" : "off"}">★</span>`).join("");
  els.winScore.textContent = score.toLocaleString();
  els.winCoins.textContent = `🪙 +${runCoins}`;
  els.winText.textContent = mode === "daily"
    ? `You cleared today's tower! Come back tomorrow for a new one.`
    : `Level ${level} cleared! Next level is faster.`;
  els.nextBtn.textContent = mode === "daily" ? "PLAY LEVELS ➜" : "CONTINUE ➜";
  setTimeout(() => { if (state === "complete") { els.win.classList.remove("hidden"); pgSave(); if (window.NSDAds) window.NSDAds.interstitial(); pgInterstitial(); } }, 650);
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
/* ================= LOOK v3 (Claude design) — natural colours ================= */
const PAL = {
  safe: [
    { top: "#24D6BC", side: "#17A892", under: "#0E7A67", hi: "#A6EADF" },
    { top: "#20BEE5", side: "#1493B8", under: "#0E6E8C", hi: "#A8E0F2" },
    { top: "#69BFFF", side: "#4A9BE0", under: "#3578B8", hi: "#B1D6F5" },
    { top: "#A45BFF", side: "#8A45DB", under: "#6B2FB0", hi: "#D3B8FF" },
  ],
  brk:     { top: "#E8933A", side: "#C47220", under: "#8F500F", hi: "#F8CC96", crack: "#5A3009" },
  danger:  { top: "#E5484D", side: "#B8353B", under: "#80202A", hi: "#F7A0A3", stripe: "#9E232C" },
  finishA: { top: "#FFD84D", side: "#D9A91E", under: "#A87C0C", hi: "#FFF3B0" },
  finishB: { top: "#FFF0A8", side: "#E3C45C", under: "#B5922A", hi: "#FFFFFF" },
  edge: "rgba(255,255,255,0.40)",
};
const BG = { top: "#BFE3F2", mid: "#D9EEF0", bottom: "#E9F2E3" };
const COIN = { rim: "#B8800B", face: "#FFD23F", ring: "#E1A818", shine: "rgba(255,255,255,0.88)", shadow: "rgba(70,50,10,0.20)" };
const ELL = 0.34, THICK = 12, PIPE_W = 46, PIPE_IN = 26, SEG_STEPS = 6;
const FINISH_LAYER = { offset: 0, segments: [] };

let bgGrad = null, bgGradH = -1;
function drawCloud(x, y, s) {
  ctx.beginPath();
  ctx.ellipse(x, y, 52 * s, 17 * s, 0, 0, TAU);
  ctx.ellipse(x - 30 * s, y + 5 * s, 34 * s, 13 * s, 0, 0, TAU);
  ctx.ellipse(x + 32 * s, y + 5 * s, 38 * s, 14 * s, 0, 0, TAU);
  ctx.ellipse(x + 4 * s, y - 11 * s, 30 * s, 15 * s, 0, 0, TAU);
  ctx.fill();
}
function drawTree(x, y, s) {
  ctx.fillStyle = "#8a5a3b"; ctx.fillRect(x - 2 * s, y - 12 * s, 4 * s, 12 * s);
  ctx.fillStyle = "#5d9b6a";
  ctx.beginPath(); ctx.arc(x, y - 20 * s, 9 * s, 0, TAU); ctx.arc(x - 8 * s, y - 13 * s, 7 * s, 0, TAU); ctx.arc(x + 8 * s, y - 13 * s, 7 * s, 0, TAU); ctx.fill();
}
function drawIsland(x, y, s, castle) {
  ctx.fillStyle = "#b08968"; // rock underside
  ctx.beginPath(); ctx.moveTo(x - 52 * s, y); ctx.lineTo(x + 52 * s, y); ctx.lineTo(x + 8 * s, y + 58 * s); ctx.lineTo(x - 16 * s, y + 66 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#96785a";
  ctx.beginPath(); ctx.moveTo(x + 10 * s, y); ctx.lineTo(x + 52 * s, y); ctx.lineTo(x + 8 * s, y + 58 * s); ctx.closePath(); ctx.fill();
  if (castle) { // tiny castle silhouette on the island
    ctx.fillStyle = "#f1e3d3";
    ctx.fillRect(x - 4 * s, y - 34 * s, 11 * s, 34 * s);
    ctx.fillRect(x + 10 * s, y - 26 * s, 9 * s, 26 * s);
    ctx.fillRect(x - 16 * s, y - 22 * s, 8 * s, 22 * s);
    ctx.fillStyle = "#c26d8f";
    const roof = (rx, ry, w, h) => { ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx + w, ry); ctx.lineTo(rx + w / 2, ry - h); ctx.closePath(); ctx.fill(); };
    roof(x - 5 * s, y - 34 * s, 13 * s, 11 * s); roof(x + 9 * s, y - 26 * s, 11 * s, 9 * s); roof(x - 17 * s, y - 22 * s, 10 * s, 8 * s);
  }
  ctx.fillStyle = "#7cb069"; ctx.beginPath(); ctx.ellipse(x, y, 56 * s, 15 * s, 0, 0, TAU); ctx.fill(); // grass top
  ctx.fillStyle = "#9ccc8a"; ctx.beginPath(); ctx.ellipse(x, y - 3 * s, 48 * s, 11 * s, 0, 0, TAU); ctx.fill();
  drawTree(x - 30 * s, y - 4 * s, s); drawTree(x + 34 * s, y - 2 * s, s * 0.8);
}
function drawBackground() {
  if (!bgGrad || bgGradH !== H) {
    bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, "#74c2ef"); bgGrad.addColorStop(0.55, "#a8dcf7"); bgGrad.addColorStop(1, "#e6f6ec");
    bgGradH = H;
  }
  ctx.fillStyle = bgGrad; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "rgba(255,255,255,.88)";
  for (let i = 0; i < 7; i++) {
    const span = W + 300;
    const x = (((i * 297 + time * (4 + i * 1.5)) % span) + span) % span - 150;
    const y = 36 + ((i * 113) % Math.max(1, (H * 0.5) | 0));
    drawCloud(x, y, 0.65 + ((i * 37) % 10) / 16);
  }
  drawIsland(W * 0.08, H * 0.36, 0.72, false);
  drawIsland(W * 0.92, H * 0.28, 0.55, true);
  drawIsland(W * 0.84, H * 0.68, 0.4, false);
  drawIsland(W * 0.04, H * 0.78, 0.5, false);
}

function arcPoint(a, r, base, yOff) { return [cx() + r * Math.cos(a), base + r * ELL * Math.sin(a) + yOff]; }
function traceBand(a0, a1, rIn, rOut, base, yOff) {
  ctx.beginPath();
  for (let s = 0; s <= SEG_STEPS; s++) { const p = arcPoint(a0 + (a1 - a0) * s / SEG_STEPS, rOut, base, yOff); s ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
  for (let s = SEG_STEPS; s >= 0; s--) { const p = arcPoint(a0 + (a1 - a0) * s / SEG_STEPS, rIn, base, yOff); ctx.lineTo(p[0], p[1]); }
  ctx.closePath();
}
function safeSet(layer) {
  const li = Math.round(layer.y / LAYER_GAP);
  return PAL.safe[(Math.floor(li / 3) + level) % PAL.safe.length];
}

function drawSegment(layer, idx, base, isFinish) {
  const n = isFinish ? 10 : layer.segments.length, segA = TAU / n;
  const a0 = idx * segA + towerAngle + layer.offset, a1 = a0 + segA;
  const z = Math.sin((a0 + a1) / 2);
  let c, type = "safe";
  if (isFinish) c = idx % 2 ? PAL.finishB : PAL.finishA;
  else { type = layer.segments[idx].type; c = type === "danger" ? PAL.danger : type === "break" ? PAL.brk : safeSet(layer); }

  if (z > -0.2) { // wall / underside on the near half (NO inner ring line, NO black fills)
    ctx.beginPath();
    for (let s = 0; s <= SEG_STEPS; s++) { const p = arcPoint(a0 + (a1 - a0) * s / SEG_STEPS, R, base, 0); s ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
    for (let s = SEG_STEPS; s >= 0; s--) { const p = arcPoint(a0 + (a1 - a0) * s / SEG_STEPS, R, base, THICK); ctx.lineTo(p[0], p[1]); }
    ctx.closePath(); ctx.fillStyle = c.side; ctx.globalAlpha = 0.75; ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = c.under; ctx.lineWidth = 3; ctx.beginPath();
    for (let s = 0; s <= SEG_STEPS; s++) { const p = arcPoint(a0 + (a1 - a0) * s / SEG_STEPS, R, base, THICK - 1.5); s ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
    ctx.stroke();
    ctx.lineWidth = 1; ctx.beginPath();
    const p0 = arcPoint(a0, R, base, 0), p1 = arcPoint(a1, R, base, 0);
    ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p0[0], p0[1] + THICK); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p1[0], p1[1] + THICK);
    ctx.stroke();
  }

  traceBand(a0, a1, PIPE_IN, R, base, 0); ctx.fillStyle = c.top;
  ctx.globalAlpha = type === "danger" ? 0.62 : type === "break" ? 0.52 : isFinish ? 0.58 : 0.42; // 55-70% transparent glass discs
  ctx.fill(); ctx.globalAlpha = 1;

  if (type === "danger") { // dark-red fan stripes (shape cue, not only colour)
    const w = segA / 7; ctx.fillStyle = c.stripe;
    for (let k = 1; k < 7; k += 2) { traceBand(a0 + k * w, a0 + (k + 1) * w, PIPE_IN, R, base, 0); ctx.fill(); }
  } else if (type === "break") { // crack marks
    const sgn = idx % 2 ? 1 : -1, off = [0, 0.13, -0.10, 0.15, -0.07], mid = (a0 + a1) / 2;
    ctx.strokeStyle = c.crack; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.beginPath();
    for (let k = 0; k < 5; k++) { const p = arcPoint(mid + segA * off[k] * sgn, R * (0.38 + k * 0.13), base, 0); k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
    const b0 = arcPoint(mid + segA * off[2] * sgn, R * 0.64, base, 0), b1 = arcPoint(mid + segA * (off[2] + 0.2 * sgn) * sgn, R * 0.78, base, 0);
    ctx.moveTo(b0[0], b0[1]); ctx.lineTo(b1[0], b1[1]); ctx.stroke();
  }
  if (z < 0) { traceBand(a0, a1, PIPE_IN, R, base, 0); ctx.fillStyle = "rgba(205,232,240,0.30)"; ctx.fill(); } // far half = softer

  ctx.strokeStyle = PAL.edge; ctx.lineWidth = 1; ctx.beginPath(); // radial sides only (NO inner ring line)
  const i0 = arcPoint(a0, PIPE_IN, base, 0), o0 = arcPoint(a0, R, base, 0);
  ctx.moveTo(i0[0], i0[1]); ctx.lineTo(o0[0], o0[1]);
  const i1 = arcPoint(a1, PIPE_IN, base, 0), o1 = arcPoint(a1, R, base, 0);
  ctx.moveTo(i1[0], i1[1]); ctx.lineTo(o1[0], o1[1]); ctx.stroke();
  if (z > -0.2) { // rim light on the near edge
    ctx.strokeStyle = c.hi; ctx.lineWidth = 2; ctx.beginPath();
    for (let s = 0; s <= SEG_STEPS; s++) { const p = arcPoint(a0 + (a1 - a0) * s / SEG_STEPS, R - 1, base, 1); s ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
    ctx.stroke();
  }
  return z;
}

function drawLayerHalf(layer, isFinish, wy, half) {
  const sy = wy - cameraY;
  if (sy < -140 || sy > H + 140) return;
  const n = isFinish ? 10 : layer.segments.length, segA = TAU / n, list = [];
  for (let i = 0; i < n; i++) {
    if (!isFinish) { const s = layer.segments[i]; if (s.broken || s.type === "gap") continue; }
    const z = Math.sin(i * segA + segA / 2 + towerAngle + layer.offset);
    if ((half === "back") === (z < 0)) list.push({ i, z });
  }
  list.sort((a, b) => a.z - b.z);
  for (const o of list) drawSegment(layer, o.i, sy, isFinish);
}

let pipeGrad = null, pipeGradX = -1;
function drawPipe() {
  const x = cx() - PIPE_W / 2;
  if (!pipeGrad || pipeGradX !== x) {
    pipeGrad = ctx.createLinearGradient(x, 0, x + PIPE_W, 0);
    [[0, "#7F95AE"], [0.16, "#A8BCD2"], [0.34, "#D6E3F0"], [0.52, "#BBCADB"], [0.78, "#8FA3BA"], [1, "#6D829C"]]
      .forEach(([o, col]) => pipeGrad.addColorStop(o, col));
    pipeGradX = x;
  }
  const top = Math.max(-40, (layers[0] ? layers[0].y : 0) - 260 - cameraY);
  const botBase = mode === "endless" ? ((layers[layers.length - 1]?.y || 0) + 160) : finishY + 60;
  const bot = botBase - cameraY;
  ctx.fillStyle = pipeGrad; ctx.beginPath();
  ctx.moveTo(x, top); ctx.lineTo(x, bot);
  ctx.ellipse(cx(), bot, PIPE_W / 2, PIPE_W / 2 * ELL, 0, Math.PI, 0, true);
  ctx.lineTo(x + PIPE_W, top); ctx.closePath(); ctx.fill();
  ctx.lineCap = "butt";
  for (const L of layers) {
    const y = L.y + LAYER_GAP * 0.5 - cameraY;
    if (y < -20 || y > H + 20) continue;
    ctx.strokeStyle = "#8DA2BA"; ctx.lineWidth = 7; ctx.beginPath();
    ctx.ellipse(cx(), y, PIPE_W / 2, PIPE_W / 2 * ELL, 0, 0, Math.PI); ctx.stroke();
    ctx.strokeStyle = "#C8D7E7"; ctx.lineWidth = 2; ctx.beginPath();
    ctx.ellipse(cx(), y - 2.5, PIPE_W / 2 - 1, (PIPE_W / 2 - 1) * ELL, 0, 0.25, Math.PI - 0.25); ctx.stroke();
  }
}

function drawCoin(x, y, r, spin, t) {
  const w = Math.max(0.16, Math.abs(Math.cos(spin))), ex = Math.sin(spin) * r * 0.16;
  ctx.fillStyle = COIN.shadow; ctx.beginPath(); ctx.ellipse(x, y + r * 1.1, r * 0.8, r * 0.26, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = COIN.rim; ctx.beginPath(); ctx.ellipse(x + ex, y, r * w, r, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = COIN.face; ctx.beginPath(); ctx.ellipse(x, y, r * w, r, 0, 0, TAU); ctx.fill();
  if (w > 0.3) {
    ctx.strokeStyle = COIN.ring; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.ellipse(x, y, r * w * 0.68, r * 0.68, 0, 0, TAU); ctx.stroke();
    ctx.fillStyle = COIN.ring; ctx.fillRect(x - r * w * 0.09, y - r * 0.34, r * w * 0.18, r * 0.68);
    ctx.fillStyle = COIN.shine; ctx.beginPath(); ctx.ellipse(x - r * w * 0.38, y - r * 0.42, r * w * 0.16, r * 0.26, -0.5, 0, TAU); ctx.fill();
  }
  const p = (t * 0.7 + x * 0.013) % 2.6;
  if (p < 0.3) {
    const k = Math.sin(p / 0.3 * Math.PI) * r * 0.55, sx = x + r * 0.5, sy = y - r * 0.55;
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.6; ctx.beginPath();
    ctx.moveTo(sx - k, sy); ctx.lineTo(sx + k, sy); ctx.moveTo(sx, sy - k); ctx.lineTo(sx, sy + k); ctx.stroke();
  }
}
// adapted to our coin storage: layer.coinSeg (segment index) + layer.coinTaken
function drawCoins(half) {
  for (const layer of layers) {
    if (layer.coinSeg === null || layer.coinTaken) continue;
    const seg = layer.segments[layer.coinSeg];
    if (!seg || seg.type !== "normal" || seg.broken) continue;
    const n = layer.segments.length, segA = TAU / n;
    const a = layer.coinSeg * segA + segA / 2 + towerAngle + layer.offset;
    if ((half === "back") !== (Math.sin(a) < 0)) continue;
    const sy = layer.y - cameraY;
    if (sy < -80 || sy > H + 80) continue;
    const pt = arcPoint(a, R * 0.66, sy, -13);
    drawCoin(pt[0], pt[1], 9, time * 3 + layer.y * 0.07, time);
  }
}

function draw() {
  drawBackground();
  if (state === "menu") towerAngle += 0.0016;

  const toScreen = (wy) => wy - cameraY;
  // draw order: back halves -> coins back -> pipe in the middle -> front halves -> coins front
  for (const L of layers) drawLayerHalf(L, false, L.y, "back");
  if (mode !== "endless") drawLayerHalf(FINISH_LAYER, true, finishY, "back");
  drawCoins("back");
  drawPipe();
  for (const L of layers) drawLayerHalf(L, false, L.y, "front");
  if (mode !== "endless") {
    drawLayerHalf(FINISH_LAYER, true, finishY, "front");
    ctx.font = "800 13px system-ui"; ctx.textAlign = "center"; ctx.fillStyle = "#8A5E0B";
    ctx.fillText("★ FINISH ★", cx(), toScreen(finishY) - ry() - 12);
  }
  drawCoins("front");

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
    ctx.globalAlpha = 1; ctx.font = "800 13px system-ui"; ctx.fillStyle = "#334155";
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
$("pauseCloseBtn").addEventListener("click", togglePause);
$("pauseBtn").addEventListener("click", togglePause);
$("restartBtn").addEventListener("click", restartCurrent);
$("shareBtn1").addEventListener("click", shareResult);
$("shareBtn2").addEventListener("click", shareResult);
["menuBtn1", "menuBtn2", "menuBtn3"].forEach((id) => $(id).addEventListener("click", goMenu));
const soundBtnStart = $("soundBtnStart"), soundToggleBtn = $("soundToggleBtn"), soundToggleBtn2 = $("soundToggleBtn2");
function paintSound() {
  soundBtnStart.textContent = soundOn ? "♪" : "✕"; soundBtnStart.style.opacity = soundOn ? 1 : 0.5;
  const lbl = soundOn ? "SOUND ON 🔊" : "SOUND OFF 🔇";
  soundToggleBtn.textContent = lbl; soundToggleBtn2.textContent = lbl;
}
function toggleSound() { soundOn = !soundOn; store.set("nsd_sound", soundOn ? "1" : "0"); paintSound(); pgSave(); if (soundOn) tone(660, 0.08, "triangle", 0.12); }
soundBtnStart.addEventListener("click", toggleSound);
soundToggleBtn.addEventListener("click", toggleSound);
soundToggleBtn2.addEventListener("click", toggleSound);
paintSound();

/* ---------- menu screens: levels / shop / settings ---------- */
function openScreen(ov) { hideOverlays(); ov.classList.remove("hidden"); }
$("levelsBtn").addEventListener("click", () => { lvlPage = Math.floor((Math.min(best, TOTAL_LEVELS) - 1) / LEVELS_PER_PAGE) || 0; buildLevels(); openScreen(els.levelsOv); tone(660, 0.07, "triangle", 0.1); });
$("shopBtn").addEventListener("click", () => { buildShop(); openScreen(els.shopOv); tone(660, 0.07, "triangle", 0.1); });
$("settingsBtn").addEventListener("click", () => { openScreen(els.settingsOv); tone(660, 0.07, "triangle", 0.1); });
$("levelsHomeBtn").addEventListener("click", goMenu);
$("shopBackBtn").addEventListener("click", goMenu);
$("settingsCloseBtn").addEventListener("click", goMenu);
$("lvlPrev").addEventListener("click", () => { lvlPage = Math.max(0, lvlPage - 1); buildLevels(); });
$("lvlNext").addEventListener("click", () => { lvlPage = Math.min(Math.ceil(TOTAL_LEVELS / LEVELS_PER_PAGE) - 1, lvlPage + 1); buildLevels(); });
document.querySelectorAll(".tab[data-soon]").forEach((t) => t.addEventListener("click", () => toast("🔜 " + t.dataset.soon)));
let resetArmed = false;
$("resetBtn").addEventListener("click", (e) => {
  if (!resetArmed) { resetArmed = true; e.currentTarget.textContent = "⚠ Tap again to erase everything"; setTimeout(() => { resetArmed = false; e.currentTarget.textContent = "Reset progress"; }, 3000); return; }
  ["nsd_level", "nsd_best", "nsd_coins", "nsd_skin", "nsd_owned", "nsd_endless_best", "nsd_daily_done", "nsd_plays", "nsd_sound"].forEach((k) => store.remove(k));
  location.reload();
});

/* ---------- boot: Bridge init/storage restore first, then game, then game_ready ---------- */
(async function boot() {
  resize();
  try { await window.__pgReady; } catch (e) { }
  await pgRestore();
  buildTower("levels");
  buildShop(); buildLevels();
  paintDailySub(); paintSound();
  updateHUD();
  requestAnimationFrame((t) => { lastT = t; frame(t); });
  try {
    if (window.bridge) {
      bridge.setGameLoadingProgress(100);
      bridge.platform.sendMessage("game_ready");
      bridge.platform.on(bridge.EVENT_NAME.PAUSE_STATE_CHANGED, (isPaused) => { if (isPaused && state === "playing") togglePause(); });
      bridge.platform.on(bridge.EVENT_NAME.AUDIO_STATE_CHANGED, (enabled) => { soundOn = !!enabled; paintSound(); });
    }
  } catch (e) { }
})();
setTimeout(() => { if (state === "menu" && window.NSDAds) window.NSDAds.banner(true); }, 1800); // native app only; no-op on web
