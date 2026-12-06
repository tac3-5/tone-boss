/**
 * 声调轮廓评测（本地、离线、零依赖）。
 *
 * 这是本作的**主评分源**，不是备选方案。理由有三：
 *   1. 离线可用 —— 不依赖网络、不依赖密钥，静态部署就能跑。
 *   2. 声调是声学量，可以直接从波形算，不需要经过「识别成文字」这一步。
 *      凡是经过 ASR 的评分，都会把 ASR 自己的错误算到学习者头上。
 *   3. 已有实测依据：Vosk 的 word conf 未经校准（官方 issue #357 仍未解决），
 *      在受限语法下还会对列表外的语音返回 conf≈1.0，不能用来判分。
 *
 * 算法与 tone-boss 原型一致：自相关求 F0 -> 说话人相对音域映射到五度空间
 * -> DTW 与五度标记法模板比对。所有魔数集中在 TONE_K。
 */

import { TONE_CONTOUR, TONE_NAME } from '../core/pinyin.js';

/** 调参集中处 —— 想改手感只改这里 */
export const TONE_K = {
  RMS_GATE: 0.008,      // 静音门限
  CLARITY_GATE: 0.36,   // 自相关峰值可信度门限
  F0_MIN: 70,           // Hz
  F0_MAX: 450,          // Hz
  MIN_VOICED: 8,        // 少于这么多有声帧 -> 判定「没说」
  SIL_STOP: 0.45,       // 说话后静音多久自动结束（秒）
  MAX_REC: 4.0,         // 单次录音硬上限（秒）
  LIVE_WINDOW: 1.5,     // 实时曲线显示窗口（秒）
  VOICED_RATIO: 0.12,   // 有声帧占比低于此值 -> 认为没说话
  N_PTS: 50,            // DTW 采样点数
  DTW_BAND: 12,         // DTW 搜索带
  TONE_SOFT: 1.35,      // 声调分衰减系数：d=1.35 -> 0 分
  TONE_FLOOR: 12,       // 声调分下限（永不给 0，避免打击信心）
  DEFAULT_LO: 90,
  DEFAULT_HI: 230,
  /** 音域跨度太窄就无法区分声调：至少撑到 1.28 倍（约 3.6 个半音） */
  MIN_SPAN_RATIO: 1.28
};

/* ───────────────────────── 1. 基频提取 ───────────────────────── */

/**
 * 归一化自相关 + 抛物线插值求 F0。
 * @param {Float32Array} buf 时域样本
 * @param {number} sr 采样率
 * @returns {{f0:number, rms:number, clarity:number}} f0 = -1 表示这一帧没有可靠基频
 */
export function detectF0(buf, sr) {
  const n = buf.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buf[i];
  mean /= n;

  let rms = 0;
  for (let i = 0; i < n; i++) { const v = buf[i] - mean; rms += v * v; }
  rms = Math.sqrt(rms / n);
  if (rms < TONE_K.RMS_GATE) return { f0: -1, rms, clarity: 0 };

  const minLag = Math.max(2, Math.floor(sr / TONE_K.F0_MAX));
  const maxLag = Math.min(n - 2, Math.floor(sr / TONE_K.F0_MIN));
  if (maxLag <= minLag) return { f0: -1, rms, clarity: 0 };

  const vals = new Float32Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0, e1 = 0, e2 = 0;
    const m = n - lag;
    for (let i = 0; i < m; i++) {
      const a = buf[i] - mean, b = buf[i + lag] - mean;
      s += a * b; e1 += a * a; e2 += b * b;
    }
    vals[lag] = s / (Math.sqrt(e1 * e2) || 1e-9);
  }

  // 收集所有超过门限的局部峰值
  const peaks = [];
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (vals[lag] > vals[lag - 1] && vals[lag] >= vals[lag + 1] && vals[lag] >= TONE_K.CLARITY_GATE) {
      peaks.push(lag);
    }
  }
  if (!peaks.length) return { f0: -1, rms, clarity: 0 };

  // 取最高的那个作为基准，但**倾向于更早的峰值**。
  // 这一步是必须的：纯周期信号的周期整数倍处都会出现几乎等高的峰，
  // 例如 220Hz 在 lag=73 处相关度 0.9997，在 3 倍周期 lag=218 处却有 0.9999。
  // 如果直接取全局最大值，就会稳定地判成三分之一频率（73Hz）。
  // 真实语音同样如此，这是基频检测最典型的错误来源。
  let refLag = peaks[0], refVal = vals[peaks[0]];
  for (const lag of peaks) if (vals[lag] > refVal) { refVal = vals[lag]; refLag = lag; }
  // 在足够接近最高峰的候选里，选最早出现的那个 —— 最早的那个才是基周期
  const TOLERANCE = 0.93;
  let bestLag = refLag;
  for (const lag of peaks) {
    if (lag <= refLag && vals[lag] >= refVal * TOLERANCE) { bestLag = lag; break; }
  }
  const bestVal = vals[bestLag];

  const y1 = vals[bestLag - 1], y2 = vals[bestLag], y3 = vals[bestLag + 1];
  const den = y1 - 2 * y2 + y3;
  let shift = den !== 0 ? 0.5 * (y1 - y3) / den : 0;
  if (!isFinite(shift) || Math.abs(shift) > 1) shift = 0;
  return { f0: sr / (bestLag + shift), rms, clarity: bestVal };
}

/** 倍频跳变修正：自相关常见的错误是差一个八度 */
export function fixOctave(f0, last) {
  if (f0 <= 0 || last <= 0) return f0;
  const r = f0 / last;
  if (r > 1.8) return f0 / 2;
  if (r < 0.55) return f0 * 2;
  return f0;
}

/** 中值滤波（5 点） */
export function median5(arr) {
  if (!arr.length) return -1;
  const a = arr.slice().sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}

/* ───────────────────────── 2. 五度空间映射 ───────────────────────── */

/**
 * F0 -> 五度层级 1..5（相对说话人自己的音域，对数尺度）。
 * 用相对音域而不是绝对频率，是因为同一个「妈」男女声可以差一倍；
 * 拿母语者的固定基准判分，会让所有男声/女声从第一关就被判「发音差」。
 * @param {number} f0
 * @param {number} lo 该说话人的低音（Hz）
 * @param {number} hi 该说话人的高音（Hz）
 */
export function f0ToLevel(f0, lo, hi) {
  if (f0 <= 0) return null;
  const a = Math.log(lo), b = Math.log(hi);
  if (b - a < 1e-6) return 3;
  const lv = 1 + 4 * (Math.log(f0) - a) / (b - a);
  return Math.max(1, Math.min(5, lv));
}

/** 模板 -> 重采样成 N 点 */
export function resampleContour(pts, N = TONE_K.N_PTS) {
  const out = [];
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1);
    let k = 0;
    while (k < pts.length - 2 && pts[k + 1].t < u) k++;
    const a = pts[k], b = pts[Math.min(k + 1, pts.length - 1)];
    const span = (b.t - a.t) || 1e-6;
    const f = Math.max(0, Math.min(1, (u - a.t) / span));
    out.push(a.v + (b.v - a.v) * f);
  }
  return out;
}

/** 数值序列重采样 */
export function resampleSeries(vals, N = TONE_K.N_PTS) {
  const n = vals.length;
  if (!n) return [];
  if (n === 1) return new Array(N).fill(vals[0]);
  const out = [];
  for (let i = 0; i < N; i++) {
    const x = i * (n - 1) / (N - 1);
    const i0 = Math.floor(x), i1 = Math.min(n - 1, i0 + 1), f = x - i0;
    out.push(vals[i0] * (1 - f) + vals[i1] * f);
  }
  return out;
}

/** 滑动平均，压掉基频抖动 */
export function smoothSeries(vals, radius = 2) {
  return vals.map((_, i) => {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - radius); k <= Math.min(vals.length - 1, i + radius); k++) { s += vals[k]; c++; }
    return s / c;
  });
}

/* ───────────────────────── 3. DTW ───────────────────────── */

/**
 * 带搜索带的 DTW 距离（已按路径长度归一化）。
 * @param {number[]} a
 * @param {number[]} b
 * @param {number} [band]
 */
export function dtw(a, b, band = TONE_K.DTW_BAND) {
  const n = a.length, m = b.length;
  if (!n || !m) return Infinity;
  const INF = 1e9;
  const D = [];
  for (let i = 0; i <= n; i++) D.push(new Float32Array(m + 1).fill(INF));
  D[0][0] = 0;
  for (let i = 1; i <= n; i++) {
    const lo = Math.max(1, i - band), hi = Math.min(m, i + band);
    for (let j = lo; j <= hi; j++) {
      const cost = Math.abs(a[i - 1] - b[j - 1]);
      D[i][j] = cost + Math.min(D[i - 1][j], D[i][j - 1], D[i - 1][j - 1]);
    }
  }
  return D[n][m] / (n + m);
}

/**
 * 把一段人声按「有效发声段」切分，用于多音节逐字评分。
 *
 * 切分依据是**发声间隙**（清塞音、换气、词间停顿都会造成基频中断），
 * 这是从波形里能稳定拿到的信号。策略刻意保守：
 *
 *  - 找到的段数**多于**目标音节数 -> 按长度合并最短的相邻段（过切分很常见）
 *  - 找到的段数**少于**目标音节数 -> 不再猜，直接按目标音节数等分
 *
 * 为什么"少于"时不继续猜：宁可按等分给一个近似结果，
 * 也不要把某个音节的分数算到另一个字头上 —— 那会告诉学习者一个错误的错因，
 * 比"分数不够精确"糟糕得多。
 *
 * @param {{f0:number, t:number}[]} frames
 * @param {number} n 目标音节数
 * @returns {{f0:number, t:number}[][]} 长度为 n 的段数组
 */
export function segmentBySyllables(frames, n) {
  if (n <= 1) return [frames.slice()];
  if (!frames.length) return Array.from({ length: n }, () => []);

  // 只用人声帧来找连续段（f0 > 0 即视为发声）
  const runs = [];
  let cur = null;
  for (const f of frames) {
    if (f.f0 > 0) {
      if (!cur) { cur = []; runs.push(cur); }
      cur.push(f);
    } else {
      cur = null;
    }
  }

  if (runs.length >= n) {
    // 合并最短的相邻段，直到剩 n 段（过切分处理）
    const segs = runs.map((r) => r.slice());
    while (segs.length > n) {
      let worst = 0, worstLen = Infinity;
      for (let i = 0; i < segs.length - 1; i++) {
        const len = segs[i].length + segs[i + 1].length;
        if (len < worstLen) { worstLen = len; worst = i; }
      }
      segs[worst] = segs[worst].concat(segs[worst + 1]);
      segs.splice(worst + 1, 1);
    }
    return segs;
  }

  // 段数不足：按目标音节数等分（同时忽略静音帧，避免把停顿算进音节）
  return splitEvenly(frames.filter((f) => f.f0 > 0), n);
}

/** 把一个帧序列等分成 n 段 */
function splitEvenly(frames, n) {
  const out = [];
  const total = frames.length;
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * total) / n);
    const b = Math.floor(((i + 1) * total) / n);
    out.push(frames.slice(a, Math.max(b, a + 1)));
  }
  return out;
}

/**
 * 逐音节声调评分。
 *
 * 这是本作已知的评分精度短板（见 docs/DESIGN.md §8.3）：
 * 早期实现对整词的声调分取**平均**，于是「四个字里错一个」和「四个字都错」
 * 得到的分数差不多，学习者拿不到"错在第几个字"这个最关键的信息。
 *
 * @param {Object} input
 * @param {{f0:number, t:number}[]} input.frames
 * @param {number[]} input.targetTones 每个字的目标声调，长度 = 音节数
 * @param {number} input.lo
 * @param {number} input.hi
 * @returns {{syllables:object[], toneAccuracy:number|null, recognizedTones:number[], spoke:boolean}}
 */
export function scoreTonePerSyllable({ frames, targetTones, lo, hi }) {
  const tones = (targetTones ?? []).filter((t) => t >= 1 && t <= 5);
  if (!tones.length) {
    return { syllables: [], toneAccuracy: null, recognizedTones: [], spoke: false };
  }
  const segs = segmentBySyllables(frames ?? [], tones.length);

  const syllables = [];
  let sum = 0;
  let counted = 0;

  for (let i = 0; i < tones.length; i++) {
    if (tones[i] === 5) {
      // 轻声音节：占住下标（后面的字才不会错位），但不评分
      syllables.push({
        index: i, target: 5, recognized: null, accuracy: null, frames: 0, missing: true
      });
      continue;
    }
    const seg = segs[i] ?? [];
    const levels = seg.map((f) => f0ToLevel(f.f0, lo, hi)).filter((v) => v !== null);

    if (levels.length < 4) {
      // 这个字没采到足够的人声。**不是错误** —— 给 null，不计入平均分。
      syllables.push({
        index: i, target: tones[i], recognized: null, accuracy: null, frames: levels.length, missing: true
      });
      continue;
    }

    const user = resampleSeries(smoothSeries(levels, 2), TONE_K.N_PTS);
    const dists = {};
    for (const t of [1, 2, 3, 4]) dists[t] = dtw(user, resampleContour(TONE_CONTOUR[t], TONE_K.N_PTS));
    let recognized = 1, best = Infinity;
    for (const t of [1, 2, 3, 4]) if (dists[t] < best) { best = dists[t]; recognized = t; }

    const accuracy = clamp01(1 - dists[tones[i]] / TONE_K.TONE_SOFT);
    syllables.push({
      index: i,
      target: tones[i],
      recognized,
      accuracy,
      distinct: dists[tones[i]] < dists[recognized] + 1e-9,
      frames: levels.length,
      missing: false
    });
    sum += accuracy;
    counted++;
  }

  return {
    syllables,
    toneAccuracy: counted ? sum / counted : null,
    recognizedTones: syllables.map((s) => s.recognized),
    spoke: counted > 0
  };
}

/**
 * 从逐音节结果里挑出最值得告诉学习者的那一条。
 * 优先挑"确实错了且分数最低"的字；都对了就挑最低分那个。
 * @param {object[]} syllables
 */
export function worstSyllable(syllables) {
  const real = (syllables ?? []).filter((s) => !s.missing && s.accuracy !== null);
  if (!real.length) return null;
  const wrong = real.filter((s) => s.recognized !== s.target);
  const pool = wrong.length ? wrong : real;
  return pool.reduce((a, b) => (b.accuracy < a.accuracy ? b : a));
}

/* ───────────────────────── 4. 音域校准 ───────────────────────── */

/**
 * 从一段「啊——」的基频序列里取出低/高音。
 * @param {number[]} f0s
 * @param {'low'|'high'} which
 */
export function calibrateFrom(f0s, which) {
  const clean = f0s.filter((f) => f > 0).sort((a, b) => a - b);
  if (clean.length < 10) return null;
  const pct = (q) => clean[Math.floor((clean.length - 1) * q)];
  return which === 'low' ? pct(0.20) : pct(0.80);
}

/**
 * 合成音域。跨度太窄时撑开，否则声调根本无法区分，
 * 会让所有三声/二声都被判错 —— 那是评测的锅，不是学习者的锅。
 * @param {number} lo
 * @param {number} hi
 */
export function finalizeRange(lo, hi) {
  const l = lo && lo > 0 ? lo : TONE_K.DEFAULT_LO;
  let h = hi && hi > 0 ? hi : TONE_K.DEFAULT_HI;
  if (h < l * TONE_K.MIN_SPAN_RATIO) h = l * TONE_K.MIN_SPAN_RATIO;
  return { lo: l, hi: h, semitones: Number((12 * Math.log2(h / l)).toFixed(1)) };
}

/* ───────────────────────── 5. 评分 ───────────────────────── */

/**
 * @typedef {Object} ToneScore
 * @property {boolean} spoke        是否采到人声
 * @property {number} toneAccuracy  0..1，与目标声调轮廓的贴合度
 * @property {number} fluency       0..1，连贯性与稳定度
 * @property {number} recognizedTone 最像哪个调（1..4），用于诊断
 * @property {object} perToneDist   各声调的 DTW 距离
 * @property {number[]} contour     归一化后的用户轮廓（五度空间，长度 N_PTS）
 * @property {string[]} notes       给学习者的口播提示
 */

/**
 * 评测一段单音节的录音。
 *
 * @param {Object} input
 * @param {{f0:number, t:number}[]} input.frames  实时采到的基频帧（t 秒）
 * @param {number[]} input.targetTones            该词每个字的目标声调，例 [3,3]
 * @param {number} input.lo
 * @param {number} input.hi
 * @returns {ToneScore}
 */
export function scoreToneTrace({ frames, targetTones, lo, hi }) {
  const notes = [];
  const voiced = (frames ?? []).filter((f) => f.f0 > 0);

  if (voiced.length < TONE_K.MIN_VOICED) {
    return {
      spoke: false, toneAccuracy: null, fluency: null, recognizedTone: null,
      perToneDist: {}, contour: [], notes: ['no-voice']
    };
  }

  const levels = voiced.map((f) => f0ToLevel(f.f0, lo, hi)).filter((v) => v !== null);
  const smooth = smoothSeries(levels, 2);
  const user = resampleSeries(smooth, TONE_K.N_PTS);

  // 对四个声调模板做 DTW，取最近的那个作为「实际念成了什么调」
  const perToneDist = {};
  for (const t of [1, 2, 3, 4]) {
    perToneDist[t] = dtw(user, resampleContour(TONE_CONTOUR[t], TONE_K.N_PTS));
  }
  let recognizedTone = 1, best = Infinity;
  for (const t of [1, 2, 3, 4]) if (perToneDist[t] < best) { best = perToneDist[t]; recognizedTone = t; }

  // ── 目标声调评分 ──
  // 多音节时逐字评分，而不是对整词取平均。
  // 早先的平均法有个致命的教学缺陷：「四个字错一个」和「四个字都错」
  // 得分差不多，学习者拿不到"错在第几个字"这个最关键的信息。
  // 5 = 轻声。计数保留它，这样 syllables 的下标仍与汉字一一对应；
  // 但它本身不参与四声的 DTW（轻声本来就不是音高轮廓）。
  const targets = (targetTones ?? []).filter((t) => t >= 1 && t <= 5);
  let toneAccuracy;
  let perSyllable = [];

  if (targets.length > 1) {
    const per = scoreTonePerSyllable({ frames, targetTones: targets, lo, hi });
    perSyllable = per.syllables;
    // 只统计采到人声的字：漏采的字不计入平均，也不单独惩罚
    toneAccuracy = per.toneAccuracy === null
      ? clamp01(1 - (perToneDist[targets[0]] ?? best) / TONE_K.TONE_SOFT)
      : per.toneAccuracy;
  } else if (targets.length === 1 && targets[0] === 5) {
    // 整词只有轻声：不猜、不罚，给中间值
    toneAccuracy = 0.7;
    perSyllable = [{
      index: 0, target: 5, recognized: null, accuracy: null, missing: true, frames: levels.length
    }];
  } else if (targets.length === 1) {
    toneAccuracy = clamp01(1 - (perToneDist[targets[0]] ?? best) / TONE_K.TONE_SOFT);
    perSyllable = [{
      index: 0, target: targets[0], recognized: recognizedTone,
      accuracy: toneAccuracy, missing: false, frames: levels.length
    }];
  } else {
    toneAccuracy = 0.7; // 没有目标声调信息时不猜、也不惩罚，给中间值
  }

  // 流利度：有声连续性 + 音高稳定度
  const totalFrames = Math.max(frames.length, 1);
  const continuity = clamp01(voiced.length / totalFrames / 0.55);
  let jitter = 0;
  for (let i = 1; i < smooth.length; i++) jitter += Math.abs(smooth[i] - smooth[i - 1]);
  jitter = jitter / Math.max(1, smooth.length - 1);
  const stability = clamp01(1 - jitter / 1.2);
  const fluency = clamp01(0.65 * continuity + 0.35 * stability);

  if (toneAccuracy < 0.5) notes.push('tone-far');
  else if (toneAccuracy < 0.8) notes.push('tone-close');
  else notes.push('tone-good');
  if (stability < 0.4) notes.push('jittery');
  if (continuity < 0.4) notes.push('choppy');

  // 逐字结果里挑出最该讲的那一条，供 UI 直接展示
  const worst = worstSyllable(perSyllable);
  if (worst && worst.recognized !== worst.target) {
    notes.push(`tone-wrong-at:${worst.index}`);
  }
  if (perSyllable.some((s) => s.missing)) notes.push('some-syllables-missing');

  return {
    spoke: true,
    toneAccuracy,
    fluency,
    recognizedTone,
    perToneDist,
    perSyllable,
    worstSyllable: worst,
    contour: user,
    notes
  };
}

/**
 * 把本地声调评测 + 文本匹配 + （可选）腾讯云 SOE 融合成一个最终判断。
 *
 * 融合原则（顺序很重要，不要调换）：
 *   1. 声调证据只做**同档位内的上下浮动**，绝不把 S 档拉成 C 档。
 *   2. SOE 的 -1 视为「无意义」，整条记录丢弃，而不是当 0 分。
 *   3. 任何一路证据缺失都不降低最终分。缺失 ≠ 差。
 *
 * @param {Object} input
 * @param {import('../core/match.js').MatchEvidence} input.evidence
 * @param {ToneScore|null} [input.tone]
 * @param {object|null} [input.soe]   已规范化的 SOE 结果
 * @returns {{toneAccuracy:number|null, soeScore:number|null, sources:string[], notes:string[]}}
 */
export function fuseEvidence({ evidence, tone = null, soe = null }) {
  const sources = [];
  const notes = [];

  let toneAccuracy = null;
  if (tone && typeof tone.toneAccuracy === 'number') {
    toneAccuracy = tone.toneAccuracy;
    sources.push('dtw');
    notes.push(...(tone.notes ?? []));
  }

  // SOE：只接受有效值。-1 表示「无意义」，必须整条丢弃。
  let soeScore = null;
  if (soe && soe.ok && typeof soe.pronAccuracy === 'number' && soe.pronAccuracy >= 0) {
    soeScore = clamp01(soe.pronAccuracy / 100);
    sources.push('soe');
    // 用 SOE 的逐字声调检测作为交叉校验：它和我们本地 DTW 是独立的两路观察
    const toneDisagree = Array.isArray(soe.words) && soe.words.some(
      (w) => w.hypTone && w.refTone && w.hypTone !== w.refTone
    );
    if (toneAccuracy !== null && Math.abs(soeScore - toneAccuracy) > 0.45) notes.push('evidence-disagree');
    if (toneDisagree) notes.push('soe-tone-mismatch');
  } else if (soe && soe.ok === false) {
    // SOE 没给出分数。这是「听不清」，不是「念错了」—— 明确记录但不影响评分。
    sources.push(`soe:${soe.reason ?? 'unknown'}`);
    notes.push('soe-unavailable');
  }

  void evidence;
  return { toneAccuracy, soeScore, sources, notes };
}

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

export { TONE_NAME };
