// 纯真实网上 MP3/WAV 音效与角色专属语音管理器（零合成器！双总线防冲突 + 严格按角色隔离语音包）

export const SFX_KEYS = new Set([
  "radar_ping",
  "mood_down",
  "bonk",
  "boom",
  "error",
  "wow",
  "victory"
]);

// 严格按角色隔离的官方专属语音包（每个角色只能播放自己的语音，绝不串台！）
export const VOICE_PACKS = {
  mambo: {
    start:   ["mambo", "mambo_eieimun", "mambo_go", "mambo_alt"],
    happy:   ["mambo_happy", "mambo_cheer", "mambo_laugh"],
    bonk:    ["mambo_bonk", "mambo_panic"],
    alert:   ["mambo_no_way", "mambo_panic"],
    curious: ["mambo_curious", "mambo"]
  },
  teio: {
    start:   ["teio_start", "teio_go", "teio_depart", "teio_hachimi"],
    happy:   ["teio_proud", "teio_happy"],
    bonk:    ["teio_bonk", "teio_frustrated"],
    alert:   ["teio_arere", "teio_frustrated"],
    curious: ["teio_curious", "teio_arere", "teio_hachimi"]
  },
  goldship: {
    start:   ["goldship_start", "goldship_depart", "goldship_excited"],
    happy:   ["goldship_happy", "goldship_easy"],
    bonk:    ["goldship_bonk", "goldship_panic", "goldship_scream"],
    alert:   ["goldship_alert", "goldship_panic"],
    taunt:   ["goldship_dropkick", "goldship_taunt", "goldship_excited"],
    curious: ["goldship_huh", "goldship_excited"]
  }
};

// 自动构建 key -> ownerRole 反向映射表，确保任何单条语音调用都能严格识别所属角色
export const VOICE_KEY_ROLE = {};
for (const [role, moods] of Object.entries(VOICE_PACKS)) {
  for (const keys of Object.values(moods)) {
    for (const k of keys) {
      VOICE_KEY_ROLE[k] = role;
    }
  }
}

export class AudioBank {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.voiceBus = null;
    this.sfxBus = null;
    this.mediaDest = null;

    this.buffers = new Map();
    this.activeSfxSources = new Set();
    // 严格单槽位独占语音状态：同一时间全站最多只允许 1 条角色语音发声！
    this.activeVoice = null;
    this.pendingVoiceTimer = null;
    this.pendingVoicePriority = 0;
    this.lastVoiceStartMs = 0;
    this.lastPlayedAt = new Map();
    this.moodCursor = new Map();
    this.voiceHistory = [];

    this.enabled = true;
    this.volume = 0.85;
    this.loadedList = [];

    // 40 条 100% 真实下载 MP3 素材（33 条纯角色官方语音 + 7 条无语音纯净效果音）
    this.manifest = {
      // === 诗歌剧 / Matikanetannhauser (11 条纯正专属语音) ===
      mambo:            "./assets/audio/mambo.mp3",
      mambo_alt:        "./assets/audio/mambo_alt.mp3",
      mambo_eieimun:    "./assets/audio/mambo_eieimun.mp3",
      mambo_go:         "./assets/audio/mambo_go.mp3",
      mambo_happy:      "./assets/audio/mambo_happy.mp3",
      mambo_cheer:      "./assets/audio/mambo_cheer.mp3",
      mambo_laugh:      "./assets/audio/mambo_laugh.mp3",
      mambo_bonk:       "./assets/audio/mambo_bonk.mp3",
      mambo_panic:      "./assets/audio/mambo_panic.mp3",
      mambo_no_way:     "./assets/audio/mambo_no_way.mp3",
      mambo_curious:    "./assets/audio/mambo_curious.mp3",

      // === 东海帝王 / Tokai Teio (10 条纯正专属语音) ===
      teio_hachimi:     "./assets/audio/teio_hachimi.mp3",
      teio_arere:       "./assets/audio/teio_arere.mp3",
      teio_start:       "./assets/audio/teio_start.mp3",
      teio_go:          "./assets/audio/teio_go.mp3",
      teio_depart:      "./assets/audio/teio_depart.mp3",
      teio_happy:       "./assets/audio/teio_happy.mp3",
      teio_proud:       "./assets/audio/teio_proud.mp3",
      teio_bonk:        "./assets/audio/teio_bonk.mp3",
      teio_frustrated:  "./assets/audio/teio_frustrated.mp3",
      teio_curious:     "./assets/audio/teio_curious.mp3",

      // === 黄金船 / Gold Ship (12 条纯正专属语音) ===
      goldship_start:    "./assets/audio/goldship_start.mp3",
      goldship_depart:   "./assets/audio/goldship_depart.mp3",
      goldship_excited:  "./assets/audio/goldship_excited.mp3",
      goldship_dropkick: "./assets/audio/goldship_dropkick.mp3",
      goldship_taunt:    "./assets/audio/goldship_taunt.mp3",
      goldship_happy:    "./assets/audio/goldship_happy.mp3",
      goldship_easy:     "./assets/audio/goldship_easy.mp3",
      goldship_bonk:     "./assets/audio/goldship_bonk.mp3",
      goldship_panic:    "./assets/audio/goldship_panic.mp3",
      goldship_huh:      "./assets/audio/goldship_huh.mp3",
      goldship_alert:    "./assets/audio/goldship_alert.mp3",
      goldship_scream:   "./assets/audio/goldship_scream.mp3",

      // === 通用无语音纯提示音效 (7 条) ===
      radar_ping:       "./assets/audio/radar_ping.mp3",
      mood_down:        "./assets/audio/mood_down.mp3",
      bonk:             "./assets/audio/bonk.mp3",
      boom:             "./assets/audio/boom.mp3",
      error:            "./assets/audio/error.mp3",
      wow:              "./assets/audio/wow.mp3",
      victory:          "./assets/audio/victory.mp3"
    };
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      this.voiceBus = this.ctx.createGain();
      this.voiceBus.gain.value = 1.0;
      this.voiceBus.connect(this.masterGain);

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 0.85;
      this.sfxBus.connect(this.masterGain);

      this.masterGain.connect(this.ctx.destination);
      this.mediaDest = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(this.mediaDest);
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  async preloadAll() {
    const ctx = this.ensureContext();
    const entries = Object.entries(this.manifest);
    this.loadedList = [];
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await ctx.decodeAudioData(arr);
          this.buffers.set(key, buf);
          this.loadedList.push(key);
        } catch (err) {
          console.warn(`[AudioBank] Failed to load ${key}:`, err);
        }
      })
    );
    return this.loadedList;
  }

  // 支持用户拖入/选择自己的 MP3/WAV 声库替换任意槽位
  async loadCustomFile(key, file) {
    const ctx = this.ensureContext();
    const arr = await file.arrayBuffer();
    const buf = await ctx.decodeAudioData(arr);
    this.buffers.set(key, buf);
    return true;
  }

  isVoiceKey(key) {
    return !SFX_KEYS.has(key);
  }

  getVoiceOwner(key) {
    return VOICE_KEY_ROLE[key] || null;
  }

  cancelPendingVoice() {
    if (this.pendingVoiceTimer !== null) {
      clearTimeout(this.pendingVoiceTimer);
      this.pendingVoiceTimer = null;
    }
    this.pendingVoicePriority = 0;
  }

  // 优雅淡出当前正在播放的语音（30ms 无爆音淡出），确保新旧两条语音绝对零时间重叠！
  stopVoice(fadeSec = 0.03) {
    this.cancelPendingVoice();
    const cur = this.activeVoice;
    if (!cur) return 0;
    this.activeVoice = null;

    const ctx = this.ctx;
    if (!ctx) {
      try { cur.src.stop(); } catch (_) {}
      return 0;
    }
    const now = ctx.currentTime;
    const fade = Math.max(0.005, fadeSec);
    try {
      cur.src.onended = null;
      cur.gain.gain.cancelScheduledValues(now);
      cur.gain.gain.setValueAtTime(Math.max(0.0001, cur.gain.gain.value), now);
      cur.gain.gain.linearRampToValueAtTime(0.0001, now + fade);
      cur.src.stop(now + fade + 0.004);
    } catch (_) {}
    return fade + 0.005;
  }

  isVoicePlaying() {
    if (!this.activeVoice || !this.ctx) return false;
    if (this.ctx.currentTime >= this.activeVoice.endAt - 0.01) {
      this.activeVoice = null;
      return false;
    }
    return true;
  }

  getActiveVoiceCount() {
    return this.isVoicePlaying() ? 1 : 0;
  }

  /**
   * 独占语音通道播放：全站任意时刻最多只允许 1 条角色语音发声！
   * - priority: 1=低优提示(雷达发现/旁白)，2=普通互动(空降/动作)，3=起跑指令，4=关键事件(撞车/焊死/冲线)，5=用户手动试听
   * - interrupt: 若已有语音在播，仅当 priority >= 当前优先级 且 interrupt=true 时平滑淡出旧语音后无缝切入，否则静默跳过绝不叠音！
   */
  playVoice(
    key,
    {
      volume = 1.0,
      cooldownMs = 260,
      maxDuration = null,
      priority = 2,
      interrupt = true,
      minVoiceGapMs = 140,
      force = false
    } = {}
  ) {
    if (!this.enabled) return null;
    const buf = this.buffers.get(key);
    if (!buf) return null;

    const nowMs = performance.now();
    if (!force && this.lastPlayedAt.has(key)) {
      const last = this.lastPlayedAt.get(key);
      if (nowMs - last < cooldownMs) return null;
    }

    const ctx = this.ensureContext();
    let startDelaySec = 0;
    let interruptedPrev = false;

    if (this.isVoicePlaying()) {
      const cur = this.activeVoice;
      const elapsedMs = nowMs - this.lastVoiceStartMs;
      // 防止同一帧/极短时间内（如双图同时触发）两条同优先级语音互相抢麦！
      if (!force && priority === cur.priority && elapsedMs < minVoiceGapMs) {
        return null;
      }
      if (force || (interrupt && priority >= cur.priority)) {
        startDelaySec = this.stopVoice(0.028);
        interruptedPrev = true;
      } else {
        // 当前有更高优先级语音（或不允许打断），静默放弃本次低优语音，保证零冲突！
        return null;
      }
    } else {
      // 若当前有更高优先级的待播语音（如刚触发的撞车/冲线序列），低优语音不许抢占它！
      if (this.pendingVoiceTimer !== null && !force && priority < this.pendingVoicePriority) {
        return null;
      }
      this.cancelPendingVoice();
    }

    this.lastPlayedAt.set(key, nowMs);
    this.lastVoiceStartMs = nowMs;

    const startAt = ctx.currentTime + startDelaySec;
    const rawDur = buf.duration || 1.2;
    const playDur = maxDuration && maxDuration > 0 && rawDur > maxDuration ? maxDuration : rawDur;
    const endAt = startAt + playDur;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.setValueAtTime(volume, startAt);

    src.connect(g);
    g.connect(this.voiceBus);

    const record = {
      src,
      gain: g,
      key,
      role: this.getVoiceOwner(key),
      priority,
      startedAt: startAt,
      endAt
    };
    this.activeVoice = record;

    src.onended = () => {
      if (this.activeVoice === record) {
        this.activeVoice = null;
      }
    };

    if (playDur < rawDur) {
      const fadeStart = Math.max(startAt, endAt - 0.14);
      g.gain.setValueAtTime(volume, fadeStart);
      g.gain.linearRampToValueAtTime(0.0001, endAt);
      src.start(startAt, 0, playDur);
    } else {
      src.start(startAt);
    }

    this.voiceHistory.push({
      key,
      role: record.role,
      priority,
      interruptedPrev,
      atMs: Math.round(nowMs)
    });
    if (this.voiceHistory.length > 40) this.voiceHistory.shift();

    return src;
  }

  /**
   * 角色严格隔离语音路由：按角色名 ("mambo" | "teio" | "goldship") + 情绪 ("start" | "happy" | "bonk" | "alert" | "taunt" | "curious")
   * 仅从该角色自己的官方语音包中轮播选取，绝不串用其他角色的语音！
   */
  pickRoleKey(role, mood = "start") {
    const pack = VOICE_PACKS[role];
    if (!pack) return null;
    const pool = pack[mood] || pack.start || Object.values(pack)[0] || [];
    const loadedPool = pool.filter(k => this.buffers.has(k));
    const candidates = loadedPool.length ? loadedPool : pool;
    if (!candidates.length) return null;

    const cursorKey = `${role}:${mood}`;
    const idx = this.moodCursor.get(cursorKey) || 0;
    const chosen = candidates[idx % candidates.length];
    this.moodCursor.set(cursorKey, (idx + 1) % candidates.length);
    return chosen;
  }

  playRoleVoice(role, mood = "start", opts = {}) {
    const key = this.pickRoleKey(role, mood);
    if (!key) return null;
    return this.playVoice(key, opts);
  }

  /**
   * 通用非人声效果音通道（radar_ping / bonk / boom / error / mood_down / victory / wow）
   * 与角色语音通道分离，绝不抢占语音独占槽，同时做防连点冷却保护。
   */
  playSfx(key, { volume = 0.85, cooldownMs = 160, maxDuration = null, force = false } = {}) {
    if (!this.enabled) return null;
    const buf = this.buffers.get(key);
    if (!buf) return null;

    const nowMs = performance.now();
    if (!force && this.lastPlayedAt.has(key)) {
      const last = this.lastPlayedAt.get(key);
      if (nowMs - last < cooldownMs) return null;
    }
    this.lastPlayedAt.set(key, nowMs);

    const ctx = this.ensureContext();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = volume;
    src.connect(g);
    g.connect(this.sfxBus);

    this.activeSfxSources.add(src);
    src.onended = () => {
      this.activeSfxSources.delete(src);
    };
    if (maxDuration && maxDuration > 0 && buf.duration > maxDuration) {
      const now = ctx.currentTime;
      g.gain.setValueAtTime(volume, now + Math.max(0, maxDuration - 0.14));
      g.gain.linearRampToValueAtTime(0.0001, now + maxDuration);
      src.start(0, 0, maxDuration);
    } else {
      src.start(0);
    }
    return src;
  }

  /**
   * 先响短效果音（如 bonk / error / victory），再在极短错峰后播单条角色专属语音；
   * 若期间有更高优先级语音或 stopAll() 被调用，自动取消待播语音，绝不串音或冲突！
   */
  playSfxThenVoice(sfxKey, role, mood, {
    sfxVolume = 0.72,
    sfxMaxDuration = 1.4,
    voiceDelayMs = 150,
    voiceVolume = 1.0,
    voiceMaxDuration = 2.4,
    priority = 4,
    interrupt = true
  } = {}) {
    if (!this.enabled) return;
    if (sfxKey) {
      this.playSfx(sfxKey, { volume: sfxVolume, maxDuration: sfxMaxDuration, cooldownMs: 120 });
    }

    // 若当前已有更高优先级语音在播（或排队中），只播纯效果音，不强行打断也不叠音！
    const voiceBlocked = this.isVoicePlaying() && (!interrupt || priority < this.activeVoice.priority);
    const pendingBlocked = this.pendingVoiceTimer !== null && priority < this.pendingVoicePriority;
    if (voiceBlocked || pendingBlocked) return;

    if (this.isVoicePlaying()) {
      this.stopVoice(0.028);
    } else {
      this.cancelPendingVoice();
    }

    this.pendingVoicePriority = priority;
    this.pendingVoiceTimer = setTimeout(() => {
      this.pendingVoiceTimer = null;
      this.pendingVoicePriority = 0;
      this.playRoleVoice(role, mood, {
        volume: voiceVolume,
        maxDuration: voiceMaxDuration,
        priority,
        interrupt
      });
    }, Math.max(0, voiceDelayMs));
  }

  // 兼容直接按 key 播放（如侧栏音效板试听）：自动分流到独占语音总线或非人声 SFX 总线！
  play(key, opts = {}) {
    if (this.isVoiceKey(key)) {
      return this.playVoice(key, opts);
    }
    return this.playSfx(key, opts);
  }

  stopAll() {
    this.stopVoice(0.015);
    for (const s of this.activeSfxSources) {
      try { s.stop(); } catch (_) {}
    }
    this.activeSfxSources.clear();
  }

  setEnabled(v) {
    this.enabled = !!v;
    if (!this.enabled) this.stopAll();
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1.5, v));
    if (this.masterGain) this.masterGain.gain.value = this.volume;
  }

  getRecordStream() {
    this.ensureContext();
    return this.mediaDest ? this.mediaDest.stream : null;
  }
}
