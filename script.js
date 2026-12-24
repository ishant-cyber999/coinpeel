/* CoinPeel — Plain Vanilla JavaScript (Zero libraries, zero external assets) */
(() => {
  "use strict";

  /* ==========================================================================
     1. PRIZE CONFIGURATION (Edit weights here — they must sum to 100)
     ========================================================================== */
  const PRIZES = [
    { id: "jackpot", tier: "jackpot", badge: "GRAND JACKPOT", label: "$50", value: 50, title: "Instant Cashback", note: "Top lucky card — claim now", prefix: "JACK", weight: 3,  color: "#d99b16" },
    { id: "epic",    tier: "epic",    badge: "MEGA BONUS",    label: "$20", value: 20, title: "Super Cashback",   note: "Valid on orders above $25", prefix: "MEGA", weight: 10, color: "#6d28d9" },
    { id: "rare",    tier: "rare",    badge: "CASHBACK",      label: "$10", value: 10, title: "Cashback Bonus",   note: "Applies at checkout",       prefix: "PEEL", weight: 22, color: "#0d6e52" },
    { id: "common",  tier: "common",  badge: "WALLET CREDIT", label: "$5",  value: 5,  title: "Coin Credit",      note: "Added to your reward bank", prefix: "COIN", weight: 40, color: "#2563eb" },
    { id: "miss",    tier: "miss",    badge: "FREE PERK",     label: "$0",  value: 0,  title: "Free Shipping",    note: "No cashback — free delivery", prefix: "SHIP", weight: 25, color: "#6b7280" },
  ];

  // Fair 5-Card Deck guarantees at least one solid win in every pack of 5
  const DECK_TEMPLATE = ["rare", "common", "common", "miss", "wild"];
  const TOTAL_WEIGHT = PRIZES.reduce((sum, p) => sum + p.weight, 0);
  const REVEAL_AT = 0.55;   // Auto-reveal when 55% of foil is erased
  const PACK_SIZE = 5;
  const STORAGE_KEY = "coinpeel_v1";

  // Standard Code-39 barcode table (each pattern has 9 bars/spaces, 3 wide)
  const CODE39 = {
    "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn",
    "4": "nnnwwnnnw", "5": "wnnwwnnnn", "6": "nnwwwnnnn", "7": "nnnwnnwnw",
    "8": "wnnwnnwnn", "9": "nnwwnnwnn", "A": "wnnnnwnnw", "B": "nnwnnwnnw",
    "C": "wnwnnwnnn", "D": "nnnnwwnnw", "E": "wnnnwwnnn", "F": "nnwnwwnnn",
    "G": "nnnnnwwnw", "H": "wnnnnwwnn", "I": "nnwnnwwnn", "J": "nnnnwwwnn",
    "K": "wnnnnnnww", "L": "nnwnnnnww", "M": "wnwnnnnwn", "N": "nnnnwnnww",
    "O": "wnnnwnnwn", "P": "nnwnwnnwn", "Q": "nnnnnnwww", "R": "wnnnnnwwn",
    "S": "nnwnnnwwn", "T": "nnnnwnwwn", "U": "wwnnnnnnw", "V": "nwwnnnnnw",
    "W": "wwwnnnnnn", "X": "nwnnwnnnw", "Y": "wwnnwnnnn", "Z": "nwwnwnnnn",
    "-": "nwnnnnwnw", "*": "nwnnwnwnn",
  };

  const HAS_SHA256 = Boolean(window.crypto && window.crypto.subtle);
  const HASH_NAME = HAS_SHA256 ? "SHA-256" : "Local 64-bit Hash";

  /* ==========================================================================
     2. APP STATE & ELEMENT REFERENCES
     ========================================================================== */
  const state = {
    serial: 1,
    packIndex: 0,      // 0..4 inside current pack
    packResults: [],   // labels revealed in current pack
    deckQueue: [],     // shuffled prize IDs for "deck" mode
    mode: "rng",       // "rng" | "deck"
    foil: "gold",      // "gold" | "silver" | "mint"
    soundOn: true,
    totalWon: 0,
    vault: [],
    card: null,        // current card data + commitment hash
    revealed: false,
    scratching: false,
    lastPt: null,
    moves: 0,
    sparks: [],
    confetti: [],
    animId: null,
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    totalWon: $("total-won"),
    packProgress: $("pack-progress"),
    soundBtn: $("sound-btn"),
    iconOn: $("icon-sound-on"),
    iconOff: $("icon-sound-off"),
    packStrip: $("pack-strip"),
    lockDot: $("lock-dot"),
    lockLabel: $("lock-label"),
    lockHash: $("lock-hash"),
    scratchBox: $("scratch-box"),
    rewardLayer: $("reward-layer"),
    rewardBadge: $("reward-badge"),
    rewardSerial: $("reward-serial"),
    rewardValue: $("reward-value"),
    rewardTitle: $("reward-title"),
    rewardNote: $("reward-note"),
    rewardCode: $("reward-code"),
    copyBtn: $("copy-btn"),
    barcode: $("barcode-canvas"),
    foilCanvas: $("foil-canvas"),
    sparkCanvas: $("spark-canvas"),
    confettiCanvas: $("confetti-canvas"),
    progressText: $("progress-text"),
    progressPct: $("progress-pct"),
    progressBar: $("progress-bar"),
    progressFill: $("progress-fill"),
    revealBtn: $("quick-reveal-btn"),
    verifyBtn: $("verify-btn"),
    nextBtn: $("next-btn"),
    verifyMsg: $("verify-msg"),
    modeHint: $("mode-hint"),
    oddsList: $("odds-list"),
    simBtn: $("sim-btn"),
    simOutput: $("sim-output"),
    proofMethod: $("proof-method"),
    proofSerial: $("proof-serial"),
    proofCommit: $("proof-commit"),
    proofPayload: $("proof-payload"),
    proofCheck: $("proof-check"),
    recheckBtn: $("recheck-btn"),
    vaultCount: $("vault-count"),
    vaultList: $("vault-list"),
    clearVaultBtn: $("clear-vault-btn"),
    toast: $("toast"),
  };

  const foilCtx = el.foilCanvas.getContext("2d", { willReadFrequently: true });
  const sparkCtx = el.sparkCanvas.getContext("2d");
  const confettiCtx = el.confettiCanvas.getContext("2d");

  let toastTimer = null;
  let audioCtx = null;
  let noiseBuf = null;
  let lastSfxTime = 0;

  /* ==========================================================================
     3. LOCAL STORAGE (Save total won, vault, and preferences)
     ========================================================================== */
  function loadSaved() {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!data) return;
      if (Number.isInteger(data.serial) && data.serial > 0) state.serial = data.serial;
      if (typeof data.totalWon === "number") state.totalWon = data.totalWon;
      if (Array.isArray(data.vault)) state.vault = data.vault.slice(0, 30);
      if (["gold", "silver", "mint"].includes(data.foil)) state.foil = data.foil;
    } catch {
      // Safe fallback if storage is blocked
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        serial: state.serial,
        totalWon: state.totalWon,
        vault: state.vault,
        foil: state.foil,
      }));
    } catch {
      // Ignore quota errors
    }
  }

  /* ==========================================================================
     4. FAIR RANDOMNESS ENGINE (CSPRNG + Commit–Reveal Hash)
     ========================================================================== */
  // Cryptographically secure uniform float in [0, 1) — never uses Math.random()
  function secureRandom() {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] / 0x100000000;
  }

  function randomHex(bytes) {
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function pickPrizeByWeight(u) {
    let cursor = 0;
    const target = u * TOTAL_WEIGHT;
    for (const prize of PRIZES) {
      cursor += prize.weight;
      if (target < cursor) return prize;
    }
    return PRIZES[PRIZES.length - 1];
  }

  // Fisher–Yates shuffle using secureRandom() for Fair 5-Card Deck mode
  function buildFairDeck() {
    const deck = DECK_TEMPLATE.map((slot) => {
      if (slot === "wild") {
        // 1 wild slot drawn fairly from jackpot/epic/rare
        const r = secureRandom();
        if (r < 0.15) return "jackpot";
        if (r < 0.45) return "epic";
        return "rare";
      }
      return slot;
    });
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(secureRandom() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
  }

  // 32-character bias-free alphabet (256 % 32 === 0), no confusing O/0/I/1
  function makeCode(prefix) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const left = Array.from(bytes.slice(0, 4), (b) => chars[b % 32]).join("");
    const right = Array.from(bytes.slice(4, 8), (b) => chars[b % 32]).join("");
    return `${prefix}-${left}-${right}`;
  }

  // Uses real Web Crypto SHA-256 on HTTPS/localhost; honest 64-bit fallback on file://
  async function hashText(text) {
    if (HAS_SHA256) {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
    }
    let h1 = 0xdeadbeef ^ text.length;
    let h2 = 0x41c6ce57 ^ text.length;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  }

  async function generateCard() {
    const seed = randomHex(12);
    const u = parseInt(seed.slice(0, 8), 16) >>> 0;
    const unit = u / 0x100000000;

    let prize;
    if (state.mode === "deck") {
      if (state.deckQueue.length === 0) state.deckQueue = buildFairDeck();
      const id = state.deckQueue.shift();
      prize = PRIZES.find((p) => p.id === id) || PRIZES[3];
    } else {
      prize = pickPrizeByWeight(unit);
    }

    const code = makeCode(prize.prefix);
    const payload = `${seed}|#${state.serial}|${state.mode}|${prize.id}|${code}`;
    const commit = await hashText(payload);
    return { serial: state.serial, prize, code, unit, payload, commit };
  }

  /* ==========================================================================
     5. CODE-39 BARCODE RENDERER (Real scannable bars drawn on <canvas>)
     ========================================================================== */
  function drawBarcode(code) {
    const ctx = el.barcode.getContext("2d");
    const w = el.barcode.width;
    const h = el.barcode.height;
    const text = `*${code.toUpperCase()}*`;
    const narrow = 1.5;
    const wide = 3.6;

    let units = 12;
    for (const ch of text) {
      const pat = CODE39[ch] || CODE39["-"];
      for (const s of pat) units += s === "w" ? wide : narrow;
      units += narrow;
    }

    const scale = (w - 8) / units;
    ctx.clearRect(0, 0, w, h);
    let x = 4 + 6 * scale;
    ctx.fillStyle = "#151b19";

    for (const ch of text) {
      const pat = CODE39[ch] || CODE39["-"];
      for (let i = 0; i < pat.length; i++) {
        const barW = (pat[i] === "w" ? wide : narrow) * scale;
        if (i % 2 === 0) ctx.fillRect(x, 2, Math.max(0.9, barW), h - 4);
        x += barW;
      }
      x += narrow * scale;
    }
  }

  /* ==========================================================================
     6. METALLIC FOIL DRAWING & SCRATCH ERASING
     ========================================================================== */
  const FOIL_THEMES = {
    gold:   { stops: ["#c48a17", "#fce7a8", "#b98011", "#f4d47c", "#98660c"], ink: "#4a3004", flake: "#f7dc8e" },
    silver: { stops: ["#b8c0cc", "#f1f4f8", "#8f98a6", "#dce2ea", "#6d7685"], ink: "#28323e", flake: "#dfe5ed" },
    mint:   { stops: ["#0f7a5b", "#9fead0", "#0b5e46", "#6dd1b0", "#084836"], ink: "#04291e", flake: "#a7f0d7" },
  };

  function sizeCanvases() {
    const rect = el.scratchBox.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width));
    const h = Math.max(150, Math.round(rect.height));
    el.foilCanvas.width = w;
    el.foilCanvas.height = h;
    el.sparkCanvas.width = w;
    el.sparkCanvas.height = h;
    el.confettiCanvas.width = window.innerWidth;
    el.confettiCanvas.height = window.innerHeight;
  }

  function drawFoil() {
    const w = el.foilCanvas.width;
    const h = el.foilCanvas.height;
    const theme = FOIL_THEMES[state.foil];

    foilCtx.globalCompositeOperation = "source-over";
    foilCtx.clearRect(0, 0, w, h);

    // Metallic gradient base
    const grad = foilCtx.createLinearGradient(0, 0, w, h);
    theme.stops.forEach((c, i) => grad.addColorStop(i / (theme.stops.length - 1), c));
    foilCtx.fillStyle = grad;
    foilCtx.fillRect(0, 0, w, h);

    // Diagonal shine bands
    foilCtx.save();
    foilCtx.strokeStyle = "rgba(255,255,255,0.22)";
    foilCtx.lineWidth = 20;
    for (let x = -h; x < w + h; x += 64) {
      foilCtx.beginPath();
      foilCtx.moveTo(x, 0);
      foilCtx.lineTo(x + h * 0.72, h);
      foilCtx.stroke();
    }
    foilCtx.restore();

    // Brushed foil grain texture
    for (let i = 0; i < 1100; i++) {
      foilCtx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.05)";
      foilCtx.fillRect((i * 73) % w, (i * 41) % h, 8 + (i % 9), 1);
    }

    // Dashed ticket border
    foilCtx.save();
    foilCtx.strokeStyle = "rgba(255,255,255,0.5)";
    foilCtx.lineWidth = 1.6;
    foilCtx.setLineDash([6, 5]);
    foilCtx.strokeRect(12, 12, w - 24, h - 24);
    foilCtx.restore();

    // Center coin emblem + call to action
    const cx = w / 2;
    const cy = h / 2;
    foilCtx.save();
    foilCtx.fillStyle = "rgba(255,255,255,0.34)";
    foilCtx.beginPath();
    foilCtx.arc(cx, cy - 26, 20, 0, Math.PI * 2);
    foilCtx.fill();
    foilCtx.strokeStyle = theme.ink;
    foilCtx.lineWidth = 2;
    foilCtx.stroke();

    foilCtx.fillStyle = theme.ink;
    foilCtx.textAlign = "center";
    foilCtx.textBaseline = "middle";
    foilCtx.font = "800 18px system-ui, -apple-system, sans-serif";
    foilCtx.fillText("$", cx, cy - 25);

    foilCtx.font = "800 21px system-ui, -apple-system, sans-serif";
    foilCtx.fillText("SCRATCH TO REVEAL", cx, cy + 16);

    foilCtx.globalAlpha = 0.78;
    foilCtx.font = "600 12px system-ui, -apple-system, sans-serif";
    foilCtx.fillText("Drag mouse or finger across the foil", cx, cy + 40);
    foilCtx.restore();
  }

  function scratchLine(from, to) {
    foilCtx.save();
    foilCtx.globalCompositeOperation = "destination-out";
    foilCtx.lineCap = "round";
    foilCtx.lineJoin = "round";
    foilCtx.lineWidth = Math.max(36, el.foilCanvas.width * 0.095);
    foilCtx.beginPath();
    if (from) {
      foilCtx.moveTo(from.x, from.y);
      foilCtx.lineTo(to.x, to.y);
      foilCtx.stroke();
    } else {
      foilCtx.arc(to.x, to.y, foilCtx.lineWidth / 2, 0, Math.PI * 2);
      foilCtx.fill();
    }
    foilCtx.restore();

    const speed = from ? Math.hypot(to.x - from.x, to.y - from.y) : 8;
    spawnSparks(to.x, to.y, speed > 14 ? 5 : 2);
    playScratchSfx(speed);
  }

  // Samples every 16th pixel alpha value for fast 60fps progress checks
  function getScratchedRatio() {
    const { width, height } = el.foilCanvas;
    const data = foilCtx.getImageData(0, 0, width, height).data;
    let cleared = 0;
    let sampled = 0;
    for (let i = 3; i < data.length; i += 64) {
      sampled++;
      if (data[i] < 128) cleared++;
    }
    return sampled ? cleared / sampled : 0;
  }

  /* ==========================================================================
     7. WEB AUDIO SFX (Zero external audio files)
     ========================================================================== */
  function getAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
      noiseBuf = audioCtx.createBuffer(1, audioCtx.sampleRate * 0.2, audioCtx.sampleRate);
      const out = noiseBuf.getChannelData(0);
      for (let i = 0; i < out.length; i++) out[i] = Math.random() * 2 - 1;
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playScratchSfx(speed) {
    if (!state.soundOn) return;
    const now = performance.now();
    if (now - lastSfxTime < 45) return;
    lastSfxTime = now;

    const ctx = getAudio();
    if (!ctx || !noiseBuf) return;

    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1700 + Math.min(speed * 20, 1500);
    filter.Q.value = 1.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.min(0.08, 0.025 + speed * 0.002), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.055);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(ctx.currentTime, 0, 0.06);
  }

  function playChime(tier) {
    if (!state.soundOn) return;
    const ctx = getAudio();
    if (!ctx) return;
    const freqs = tier === "miss" ? [320, 260] : tier === "jackpot" ? [523, 659, 784, 1046] : [523, 659, 784];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = tier === "miss" ? "triangle" : "sine";
      osc.frequency.value = f;
      const t = ctx.currentTime + i * 0.08;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.075, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.35);
    });
  }

  /* ==========================================================================
     8. PARTICLES & CONFETTI (Auto-pauses animation loop when idle!)
     ========================================================================== */
  function startAnimLoop() {
    if (state.animId !== null) return;
    const tick = () => {
      // Sparks
      sparkCtx.clearRect(0, 0, el.sparkCanvas.width, el.sparkCanvas.height);
      for (let i = state.sparks.length - 1; i >= 0; i--) {
        const s = state.sparks[i];
        s.x += s.vx; s.y += s.vy; s.vy += 0.14; s.life -= 0.035;
        if (s.life <= 0) { state.sparks.splice(i, 1); continue; }
        sparkCtx.globalAlpha = s.life;
        sparkCtx.fillStyle = s.color;
        sparkCtx.fillRect(s.x, s.y, s.size, s.size * 0.7);
      }
      sparkCtx.globalAlpha = 1;

      // Confetti
      confettiCtx.clearRect(0, 0, el.confettiCanvas.width, el.confettiCanvas.height);
      for (let i = state.confetti.length - 1; i >= 0; i--) {
        const c = state.confetti[i];
        c.x += c.vx; c.y += c.vy; c.vx *= 0.985; c.vy += 0.18; c.rot += c.vr; c.life -= 0.009;
        if (c.life <= 0 || c.y > el.confettiCanvas.height + 20) { state.confetti.splice(i, 1); continue; }
        confettiCtx.save();
        confettiCtx.globalAlpha = Math.min(1, c.life * 1.4);
        confettiCtx.translate(c.x, c.y);
        confettiCtx.rotate(c.rot);
        confettiCtx.fillStyle = c.color;
        confettiCtx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
        confettiCtx.restore();
      }

      if (state.sparks.length > 0 || state.confetti.length > 0) {
        state.animId = requestAnimationFrame(tick);
      } else {
        state.animId = null; // Zero CPU usage when idle
      }
    };
    state.animId = requestAnimationFrame(tick);
  }

  function spawnSparks(x, y, count) {
    const color = FOIL_THEMES[state.foil].flake;
    for (let i = 0; i < count; i++) {
      state.sparks.push({
        x: x + (secureRandom() - 0.5) * 14,
        y: y + (secureRandom() - 0.5) * 14,
        vx: (secureRandom() - 0.5) * 3.2,
        vy: -secureRandom() * 2 - 0.4,
        size: 3 + secureRandom() * 3,
        life: 1,
        color: i % 2 === 0 ? "#ffffff" : color,
      });
    }
    startAnimLoop();
  }

  function spawnConfetti(tier) {
    const count = tier === "jackpot" ? 120 : tier === "epic" ? 85 : 55;
    const rect = el.scratchBox.getBoundingClientRect();
    const ox = rect.left + rect.width / 2;
    const oy = rect.top + rect.height / 2;
    const colors = ["#0d6e52", "#f2c14e", "#2563eb", "#7c3aed", "#e11d48", "#10b981"];

    for (let i = 0; i < count; i++) {
      const a = secureRandom() * Math.PI * 2;
      const spd = 4 + secureRandom() * 8;
      state.confetti.push({
        x: ox, y: oy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 4,
        w: 6 + secureRandom() * 6,
        h: 3 + secureRandom() * 4,
        rot: secureRandom() * Math.PI,
        vr: (secureRandom() - 0.5) * 0.2,
        life: 1,
        color: colors[i % colors.length],
      });
    }
    startAnimLoop();
  }

  /* ==========================================================================
     9. CARD LIFECYCLE, REVEAL & VERIFICATION
     ========================================================================== */
  function updateProgress(ratio) {
    const pct = Math.min(100, Math.round(ratio * 100));
    el.progressPct.textContent = `${pct}%`;
    el.progressFill.style.width = `${pct}%`;
    el.progressBar.setAttribute("aria-valuenow", String(pct));
    if (state.revealed) {
      el.progressText.textContent = "Reward unlocked!";
    } else if (pct === 0) {
      el.progressText.textContent = "Drag across the foil to scratch";
    } else {
      const left = Math.max(0, Math.round(REVEAL_AT * 100) - pct);
      el.progressText.textContent = left > 0 ? `Scratch ${left}% more to reveal` : "Unlocking…";
    }
  }

  function revealCard() {
    if (state.revealed || !state.card) return;
    state.revealed = true;
    state.scratching = false;
    state.lastPt = null;

    const c = state.card;
    el.foilCanvas.classList.add("cleared");
    el.copyBtn.disabled = false;
    el.revealBtn.disabled = true;
    el.verifyBtn.classList.remove("hidden");
    el.recheckBtn.disabled = false;
    el.lockLabel.textContent = "Unlocked • Verify";
    el.proofPayload.textContent = c.payload;
    updateProgress(1);

    // Record result into pack & vault
    state.totalWon += c.prize.value;
    state.packResults[state.packIndex] = c.prize.label;
    state.vault.unshift({
      serial: c.serial,
      label: c.prize.label,
      title: c.prize.title,
      code: c.code,
      color: c.prize.color,
    });
    state.vault = state.vault.slice(0, 30);

    el.nextBtn.textContent = state.packIndex === PACK_SIZE - 1 ? "Open New Pack" : "Next Card";
    save();
    renderStats();
    renderPackStrip();
    renderVault();

    playChime(c.prize.tier);
    if (navigator.vibrate) navigator.vibrate(c.prize.value > 0 ? [30, 40, 30] : 20);
    if (c.prize.value > 0) {
      spawnConfetti(c.prize.tier);
      toast(`Won ${c.prize.label} — ${c.code}`);
    } else {
      toast("Free shipping bonus code unlocked!");
    }
  }

  async function verifyFairness() {
    if (!state.revealed || !state.card) return;
    const recomputed = await hashText(state.card.payload);
    const ok = recomputed === state.card.commit;
    el.proofCheck.textContent = recomputed;
    el.verifyMsg.classList.remove("hidden", "fail");

    if (ok) {
      el.lockDot.classList.add("verified");
      el.lockLabel.textContent = "Verified Fair ✓";
      el.verifyMsg.innerHTML =
        `<strong>Verified!</strong> Recomputed ${HASH_NAME} matches the locked pre-scratch hash ` +
        `<code>${state.card.commit.slice(0, 12)}…</code>.`;
      toast(`${HASH_NAME} verified — card was not altered.`);
    } else {
      el.verifyMsg.classList.add("fail");
      el.verifyMsg.textContent = "Hash mismatch detected.";
    }
  }

  async function loadCard(advance = true) {
    if (advance) {
      state.serial += 1;
      if (state.packIndex >= PACK_SIZE - 1) {
        state.packIndex = 0;
        state.packResults = [];
        state.deckQueue = [];
      } else {
        state.packIndex += 1;
      }
      save();
    }

    state.revealed = false;
    state.scratching = false;
    state.lastPt = null;
    state.moves = 0;

    el.foilCanvas.classList.remove("cleared");
    el.copyBtn.disabled = true;
    el.revealBtn.disabled = false;
    el.verifyBtn.classList.add("hidden");
    el.verifyMsg.classList.add("hidden");
    el.recheckBtn.disabled = true;
    el.lockDot.classList.remove("verified");
    el.lockLabel.textContent = "Result Locked";
    el.lockHash.textContent = "locking…";
    el.proofPayload.textContent = "Scratch to reveal secret seed…";
    el.proofCheck.textContent = "—";
    el.nextBtn.textContent = "Next Card";
    updateProgress(0);

    sizeCanvases();
    drawFoil();
    renderPackStrip();

    const card = await generateCard();
    state.card = card;

    el.rewardLayer.dataset.tier = card.prize.tier;
    el.rewardBadge.textContent = card.prize.badge;
    el.rewardSerial.textContent = `#${String(card.serial).padStart(4, "0")}`;
    el.rewardValue.textContent = card.prize.label;
    el.rewardTitle.textContent = card.prize.title;
    el.rewardNote.textContent = card.prize.note;
    el.rewardCode.textContent = card.code;
    drawBarcode(card.code);

    el.lockHash.textContent = card.commit;
    el.proofMethod.textContent = HAS_SHA256
      ? "SHA-256 + CSPRNG (32-bit)"
      : "Local 64-bit Hash + CSPRNG (file:// mode)";
    el.proofSerial.textContent = `#${String(card.serial).padStart(4, "0")}`;
    el.proofCommit.textContent = card.commit;
    renderStats();
  }

  /* ==========================================================================
     10. UI RENDERING (Stats, Pack Strip, Odds, 1,000-Draw Test, Vault)
     ========================================================================== */
  function renderStats() {
    el.totalWon.textContent = `$${state.totalWon}`;
    const doneCount = state.packResults.filter(Boolean).length;
    el.packProgress.textContent = `${doneCount} / ${PACK_SIZE}`;
    el.vaultCount.textContent = String(state.vault.length);
  }

  function renderPackStrip() {
    el.packStrip.innerHTML = Array.from({ length: PACK_SIZE }, (_, i) => {
      if (state.packResults[i]) return `<div class="ticket done">${state.packResults[i]}</div>`;
      if (i === state.packIndex) return `<div class="ticket active">Card ${i + 1}</div>`;
      return `<div class="ticket">#${i + 1}</div>`;
    }).join("");
  }

  function renderOdds() {
    el.oddsList.innerHTML = PRIZES.map((p) => {
      const pct = Math.round((p.weight / TOTAL_WEIGHT) * 100);
      return `
        <li class="odds-item">
          <div class="odds-top">
            <span class="odds-name"><span class="dot" style="background:${p.color}"></span>${p.label} ${p.title}</span>
            <span class="odds-pct">${pct}%</span>
          </div>
          <div class="odds-track"><div class="odds-fill" style="width:${pct}%;background:${p.color}"></div></div>
        </li>`;
    }).join("");
  }

  function runSimulation() {
    const runs = 1000;
    const counts = Object.fromEntries(PRIZES.map((p) => [p.id, 0]));
    const arr = new Uint32Array(runs);
    crypto.getRandomValues(arr);
    for (let i = 0; i < runs; i++) {
      counts[pickPrizeByWeight(arr[i] / 0x100000000).id]++;
    }
    el.simOutput.classList.remove("hidden");
    el.simOutput.innerHTML = PRIZES.map((p) => {
      const actual = ((counts[p.id] / runs) * 100).toFixed(1);
      const target = ((p.weight / TOTAL_WEIGHT) * 100).toFixed(0);
      return `
        <div class="sim-row">
          <span>${p.label} ${p.title}</span>
          <span class="sim-actual">${actual}% (${counts[p.id]})</span>
          <span class="sim-target">target ${target}%</span>
        </div>`;
    }).join("");
    toast("Completed 1,000 CSPRNG test draws");
  }

  function renderVault() {
    if (!state.vault.length) {
      el.vaultList.innerHTML = `<p class="empty">Scratch a card to save its reward code here.</p>`;
      return;
    }
    el.vaultList.innerHTML = state.vault.map((item) => `
      <div class="vault-item">
        <div>
          <div class="vault-title"><span class="dot" style="background:${item.color}"></span>${item.label} ${item.title}</div>
          <div class="vault-code">${item.code} · #${String(item.serial).padStart(4, "0")}</div>
        </div>
        <button class="vault-copy" type="button" data-code="${item.code}">Copy</button>
      </div>`).join("");
  }

  async function copyCode(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    toast(`Copied ${text}`);
  }

  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("show"), 2500);
  }

  function switchTab(name) {
    document.querySelectorAll(".tab").forEach((t) => {
      const active = t.dataset.tab === name;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".tab-pane").forEach((p) => {
      p.classList.toggle("active", p.id === `pane-${name}`);
    });
  }

  /* ==========================================================================
     11. EVENT LISTENERS (Pointer, Keyboard, Controls)
     ========================================================================== */
  function pointerPos(e) {
    const r = el.foilCanvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (el.foilCanvas.width / r.width),
      y: (e.clientY - r.top) * (el.foilCanvas.height / r.height),
    };
  }

  el.foilCanvas.addEventListener("pointerdown", (e) => {
    if (state.revealed) return;
    e.preventDefault();
    el.foilCanvas.setPointerCapture(e.pointerId);
    state.scratching = true;
    const pt = pointerPos(e);
    state.lastPt = pt;
    scratchLine(null, pt);
    const ratio = getScratchedRatio();
    updateProgress(ratio);
    if (ratio >= REVEAL_AT) revealCard();
  });

  el.foilCanvas.addEventListener("pointermove", (e) => {
    if (!state.scratching || state.revealed) return;
    e.preventDefault();
    const pt = pointerPos(e);
    scratchLine(state.lastPt, pt);
    state.lastPt = pt;
    if (++state.moves % 4 === 0) {
      const ratio = getScratchedRatio();
      updateProgress(ratio);
      if (ratio >= REVEAL_AT) revealCard();
    }
  });

  const endScratch = () => {
    if (!state.scratching) return;
    state.scratching = false;
    state.lastPt = null;
    if (!state.revealed) {
      const ratio = getScratchedRatio();
      updateProgress(ratio);
      if (ratio >= REVEAL_AT) revealCard();
    }
  };
  el.foilCanvas.addEventListener("pointerup", endScratch);
  el.foilCanvas.addEventListener("pointercancel", endScratch);

  // Keyboard accessibility
  el.foilCanvas.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      revealCard();
    }
  });
  window.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() === "n" && !e.metaKey && !e.ctrlKey && state.revealed) {
      loadCard(true);
    }
  });

  el.revealBtn.addEventListener("click", revealCard);
  el.nextBtn.addEventListener("click", () => loadCard(true));
  el.verifyBtn.addEventListener("click", () => { switchTab("proof"); verifyFairness(); });
  el.recheckBtn.addEventListener("click", verifyFairness);
  el.copyBtn.addEventListener("click", () => state.revealed && state.card && copyCode(state.card.code));
  el.simBtn.addEventListener("click", runSimulation);

  el.vaultList.addEventListener("click", (e) => {
    const btn = e.target.closest(".vault-copy");
    if (btn) copyCode(btn.dataset.code);
  });

  el.clearVaultBtn.addEventListener("click", () => {
    state.vault = [];
    state.totalWon = 0;
    state.packResults = [];
    save();
    renderStats();
    renderPackStrip();
    renderVault();
    toast("Vault reset");
  });

  el.soundBtn.addEventListener("click", () => {
    state.soundOn = !state.soundOn;
    el.soundBtn.setAttribute("aria-pressed", String(state.soundOn));
    el.iconOn.classList.toggle("hidden", !state.soundOn);
    el.iconOff.classList.toggle("hidden", state.soundOn);
    toast(state.soundOn ? "Sound on" : "Sound muted");
  });

  document.querySelectorAll(".swatch").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.foil = btn.dataset.foil;
      document.querySelectorAll(".swatch").forEach((b) => b.classList.toggle("active", b === btn));
      save();
      if (!state.revealed) { drawFoil(); updateProgress(0); }
    });
  });

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.mode === btn.dataset.mode) return;
      state.mode = btn.dataset.mode;
      document.querySelectorAll(".mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
      el.modeHint.innerHTML = state.mode === "deck"
        ? "Each 5-card pack is Fisher–Yates shuffled and guarantees at least one $10+ win."
        : "Each card draws independently using <code>crypto.getRandomValues()</code> over fixed odds.";
      state.deckQueue = [];
      state.packIndex = 0;
      state.packResults = [];
      loadCard(true);
      toast(state.mode === "deck" ? "Switched to Fair 5-Card Deck" : "Switched to Pure CSPRNG Odds");
    });
  });

  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => switchTab(t.dataset.tab));
  });

  window.addEventListener("resize", () => {
    el.confettiCanvas.width = window.innerWidth;
    el.confettiCanvas.height = window.innerHeight;
    if (!state.revealed && state.moves === 0) { sizeCanvases(); drawFoil(); }
  });

  /* ==========================================================================
     12. BOOT
     ========================================================================== */
  loadSaved();
  document.querySelectorAll(".swatch").forEach((b) => b.classList.toggle("active", b.dataset.foil === state.foil));
  renderOdds();
  renderVault();
  loadCard(false);
})();
