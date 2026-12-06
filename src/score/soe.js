/**
 * 腾讯云智聆口语评测（SOE）适配器。
 *
 * ═══════════════════════════════════════════════════════════════════
 *  这个模块存在的意义，是把 SOE 的**失败**也当成一等公民对待。
 *
 *  SOE 有三类「不给你分数」的行为，任何一类被当作「0 分」处理，
 *  都会变成对学习者的惩罚。所以本模块的契约是：
 *    · 永远不返回 0 分来表示「没听懂」；
 *    · PronAccuracy = -1 表示「无意义」，映射成 null，绝不映射成 0；
 *    · 各种错误码映射成 retryable + reason，让上层走「没听清，再来一次」。
 *
 *  另一条重要约束：**纯静态部署下浏览器无法直连 SOE**（密钥会暴露，
 *  且官方端点不返回 CORS 头）。所以这里提供三种模式，默认 mock，
 *  任何模式失败都只是「这一路证据缺失」，游戏照常进行。
 * ═══════════════════════════════════════════════════════════════════
 */

/** SOE 模式 */
export const SOE_MODE = {
  /** 不联网，用本地声学评测生成一个近似分数。默认值 —— 纯静态部署必须能跑。 */
  MOCK: 'mock',
  /** 指向本地代理（tools/soe-proxy.mjs）。推荐的真实接入方式。 */
  PROXY: 'proxy',
  /** 手工填入已签名的完整请求与响应（离线核对、事后复算用）。 */
  MANUAL: 'manual',
  /** 关闭。 */
  OFF: 'off'
};

/** SOE 官方错误码 -> 我们的语义。默认 HTTP 200 + ok:false，让上层走重试而不是判错。 */
const ERROR_MAP = [
  [/VadNotDetectedSpeak/, 'no-voice', true],
  [/AudioDecodeFailed|WAVHeaderDecodeFailed|AudioSizeMustBeEven|AudioLimitExceeded|VoiceMsgOversized/, 'audio', true],
  [/ServiceTimeout|ServerTimeout/, 'timeout', true],
  [/ConcurrencyLimitExceeded|RequestLimitExceeded/, 'quota', true],
  [/AuthFailure|AuthorizeError|SecretId|Signature/, 'auth', false],
  [/RefTextOOV|RefTxtOov/, 'config', false],
  [/SessionIdInUse|NeedInitBeforeEvaluation|PastSeqIdLose|LastSeqUnfinished/, 'session', true],
  [/EvaluateUnknownError/, 'unknown', true]
];

/**
 * 把腾讯云的 Code 映射成语义。
 * @param {string} code
 * @returns {{reason:string, retryable:boolean}}
 */
export function classifyErrorCode(code) {
  const c = String(code ?? '');
  for (const [re, reason, retryable] of ERROR_MAP) {
    if (re.test(c)) return { reason, retryable };
  }
  return { reason: 'unknown', retryable: true };
}

/** 声调名 -> 数字。腾讯云返回的是中文调类名。 */
const TONE_WORD_TO_NUM = new Map([
  ['阴平', 1], ['一声', 1], ['1', 1],
  ['阳平', 2], ['二声', 2], ['2', 2],
  ['上声', 3], ['三声', 3], ['3', 3],
  ['去声', 4], ['四声', 4], ['4', 4],
  ['轻声', 5], ['中性', 5], ['5', 5]
]);

/**
 * 规范化一个声调字段。
 * @param {unknown} v
 * @returns {number|null} 1..5，无法判断时 null
 */
export function normalizeTone(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v >= 1 && v <= 5 ? v : null;
  const s = String(v).trim();
  if (TONE_WORD_TO_NUM.has(s)) return TONE_WORD_TO_NUM.get(s);
  const n = Number(s);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
}

/**
 * **关键**：把腾讯云的数值字段转成「有效分数或 null」。
 * PronAccuracy / PronFluency / PronCompletion 都用 -1 表示「无意义」。
 * -1 绝不能被当成 0 分 —— 那就是把系统的「不知道」记到学习者账上。
 * @param {unknown} v
 * @returns {number|null}
 */
export function scoreOrNull(v) {
  // 必须先排掉 null / undefined / 空串。
  // 因为 Number(null) === 0，直接转数字会把「这个字段没给」变成「0 分」——
  // 那正是本模块最不能犯的错。
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  if (n < 0) return null;    // -1 = 无意义
  return n;
}

/**
 * MatchTag 语义（官方枚举）
 *   0 = 匹配上的词
 *   1 = 多出来的词（RefText 里没有）
 *   2 = 漏念的词
 *   3 = 念错的词
 *   4 = 词库未录入 —— 这一条**必须忽略**，它是我们参考文本的问题，不是学习者的问题
 */
export const MATCH_TAG = { MATCHED: 0, EXTRA: 1, MISSING: 2, MISREAD: 3, NOT_IN_DICT: 4 };

/**
 * 把 SOE 的原始响应规范化成游戏内部结构。
 * @param {any} raw 腾讯云 TransmitOralProcessWithInit 的 Response
 * @returns {object}
 */
export function normalizeSoeResponse(raw) {
  const r = raw ?? {};
  const words = Array.isArray(r.Words) ? r.Words.map((w) => ({
    word: w.Word ?? null,
    matchTag: typeof w.MatchTag === 'number' ? w.MatchTag : null,
    pronAccuracy: scoreOrNull(w.PronAccuracy),
    pronFluency: scoreOrNull(w.PronFluency),
    refTone: normalizeTone(w.Tone?.RefTone),
    hypTone: normalizeTone(w.Tone?.HypothesisTone),
    toneValid: w.Tone?.Valid === undefined ? null : Boolean(w.Tone.Valid)
  })) : [];

  // 逐字统计时明确排除 MatchTag=4（词库未录入）与「多出来的词」，
  // 前者是我们的参考文本问题，后者通常是环境噪音补字。
  const counted = words.filter((w) => w.matchTag !== MATCH_TAG.NOT_IN_DICT && w.matchTag !== MATCH_TAG.EXTRA);
  const misread = counted.filter((w) => w.matchTag === MATCH_TAG.MISREAD).length;

  return {
    ok: true,
    source: 'soe',
    pronAccuracy: scoreOrNull(r.PronAccuracy),
    pronFluency: scoreOrNull(r.PronFluency),
    pronCompletion: scoreOrNull(r.PronCompletion),
    suggestedScore: scoreOrNull(r.SuggestedScore),
    status: r.Status ?? null,
    requestId: r.RequestId ?? null,
    words,
    misreadCount: misread,
    /** 命中的错误? 成功路径下一般为 null */
    reason: null,
    retryable: false,
    raw: r
  };
}

/**
 * 把一个「不给你分数」的响应规范化。
 * @param {{reason:string, retryable:boolean, message?:string, code?:string, requestId?:string}} info
 * @param {any} [raw]
 */
export function normalizeSoeError(info, raw = null) {
  return {
    ok: false,
    source: 'soe',
    pronAccuracy: null,
    pronFluency: null,
    pronCompletion: null,
    suggestedScore: null,
    words: [],
    misreadCount: 0,
    reason: info.reason ?? 'unknown',
    retryable: info.retryable !== false,
    code: info.code ?? null,
    message: info.message ?? null,
    requestId: info.requestId ?? raw?.RequestId ?? null,
    raw
  };
}

/**
 * 从 fetch 的响应体里解析出规范化结果（成功或失败都走这里）。
 * 抽成纯函数是为了能在 Node 里单测，不需要联网。
 *
 * 需要同时兼容两种"成功"形状：
 *   A) 腾讯云原始响应： { Response: { PronAccuracy, Words, ... } }
 *   B) tools/soe-proxy.mjs 的包装： { ok:true, source:'soe', requestId, summary:{...}, raw:{...} }
 * 代理这一层是刻意保留的，因为纯静态部署下浏览器无法直连 SOE。
 *
 * @param {{Response?:any, Error?:{Code?:string,Message?:string}, ok?:boolean, summary?:any, reason?:string, retryable?:boolean, requestId?:string}} body
 * @param {number} [httpStatus]
 */
export function parseSoeBody(body, httpStatus = 200) {
  if (httpStatus >= 500) {
    return normalizeSoeError({ reason: 'timeout', retryable: true, message: `SOE HTTP ${httpStatus}` }, body);
  }

  // —— 代理包装形状 ——
  if (body && typeof body === 'object' && body.ok === true && body.summary && typeof body.summary === 'object') {
    const s = body.summary;
    return {
      ok: true,
      source: body.source ?? 'soe',
      pronAccuracy: scoreOrNull(s.pronAccuracy),
      pronFluency: scoreOrNull(s.pronFluency),
      pronCompletion: scoreOrNull(s.pronCompletion),
      suggestedScore: scoreOrNull(s.suggestedScore),
      status: s.status ?? null,
      requestId: body.requestId ?? s.requestId ?? null,
      words: Array.isArray(s.words) ? s.words.map((w) => ({
        word: w.word ?? null,
        matchTag: typeof w.matchTag === 'number' ? w.matchTag : null,
        pronAccuracy: scoreOrNull(w.pronAccuracy),
        pronFluency: scoreOrNull(w.pronFluency),
        refTone: normalizeTone(w.refTone),
        hypTone: normalizeTone(w.hypTone),
        toneValid: w.toneValid === undefined ? null : w.toneValid
      })) : [],
      misreadCount: Array.isArray(s.words)
        ? s.words.filter((w) => w.matchTag === MATCH_TAG.MISREAD).length
        : 0,
      reason: null,
      retryable: false,
      raw: body.raw ?? body
    };
  }

  // —— 代理以 200 报告"这次没评上" ——
  // 这是刻意设计的：ok:false 表示"拿不到分数"，不是"读错了"。
  if (body && typeof body === 'object' && body.ok === false) {
    const { reason, retryable } = body.reason
      ? { reason: body.reason, retryable: body.retryable !== false }
      : classifyErrorCode(body.code);
    return normalizeSoeError({
      reason,
      retryable,
      code: body.code ?? null,
      message: body.message ?? null,
      requestId: body.requestId ?? null
    }, body);
  }

  // —— 腾讯云原始形状 ——
  // 注意：官方的错误响应是 `{ Response: { Error: {...}, RequestId } }`，
  // Error **嵌在 Response 里面**，不是顶层字段。早期只判断顶层 body.Error，
  // 于是任何原生错误都被当成"无法解析的未知形状"，错误码分类全部失效
  // （静音、超时、鉴权失败都会被笼统归成 unknown）。
  // 两种形状都认，并且 Response.Error 优先。
  const nested = body && typeof body === 'object' && body.Response && typeof body.Response === 'object'
    ? body.Response
    : null;
  if (nested && nested.Error) {
    const code = nested.Error.Code ?? '';
    const { reason, retryable } = classifyErrorCode(code);
    return normalizeSoeError({
      reason, retryable, code,
      message: nested.Error.Message,
      requestId: nested.RequestId ?? null
    }, body);
  }
  if (body && typeof body === 'object' && body.Error) {
    const code = body.Error.Code ?? '';
    const { reason, retryable } = classifyErrorCode(code);
    return normalizeSoeError({
      reason, retryable, code,
      message: body.Error.Message,
      requestId: body.RequestId ?? null
    }, body);
  }
  if (nested) {
    return normalizeSoeResponse(nested);
  }
  return normalizeSoeError({ reason: 'unknown', retryable: true, message: '无法解析 SOE 响应' }, body);
}

/**
 * 本地近似评测器（MOCK 模式）。
 *
 * 它不假装自己懂发音：只把本地 DTW 声调分和流利度合成一个 0..100 的数，
 * 结构与真实 SOE 完全对齐，这样上层代码路径无需分叉。
 * 在诊断面板里会明确标注「本地近似，非真实 SOE 分数」。
 *
 * @param {{toneAccuracy:number|null, fluency:number|null}} tone
 */
export function mockSoe({ toneAccuracy = null, fluency = null } = {}) {
  if (toneAccuracy === null && fluency === null) {
    // 没有声学证据时返回「无意义」，而不是 0 —— 保持一致语义
    return normalizeSoeError({ reason: 'no-voice', retryable: true, message: '本地近似：没有采到可用声学特征' });
  }
  const acc = toneAccuracy === null ? 70 : toneAccuracy * 100;
  const flu = fluency === null ? 0.7 : fluency;
  const pronAccuracy = Math.round(Math.max(0, Math.min(100, acc)));
  const pronCompletion = Math.round(Math.max(0, Math.min(1, flu)) * 100) / 100;
  return {
    ...normalizeSoeResponse({
      PronAccuracy: pronAccuracy,
      PronFluency: Math.round(flu * 100) / 100,
      PronCompletion: pronCompletion,
      SuggestedScore: Math.round(pronAccuracy * pronCompletion * (2 - pronCompletion)),
      Words: []
    }),
    source: 'soe-mock'
  };
}

/* ───────────────────────── 传输层 ───────────────────────── */

/**
 * 把 Float32 单声道 PCM 转成 16 kHz 16-bit 单声道 WAV（含 44 字节头）。
 * SOE 只接受 16 kHz / 16-bit / 单声道，所以这里必须真的重采样，
 * 不能把 48 kHz 的原样丢过去 —— 那会导致「评估不准确或失败」。
 *
 * @param {Float32Array} samples
 * @param {number} sampleRate 输入采样率
 * @param {number} [targetRate]
 * @returns {ArrayBuffer}
 */
export function encodeWav16k(samples, sampleRate, targetRate = 16000) {
  const ratio = sampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    // 线性插值重采样（等价于浏览器离线重采样的简化版，够用且可预测）
    const x = i * ratio;
    const i0 = Math.floor(x);
    const i1 = Math.min(samples.length - 1, i0 + 1);
    const f = x - i0;
    const s = samples[i0] * (1 - f) + samples[i1] * f;
    const v = Math.max(-1, Math.min(1, s));
    pcm[i] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff);
  }
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);       // fmt chunk size
  view.setUint16(20, 1, true);        // PCM
  view.setUint16(22, 1, true);        // mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true); // byte rate
  view.setUint16(32, 2, true);        // block align
  view.setUint16(34, 16, true);       // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  new Int16Array(buffer, 44).set(pcm);
  return buffer;
}

/** ArrayBuffer -> base64 */
export function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/**
 * 创建 SOE 评测器。
 *
 * @param {Object} [cfg]
 * @param {string} [cfg.mode]     SOE_MODE 之一
 * @param {string} [cfg.endpoint] PROXY 模式的地址，默认同源 /soe
 * @param {number} [cfg.evalMode] 0 单字 / 1 句子 / 2 段落 / 3 自由
 * @param {number} [cfg.scoreCoeff] 1.0..4.0，**1.0 最宽松**。初学者应该用 1.0~1.3。
 * @param {number} [cfg.timeoutMs]
 * @param {(msg:string, data?:any)=>void} [cfg.log]
 */
export function createSoe(cfg = {}) {
  const state = {
    mode: cfg.mode ?? SOE_MODE.MOCK,
    endpoint: cfg.endpoint ?? '/soe',
    // 苛刻指数：默认取最宽松档。任何 >1.3 的取值都会明显打击初学者，
    // 而 SOE 官方只给出了「1.0 = 最小儿童」这一条定性说明。
    scoreCoeff: clamp(cfg.scoreCoeff ?? 1.0, 1.0, 4.0),
    /** 单字用 EvalMode 0，整句/长难句用 1 */
    evalModeWord: cfg.evalModeWord ?? 0,
    evalModeSentence: cfg.evalModeSentence ?? 1,
    timeoutMs: cfg.timeoutMs ?? 30000,
    log: cfg.log ?? (() => {}),
    stats: { calls: 0, ok: 0, unavailable: 0, errors: 0 }
  };

  /**
   * 评一次。
   * @param {Object} req
   * @param {Float32Array} req.samples
   * @param {number} req.sampleRate
   * @param {string} req.refText
   * @param {boolean} [req.isSentence]
   * @param {{toneAccuracy?:number|null, fluency?:number|null}} [req.tone]
   */
  async function evaluate(req) {
    if (state.mode === SOE_MODE.OFF) {
      return normalizeSoeError({ reason: 'disabled', retryable: true, message: 'SOE 已关闭' });
    }
    if (state.mode === SOE_MODE.MOCK) {
      return mockSoe(req.tone ?? {});
    }
    if (state.mode === SOE_MODE.MANUAL) {
      // 手工模式：没有排队的结果就报「暂无」，不猜。
      const pending = state.manualQueue?.shift();
      if (!pending) return normalizeSoeError({ reason: 'manual-empty', retryable: true, message: '手工模式：没有待用的响应' });
      return pending;
    }

    state.stats.calls++;
    const wav = encodeWav16k(req.samples, req.sampleRate, 16000);
    const body = {
      audioBase64: toBase64(wav),
      refText: req.refText,
      evalMode: req.isSentence ? state.evalModeSentence : state.evalModeWord,
      scoreCoeff: state.scoreCoeff,
      textMode: 0
    };

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), state.timeoutMs);
    try {
      const res = await fetch(state.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      const json = await res.json().catch(() => null);
      const out = parseSoeBody(json, res.status);
      if (out.ok) state.stats.ok++;
      else state.stats.unavailable++;
      state.log(`soe ${out.ok ? 'ok' : out.reason}`, { requestId: out.requestId });
      return out;
    } catch (e) {
      state.stats.errors++;
      const aborted = e && (e.name === 'AbortError');
      return normalizeSoeError({
        reason: aborted ? 'timeout' : 'network',
        retryable: true,
        message: e && e.message ? e.message : String(e)
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    evaluate,
    get mode() { return state.mode; },
    set mode(m) { state.mode = m; },
    get stats() { return { ...state.stats }; },
    config: state,
    /** 诊断面板用：把当前配置与真实约束一并暴露出来 */
    describe() {
      return {
        mode: state.mode,
        endpoint: state.endpoint,
        scoreCoeff: state.scoreCoeff,
        note: state.mode === SOE_MODE.MOCK
          ? '本地近似分数（非真实 SOE），用于离线开发与无密钥环境'
          : state.mode === SOE_MODE.PROXY
            ? '经本地代理调用真实 SOE；密钥只存在于代理进程'
            : state.mode === SOE_MODE.MANUAL ? '手工填入响应' : '已关闭'
      };
    }
  };
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
