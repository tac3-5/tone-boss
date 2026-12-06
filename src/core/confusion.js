/**
 * 「学员实际会念成什么」的宽容映射表。
 *
 * 这不是语音识别后处理，而是**评分前的归因层**。目的只有一个：
 * 当学习者把 zh/ch/sh 念成 z/c/s、把 -ng 念成 -n、把 ü 念成 u 时，
 * 系统要能认出「这是母语负迁移，不是念错了别的字」，
 * 从而给出「发音点错了但字对了」的反馈，而不是判成「你说的是另一个词」。
 *
 * 只有规则、没有黑名单。规则可解释、可测试、可被老师审阅。
 */

import { splitSyllable, initialSimilarity, finalSimilarity } from './pinyin.js';

/**
 * 声母归族：同一族内部算「可接受的负迁移」。
 * 英语母语者最常见：zh/ch/sh -> z/c/s，j/q/x -> zh/ch/sh。
 */
const INITIAL_FAMILIES = [
  ['zh', 'z', 'j'],   // 舌尖后 / 舌尖前 / 舌面 —— 三者互相混淆极其常见
  ['ch', 'c', 'q'],
  ['sh', 's', 'x'],
  ['n', 'l'],         // 南方口音 n/l 不分
  ['f', 'h'],         // 部分方言 f/h 不分
  ['l', 'r'],         // r 卷舌不足时接近 l（l 已在上一族，按首次归属优先）
  ['w', 'v'],
  ['y', 'i']
];

/**
 * 韵母归族。
 *  -ng/-n：英语母语者几乎都分不清前后鼻音
 *  ü/u：英语没有 ü，一律读成 u
 */
const FINAL_FAMILIES = [
  ['ang', 'an'], ['eng', 'en'], ['ing', 'in'], ['ong', 'on'], ['iang', 'ian'], ['uang', 'uan'],
  ['v', 'u'], ['ve', 'ue'], ['van', 'uan'], ['vn', 'un'], ['v', 'o'],
  ['uo', 'o'], ['ie', 'ei'], ['iu', 'iou'], ['ui', 'uei'], ['un', 'uen'],
  ['er', 'e'], ['i', 'v'], ['e', 'a'], ['ao', 'o']
];

/** 音节 -> 族号 的索引，预计算一次 */
const INITIAL_FAMILY_OF = buildFamilyIndex(INITIAL_FAMILIES);
const FINAL_FAMILY_OF = buildFamilyIndex(FINAL_FAMILIES);

function buildFamilyIndex(families) {
  const idx = new Map();
  families.forEach((fam, i) => fam.forEach((k) => {
    // 首次归属优先，避免后面的族覆盖前面的族
    if (!idx.has(k)) idx.set(k, i);
  }));
  return idx;
}

/** 声母归族号（未归族返回 -1） */
function initialFamily(ini) {
  const f = INITIAL_FAMILY_OF.get(ini);
  return f === undefined ? -1 : f;
}

/** 韵母归族号（未归族返回 -1） */
function finalFamily(fin) {
  const f = FINAL_FAMILY_OF.get(fin);
  return f === undefined ? -1 : f;
}

/**
 * 两个音节是否属于「同一个发音点的可接受偏差」。
 * 例："shi" vs "si" -> true（sh/s 同族，韵母相同）
 *     "shi" vs "chi" -> false（不同族）
 * @param {string} target 标准音节（无声调、ü->v）
 * @param {string} actual 学员音节
 */
export function confusableSyllable(target, actual) {
  if (!target || !actual) return false;
  if (target === actual) return true;
  const ti = INITIAL_FAMILY_OF.get(splitSyllable(target).initial);
  const ai = INITIAL_FAMILY_OF.get(splitSyllable(actual).initial);
  const tf = FINAL_FAMILY_OF.get(splitSyllable(target).final);
  const af = FINAL_FAMILY_OF.get(splitSyllable(actual).final);
  const sameInitial = ti !== undefined && ti === ai;
  const sameFinal = tf !== undefined && tf === af;
  // 同族声母 + 韵母基本一致（或也同族）=> 认定为发音点偏差
  if (sameInitial && (sameFinal || finalSimilarity(target, actual) >= 0.8)) return true;
  if (sameFinal && initialSimilarity(target, actual) >= 0.7) return true;
  return false;
}

/**
 * 给一次音节比对做归因。
 * @param {string} target 目标音节（无声调）
 * @param {string} actual 学员音节（无声调）
 * @returns {{ match:'exact'|'confusable'|'off', initial:number, final:number }}
 */
export function attributeSyllable(target, actual) {
  const t = String(target ?? ''), a = String(actual ?? '');
  const initial = initialSimilarity(t, a);
  const final = finalSimilarity(t, a);
  if (t === a) return { match: 'exact', initial: 1, final: 1 };
  if (confusableSyllable(t, a)) return { match: 'confusable', initial, final };
  return { match: 'off', initial, final };
}

/**
 * 教学用的「易错点」标签，用于在结算面板上给一句人话反馈。
 * @param {string} target
 * @param {string} actual
 * @returns {string|null} 反馈 key，UI 层再翻译成人话
 */
export function errorTag(target, actual) {
  const t = String(target ?? ''), a = String(actual ?? '');
  if (t === a) return null;
  const { initial: ti, final: tf } = splitSyllable(t);
  const { initial: ai, final: af } = splitSyllable(a);
  const fi = initialFamily(ti), gi = initialFamily(ai);
  const ff = finalFamily(tf), gf = finalFamily(af);

  // 声母有差异时优先给声母类的指导（教学上更有用）
  if (ti !== ai) {
    // 翘舌 / 平舌 / 舌面 三者互相混淆，统一给「翘舌」这条最容易理解的建议
    if (fi >= 0 && fi === gi && fi <= 2) return 'retroflex';
    if (fi === 3 && gi === 3) return 'n_l';
    if (fi === 4 && gi === 4) return 'f_h';
    // r 与 l 分属不同族（l 已被 n/l 族先占），单独识别
    if ((ti === 'r' && ai === 'l') || (ti === 'l' && ai === 'r')) return 'r_l';
    return 'initial';
  }
  // 声母相同、韵母不同
  if (tf !== af) {
    const hasV = (x) => x.includes('v');
    if (hasV(tf) !== hasV(af)) return 'umlaut';       // ü 读成了 u
    const nasal = (x) => /ng$/.test(x);
    if (ff >= 0 && ff === gf && ff <= 5) return 'nasal'; // 前后鼻音同族
    return 'final';
  }
  return null;
}

export { INITIAL_FAMILIES, FINAL_FAMILIES };
