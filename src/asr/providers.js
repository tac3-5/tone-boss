/**
 * 语音识别提供者链。
 *
 * 设计立场：**识别器是可以替换的，判分逻辑不跟着换。**
 * 所有提供者都只回答一个问题 ——「这段音频里说了什么字」，
 * 至于「念得对不对」全部交给 core/match.js + score/tone.js。
 * 这样换识别器不会改变游戏手感，也不会引入新的误判来源。
 *
 * 三级降级（按优先级）：
 *   1. Vosk（离线、可受限语法）—— 用户指定的方案，最理想
 *   2. Web Speech（在线、无需下载模型）—— 没有模型文件时的可用退路
 *   3. 手动输入 —— 麦克风或识别器彻底不可用时的最后兜底，绝不让玩家卡死
 *
 * ═══════════════════════════════════════════════════════════════════
 *  关于 Vosk 的三条实测约束（照做，不要「优化」掉）：
 *
 *  · `vosk-browser` 是 **UMD**，不是 ES module。`import ... from 'https://cdn...'`
 *    在普通 <script type="module"> 里会失败。必须在 index.html 里用经典
 *    <script src> 先加载，这里只读全局 `window.Vosk`。
 *
 *  · **必须用受限语法（grammar）**。传入候选词 JSON 数组后，识别器只会在
 *    这个列表里输出结果。这一条直接消灭了「识别成完全不相干的词」这一类误判，
 *    是不惩罚原则里性价比最高的一个措施。
 *    已知限制：语法只对模型词表里已有的词生效，词表外的词会被忽略。
 *    所以候选词要取自课程词库，且要在启动时做健康检查。
 *
 *  · **不要用 Vosk 的 conf 判分**。官方 issue #357（"Better confidence"）
 *    至今未解决，作者本人说需要温度校准；而且在受限语法下，列表外的语音
 *    会返回 conf≈1.0。conf 最多只能拿来做诊断显示。
 * ═══════════════════════════════════════════════════════════════════
 */

export const ASR_PROVIDER = {
  VOSK: 'vosk',
  /** 本地识别服务（tools/vosk-server.py）—— 模型在进程里，不受浏览器解包速度影响 */
  LOCAL: 'vosk-local',
  WEBSPEECH: 'webspeech',
  MANUAL: 'manual',
  OFF: 'off'
};

/** Vosk 全局对象的最小类型约束（避免依赖 @types） */
function voskGlobal() {
  return (typeof window !== 'undefined' && window.Vosk) ? window.Vosk : null;
}

/**
 * 预检模型地址是否可达 —— 把「地址写错」从 5 分钟超时变成 1 秒报错。
 *
 * createModel() 是一条不透明的长流水线（下载 + WASM 解包 + 写 IndexedDB），
 * 中途失败只会给一句 libarchive 的原始错误，而且必须等到超时才收场。
 * 地址多打一个字母就要白等五分钟，是这个链路里最亏的一种失败。
 *
 * 只用 HEAD：不下载正文，一两秒内就有结论。
 * 有些静态服务器不支持 HEAD（405/501），这种情况返回 reason:'unknown'，
 * 调用方应当照常继续 —— 不能因为服务器不支持 HEAD 就判模型不可用。
 *
 * @param {string} url
 * @param {{fetchImpl?: Function, timeoutMs?: number}} [opts]
 * @returns {Promise<{ok:boolean, status:number, bytes:number, reason:string, error?:string}>}
 */
export async function probeModelUrl(url, opts = {}) {
  // 显式传 null 表示「环境没有 fetch」，不能回退到全局 fetch —— 否则测不出来
  const fetchImpl = Object.prototype.hasOwnProperty.call(opts, 'fetchImpl')
    ? opts.fetchImpl
    : (typeof fetch === 'function' ? fetch : null);
  const timeoutMs = opts.timeoutMs ?? 8000;
  if (!url || typeof url !== 'string' || !url.trim()) {
    return { ok: false, status: 0, bytes: 0, reason: 'empty' };
  }
  if (!fetchImpl) return { ok: true, status: 0, bytes: 0, reason: 'unknown' };

  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(url, { method: 'HEAD', signal: ctrl ? ctrl.signal : undefined });
    const bytes = Number(res && res.headers && res.headers.get ? res.headers.get('content-length') : 0) || 0;
    if (res && (res.status === 405 || res.status === 501)) {
      return { ok: true, status: res.status, bytes: 0, reason: 'unknown' };
    }
    if (!res || !res.ok) {
      return { ok: false, status: (res && res.status) || 0, bytes: 0, reason: 'unreachable' };
    }
    return { ok: true, status: res.status, bytes, reason: 'ok' };
  } catch (e) {
    const aborted = e && e.name === 'AbortError';
    return {
      ok: false, status: 0, bytes: 0,
      reason: aborted ? 'timeout' : 'unreachable',
      error: (e && e.message) || String(e)
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 创建 Vosk 提供者。
 *
 * @param {Object} cfg
 * @param {string} cfg.modelUrl       模型 tar.gz 地址（同源或允许 CORS）
 * @param {string} [cfg.voskUrl]      vosk.js 的地址，仅用于诊断提示
 * @param {(m:string,d?:any)=>void} [cfg.log]
 */
export function createVoskProvider(cfg) {
  const log = cfg.log ?? (() => {});
  const state = {
    model: null,
    recognizer: null,
    ready: false,
    loading: false,
    error: null,
    /**
     * 模型地址。
     *
     * 之前这里是闭包里的 cfg.modelUrl，而 provider 是在页面启动时按当时的
     * settings 创建的 —— 用户在设置里填完地址、点「加载」时，provider 还是
     * 用旧值（空）建的那个，于是 load() 直接返回 false，按钮立刻报失败，
     * 日志里 error 是 null。必须刷新页面才生效。
     * 现在地址是可变状态，setModelUrl() 随时改。
     */
    modelUrl: cfg.modelUrl || '',
    /** 受限语法里的候选词（明文，用于诊断） */
    grammar: [],
    /** 识别到的 fragment 文本累积（Vosk 逐段吐结果） */
    pending: '',
    lastResult: null,
    /** finalize() 等待最终结果时挂在这里的 resolve */
    finalResolve: null,
    /** 是否支持受限语法。探测失败时降级为自由识别 + 更宽松的匹配 */
    grammarSupported: false
  };

  /**
   * 加载模型。这一步很慢，所以调用方必须显示进度，
   * 并把「加载失败」当成可跳过的事件，而不是致命错误。
   *
   * ⚠ 关于超时时间的实测数据：
   * 31.7MB 的 small-cn-0.3 模型，实测在 headless Edge 里
   * **超过 100 秒仍未完成**（解包是 libarchive 编译成的 WASM，
   * 单线程跑，32MB tar 逐条写进 IndexedDB）。
   * 早期把超时设成 120 秒，会在真实机器上频繁误报"模型加载超时"。
   * 所以放宽到 20 分钟 —— 加载慢是可以等的，误报失败会让用户直接放弃。
   * （2026-11 实测：headless Edge 里 5 分钟仍在解包，日志里能看到逐文件写入
   *  IndexedDB。真实机器可能更慢，把上限从 5 分钟提到 10 分钟，只为不误报。）
   * 好消息是解包结果会缓存进 IndexedDB，第二次进来是秒开。
   *
   * @param {number} [timeoutMs]
   */
  async function load(timeoutMs = 1200000) {
    if (state.ready || state.loading) return state.ready;
    // 每次重试都从干净的错误状态开始，否则按钮会一直停在「上次失败」
    state.error = null;
    const Vosk = voskGlobal();
    if (!Vosk) {
      state.error = 'Vosk 未加载：index.html 里的 <script src="vendor/vosk.js"> 缺失或加载失败。vosk-browser 是 UMD，不能用 import 引入。';
      log(state.error);
      return false;
    }
    if (!state.modelUrl) {
      state.error = '还没有配置模型地址。先运行 node tools/fetch-vosk-model.mjs，'
        + '再在右侧「设置」里把地址填成 vendor/models/vosk-model-small-cn-0.3.tar.gz。';
      log(state.error);
      return false;
    }
    // 地址预检：写错一个字母也要先等 5 分钟才报错，太亏了。
    // file:// 下 fetch 不可用，跳过预检直接交给 createModel。
    const isFile = typeof location !== 'undefined' && location.protocol === 'file:';
    const pre = isFile ? { ok: true, reason: 'unknown', status: 0 } : await probeModelUrl(state.modelUrl);
    // 只有服务器**明确回答**「没有这个文件」时才提前收手。
    // 网络异常、超时、HEAD 不被支持都属于「测不出来」，不能据此判模型不可用：
    // 比如 file:// 或某些容器里 fetch 直接被禁，那就交给 createModel 去试。
    if (!pre.ok && pre.status >= 400) {
      state.error = `模型地址不可达（HTTP ${pre.status}）：${state.modelUrl}`
        + '。检查路径是否多写了 vendor/ 或文件名是否拼错。';
      log('Vosk 模型地址预检失败', { error: state.error, reason: pre.reason });
      return false;
    }
    if (!pre.ok) {
      log('Vosk 模型地址预检无法确定，继续尝试加载', { reason: pre.reason, error: pre.error ?? null });
    }

    state.loading = true;
    state.progress = '正在下载并解包模型…';
    try {
      state.model = await Vosk.createModel(state.modelUrl);
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(
          `模型加载超时（已等待 ${Math.round(timeoutMs / 1000)} 秒）。`
          + '首次加载需要把模型解包进浏览器存储，慢是正常的；'
          + '请重试一次，缓存命中后会快很多。'
        )), timeoutMs);
        state.model.on('load', (m) => {
          clearTimeout(t);
          state.progress = '模型已就绪';
          resolve(m);
        });
        state.model.on('error', (e) => {
          clearTimeout(t);
          reject(new Error(String(e?.error ?? e)));
        });
      });
      state.ready = true;
      log('Vosk 模型就绪', { grammarSupported: state.grammarSupported });
      return true;
    } catch (e) {
      state.error = e?.message ?? String(e);
      state.progress = '加载失败';
      log('Vosk 模型加载失败', { error: state.error });
      return false;
    } finally {
      state.loading = false;
    }
  }

  /**
   * 为当前关卡建一个识别器。
   * @param {number} sampleRate 必须是模型期望的采样率（16k）
   * @param {string[]} candidates 候选词，来自课程词库 + 目标词
   */
  function makeRecognizer(sampleRate, candidates = []) {
    if (!state.ready) throw new Error('模型尚未就绪');
    state.pending = '';
    state.lastResult = null;
    // 受限语法：外加 [unk] 以允许「都不像」，否则识别器会硬塞一个候选词进来。
    // 有了 [unk]，低质量输入可以明确地什么都不输出 —— 那对我们是好事，
    // 因为「识别不出」会被上层转成「没听清，再来一次」，而不是误判成念错。
    const grammar = ['[unk]', ...candidates.filter(Boolean)];
    state.grammar = grammar;
    try {
      state.recognizer = new state.model.KaldiRecognizer(sampleRate, JSON.stringify(grammar));
      state.grammarSupported = true;
    } catch (e) {
      // 受限语法失败不该让游戏不可用：退回自由识别
      log('受限语法不可用，退回自由识别', { error: e?.message ?? String(e) });
      state.recognizer = new state.model.KaldiRecognizer(sampleRate);
      state.grammarSupported = false;
    }
    state.recognizer.setWords(true);

    state.recognizer.on('result', (m) => {
      const text = (m?.result?.text ?? m?.text ?? '').trim();
      if (text) state.pending += text;
      state.lastResult = m;
      // 唤醒正在等最终结果的 finalize()
      if (state.finalResolve) {
        const r = state.finalResolve;
        state.finalResolve = null;
        r();
      }
    });
    state.recognizer.on('partialresult', (m) => {
      state.partial = m?.result?.partial ?? m?.partial ?? '';
    });
    return state.recognizer;
  }

  /** 喂一帧音频 */
  function accept(float32, sampleRate) {
    if (!state.recognizer) return;
    try {
      state.recognizer.acceptWaveformFloat(float32, sampleRate);
    } catch (e) {
      log('acceptWaveform 失败', { error: e?.message ?? String(e) });
    }
  }

  /**
   * 结束并取最终文本。**必须是异步的。**
   *
   * 原因：`acceptWaveform` 只在检测到语句边界时才派发 `result` 事件。
   * 玩家说完后剩下的那一段尾音（很可能是最后一个字！）还留在识别器缓冲里，
   * 必须靠 `retrieveFinalResult()` 冲出来 —— 而它是**异步派发事件**的。
   *
   * 早期实现是在调用它之后立刻读累加器，结果是：尾音被静默丢弃，
   * 识别文本总是缺最后一个字。这类「静默的识别精度损失」最终会变成
   * 「系统认为学习者念错了」——正是本作最不能接受的错误来源。
   *
   * @param {number} [timeoutMs] 等待最终结果的硬上限
   * @returns {Promise<{text:string, words:object[]}>}
   */
  async function finalize(timeoutMs = 400) {
    if (state.recognizer) {
      const settled = new Promise((resolve) => {
        state.finalResolve = resolve;
        // 兜底超时：模型不该卡住游戏，等不到就用手上已有的结果
        setTimeout(() => {
          if (state.finalResolve === resolve) {
            state.finalResolve = null;
            log('等待最终识别结果超时，使用已累积的文本', { timeoutMs });
            resolve();
          }
        }, timeoutMs);
      });
      try {
        state.recognizer.retrieveFinalResult();
      } catch (e) {
        log('retrieveFinalResult 调用失败', { error: e?.message ?? String(e) });
        state.finalResolve = null;
      }
      await settled;
    }
    return { text: normalizeZh(state.pending), words: extractWords(state.lastResult) };
  }

  /** 更新模型地址（设置面板改地址后调用，不必刷新页面） */
  function setModelUrl(url) {
    state.modelUrl = url || '';
    // 地址变了但模型已就绪时不主动卸载：当前对局还能用，下一次加载会用新地址
    return state.modelUrl;
  }

  function dispose() {
    try { state.recognizer?.remove(); } catch { /* ignore */ }
    try { state.model?.terminate(); } catch { /* ignore */ }
    state.recognizer = null;
    state.model = null;
    state.ready = false;
  }

  return { load, makeRecognizer, accept, finalize, dispose, setModelUrl, get state() { return state; } };
}

/**
 * 从 Vosk 结果里取词级信息。
 * **只用于诊断显示，绝不用于判分** —— 原因见文件头。
 */
function extractWords(msg) {
  const arr = msg?.result?.result ?? msg?.result ?? [];
  if (!Array.isArray(arr)) return [];
  return arr.map((w) => ({
    word: w.word ?? w.Word ?? '',
    conf: typeof w.conf === 'number' ? w.conf : null,
    start: w.start ?? null,
    end: w.end ?? null
  })).filter((w) => w.word);
}

/**
 * 创建 Web Speech 提供者（退路方案）。
 * 优点：零模型下载、Chrome/Edge 上开箱可用。
 * 缺点：需要联网、不返回逐字置信度、Chrome 之外的浏览器经常没有中文识别。
 */
export function createWebSpeechProvider(cfg = {}) {
  const log = cfg.log ?? (() => {});
  const SR = typeof window !== 'undefined'
    ? (window.SpeechRecognition || window.webkitSpeechRecognition)
    : null;
  const state = { rec: null, text: '', listening: false, error: null, supported: Boolean(SR), finalText: '' };

  function supported() { return Boolean(SR); }

  function start() {
    if (!SR) throw new Error('这个浏览器不支持 Web Speech API');
    stop();
    state.text = '';
    state.finalText = '';
    state.error = null;
    const rec = new SR();
    rec.lang = cfg.lang ?? 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;
    // 注意：不设 maxAlternatives —— 我们只用最终文本，候选交给宽容匹配去处理
    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) state.finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      state.text = state.finalText + interim;
    };
    rec.onerror = (e) => {
      // no-speech / aborted 都不该被当成学习者的问题
      state.error = e?.error ?? 'unknown';
      log('Web Speech 错误', { error: state.error });
    };
    rec.onend = () => { state.listening = false; };
    rec.start();
    state.rec = rec;
    state.listening = true;
    return rec;
  }

  function stop() {
    if (state.rec) {
      try { state.rec.stop(); } catch { /* ignore */ }
      try { state.rec.abort(); } catch { /* ignore */ }
    }
    state.rec = null;
    state.listening = false;
  }

  /**
   * 结束并取最终文本。同样是异步的：
   * `stop()` 之后浏览器还会补一个 `onresult`（isFinal），
   * 立刻读取会丢掉最后一段话，和 Vosk 的尾音问题同源。
   * @param {number} [timeoutMs]
   */
  async function finalize(timeoutMs = 300) {
    const rec = state.rec;
    if (rec) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        const prevEnd = rec.onend;
        const prevResult = rec.onresult;
        rec.onend = (ev) => { try { prevEnd?.(ev); } catch { /* ignore */ } finish(); };
        rec.onresult = (ev) => { try { prevResult?.(ev); } catch { /* ignore */ } };
        setTimeout(finish, timeoutMs);
        try { rec.stop(); } catch { finish(); }
      });
    }
    const text = normalizeZh(state.finalText || state.text);
    stop();
    return { text, words: [] };
  }

  return { supported, start, stop, finalize, get state() { return state; } };
}

/**
 * 本地识别服务提供者（对应 tools/vosk-server.py）。
 *
 * 存在的理由：浏览器端 vosk-browser 要把 31.7MB 的模型解包进 IndexedDB，
 * 在部分机器上 10 分钟都跑不完（实测 headless Edge 15 分钟仍未就绪）；
 * 而同一个模型在本地进程里加载只要 0.3 秒。
 * 这里的职责很简单：把录音期间收到的 Float32 攒起来，结束时转成
 * 16-bit PCM 一次性 POST 过去，拿回文本。
 *
 * @param {Object} cfg
 * @param {string} [cfg.endpoint] 形如 http://127.0.0.1:8788
 * @param {(m:string,d?:any)=>void} [cfg.log]
 */
export function createLocalVoskProvider(cfg = {}) {
  const log = cfg.log ?? (() => {});
  const state = {
    endpoint: (cfg.endpoint || '').replace(/\/+$/, ''),
    buffering: false,
    chunks: [],
    rate: 16000,
    grammar: [],
    error: null,
    lastMs: 0,
    text: ''
  };

  function begin(req = {}) {
    state.chunks = [];
    state.rate = req.sampleRate || 16000;
    state.grammar = Array.isArray(req.candidates) ? req.candidates.filter(Boolean) : [];
    state.buffering = true;
    state.error = null;
  }

  function feed(float32) {
    if (!state.buffering || !float32 || !float32.length) return;
    state.chunks.push(new Float32Array(float32));
  }

  /** Float32 [-1,1] → 16-bit little-endian PCM（服务端按 PCM16 解析）。 */
  function toPcm16(chunks) {
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Int16Array(total);
    let i = 0;
    for (const c of chunks) {
      for (let k = 0; k < c.length; k++) {
        const v = Math.max(-1, Math.min(1, c[k]));
        out[i++] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff);
      }
    }
    return out;
  }

  async function end(timeoutMs = 20000) {
    if (!state.buffering) return { text: '', words: [] };
    state.buffering = false;
    const pcm = toPcm16(state.chunks);
    state.chunks = [];
    if (!state.endpoint || !pcm.length) return { text: '', words: [] };

    const q = new URLSearchParams({ rate: String(state.rate) });
    if (state.grammar.length) q.set('grammar', JSON.stringify(state.grammar));
    const url = state.endpoint + '/recognize?' + q.toString();
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: pcm.buffer,
        signal: ctrl ? ctrl.signal : undefined
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      state.lastMs = data.ms ?? 0;
      state.text = normalizeZh(data.text ?? '');
      return { text: state.text, words: Array.isArray(data.words) ? data.words : [] };
    } catch (e) {
      state.error = e?.message ?? String(e);
      log('本地识别失败', { error: state.error });
      return { text: '', words: [] };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function dispose() {
    state.chunks = [];
    state.buffering = false;
  }

  function setEndpoint(url) {
    state.endpoint = (url || '').replace(/\/+$/, '');
  }

  function available() {
    return Boolean(state.endpoint);
  }

  return { begin, feed, end, dispose, setEndpoint, available, get state() { return state; } };
}

/**
 * 手动输入提供者。
 * 它存在的唯一理由是：**任何识别链路都坏掉时，玩家仍然能玩。**
 * UI 上会明确标注「识别不可用，改为手动输入」，而不是假装识别成功。
 */
export function createManualProvider() {
  const state = { pending: null };
  return {
    /** @param {string} text */
    submit(text) { state.pending = text; },
    finalize() {
      const t = state.pending ?? '';
      state.pending = null;
      return { text: normalizeZh(t), words: [], manual: true };
    },
    get state() { return state; }
  };
}

/**
 * 中文文本规范化。
 *
 * Vosk 的中文模型**不输出标点**（官方只提供 en/ru/de 的标点模型），
 * 所以这里只做减法：去掉空白与标点，保留汉字。
 * 不要在这里做任何「纠错」—— 纠错属于 core/match.js 的宽容匹配，
 * 而且那里有测试保护。识别层擅自改字会让判分变得不可预测。
 * @param {string} s
 */
export function normalizeZh(s) {
  return String(s ?? '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。！？、；：""''（）《》…—·,.!?;:'"()[\]<>/\\|-]/g, '')
    .trim();
}

/**
 * 构建喂给 Vosk 的受限语法候选列表。
 *
 * 这是**降低误判最有效的一招**：传入候选后识别器只会在列表内输出结果，
 * 「识别成完全不相干的词」这一整类错误基本被消灭。
 *
 * 三个刻意的设计点：
 *  1. 加入 `[unk]`。不加的话识别器会对任何输入硬塞一个候选词进来；
 *     有了它，低质量输入可以明确地什么都不输出 —— 而「识别不出」会被上层
 *     转成「没听清，再来一次」，这比误判成念错好得多。
 *  2. 候选包含本关词池的**整词和单字**两种粒度，因为 Vosk 可能输出
 *     多字词也可能输出单字，粒度不匹配会导致漏判。
 *  3. 加入**语气词**。Vosk 在中文下会把静音和噪声识别成「嗯」；
 *     把它们放进候选后，匹配层才能正确归成「多念的字」（扣分极轻），
 *     而不是判成另一个词。
 *
 * 已知限制（无法在这层解决）：语法只对模型词表里已有的词生效，
 * 词表外的词会被静默忽略。所以候选必须取自课程词库。
 *
 * @param {Object} input
 * @param {string[]} [input.poolWords]  本关词池里的词（整词）
 * @param {string[]} [input.extraWords] 额外整词（例如当前的终结技长句）
 * @param {boolean} [input.splitChars]  是否展开单字（默认 true）
 * @param {string[]} [input.unkTokens]  未识别标记，默认 ['[unk]']
 * @returns {{grammar:string[], json:string}}
 */
export function buildVoskGrammar(input = {}) {
  const {
    poolWords = [],
    extraWords = [],
    splitChars = true,
    // 语气词 / 填充词：静音与噪声的常见误识别目标
    fillers = ['嗯', '呃', '啊', '哎', '哦', '呀', '唉', '哇'],
    unkTokens = ['[unk]']
  } = input;

  const words = new Set();
  for (const w of [...poolWords, ...extraWords]) {
    const s = String(w ?? '').trim();
    if (!s) continue;
    words.add(s);
    if (splitChars) {
      for (const ch of s) {
        if (/[\u3400-\u4dbf\u4e00-\u9fff]/.test(ch)) words.add(ch);
      }
    }
  }
  for (const f of fillers) words.add(f);

  const grammar = [...unkTokens, ...words];
  return { grammar, json: JSON.stringify(grammar) };
}

/**
 * 组装提供者链。
 *
 * @param {Object} cfg
 * @param {string} [cfg.modelUrl]      Vosk 模型地址；不给则跳过 Vosk
 * @param {string} [cfg.forceProvider] 强制指定提供者（诊断用）
 * @param {(m:string,d?:any)=>void} [cfg.log]
 */
export function createAsrChain(cfg = {}) {
  const log = cfg.log ?? (() => {});
  // 即使当前没配地址也创建 provider：用户很可能是打开页面后才在设置里填地址，
  // 那时再去重建整条链，会把已经就绪的 Web Speech 状态一起丢掉。
  const vosk = createVoskProvider({ modelUrl: cfg.modelUrl || '', voskUrl: cfg.voskUrl, log });
  const local = createLocalVoskProvider({ endpoint: cfg.localUrl || '', log });
  const webSpeech = createWebSpeechProvider({ log });
  const manual = createManualProvider();
  const state = { active: null, voskLoaded: false, note: '' };
  // 初始化就先判定一次：配了本地识别服务的页面，一打开自检面板就该显示
  //「使用本地识别服务」，而不是等用户先录一次音（用户反馈 m05077）。
  resync();

  /**
   * 决定这一局用哪个提供者。
   * @param {{prefer?:string, candidates?:string[], sampleRate?:number}} req
   */
  async function select(req = {}) {
    if (req.prefer === ASR_PROVIDER.MANUAL) { state.active = ASR_PROVIDER.MANUAL; state.note = '已手动指定为手动输入'; return state.active; }
    // 本地识别服务最优先：它不受浏览器解包速度影响，一台机器上只要几十毫秒
    if (local.available()) {
      state.active = ASR_PROVIDER.LOCAL;
      state.note = '使用本地识别服务：' + local.state.endpoint;
      return state.active;
    }
    if (req.prefer === ASR_PROVIDER.WEBSPEECH) { state.active = ASR_PROVIDER.WEBSPEECH; return state.active; }
    if (req.prefer === ASR_PROVIDER.VOSK && vosk) {
      state.voskLoaded = await vosk.load();
      if (state.voskLoaded) { state.active = ASR_PROVIDER.VOSK; return state.active; }
    }
    if (vosk && vosk.state.ready) { state.active = ASR_PROVIDER.VOSK; return state.active; }
    if (webSpeech.supported()) {
      state.active = ASR_PROVIDER.WEBSPEECH;
      state.note = 'Vosk 模型不可用，已切换到在线识别（Web Speech）。识别质量与隐私性不如离线方案。';
      log(state.note);
      return state.active;
    }
    state.active = ASR_PROVIDER.MANUAL;
    state.note = '没有可用的语音识别。已切换到手动输入 —— 你仍然可以完整地玩这个游戏。';
    log(state.note);
    return state.active;
  }

  /** 开始一次识别 */
  async function begin(req = {}) {
    const active = state.active ?? await select(req);
    if (active === ASR_PROVIDER.LOCAL) {
      local.begin(req);
    } else if (active === ASR_PROVIDER.VOSK && vosk) {
      vosk.makeRecognizer(req.sampleRate ?? 16000, req.candidates ?? []);
    } else if (active === ASR_PROVIDER.WEBSPEECH) {
      try { webSpeech.start(); } catch (e) { log('Web Speech 启动失败', { error: e?.message }); state.active = ASR_PROVIDER.MANUAL; }
    }
    return state.active;
  }

  /** 采集过程中喂音频 */
  function feed(float32, sampleRate) {
    if (state.active === ASR_PROVIDER.LOCAL) local.feed(float32);
    else if (state.active === ASR_PROVIDER.VOSK && vosk) vosk.accept(float32, sampleRate);
  }

  /**
   * 结束识别，拿到文本。
   * **异步**：Vosk 需要等 retrieveFinalResult 的事件回来，
   * 否则会丢掉尾音（见 createVoskProvider 里 finalize 的注释）。
   */
  async function end(timeoutMs) {
    if (state.active === ASR_PROVIDER.LOCAL) return local.end(timeoutMs);
    if (state.active === ASR_PROVIDER.VOSK && vosk) return vosk.finalize(timeoutMs);
    if (state.active === ASR_PROVIDER.WEBSPEECH) return webSpeech.finalize();
    return manual.finalize();
  }

  /**
   * 设置变更后重新判断通道，但**不**触发 Vosk 的长时间加载：
   * 本地识别服务是同步可用的，填了地址就立刻切过去；
   * 只有浏览器内 Vosk 还不可用，此时保持「待重新选择」，等真正录音时再 load。
   */
  function resync(changed = false) {
    if (local.available()) {
      state.active = ASR_PROVIDER.LOCAL;
      state.note = '使用本地识别服务：' + local.state.endpoint;
      return;
    }
    if (vosk?.state.ready) {
      state.active = ASR_PROVIDER.VOSK;
      state.note = '';
      return;
    }
    state.active = null;
    // 页面刚打开、还没配过任何东西时不要吓人：留空即可（面板显示「未选择」）。
    // 只有用户真的改了设置才提示「已变更」。
    state.note = changed ? '设置已变更，下次录音时重新选择识别通道' : '';
  }

  function dispose() {
    try { local.dispose(); } catch { /* ignore */ }
    try { vosk?.dispose(); } catch { /* ignore */ }
    try { webSpeech.stop(); } catch { /* ignore */ }
  }

  return {
    select, begin, feed, end, dispose, manual,
    /** 设置面板改了模型地址后调用：让 provider 用新地址加载，不必刷新页面 */
    setVoskModelUrl(url) {
      vosk.setModelUrl(url);
      // 地址变了必须让旧通道失效；但本地服务可用时就直接切过去，
      // 不要让自检面板一直停在「设置已变更」等用户先录一次音。
      resync(true);
      return state.active;
    },
    /** 本地识别服务地址（留空则退回浏览器内 Vosk / Web Speech） */
    setLocalUrl(url) {
      local.setEndpoint(url);
      resync(true);
      return state.active;
    },
    get local() { return local; },
    get active() { return state.active; },
    get vosk() { return vosk; },
    describe() {
      return {
        active: state.active,
        note: state.note,
        voskReady: vosk?.state.ready ?? false,
        voskLoading: vosk?.state.loading ?? false,
        voskProgress: vosk?.state.progress ?? null,
        voskError: vosk?.state.error ?? null,
        voskGrammar: vosk?.state.grammarSupported ?? null,
        voskCandidates: vosk?.state.grammar?.length ?? 0,
        localEndpoint: local.state.endpoint,
        localLastMs: local.state.lastMs,
        localError: local.state.error,
        webSpeechSupported: webSpeech.supported(),
        webSpeechError: webSpeech.state.error
      };
    }
  };
}
