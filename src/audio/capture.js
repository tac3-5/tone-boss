/**
 * 音频采集与实时基频分析。
 *
 * 两条硬性工程约束（都有实测依据，不要图省事改掉）：
 *
 *  1. **必须力争 16 kHz 上下文。** Vosk 的中文模型 mfcc 是按 16k 训的；
 *     vosk-browser 在喂入采样率与构造时不符时会**静默重建**识别器，
 *     结果是识别质量悄悄变差。SOE 也硬性要求 16 kHz。
 *     所以这里优先用 `new AudioContext({ sampleRate: 16000 })`，
 *     失败（部分浏览器/设备不支持）才退回原生采样率，并在诊断面板里如实标注。
 *
 *  2. **必须关掉 AGC / 降噪 / 回声消除。** 它们会扭曲基频轨迹，
 *     而声调评测看的就是基频轨迹。开着降噪做声调评分等于自己毁掉证据。
 *     代价是录音里会有底噪 —— 这部分交给识别层和宽容匹配去处理，
 *     因为「机器嫌吵」不该变成「学习者念错」。
 */

import { detectF0, fixOctave, median5, f0ToLevel, TONE_K } from '../score/tone.js';

const PREFERRED_RATE = 16000;

/**
 * 创建音频采集器。
 * @param {{onFrame?:(info:{rms:number,f0:number,level:number|null,clarity:number})=>void, log?:(m:string,d?:any)=>void}} [opt]
 */
export function createCapture(opt = {}) {
  const log = opt.log ?? (() => {});
  const state = {
    ctx: null,
    stream: null,
    source: null,
    analyser: null,
    /** 实际生效的采样率。=== 16000 时最理想。 */
    sampleRate: 0,
    nativeSampleRate: 0,
    isPreferredRate: false,
    ready: false,
    running: false,
    rafId: 0,
    /** 实时基频历史（供录制结束后做 DTW） */
    trace: [],
    t0: 0,
    f0Hist: [],
    lastF0: -1,
    /** 同时保留原始样本用于网络评测（SOE / Vosk 流式） */
    pcm: [],
    pcmSamples: 0,
    granted: false,
    error: null
  };

  let rawBuf = null;
  let decBuf = null;
  let decim = 1;
  let effSr = 16000;

  async function init() {
    if (state.ready) {
      if (state.ctx && state.ctx.state === 'suspended') await state.ctx.resume();
      return state;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('这个浏览器不支持麦克风采集（getUserMedia）。请用 Chrome / Edge / Safari，并通过 http(s) 或 localhost 打开。');
    }

    // ① 先申请权限。权限被拒时不要尝试创建 AudioContext，避免留下悬挂上下文。
    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1
      }
    });
    state.granted = true;

    // ② 力争 16 kHz 上下文
    const Ctx = window.AudioContext || window.webkitAudioContext;
    try {
      state.ctx = new Ctx({ sampleRate: PREFERRED_RATE });
      state.isPreferredRate = Math.abs(state.ctx.sampleRate - PREFERRED_RATE) < 1;
    } catch (e) {
      state.ctx = new Ctx();
      state.isPreferredRate = false;
      log('AudioContext 不支持指定 16kHz，退回原生采样率', { native: state.ctx.sampleRate });
    }
    state.sampleRate = state.ctx.sampleRate;
    state.nativeSampleRate = state.sampleRate;
    if (state.ctx.state === 'suspended') await state.ctx.resume();

    state.source = state.ctx.createMediaStreamSource(state.stream);
    state.analyser = state.ctx.createAnalyser();
    state.analyser.fftSize = 2048;
    state.analyser.smoothingTimeConstant = 0;
    state.source.connect(state.analyser);

    rawBuf = new Float32Array(state.analyser.fftSize);
    decim = Math.max(1, Math.round(state.sampleRate / PREFERRED_RATE));
    effSr = state.sampleRate / decim;
    decBuf = new Float32Array(Math.floor(rawBuf.length / decim));

    state.ready = true;
    log('音频就绪', {
      sampleRate: state.sampleRate,
      isPreferredRate: state.isPreferredRate,
      decim,
      effectiveRate: effSr
    });
    return state;
  }

  function decimate() {
    const n = decBuf.length;
    for (let i = 0; i < n; i++) {
      let s = 0;
      const base = i * decim;
      for (let k = 0; k < decim; k++) s += rawBuf[base + k];
      decBuf[i] = s / decim;
    }
    return decBuf;
  }

  /** 主循环：抽帧 -> 求 F0 -> 平滑 -> 记入 trace 与 pcm */
  function loop() {
    if (!state.running) return;
    state.rafId = requestAnimationFrame(loop);
    if (!state.analyser) return;

    state.analyser.getFloatTimeDomainData(rawBuf);
    const now = performance.now() / 1000;

    // 保存原始样本（用于 SOE 评测 / Vosk 流式）。即使在静音时也照收 ——
    // 由识别层自己判断，采集层不做有损的「静音裁剪」决策。
    state.pcm.push(new Float32Array(rawBuf));

    const dec = decimate();
    const { f0, rms, clarity } = detectF0(dec, effSr);

    let smooth = -1;
    if (f0 > 0) {
      const fixed = fixOctave(f0, state.lastF0);
      state.f0Hist.push(fixed);
      if (state.f0Hist.length > 5) state.f0Hist.shift();
      smooth = median5(state.f0Hist);
      state.lastF0 = smooth;
    } else {
      state.f0Hist.length = 0;
      state.lastF0 = -1;
    }

    if (smooth > 0) {
      state.trace.push({ f0: smooth, t: now - state.t0 });
    }

    const info = {
      rms,
      f0: smooth,
      clarity,
      level: smooth > 0 ? f0ToLevel(smooth, state.range?.lo ?? TONE_K.DEFAULT_LO, state.range?.hi ?? TONE_K.DEFAULT_HI) : null
    };
    state.lastFrame = info;
    if (opt.onFrame) opt.onFrame(info);
  }

  /** 开始采集。range 用于把 F0 映射到五度层级（实时曲线显示）。 */
  async function start(range) {
    await init();
    state.range = range ?? state.range;
    state.trace = [];
    state.pcm = [];
    state.f0Hist = [];
    state.lastF0 = -1;
    state.t0 = performance.now() / 1000;
    state.running = true;
    cancelAnimationFrame(state.rafId);
    loop();
    return state;
  }

  /** 停止采集并返回这一段的结果 */
  function stop() {
    state.running = false;
    cancelAnimationFrame(state.rafId);
    const samples = mergePcm(state.pcm);
    const out = {
      trace: state.trace.slice(),
      samples,
      sampleRate: effSr,
      nativeSamples: samples,
      durationSec: samples.length / effSr,
      voicedFrames: state.trace.length
    };
    state.pcm = [];
    return out;
  }

  /**
   * 判断这一段里到底有没有人声。
   *
   * 这个判断必须宽容：宁可认为「有声音但没听清」，也不要判成「你没说话」，
   * 因为两者的游戏后果完全不同（前者给伤害，后者给重来）。
   * 所以条件只看「有没有足够多的可用基频帧」，不看响度大小。
   *
   * @param {{trace:object[], durationSec:number}} seg
   * @param {{minVoicedFrames?:number, minRatio?:number}} [opt]
   */
  function hasVoice(seg, o = {}) {
    const minFrames = o.minVoicedFrames ?? TONE_K.MIN_VOICED;
    const minRatio = o.minRatio ?? TONE_K.VOICED_RATIO;
    const voiced = seg?.trace?.length ?? 0;
    if (voiced >= minFrames) return true;
    if (voiced >= 3 && seg?.durationSec > 0) {
      // 短促的单字（如「妈」只有约 0.4 秒）帧数天然少，用占比兜底
      return (voiced * 0.016) / seg.durationSec >= minRatio;
    }
    return false;
  }

  function dispose() {
    state.running = false;
    cancelAnimationFrame(state.rafId);
    try { state.stream?.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
    try { state.ctx?.close(); } catch { /* ignore */ }
    state.ready = false;
    state.granted = false;
    state.ctx = null;
    state.stream = null;
    state.analyser = null;
  }

  return {
    init, start, stop, hasVoice, dispose,
    get state() { return state; },
    get sampleRate() { return state.sampleRate; },
    get trace() { return state.trace; },
    get isPreferredRate() { return state.isPreferredRate; },
    /** 诊断信息（不含任何音频内容） */
    describe() {
      return {
        sampleRate: state.sampleRate,
        isPreferredRate: state.isPreferredRate,
        ready: state.ready,
        granted: state.granted,
        error: state.error
      };
    }
  };
}

/** 把分块 PCM 拼成一段连续的 Float32Array */
function mergePcm(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

/**
 * 音域校准：让学习者各拖长说一次低音和高音「啊」。
 * 分成两步，因为一次录音里同时拿到可靠的最低和最高音不现实。
 */
export function createCalibration() {
  const buf = { low: [], high: [] };
  return {
    reset() { buf.low = []; buf.high = []; },
    /** 采集过程中持续喂帧 */
    feed(which, frame) {
      if (frame && frame.f0 > 0) buf[which].push(frame.f0);
    },
    get(which) { return buf[which].slice(); },
    size(which) { return buf[which].length; }
  };
}
