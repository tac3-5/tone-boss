/**
 * 听力先行模式 —— 纯逻辑层。
 *
 * ─────────────────────────────────────────────────────────────
 * 为什么要有这个模式（DESIGN.md §8 第 4 条）：
 *
 *   现有玩法只练「产出」（说），没有练「辨识」（听）。而声调习得研究里，
 *   高变异性听辨训练（听多个不同说话人 + 即时反馈）是被验证有效的做法。
 *   对 HSK 1-2 学习者尤其如此：很多人不是「发不出」二声，而是「听不出」
 *   二声和三声的差别 —— 听不出，就无从自我纠正。
 *
 *   所以这里做的是最小对立组听辨：同一声母韵母、只差声调的一组词
 *   （妈/麻/马/骂、汤/糖/躺/烫），播放其中一个，让学习者选出听到的是哪个。
 *   这恰好也是本作的教学核心：一调之差就是另一个词。
 *
 * ─────────────────────────────────────────────────────────────
 * 分层约定：
 *   这一层不碰 DOM、不碰音频、不碰计时器、不依赖随机源（rng 由调用方注入）。
 *   因此它可以在 Node 里被完整测试 —— 与 core/ 其它模块保持同一纪律。
 */

import { stripTone, toneOf } from './pinyin.js';
import { VOCAB } from './levels.js';

/** 一轮练习的题数 */
export const ROUND_SIZE = 10;

/**
 * 只收「单音节、四声之一」的词。
 *
 * 原因：
 *  · 多音节词（衣服 yī fu、杯子 bēi zi）的「同音不同调」概念不成立，
 *    硬拉进来会造出没有教学意义的题目；
 *  · 轻声（tone 5）本身就不靠音高轮廓区分，放进四选一会让正确答案
 *    在声学上「没有调」，反而制造困惑 —— 轻声留给以后的专项练习。
 */
function usable(v) {
  if (!v || typeof v.cn !== 'string' || v.cn.length !== 1) return false;
  const py = String(v.pinyin ?? '').trim();
  if (!py || /\s/.test(py)) return false;         // 多音节（含空格的拼音）
  const t = toneOf(py);
  return t >= 1 && t <= 4;
}

/**
 * 构建最小对立组：按「去调后的音节」分组，只保留 ≥2 个不同声调的组。
 *
 * 返回结构：
 *   [{ key:'ma', items:[{cn,pinyin,tone,en,id}...], tones:[1,2,3,4] }]
 *
 * 排序：项多的组在前（4 项的组区分度最高），同数量按 key 字典序 ——
 * 固定顺序让测试可以断言，也让出题权重稳定可复现。
 *
 * @param {Array<{cn:string,pinyin:string,en?:string,id?:string}>} vocab
 */
export function buildToneGroups(vocab = VOCAB) {
  const map = new Map();
  for (const v of vocab) {
    if (!usable(v)) continue;
    const key = stripTone(v.pinyin);
    const tone = toneOf(v.pinyin);
    if (!map.has(key)) map.set(key, []);
    const arr = map.get(key);
    // 同组里去重：同一个字只保留一次（词表里可能有多条同字条目）
    if (arr.some((x) => x.cn === v.cn)) continue;
    arr.push({ cn: v.cn, pinyin: v.pinyin, tone, en: v.en ?? '', id: v.id ?? '' });
  }

  const groups = [];
  for (const [key, items] of map) {
    if (items.length < 2) continue;
    items.sort((a, b) => a.tone - b.tone);
    groups.push({ key, items, tones: items.map((i) => i.tone) });
  }
  groups.sort((a, b) => b.items.length - a.items.length || a.key.localeCompare(b.key));
  return groups;
}

/** Fisher–Yates，rng 注入以便测试确定化 */
export function shuffle(list, rng = Math.random) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * 出一题。
 *
 * 组权重 = 组内项数：4 项的组（妈麻马骂）是四选一，2 项的组是二选一。
 * 二选一明显更容易，所以让大组更常出现，避免整轮都是「猫/帽」这种二选一。
 *
 * @param {ReturnType<typeof buildToneGroups>} groups
 * @param {() => number} rng
 */
export function makeRound(groups, rng = Math.random) {
  if (!Array.isArray(groups) || groups.length === 0) {
    throw new Error('没有可用的最小对立组');
  }
  const weights = groups.map((g) => g.items.length);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  let picked = groups[groups.length - 1];
  for (let i = 0; i < groups.length; i++) {
    r -= weights[i];
    if (r <= 0) { picked = groups[i]; break; }
  }

  const target = picked.items[Math.floor(rng() * picked.items.length)];
  return {
    group: picked.key,
    target,
    // 候选一定包含正确答案；顺序打乱，避免「第一个就是答案」的规律
    choices: shuffle(picked.items, rng),
    tones: picked.tones.slice(),
  };
}

/**
 * 判一道题的作答。
 *
 * 只比对汉字，不比对声调 —— 因为学习者「听到的调」和「点到的字」
 * 本来就是同一件事，再拆开反而会出现「选对了字但判你调错」的荒谬结果。
 *
 * @param {ReturnType<typeof makeRound>} round
 * @param {string} pickedCn 玩家点选的汉字
 */
export function judgeChoice(round, pickedCn) {
  const ok = pickedCn === round.target.cn;
  return {
    ok,
    target: round.target,
    picked: pickedCn,
    // 给 UI 的提示素材：答错时指出两个调的对比
    toneDelta: ok ? 0 : (round.choices.find((c) => c.cn === pickedCn)?.tone ?? 0) - round.target.tone,
  };
}

/**
 * 一轮练习的统计。
 * @param {Array<{ok:boolean}>} records
 */
export function summarize(records) {
  const total = records.length;
  const correct = records.filter((r) => r.ok).length;
  return { total, correct, accuracy: total ? correct / total : 0 };
}

/**
 * 从一组题里挑「最该复习」的那个音 —— 用于练习结束时的提示。
 * 思路：答错的题按组聚合，返回错得最多的组，全对则返回 null。
 */
export function weakestGroup(records) {
  const miss = new Map();
  for (const r of records) {
    if (r.ok) continue;
    const key = r.round.group;
    miss.set(key, (miss.get(key) ?? 0) + 1);
  }
  if (!miss.size) return null;
  let best = null;
  for (const [key, n] of miss) {
    if (!best || n > best.misses) best = { key, misses: n };
  }
  return best;
}
