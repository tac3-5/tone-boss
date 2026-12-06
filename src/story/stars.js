/**
 * 情景对话的星星档位（用户 m10832）。
 *
 * 旧规则是「识别到内容就算聊成一句，+1 颗星」——念什么都过，星级没有区分度。
 * 现在按整句念得准不准分三档：
 *   - 2 星：整句每个字都对上了（同音字也算对，因为识别器只吐文字、听不出声调）；
 *   - 1 星：大体念对，只是漏字 / 错字 / 多念 —— 属于「有一点小错误」；
 *   - 0 星：明显不是这句，不推进、不扣分，提示重念（连续几次才放行，见 app 层）。
 *
 * 为什么用 textScore 而不是 match() 的 tier：
 *   S / A 档需要声调证据，而情景对话只有 ASR 的纯文本，声调无从判断；
 *   textScore 是「对齐上的目标音节里字面对得上的比例」，正好对应「念得准不准」。
 *   0.6 与 match.js 里 C / B 的分界一致：过半能对上才算「念的是这句」。
 */

export const STORY_STARS = { full: 2, minor: 1, miss: 0 };

/** 字面全对的阈值：对齐算法会给 1 减去浮点误差，用 0.999 兜住。 */
const FULL_SCORE = 0.999;
const MINOR_SCORE = 0.6;

/**
 * 一次识别结果该给几颗星。
 * @param {{textScore?:number, missedChars?:string[]}|null} evidence match() 的返回值
 * @returns {number} 2 / 1 / 0
 */
export function storyStarsFor(evidence) {
  if (!evidence || typeof evidence !== 'object') return STORY_STARS.miss;
  const score = Number(evidence.textScore);
  if (!Number.isFinite(score)) return STORY_STARS.miss;
  // 漏字一定会把 textScore 拉下来；多念的字只进 extraChars、不扣 textScore，
  // 那是识别器在嘈杂环境里补字，不该算学员的错，所以这里不再单独判 extraChars。
  if (score >= FULL_SCORE && !(Array.isArray(evidence.missedChars) && evidence.missedChars.length)) {
    return STORY_STARS.full;
  }
  if (score >= MINOR_SCORE) return STORY_STARS.minor;
  return STORY_STARS.miss;
}

/** 一次识别该不该推进到下一句（0 星不推进）。 */
export const storyAdvances = (stars) => stars >= STORY_STARS.minor;

/**
 * 提示文案：说清楚「为什么是几颗星」，否则星级变化对学员是黑盒。
 * @param {number} stars
 * @param {{target?:string, said?:string, missed?:string[], extra?:string[]}} [detail]
 */
export function storyStarText(stars, detail = {}) {
  const target = String(detail.target ?? '').trim();
  const said = String(detail.said ?? '').trim();
  const heard = said ? '听清了：「' + said + '」' : '';
  if (stars >= STORY_STARS.full) {
    return (heard ? heard + ' ' : '') + '整句都对上了 —— +2 颗星。';
  }
  if (stars >= STORY_STARS.minor) {
    const bits = [];
    if (Array.isArray(detail.missed) && detail.missed.length) bits.push('漏了「' + detail.missed.join('') + '」');
    if (Array.isArray(detail.extra) && detail.extra.length) bits.push('多了「' + detail.extra.join('') + '」');
    const why = bits.length ? bits.join('，') : '有一两个字没对上';
    return (heard ? heard + ' ' : '') + '大体念对了（' + why + '）—— +1 颗星。';
  }
  return (target ? '这句还没对上（目标是「' + target + '」）' : '这句还没对上')
    + ' —— 再念一次，或点「🔊 先听一遍」。不计次数、不扣分。';
}
