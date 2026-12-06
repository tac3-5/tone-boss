/**
 * 定向模式的搜词：输入英文 / 拼音 / 中文（以及少量西、法、日、韩常用词），
 * 反查到词库里对应的中文词。
 *
 * 为什么不用在线翻译：
 *   这个游戏的语音与识别都能离线跑，突然为「搜一个词」依赖外网 API 不合适；
 *   而且外部翻译给的是任意短语，未必在 HSK 词表里 —— 玩家搜出来的词
 *   如果不在词库里，弹幕就写不出字，游戏直接断链。
 * 所以这里只做「词表内反查」：命中一定有中文、有拼音、有等级。
 */
import { VOCAB, vocabPool } from './levels.js';
import { WORD_ALIASES } from '../data/word-aliases.js';

/** 去掉声调符号与重音，统一成小写 ASCII（ü → u，é → e） */
export function asciiLower(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const CURATED = new Set(VOCAB.map((v) => v.cn));

let ROWS = null;

/** 一次性建索引：HSK 2.0 全部 + 精选词表 */
function rows() {
  if (ROWS) return ROWS;
  const out = [];
  const seen = new Set();
  const push = (e) => {
    if (!e || !e.cn) return;
    // 多音字的 "de/dī/dí/dì" 已由 levels.js 的 entryOf() 取成第一个读音，
    // 这里拿到的是干净拼音，不需要再跳过（否则删掉 3.0 后这些词会搜不到）。
    const key = e.cn + '|' + e.pinyin;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      entry: e,
      cn: e.cn,
      cnAscii: asciiLower(e.cn),
      // 拼音现在按音节带空格（shuì jiào），玩家输入不会打空格 —— 索引与查询都去掉
      py: asciiLower(e.pinyin).replace(/\s+/g, ''),
      en: asciiLower(e.en),
      words: asciiLower(e.en).split(/[^a-z']+/).filter(Boolean),
      // 精选词表的汉字集合：它们代表课堂上先教的词。注意这里按「汉字」判断，
      // 而不是直接拿精选条目当结果 —— 精选条目的拼音写的是 "Huā/huā" 这种
      // 词典格式，直接显示在词卡上很难看。
      curated: CURATED.has(e.cn)
    });
  };
  for (const e of vocabPool({ system: 'hsk2' })) push(e);
  for (const e of VOCAB) push(e);
  ROWS = out;
  return ROWS;
}

function scoreOf(r, q, aliasHit) {
  let s = 0;
  // 中文：完全一致最可靠，其次是前缀，最后才是包含
  if (r.cn === q) s = Math.max(s, 130);
  else if (r.cnAscii === q) s = Math.max(s, 125);
  else if (r.cn.startsWith(q)) s = Math.max(s, 95);
  else if (r.cn.includes(q)) s = Math.max(s, 70);

  // 拼音：玩家可能只会打字母（hua / hua1 这种带数字的也接受）
  const qPy = q.replace(/[0-9\s]/g, '');
  if (qPy.length >= 2) {
    if (r.py === qPy) s = Math.max(s, 120);
    else if (r.py.startsWith(qPy)) s = Math.max(s, 92);
    else if (r.py.includes(qPy)) s = Math.max(s, 48);
  }

  // 英文：按整词匹配。en 字段常是 "to love" / "measure word for ..."，
  // 所以先比单词，再退回整串包含 —— 否则 "love" 会把 "glove" 之类的边角也带出来。
  // 短的查询（cat / dog）只认整词，否则 "cat" 会把 "catty"（斤）拉进来；
  // 长一点的（flow）才允许前缀，给「还没打完」留空间。
  if (q.length >= 2) {
    if (r.words.includes(q)) s = Math.max(s, 125);
    else if (q.length >= 4 && r.words.some((w) => w.startsWith(q))) s = Math.max(s, 90);
    // 注意：这里不做整串 includes —— "gato" 会命中 "derogatory"(贬义) 和
    // "alligator"(鳄鱼)，纯属字母巧合，对玩家来说就是噪音。
  }

  // 别名命中：值就是中文词，等价于「中文完全一致」，但略降一点，
  // 让真正的中文输入排在前面。
  if (aliasHit) s = Math.max(s, 118);

  if (s > 0) {
    const lv = Number(r.entry.hsk) || 7;
    s += (7 - Math.min(lv, 7)) * 0.6;      // 等级低的常用词优先
    s -= Math.min(r.cn.length, 4) * 0.7;   // 同分时短词优先
    // 拼音去声调后会撞车（huā/huá 都是 hua），精选词表代表「课堂上先教的那个」，
    // 给固定优势，让搜 hua 出来的是「花」而不是「滑」。
    // 用户 m09414 删掉 HSK 3.0 后，同音字全来自 2.0，等级分差把「花」压到了
    // 「滑」下面，所以这个优势要大到能盖过等级差（最大 4.2）与长度差（最大 2.8）。
    if (r.curated) s += 6;
  }
  return s;
}

/**
 * 搜词。
 * @param {string} query 英文 / 拼音 / 中文 / 少量外语
 * @param {{limit?:number}} [opt]
 * @returns {{entry:object, score:number}[]}
 */
export function searchVocab(query, opt = {}) {
  const limit = Math.max(1, Math.min(20, Number(opt.limit) || 8));
  const raw = String(query ?? '').trim();
  if (!raw) return [];
  const q = asciiLower(raw);

  // 别名先转成中文，再按中文做一次精确查找（不打乱打分，只补一条命中）
  const aliasCn = WORD_ALIASES[raw] || WORD_ALIASES[q];
  const hits = [];
  const best = new Map();

  for (const r of rows()) {
    let s = scoreOf(r, q, false);
    if (!s && aliasCn && r.cn === aliasCn) s = scoreOf(r, aliasCn, true);
    if (!s) continue;
    const prev = best.get(r.cn);
    if (!prev || s > prev.score) best.set(r.cn, { entry: r.entry, score: s });
  }

  for (const v of best.values()) hits.push(v);
  hits.sort((a, b) => b.score - a.score || a.entry.cn.length - b.entry.cn.length);
  return hits.slice(0, limit);
}

/** 测试用：清掉索引缓存，避免不同测试之间互相影响 */
export function __resetSearchIndex() {
  ROWS = null;
}
