/**
 * 情景对话的常开麦克风（用户 m06916）。
 *
 * 和战斗里的常开识别是同一套东西：capture 抽帧 → VAD 判「开口 / 静音」→
 * 分段送 ASR。区别只在于这里不评音高 —— 只把「识别到的那句话」交给上层，
 * 由上层按整句字面是否对上来给星星（用户 m10832，见 story/stars.js）。
 * 识别通道沿用设置里的配置（本地识别服务优先，其次浏览器内 Vosk / Web Speech）。
 */
import { createCapture } from '../audio/capture.js';
import { createAsrChain } from '../asr/providers.js';

const VOICE_RMS = 0.02;      // 判定「开口」的响度门限，与战斗常开一致
const SILENCE_MS = 700;      // 静音多久算一句说完
const PRE_ROLL_SEC = 1.2;    // 偷录的前置缓冲：别把字头切掉
const MAX_PCM_FRAMES = 240;  // 常开时 pcm 会无限增长，只留最近几秒

export function createStoryVoice(opt = {}) {
  const log = opt.log ?? (() => {});
  const settings = opt.settings ?? {};
  const onText = opt.onText ?? (() => {});
  const onState = opt.onState ?? (() => {});

  const capture = createCapture({ log, onFrame });
  const asr = createAsrChain({
    modelUrl: settings.voskModelUrl || null,
    localUrl: settings.asrLocalUrl || null,
    log
  });

  const state = {
    running: false,
    speaking: false,     // 正在录一句
    starting: false,
    lastVoiceAt: 0,
    preRoll: [],
    preRollSamples: 0,
    feedLastAt: 0,
    lastText: '',
    error: null,
    // 朗读示范句时需要临时闭嘴：喇叭里的声音会被麦克风收进来，当成你在念
    muted: false
  };

  function freshChunk() {
    const chunks = capture.state.pcm;
    const last = chunks[chunks.length - 1];
    if (!last || !last.length) return null;
    const nowMs = performance.now();
    const dt = state.feedLastAt ? (nowMs - state.feedLastAt) / 1000 : 1 / 60;
    state.feedLastAt = nowMs;
    const n = Math.max(32, Math.min(last.length, Math.round(capture.state.sampleRate * dt)));
    return last.subarray(last.length - n);
  }

  function onFrame(f) {
    if (!state.running || state.muted) return;

    // 采集层把每帧 2048 个样本都攒着，常开几分钟就是几百 MB —— 只保最近几秒。
    const pcm = capture.state.pcm;
    if (pcm.length > MAX_PCM_FRAMES) pcm.splice(0, pcm.length - 80);

    const fresh = freshChunk();
    if (fresh) {
      state.preRoll.push(fresh);
      state.preRollSamples += fresh.length;
      const capSamples = capture.state.sampleRate * PRE_ROLL_SEC;
      while (state.preRollSamples > capSamples && state.preRoll.length > 1) {
        state.preRollSamples -= state.preRoll.shift().length;
      }
      if (state.speaking) {
        try { asr.feed(fresh, capture.state.sampleRate); } catch { /* 识别层自己记 */ }
      }
    }

    const now = performance.now();
    if (f.rms > VOICE_RMS) {
      state.lastVoiceAt = now;
      if (!state.speaking) beginSegment();
    } else if (state.speaking && now - state.lastVoiceAt > SILENCE_MS) {
      endSegment();
    }
  }

  async function beginSegment() {
    if (state.speaking || state.starting) return;
    state.starting = true;
    try {
      const rate = capture.sampleRate === 16000 ? 16000 : capture.sampleRate;
      await asr.begin({ sampleRate: rate });
      // 前置缓冲先补喂，否则「下 / 是」这类短辅音会被切掉
      for (const c of state.preRoll) {
        try { asr.feed(c, capture.state.sampleRate); } catch { /* ignore */ }
      }
      state.preRoll = [];
      state.preRollSamples = 0;
      state.speaking = true;
      onState('speaking');
    } catch (e) {
      state.error = e?.message ?? String(e);
      log('情景对话：开始识别失败', { error: state.error });
      onState('idle');
    } finally {
      state.starting = false;
    }
  }

  async function endSegment() {
    if (!state.speaking) return;
    state.speaking = false;
    onState('thinking');
    try {
      const out = await asr.end(15000);
      const text = String(out?.text ?? '').trim();
      state.lastText = text;
      onText({ text, words: out?.words ?? [], ok: true });
    } catch (e) {
      state.error = e?.message ?? String(e);
      log('情景对话：识别失败', { error: state.error });
      onText({ text: '', words: [], ok: false, error: state.error });
    } finally {
      onState('idle');
    }
  }

  async function start() {
    if (state.running) return;
    log('情景对话：麦克风常开');
    await capture.start();
    state.running = true;
    state.speaking = false;
    state.starting = false;
    state.lastVoiceAt = 0;
    state.feedLastAt = 0;
    state.preRoll = [];
    state.preRollSamples = 0;
    state.error = null;
    onState('idle');
  }

  /**
   * 朗读示范句时把识别静音（不是关麦克风）：丢掉的这一段本来也不该算数。
   * 关掉时把半截录音与前置缓冲一起清干净，免得恢复后接着念一段很早以前的声音。
   */
  function setMuted(on) {
    state.muted = Boolean(on);
    if (state.muted) {
      state.speaking = false;
      state.lastVoiceAt = 0;
      state.preRoll = [];
      state.preRollSamples = 0;
    }
  }

  function stop() {
    state.running = false;
    state.speaking = false;
    state.starting = false;
    try { capture.stop(); } catch { /* ignore */ }
    onState('off');
  }

  function dispose() {
    stop();
    try { capture.dispose(); } catch { /* ignore */ }
    try { asr.dispose(); } catch { /* ignore */ }
  }

  return {
    start, stop, dispose, setMuted,
    get state() { return state; },
    get sampleRate() { return capture.sampleRate; }
  };
}
