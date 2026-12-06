/**
 * 音频总线 —— 程序化 BGM 与音效，全部由 WebAudio 合成（零音频资源）。
 *
 * 本模块最重要的职责不是好听，而是 **duck()**。
 *
 * 有据可查的失败案例：Skyrim 的 Kinect 龙吼演示，公开记录的失败原因是
 * 「游戏内的雨声与音箱把玩家的人声盖住了」，玩家必须重复喊好几次。
 * 茶杯头风格的战斗音轨是满的、密的，如果不在录音窗口压低它，
 * 识别错误率会在最关键的瞬间飙升 —— 而我们的原则是不许把识别失败
 * 算到学习者头上，所以最好的办法是从源头减少它。
 */

/** BGM 音量档位 */
const VOL = { full: 0.16, ducked: 0.035 };

export function createAudioBus(opt = {}) {
  const log = opt.log ?? (() => {});
  const state = {
    ctx: null,
    masterGain: null,
    musicGain: null,
    sfxGain: null,
    ducked: false,
    musicOn: opt.music !== false,
    musicTimer: 0,
    step: 0,
    ready: false,
    error: null
  };

  function ensure() {
    if (state.ctx) return state.ctx;
    const Ctx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!Ctx) { state.error = '这个浏览器不支持 WebAudio'; return null; }
    try {
      state.ctx = new Ctx();
      state.masterGain = state.ctx.createGain();
      state.masterGain.gain.value = 0.9;
      state.masterGain.connect(state.ctx.destination);

      state.musicGain = state.ctx.createGain();
      state.musicGain.gain.value = state.musicOn ? VOL.full : 0;
      state.musicGain.connect(state.masterGain);

      state.sfxGain = state.ctx.createGain();
      state.sfxGain.gain.value = 0.35;
      state.sfxGain.connect(state.masterGain);
      state.ready = true;
    } catch (e) {
      state.error = e?.message ?? String(e);
      log('WebAudio 初始化失败', { error: state.error });
    }
    return state.ctx;
  }

  /**
   * 压低 / 恢复音乐。
   * 用 setTargetAtTime 做平滑过渡而不是直接赋值 —— 突变会让人声录音的开头
   * 被一个「咔哒」污染，反而干扰识别。
   */
  function duck(on) {
    state.ducked = Boolean(on);
    const ctx = ensure();
    if (!ctx || !state.musicGain) return;
    const target = !state.musicOn ? 0 : (on ? VOL.ducked : VOL.full);
    try {
      state.musicGain.gain.setTargetAtTime(target, ctx.currentTime, 0.08);
    } catch {
      state.musicGain.gain.value = target;
    }
  }

  /** 一个短促的合成音符 */
  function tone(freq, dur, type = 'triangle', when = 0, gain = 0.3) {
    const ctx = ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(state.sfxGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  /** 噪声脉冲，用于「被打到」 */
  function noise(dur = 0.18, gain = 0.25) {
    const ctx = ensure();
    if (!ctx) return;
    const n = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = gain;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1200;
    src.connect(filter);
    filter.connect(g);
    g.connect(state.sfxGain);
    src.start();
  }

  /**
   * 村民挨打那声「哼」：锯齿波从 260Hz 快速滑到 110Hz，
   * 再过一道带通（Q=6）滤出鼻音共振 —— 比单纯的方波更接近那种闷闷的鼻音。
   */
  /** 受击采样（从用户提供的录屏里提取，见 web/assets/sfx/villager-hurt.wav） */
  let hurtBuf = null;
  let hurtLoading = null;
  function loadHurtSample() {
    if (hurtBuf || hurtLoading) return;
    const ctx = ensure();
    if (!ctx) return;
    hurtLoading = fetch('assets/sfx/villager-hurt.wav')
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? ctx.decodeAudioData(b) : null))
      .then((buf) => { if (buf) hurtBuf = buf; })
      .catch(() => { /* 加载失败就继续用合成音 */ });
  }

  function villagerHurt() {
    const ctx = ensure();
    if (!ctx) return;
    if (hurtBuf) {
      const src = ctx.createBufferSource();
      src.buffer = hurtBuf;
      const g = ctx.createGain();
      g.gain.value = 0.9;
      src.connect(g);
      g.connect(state.sfxGain);
      src.start();
      return;
    }
    loadHurtSample();
    // 采样还没就绪（第一次受击）时用合成音顶上，避免没声音
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const bp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(260, t0);
    osc.frequency.exponentialRampToValueAtTime(110, t0 + 0.18);
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520, t0);
    bp.frequency.exponentialRampToValueAtTime(360, t0 + 0.18);
    bp.Q.value = 6;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.34, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
    osc.connect(bp);
    bp.connect(g);
    g.connect(state.sfxGain);
    osc.start(t0);
    osc.stop(t0 + 0.22);
  }

  const SFX = {
    /** 命中 Boss */
    hit: () => { tone(660, 0.12, 'square', 0, 0.22); tone(990, 0.1, 'square', 0.05, 0.16); },
    /** 暴击 */
    crit: () => { tone(880, 0.1, 'square', 0, 0.25); tone(1320, 0.12, 'square', 0.06, 0.2); tone(1760, 0.16, 'square', 0.12, 0.16); },
    /** 弹幕发射 */
    barrage: () => { tone(180, 0.2, 'sawtooth', 0, 0.14); tone(140, 0.28, 'sawtooth', 0.06, 0.12); },
    /** 进入僵直 */
    stagger: () => { tone(300, 0.3, 'triangle', 0, 0.2); tone(400, 0.3, 'triangle', 0.1, 0.18); tone(600, 0.4, 'triangle', 0.2, 0.16); },
    /** 玩家受击：村民那声短促的「哼」（合成，非原版采样） */
    hurt: () => villagerHurt(),
    /** 胜利 */
    victory: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, 'triangle', i * 0.12, 0.22)); },
    /** 失败（软失败，刻意用柔和音色，避免挫败感） */
    fail: () => { [392, 330, 262].forEach((f, i) => tone(f, 0.4, 'sine', i * 0.16, 0.18)); },
    /** 招架成功 */
    parry: () => { tone(1200, 0.09, 'square', 0, 0.2); tone(1600, 0.1, 'square', 0.04, 0.14); }
  };

  function play(name) {
    const fn = SFX[name];
    if (!fn) return;
    ensure();
    try { fn(); } catch (e) { log('音效播放失败', { name, error: e?.message }); }
  }

  /* ── 极简程序化 BGM：一个 8 分音符的循环低音 + 稀疏旋律 ── */

  const BASS = [110, 110, 146.83, 146.83, 164.81, 164.81, 130.81, 130.81];
  const LEAD = [0, 440, 0, 523.25, 0, 466.16, 0, 392];

  function musicStep() {
    if (!state.musicOn || !state.ready) return;
    const ctx = state.ctx;
    const i = state.step % BASS.length;
    const t0 = ctx.currentTime;
    // 低音
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = BASS[i];
    const bp = ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.value = 380;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.5, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
    osc.connect(bp); bp.connect(g); g.connect(state.musicGain);
    osc.start(t0); osc.stop(t0 + 0.26);
    // 旋律（稀疏，避免盖住人声频段的高次谐波）
    if (LEAD[i]) {
      const o2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      o2.type = 'triangle';
      o2.frequency.value = LEAD[i];
      g2.gain.setValueAtTime(0, t0);
      g2.gain.linearRampToValueAtTime(0.16, t0 + 0.03);
      g2.gain.exponentialRampToValueAtTime(0.001, t0 + 0.3);
      o2.connect(g2); g2.connect(state.musicGain);
      o2.start(t0); o2.stop(t0 + 0.32);
    }
    state.step++;
  }

  function startMusic() {
    ensure();
    if (!state.ready || state.musicTimer) return;
    state.musicTimer = setInterval(musicStep, 280);
    log('BGM 已启动');
  }

  function stopMusic() {
    clearInterval(state.musicTimer);
    state.musicTimer = 0;
  }

  function setMusicOn(on) {
    state.musicOn = Boolean(on);
    if (!on) duck(false);
    if (state.musicGain && state.ctx) {
      state.musicGain.gain.setTargetAtTime(on ? (state.ducked ? VOL.ducked : VOL.full) : 0, state.ctx.currentTime, 0.1);
    }
    if (on) startMusic(); else stopMusic();
  }

  return {
    play, duck, startMusic, stopMusic, setMusicOn,
    get state() { return state; },
    describe() {
      return {
        ready: state.ready,
        musicOn: state.musicOn,
        ducked: state.ducked,
        error: state.error,
        note: '录音期间自动压低 BGM（Skyrim Kinect 演示的失败原因就是游戏内音频盖住人声）'
      };
    }
  };
}
