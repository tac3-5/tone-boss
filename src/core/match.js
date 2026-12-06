/**
 * 宽容匹配器 —— 本作的「不惩罚识别失败」原则在算法层的落点。
 *
 * 核心立场：把「学员念错了」和「机器没听懂」当成两件不同的事。
 *   - 念错了  -> 给出具体错在哪（声母/韵母/声调），仍然造成伤害。
 *   - 没听懂  -> 不猜测、不扣分、不给 0 分，转成「再来一次」并递进给提示。
 *
 * 因此 match() 永远不返回「失败」，只返回一个 0..1 的等级 + 证据说明。
 * 是否构成「攻击命中」由上层按 EVAL_RUBRIC 决定，而不是在这里拍死。
 */

import { stripTone, toneOf, levenshtein, initialSimilarity, finalSimilarity, segment, readingsFor } from './pinyin.js';
import { readingsOf } from './lexicon.js';
import { attributeSyllable, errorTag } from './confusion.js';

void levenshtein; void initialSimilarity; void finalSimilarity; // 保留导出面，供上层做诊断

/** 判定等级，从好到坏。注意 d 级也代表「玩家确实开口了」。 */
export const MATCH_TIER = {
  S: 'exact',        // 字 + 调全对
  A: 'text_tone',    // 字全对，个别声调错
  B: 'phonetic',     // 同音字 / 发音点偏差（翘舌、前后鼻音、ü）
  C: 'partial',      // 部分音节对得上
  D: 'nomatch',      // 识别到了东西，但不是目标
  N: 'no_voice'      // 根本没采到人声
};

/**
 * @typedef {Object} MatchEvidence
 * @property {string} tier            MATCH_TIER 之一
 * @property {number} score           0..1 综合文本相似度
 * @property {number} textScore       0..1 字面（含同音）相似度
 * @property {number} toneScore       0..1 声调一致度（仅统计能对齐的音节）
 * @property {number} alignRatio      0..1 对齐上的目标音节占比
 * @property {object[]} syllables     每个目标音节的对齐明细
 * @property {string[]} tags          可读的错因标签
 * @property {boolean} voiceDetected  是否采到人声（由音频层提供）
 * @property {string} said            识别到的原始文本
 * @property {string} heard           规范化后的识别文本（无声调）
 * @property {string[]} extraChars    多念出来的字
 * @property {string[]} missedChars   漏念的字
 */

/**
 * 把一个音节串解析成可比对的单元列表。
 *
 * 关键设计：**判分不依赖词典覆盖率**。
 *  - 词库里有这个字 -> 用它全部可接受读音；
 *  - 词库漏收了，但调用方给了标定拼音 -> 用那个拼音（按保守处理，见 compareSyllable）；
 *  - 两者都没有 -> 退化成字面比较（识别器吐回生僻字时仍能有意义地比较）。
 *
 * @param {string} text
 * @param {string[]|null} [pinyinList] 逐音节标定拼音，与汉字一一对应
 */
function parseSyllables(text, pinyinList = null) {
  const { chars, all } = segment(text);
  const syls = pinyinList ? pinyinList.map(stripTone).filter(Boolean) : null;
  const out = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const lex = readingsOf(ch);
    // 标定拼音一并并入候选，这样内容侧的标注与词典侧不会互相打架
    const readings = dedupe(readingsFor(ch, syls?.[i], lex));
    out.push({ ch, known: lex.length > 0, readings });
  }
  return { syllables: out, nonHan: all.filter((x) => !x.han).map((x) => x.ch).join('') };
}

function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const r of list) {
    if (!r.naked) continue;
    const k = `${r.naked}/${r.tone}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

/**
 * 单音节比对：在候选读音里取最好的一对。
 * @param {{ch:string, known:boolean, readings:object[], toneHint?:number}} tgt
 * @param {{ch:string, known:boolean, readings:object[], toneHint?:number}} got
 */
function compareSyllable(tgt, got) {
  // 知道目标声调时（来自 DTW / SOE），用「明确的调」而不是候选集合比，
  // 这样评测器的判断能真正影响结果，而不是被候选集合稀释。
  const tgtReadings = tgt.toneHint
    ? tgt.readings.filter((r) => r.tone === tgt.toneHint)
    : tgt.readings;
  const useTgt = tgtReadings.length ? tgtReadings : tgt.readings;

  let best = { textScore: 0, toneScore: 0, tag: null };

  if (tgt.ch === got.ch && tgt.known && got.known) {
    const tones = new Set(useTgt.map((r) => r.tone));
    const gotTones = new Set(got.readings.map((r) => r.tone));
    const toneScore = got.toneHint !== undefined && got.toneHint !== null
      ? (tones.has(got.toneHint) ? 1 : 0)
      : ([...gotTones].some((t) => tones.has(t)) ? 1 : 0);
    return { kind: 'same_char', textScore: 1, toneScore, tag: null };
  }

  // 「字不同但读音可能相同」是识别器最常见的输出形态（同音字），
  // 所以这里完全按拼音比较，而不是先看字。
  for (const tr of useTgt) {
    if (!tr.naked) continue;
    for (const gr of got.readings) {
      if (!gr.naked) continue;
      const attr = attributeSyllable(tr.naked, gr.naked);
      let textScore = attr.match === 'exact' ? 1 : attr.match === 'confusable' ? 0.75 : 0;
      // 两边都没进词库 = 结果不确定。此时宁可给一点分，也不要把不确定当成错误。
      if (!tgt.known || !got.known) textScore = Math.min(textScore, attr.match === 'exact' ? 0.9 : 0.6);
      const toneScore = tr.tone === gr.tone ? 1 : (tr.tone === 5 || gr.tone === 5 ? 0.5 : 0);
      if (textScore * 2 + toneScore > best.textScore * 2 + best.toneScore) {
        best = {
          textScore,
          toneScore,
          tag: attr.match === 'exact' ? null : errorTag(tr.naked, gr.naked)
        };
      }
    }
  }
  if (best.textScore === 0 && tgt.ch === got.ch) {
    // 同一个字却都查不到读音（词库缺口）：当成完全一致处理
    return { kind: 'same_char', textScore: 1, toneScore: 0.5, tag: null, uncertain: true };
  }
  if (best.textScore === 0 && (!tgt.known || !got.known)) {
    // 词库缺口导致无法判定。**不确定不等于错误** —— 给一个很低的非零分，
    // 让这一击不至于完全落空，同时明确标注 uncertain 供上层降级显示。
    return { kind: 'diff_char', textScore: 0.3, toneScore: 0.25, tag: null, uncertain: true };
  }
  return { kind: 'diff_char', ...best };
}

/**
 * 主入口：比对「目标文本」与「识别文本」。
 *
 * @param {Object} input
 * @param {string} input.target           目标文本，例：'你好'、'我先走了，明天见！'
 * @param {string} input.said             识别器返回的文本（可能为空）
 * @param {boolean} [input.voiceDetected] 音频层是否检测到人声
 * @param {number} [input.asrConfidence]  识别器整体置信度 0..1（可选，只做轻微修正）
 * @param {string} [input.targetPinyin]   目标文本的标定拼音（缺省时用词库主读音）
 * @param {number[]} [input.toneHints]    每个音节的声调提示（来自 DTW/SOE，可选）
 * @returns {MatchEvidence}
 */
export function match({ target, said, voiceDetected = false, asrConfidence = null, targetPinyin = null, toneHints = null }) {
  const tgtParse = parseSyllables(target, targetPinyin ? String(targetPinyin).trim().split(/\s+/) : null);
  const saidText = String(said ?? '').trim();

  const base = {
    tier: MATCH_TIER.N,
    score: 0,
    textScore: 0,
    toneScore: 0,
    alignRatio: 0,
    syllables: [],
    tags: [],
    voiceDetected: Boolean(voiceDetected),
    said: saidText,
    heard: stripTone(saidText),
    extraChars: [],
    missedChars: [],
    asrConfidence
  };

  // —— 关键分叉：没采到人声 vs 采到了但没识别出东西 ——
  if (!voiceDetected && !saidText) {
    base.tags.push('no_voice');
    return base;
  }
  if (!saidText) {
    // 有声音、识别器却什么都吐不出来。这不是学员的错，绝不据此扣分。
    base.tier = MATCH_TIER.N;
    base.tags.push('asr_empty');
    base.score = 0.5; // 中性给分：表示「我们没听懂」，由上层按宽恕策略处理
    return base;
  }

  const gotParse = parseSyllables(saidText);
  const T = tgtParse.syllables;
  const G = gotParse.syllables;

  if (!T.length) {
    base.tags.push('no_target');
    return base;
  }
  if (!G.length) {
    // 识别到的全是标点/英文，等于没识别到内容 —— 同样不扣分
    base.tier = MATCH_TIER.N;
    base.tags.push('asr_empty');
    base.score = 0.5;
    return base;
  }

  // 声调提示同时挂到两侧：
  //   挂到 heard 侧 —— 用来判断「他念的字声调对不对」
  //   挂到 target 侧 —— 用来把候选读音收敛到那个调，避免候选集合把判断稀释掉
  if (Array.isArray(toneHints)) {
    G.forEach((g, i) => { if (toneHints[i] !== undefined && toneHints[i] !== null) g.toneHint = toneHints[i]; });
    T.forEach((t, i) => { if (toneHints[i] !== undefined && toneHints[i] !== null) t.toneHint = toneHints[i]; });
  }

  // ── 对齐：目标音节数 n，识别音节数 m ──
  const n = T.length, m = G.length;
  const maxLen = Math.max(n, m);
  // 多念的字扣分很轻（真人在嘈杂环境里会被识别器补字），漏念扣分稍重
  const COST = { sub: 1, del: 0.85, ins: 0.45 };
  const INF = 1e9;
  const D = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(INF));
  const pick = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(null));
  D[0][0] = 0;
  for (let i = 1; i <= n; i++) { D[i][0] = D[i - 1][0] + COST.del; }
  for (let j = 1; j <= m; j++) { D[0][j] = D[0][j - 1] + COST.ins; }

  const costMatrix = Array.from({ length: n }, () => new Array(m).fill(null));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cmp = compareSyllable(T[i - 1], G[j - 1]);
      costMatrix[i - 1][j - 1] = cmp;
      // 单音节代价：字面为主，声调占 30%
      const sub = COST.sub * (1 - (0.7 * cmp.textScore + 0.3 * cmp.toneScore));
      const cands = [
        { v: D[i - 1][j - 1] + sub, op: 'sub' },
        { v: D[i - 1][j] + COST.del, op: 'del' },
        { v: D[i][j - 1] + COST.ins, op: 'ins' }
      ];
      cands.sort((a, b) => a.v - b.v);
      D[i][j] = cands[0].v;
      pick[i][j] = cands[0].op;
    }
  }

  // 回溯对齐结果
  const detail = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    const op = i > 0 && j > 0 ? pick[i][j] : (i > 0 ? 'del' : 'ins');
    if (op === 'sub') {
      const cmp = costMatrix[i - 1][j - 1];
      detail.unshift({
        target: T[i - 1].ch, heard: G[j - 1].ch, op: 'sub',
        textScore: cmp.textScore, toneScore: cmp.toneScore, tag: cmp.tag
      });
      i--; j--;
    } else if (op === 'del') {
      detail.unshift({ target: T[i - 1].ch, heard: null, op: 'del', textScore: 0, toneScore: 0, tag: 'missing' });
      i--;
    } else {
      detail.unshift({ target: null, heard: G[j - 1].ch, op: 'ins', textScore: 0, toneScore: 0, tag: 'extra' });
      j--;
    }
  }

  const aligned = detail.filter((d) => d.op === 'sub');
  const textSum = aligned.reduce((s, d) => s + d.textScore, 0);
  const toneSum = aligned.reduce((s, d) => s + d.toneScore, 0);
  // 字面分与声调分都用**目标音节数**做分母，而不是 maxLen。
  // 这样「识别器多补了字」只通过下面的 alignRatio 轻微体现，不会把分数腰斩 ——
  // 在真实环境里补字是常态，把它算成错误等于惩罚环境噪音。
  const textScore = textSum / n;
  const toneScore = aligned.length ? toneSum / n : 0;
  const alignRatio = aligned.filter((d) => d.textScore >= 0.75).length / n;

  const extraChars = detail.filter((d) => d.op === 'ins').map((d) => d.heard);
  const missedChars = detail.filter((d) => d.op === 'del').map((d) => d.target);
  const tags = [...new Set(detail.map((d) => d.tag).filter(Boolean))];

  // 综合分：字面 62% + 声调 26% + 覆盖度 12%
  let score = 0.62 * textScore + 0.26 * (textScore > 0 ? toneScore : 0) + 0.12 * alignRatio;
  // 识别器自己的置信度只做轻微修正，权重上限 ±8%，避免「机器不信你」变成扣分
  if (typeof asrConfidence === 'number' && isFinite(asrConfidence)) {
    score += (Math.max(0, Math.min(1, asrConfidence)) - 0.5) * 0.08;
  }
  score = Math.max(0, Math.min(1, score));

  // ── 定级 ──
  // 注意：只有在两侧都在词库里时才允许 S 档。词库缺口导致的「一致」
  // 是推测出来的，不该给最高评价（否则会掩盖内容维护问题）。
  const allKnown = T.every((t) => t.known) && G.every((g) => g.known);
  const allSameChar = detail.every((d) => d.op === 'sub' && d.target === d.heard);
  const allTextPerfect = aligned.length === n && textSum >= n - 1e-6 && allKnown;
  let tier;
  if (allSameChar && allKnown && toneScore >= 0.999) tier = MATCH_TIER.S;
  else if (allTextPerfect && toneScore >= 0.6) tier = MATCH_TIER.A;
  else if (textScore >= 0.72) tier = MATCH_TIER.B;
  else if (textScore >= 0.38) tier = MATCH_TIER.C;
  else tier = MATCH_TIER.D;

  return {
    ...base,
    tier,
    score,
    textScore,
    toneScore,
    alignRatio,
    syllables: detail,
    tags,
    extraChars,
    missedChars
  };
}

/**
 * 生成递进提示。第几次尝试 -> 提示等级。
 * 这是「不惩罚」原则的另一半：失败必须换来更多信息。
 * @param {number} attempt 从 1 开始
 */
export function hintLevelForAttempt(attempt) {
  if (attempt <= 1) return 0; // 只给拼音
  if (attempt === 2) return 1; // 给声调曲线
  if (attempt === 3) return 2; // 给发音要点 + 慢速示范
  return 3;                    // 给逐音节拆解 + 允许「跳过本次判定」
}

/**
 * 是否应当无条件放行（宽恕闸门）。
 * 连续 no_voice / asr_empty / D 级 达到阈值，就必须让玩家过关，不得卡关。
 * @param {{tier:string}[]} history 最近几次的判定
 * @param {number} [threshold]
 */
export function shouldMercyPass(history, threshold = 2) {
  let streak = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const t = history[i].tier;
    if (t === MATCH_TIER.N || t === MATCH_TIER.D) streak++;
    else break;
  }
  return streak >= threshold;
}

export { parseSyllables, compareSyllable };
