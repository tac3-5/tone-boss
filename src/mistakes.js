/**
 * 发音错题本 —— 各玩法里念错 / 点错的条目，按玩法分类存着。
 *
 * 三件事：
 *   ① 记录（去重 + 累计次数），存在 localStorage，跨刷新、跨天都在；
 *   ② 复习排期：每条错题按 Leitner 盒子排「下次该练」的时间（1/3/7/16 天），
 *      念对一次升一格、再错一次打回第一格 —— 错题本因此从「记账」变成「复习队列」；
 *   ③ 给「发音错题本」浮层提供分组列表、到期数量与一句人话摘要。
 *
 * 不参与任何判定 —— 记录失败不能影响战斗节奏，所以所有写操作都吞异常。
 */

export const MISTAKE_KEY = 'tone-boss-mistakes';
export const MISTAKE_LIMIT = 300;

const HOUR_MS = 3600 * 1000;

/**
 * Leitner 盒子的间隔（小时）：念对一次就往后挪一格。
 * 0 表示「立刻可复习」—— 第一次记下来的错题当天就能重练，不用等第二天。
 * 后面的 1 天 / 3 天 / 7 天 / 16 天是常见的遗忘曲线近似值，够用且好解释。
 */
export const REVIEW_INTERVALS_HOURS = [0, 24, 72, 168, 384];

/** 第 level 格之后该隔多久再练（毫秒） */
export function intervalFor(level) {
  const i = Math.max(0, Math.min(REVIEW_INTERVALS_HOURS.length - 1, Number(level) || 0));
  return REVIEW_INTERVALS_HOURS[i] * HOUR_MS;
}

/** 玩法分组。顺序就是浮层里 tab 的顺序：前三个是词汇玩法（重点），后两个是轻量的。 */
export const MISTAKE_MODES = [
  { id: 'random', label: '随机模式', kind: 'word', hint: '随机出题时念错的字词' },
  { id: 'guided', label: '定向模式', kind: 'word', hint: '你锁定练习时念错的词' },
  { id: 'coop', label: '多人攻坚', kind: 'word', hint: '联机打 Boss 时念错的字词' },
  { id: 'story', label: '情景对话', kind: 'sentence', hint: '没念成的句子' }
];

const TONE_TEXT = ['轻声', '第一声', '第二声', '第三声', '第四声'];

export function toneName(tone) {
  // Number(null) 是 0 —— 但「没判出声调」不该显示成「轻声」
  if (tone === null || tone === undefined || tone === '') return '';
  const n = Number(tone);
  if (!Number.isFinite(n) || n < 0 || n > 4) return '';
  return TONE_TEXT[n];
}

export function modeLabel(mode) {
  return MISTAKE_MODES.find((m) => m.id === mode)?.label ?? '其他';
}

/**
 * 一条错题的人话摘要（纯函数，方便单测）。
 * 词汇类说明「错在哪」，句子类只说明没念成，国家类给出正确答案。
 */
export function mistakeSummary(item) {
  if (!item) return '';
  if (item.kind === 'country') {
    return item.answerZh
      ? '答案是「' + item.answerZh + '」，你点的是「' + (item.cn || '—') + '」'
      : '点错了国家';
  }
  if (item.kind === 'sentence') return '这句没念成 —— 再念一次就好';
  const want = (item.expectedTones || []).map(toneName).filter(Boolean);
  const got = toneName(item.heardTone);
  if (item.tier === 'text_tone' && want.length) {
    if (got && want[0] !== got) return '声调：应读' + want[0] + '，你读成了' + got;
    return '声调不对：应读' + want.join(' / ');
  }
  // 用户 m09349：括号里的分类交给下面的发音提示去讲，标题只留一句
  if (item.tier === 'phonetic') return '发音点偏差';
  if (item.tier === 'partial') return '只念对了一部分';
  if (item.tier === 'nomatch') return '识别到的是别的字';
  return '念错了';
}

export function mistakeKey(entry) {
  const id = entry.id || entry.cn || entry.text || '';
  return [entry.mode || 'random', entry.kind || 'word', id].join(':');
}

/** 旧版本存下来的条目没有 level/dueAt，读的时候补齐，免得复习队列里出现 NaN。 */
function normalizeItem(it) {
  const lastAt = Number(it.lastAt) || Number(it.firstAt) || Date.now();
  return {
    ...it,
    level: Number.isFinite(it.level) ? it.level : 0,
    // 老数据没有排期：按「立刻到期」处理，让它们进第一次复习
    dueAt: Number.isFinite(it.dueAt) ? it.dueAt : lastAt,
    okCount: Number.isFinite(it.okCount) ? it.okCount : 0
  };
}

export function loadMistakes() {
  try {
    const raw = localStorage.getItem(MISTAKE_KEY);
    const data = raw ? JSON.parse(raw) : null;
    if (data && Array.isArray(data.items)) {
      return {
        ...data,
        // 地图题不再进错题本（用户 m09279）：旧版本存下的「点错国家」读的时候直接丢掉，
        // 免得「全部」里还混着一堆地理题。
        // hsk3: 开头的条目也丢掉（用户 m09414 删了 3.0 词库，这些词已经查不到，点「去练」只会空转）。
        items: data.items
          .filter((x) => x && x.kind !== 'country' && !String(x.id || '').startsWith('hsk3:'))
          .map(normalizeItem)
      };
    }
  } catch { /* 存储坏了就当空本子 */ }
  return { version: 1, items: [] };
}

function saveMistakes(data) {
  try { localStorage.setItem(MISTAKE_KEY, JSON.stringify(data)); } catch { /* 隐私模式忽略 */ }
}

/**
 * 记一条错题。同一个词在同一玩法里再错一次只涨 count，不重复占位置。
 * @returns {{item: object, total: number}}
 */
export function recordMistake(entry) {
  const now = Date.now();
  const base = {
    mode: entry.mode || 'random',
    kind: entry.kind || 'word',
    id: entry.id || null,
    cn: entry.cn || '',
    pinyin: entry.pinyin || '',
    en: entry.en || '',
    expectedTones: Array.isArray(entry.expectedTones) ? entry.expectedTones.slice(0, 6) : [],
    heardTone: Number.isFinite(Number(entry.heardTone)) ? Number(entry.heardTone) : null,
    tier: entry.tier || null,
    tags: Array.isArray(entry.tags) ? entry.tags.slice(0, 6) : [],
    text: entry.text || '',
    answerZh: entry.answerZh || '',
    wrongZh: entry.wrongZh || '',
    // 再错一次就打回第一格：今天之内就该重练，别等到明天
    level: 0,
    dueAt: now
  };
  base.key = mistakeKey(base);
  const data = loadMistakes();
  const idx = data.items.findIndex((x) => x.key === base.key);
  let item;
  if (idx >= 0) {
    const prev = data.items[idx];
    item = { ...prev, ...base, count: (prev.count || 1) + 1, firstAt: prev.firstAt || now, lastAt: now };
    data.items.splice(idx, 1);
  } else {
    item = { ...base, count: 1, firstAt: now, lastAt: now };
  }
  data.items.unshift(item);
  if (data.items.length > MISTAKE_LIMIT) data.items.length = MISTAKE_LIMIT;
  saveMistakes(data);
  try {
    window.dispatchEvent(new CustomEvent('tone-boss:mistake', { detail: item }));
  } catch { /* Node 里没有 window */ }
  return { item, total: data.items.length };
}

export function listMistakes(mode) {
  const items = loadMistakes().items;
  return mode ? items.filter((x) => x.mode === mode) : items.slice();
}

export function countMistakes() {
  const items = loadMistakes().items;
  const byMode = {};
  for (const m of MISTAKE_MODES) byMode[m.id] = 0;
  for (const it of items) byMode[it.mode] = (byMode[it.mode] || 0) + 1;
  return { total: items.length, byMode };
}

/* ── 复习排期 ───────────────────────────────────── */

/**
 * 复习反馈：念对一次升一格（间隔变长），念错则打回第一格。
 * 只有词条有排期，句子和国家不参与（它们不是「背单词」）。
 * @param {string} id 词库里的词条 id
 * @param {boolean} ok 这次念对了没有
 */
export function markReviewed(id, ok) {
  if (!id) return null;
  const data = loadMistakes();
  const idx = data.items.findIndex((x) => x.kind === 'word' && x.id === id);
  if (idx < 0) return null;
  const now = Date.now();
  const it = data.items[idx];
  if (ok) {
    it.level = Math.min((Number(it.level) || 0) + 1, REVIEW_INTERVALS_HOURS.length - 1);
    it.okCount = (Number(it.okCount) || 0) + 1;
    it.dueAt = now + intervalFor(it.level);
  } else {
    it.level = 0;
    it.dueAt = now;
  }
  it.lastReviewAt = now;
  data.items[idx] = it;
  saveMistakes(data);
  try {
    window.dispatchEvent(new CustomEvent('tone-boss:review', { detail: it }));
  } catch { /* Node 里没有 window */ }
  return it;
}

/** 现在该复习的词：按过期时间升序，过最久的排最前。 */
export function dueMistakes(now = Date.now()) {
  return loadMistakes().items
    .filter((x) => x.kind === 'word' && x.id && Number(x.dueAt) <= now)
    .sort((a, b) => (a.dueAt - b.dueAt) || ((b.count || 1) - (a.count || 1)));
}

/** 复习概览：今天到期几个、词汇错题总共几个、最近一次未来到期时间。 */
export function reviewSummary(now = Date.now()) {
  const words = loadMistakes().items.filter((x) => x.kind === 'word' && x.id);
  let due = 0;
  let nextDueAt = 0;
  for (const it of words) {
    if (Number(it.dueAt) <= now) due += 1;
    else if (!nextDueAt || it.dueAt < nextDueAt) nextDueAt = it.dueAt;
  }
  return { due, total: words.length, nextDueAt: nextDueAt || null };
}

/** 错因短标签：列表里一行放得下；长解释仍走 copy.js 的 TONE_CONFUSION_HINTS。 */
export const REVIEW_TAG_LABELS = {
  tone: '声调', retroflex: '翘舌音', nasal: '前后鼻音', umlaut: 'ü 的口型',
  n_l: 'n / l', f_h: 'f / h', r_l: 'r / l', jqx: 'j / q / x',
  initial: '声母', final: '韵母', missing: '漏字', extra: '多字'
};

export function tagLabel(tag) {
  return REVIEW_TAG_LABELS[tag] || '';
}

/**
 * 按错因聚合，回答「我到底弱在哪」。
 * 只统计词汇类错题 —— 句子和国家不参与，它们和发音是两回事。
 */
export function mistakeStats() {
  const words = loadMistakes().items.filter((x) => x.kind === 'word');
  const map = new Map();
  for (const it of words) {
    const tag = Array.isArray(it.tags) && it.tags[0] ? String(it.tags[0]) : 'other';
    const rec = map.get(tag) || { tag, label: tagLabel(tag) || '其它', words: 0, count: 0 };
    rec.words += 1;
    rec.count += Number(it.count) || 1;
    map.set(tag, rec);
  }
  const byTag = [...map.values()].sort((a, b) => b.count - a.count || b.words - a.words);
  const totalCount = byTag.reduce((s, x) => s + x.count, 0);
  const weakest = byTag.length && byTag[0].tag !== 'other'
    ? { ...byTag[0], share: totalCount ? byTag[0].count / totalCount : 0 }
    : null;
  return { total: words.length, byTag, weakest };
}

export function clearMistakes(mode) {
  const data = loadMistakes();
  data.items = mode ? data.items.filter((x) => x.mode !== mode) : [];
  saveMistakes(data);
  return data.items.length;
}
