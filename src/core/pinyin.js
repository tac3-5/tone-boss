/**
 * 拼音 / 声调 的基础规范化与工具。
 *
 * 设计约定（全工程统一，改这里之前先读这段）：
 *  1. 内部一律用「带调号」的拼音字符串，例：mā / má / mǎ / mà。
 *  2. 所有比较都先经过 normalize()：ü 统一写成 v，轻声写成 5，中性符号去掉。
 *  3. toneOf() 返回 1..5（5 = 轻声）。没有声调符号时按最常见的调类给默认值，
 *     但调用方可以用 `assume` 覆盖——不要在这里偷偷猜，猜错了会变成误判。
 *
 * 这个文件必须保持「纯函数、零依赖、可被 Node 直接 import」，
 * 因为 tests/ 里的单测会直接跑它。
 */

/** 带调号元音 -> [基准字母, 声调] */
const TONED = {
  'ā': ['a', 1], 'á': ['a', 2], 'ǎ': ['a', 3], 'à': ['a', 4],
  'ē': ['e', 1], 'é': ['e', 2], 'ě': ['e', 3], 'è': ['e', 4],
  'ī': ['i', 1], 'í': ['i', 2], 'ǐ': ['i', 3], 'ì': ['i', 4],
  'ō': ['o', 1], 'ó': ['o', 2], 'ǒ': ['o', 3], 'ò': ['o', 4],
  'ū': ['u', 1], 'ú': ['u', 2], 'ǔ': ['u', 3], 'ù': ['u', 4],
  'ǖ': ['v', 1], 'ǘ': ['v', 2], 'ǚ': ['v', 3], 'ǜ': ['v', 4],
  'ü': ['v', 5], 'ń': ['n', 2], 'ň': ['n', 3], 'ǹ': ['n', 4], 'ḿ': ['m', 2]
};

/** 声调 -> 元音加调号（用于把 "ma3" 还原成 "mǎ"） */
const TONE_MARKS = {
  a: ['a', 'ā', 'á', 'ǎ', 'à'],
  e: ['e', 'ē', 'é', 'ě', 'è'],
  i: ['i', 'ī', 'í', 'ǐ', 'ì'],
  o: ['o', 'ō', 'ó', 'ǒ', 'ò'],
  u: ['u', 'ū', 'ú', 'ǔ', 'ù'],
  v: ['ü', 'ǖ', 'ǘ', 'ǚ', 'ǜ'],
  n: ['n', 'n', 'ń', 'ň', 'ǹ'],
  m: ['m', 'm', 'ḿ', 'ḿ', 'm']
};

/** 声调顺序，用于「按元音优先级标调」：a > o > e > 最后一个 i/u/v */
const VOWEL_PRIORITY = ['a', 'o', 'e', 'i', 'u', 'v'];

/** 声母表：按长度倒序匹配，避免 "zh" 被拆成 "z"+"h" */
export const INITIALS = [
  'zh', 'ch', 'sh', 'ng',
  'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h',
  'j', 'q', 'x', 'r', 'z', 'c', 's', 'y', 'w', ''
];

/** 允许出现的音节尾 —— 用来做分词校验，不合法就说明这不是标准拼音 */
export const FINALS = new Set([
  'a', 'o', 'e', 'i', 'u', 'v', 'ai', 'ei', 'ao', 'ou', 'an', 'en', 'ang', 'eng', 'ong', 'er',
  'ia', 'ie', 'iao', 'iu', 'ian', 'in', 'iang', 'ing', 'iong', 'ua', 'uo', 'uai', 'ui', 'uan',
  'un', 'uang', 'ueng', 've', 'van', 'vn', 'm', 'n', 'ng', 'ei', 'o', 'io', 'iai', 'uai'
]);

/**
 * 规范化拼音：去空格、转小写、ü->v、拆出并剥离声调。
 * @param {string} s
 * @returns {string} 无声调的、ü 写作 v 的字母串
 */
export function stripTone(s) {
  let out = '';
  for (const ch of String(s ?? '').toLowerCase()) {
    const hit = TONED[ch];
    if (hit) { out += hit[0]; continue; }
    if (ch === '`' || ch === "'" || ch === '’' || ch === ' ') continue;
    out += ch;
  }
  return out.replace(/ü/g, 'v');
}

/**
 * 取声调。1..4 有效，5 = 轻声/未知。
 * @param {string} s 带调号或数字的拼音
 * @returns {number}
 */
export function toneOf(s) {
  const raw = String(s ?? '').toLowerCase().trim();
  // 末尾数字写法：ma3 / lv4 / ni2
  const m = raw.match(/([1-5])\s*$/);
  if (m) return Number(m[1]);
  for (const ch of raw) {
    const hit = TONED[ch];
    if (hit) return hit[1];
  }
  return 5;
}

/**
 * 去掉声调但保留字母（toneOf/stripTone 的合并版，热路径用）。
 * @param {string} s
 */
export function norm(s) {
  return stripTone(s);
}

/**
 * 数字声调写法还原成带调号写法："ma3" -> "mǎ"，"lv4" -> "lǜ"。
 * @param {string} s
 * @returns {string}
 */
export function tonify(s) {
  const raw = String(s ?? '').toLowerCase().trim();
  const m = raw.match(/^([a-zü]+)([1-5])$/);
  if (!m) return raw;
  const [, letters, d] = m;
  const tone = Number(d);
  if (tone === 5) return letters.replace(/ü/g, 'ü');
  const text = letters.replace(/ü/g, 'v');
  // 找标注位置：a > o > e > 最后一个 i/u/v
  let idx = -1;
  for (const v of ['a', 'o', 'e']) {
    const i = text.indexOf(v);
    if (i >= 0) { idx = i; break; }
  }
  if (idx < 0) {
    for (let i = text.length - 1; i >= 0; i--) {
      if (text[i] === 'i' || text[i] === 'u' || text[i] === 'v') { idx = i; break; }
    }
  }
  if (idx < 0) return letters;
  const base = text[idx];
  const marked = TONE_MARKS[base]?.[tone] ?? base;
  return text.slice(0, idx) + marked + text.slice(idx + 1);
}

/**
 * 按标准声母表切分一个音节，返回 { initial, final }。
 * 切不出来时 initial = ''，final = 整个串。
 * @param {string} raw 无声调、ü->v 的音节
 */
export function splitSyllable(raw) {
  const s = norm(raw);
  if (!s) return { initial: '', final: '' };
  for (const ini of INITIALS) {
    if (!ini) continue;
    if (s.startsWith(ini)) {
      const rest = s.slice(ini.length);
      if (rest) return { initial: ini, final: rest };
    }
  }
  return { initial: '', final: s };
}

/**
 * 两个音节的初始相似度 0..1。zh/z、ch/c、sh/s 归为一族。
 * @param {string} a
 * @param {string} b
 */
export function initialSimilarity(a, b) {
  const ia = splitSyllable(a).initial;
  const ib = splitSyllable(b).initial;
  if (ia === ib) return 1;
  const family = (x) => (x.length === 2 && x.endsWith('h') ? x[0] : x);
  if (family(ia) === family(ib)) return 0.7;
  if (!ia || !ib) return splitSyllable(a).final === splitSyllable(b).final ? 0.75 : 0.45;
  return 0.25;
}

/**
 * 两个韵母的相似度 0..1。前後鼻音、u/ü 归为一族。
 * @param {string} a
 * @param {string} b
 */
export function finalSimilarity(a, b) {
  const fa = splitSyllable(a).final;
  const fb = splitSyllable(b).final;
  if (fa === fb) return 1;
  const soften = (x) => x.replace(/ng$/, 'n').replace(/^v/, 'u');
  if (soften(fa) === soften(fb)) return 0.72;
  return 1 - levenshtein(fa, fb) / Math.max(1, Math.max(fa.length, fb.length));
}

/**
 * Levenshtein 距离，带早退（距离超过 cap 直接返回 cap+1）。
 * @param {string} a
 * @param {string} b
 * @param {number} [cap]
 */
export function levenshtein(a, b, cap = Infinity) {
  const s = String(a ?? ''), t = String(b ?? '');
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  if (Math.abs(s.length - t.length) > cap) return cap + 1;
  let prev = new Array(t.length + 1);
  let cur = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > cap) return cap + 1;
    const swap = prev; prev = cur; cur = swap;
  }
  return prev[t.length];
}

/**
 * 把一个字符串里的所有汉字挑出来（含位置），非汉字原样保留在 gaps 里。
 * @param {string} text
 * @returns {{ chars: string[], all: {ch:string, han:boolean}[] }}
 */
export function segment(text) {
  const all = [];
  for (const ch of String(text ?? '')) {
    all.push({ ch, han: /[\u3400-\u4dbf\u4e00-\u9fff]/.test(ch) });
  }
  return { chars: all.filter((x) => x.han).map((x) => x.ch), all };
}

/** 声调名称（教学文案统一从这里取，避免各处写死中英文不一致） */
export const TONE_NAME = {
  1: { zh: '第一声 · 高平 ˉ', en: 'Tone 1 · high & flat' },
  2: { zh: '第二声 · 上升 ˊ', en: 'Tone 2 · rising' },
  3: { zh: '第三声 · 低', en: 'Tone 3 · LOW' },
  4: { zh: '第四声 · 下降 ˋ', en: 'Tone 4 · falling' },
  5: { zh: '轻声 · 又短又轻', en: 'Neutral · short & light' }
};

/** 逐声调的口型提示。第三声刻意强调「低」，并按变调分情况说明。 */
export const TONE_TIP = {
  1: {
    zh: '高而平 —— 像医生检查喉咙让你说「啊～」，从头到尾别晃。连着好几个一声最难保持，注意别掉下来。',
    en: 'High and flat, like holding "ahh" at the doctor. Runs of tone 1 are the hard part — do not let it sag.'
  },
  2: {
    zh: '从中间往上升 —— 关键是**起点要低**。多数人失败是因为起太高，后面没有空间可升。',
    en: 'Rise from the middle — start LOW. Most learners fail because they start too high and run out of room.'
  },
  3: {
    zh: '核心是**低** —— 把声音压到你自己音域的低处并保持住。传统说的「先降后升」在真实语流里几乎不出现：',
    en: 'The core is LOW — drop to the bottom of your range and stay there. The traditional "dip" almost never occurs in real speech.'
  },
  4: {
    zh: '从最高直接砸到底 —— 干脆、短促。别喊，喊了会破音，评测也会失真。',
    en: 'Fall hard from the top — short and crisp. Do not shout; it distorts the recording.'
  },
  5: {
    zh: '又短又轻，不要给它调 —— 它从前一个音节借音高（三声后面反而偏高）。',
    en: 'Short and light, no tone of its own — it borrows pitch from the previous syllable (it is HIGH after tone 3).'
  }
};

/**
 * 声调 -> 五度标记法的目标轮廓。
 *
 * 关于第三声，这里刻意做了一个教学上的取舍，改动前请先读完：
 *   传统教材把它描述成「先降后升」的 214。但真实语流里它极少是 214 ——
 *   在别的声调前面它就是一个**低平调**（21），两个三声相连时前一个变二声。
 *   把 214 当成默认目标，正是二声/三声混淆的主要来源之一。
 *   所以：**孤立单字仍以 214 作为目标轮廓**（单念时确实会拖出升尾），
 *   但所有文案一律把它说成「低」，不说「降升」。
 */
export const TONE_CONTOUR = {
  1: [{ t: 0, v: 5.0 }, { t: .12, v: 5.0 }, { t: .85, v: 5.0 }, { t: 1, v: 4.7 }],
  2: [{ t: 0, v: 2.6 }, { t: .20, v: 2.7 }, { t: .60, v: 3.9 }, { t: 1, v: 5.0 }],
  3: [{ t: 0, v: 2.4 }, { t: .15, v: 1.8 }, { t: .45, v: 1.1 }, { t: .70, v: 1.3 }, { t: 1, v: 3.6 }],
  4: [{ t: 0, v: 5.0 }, { t: .15, v: 4.6 }, { t: .60, v: 2.4 }, { t: 1, v: 1.1 }],
  5: [{ t: 0, v: 3.0 }, { t: .5, v: 2.6 }, { t: 1, v: 2.4 }]
};

/** 把一个带调号拼音串拆成音节数组（词典里手写的多音节拼音用） */
export function splitPinyin(syllables) {
  return String(syllables ?? '').trim().split(/\s+/).filter(Boolean);
}

/**
 * 把连写的拼音按音节切开。
 *
 * 为什么要这个：词库（HSK 2.0 / 3.0 数据源）的拼音是连写的 —— "shuìjiào"、
 * "zhǐyǒu"。而声调评分是逐音节做的，需要知道「哪几个字对应哪几个音节」。
 * 早先按空格 split，连写串只能切出 1 段，多音节词就永远只评首字声调。
 *
 * 两条约束：
 *  1. 每段必须是合法音节（声母表 + 韵母表）；
 *  2. 段数必须等于调用方期望的字数 —— 这条消掉大部分歧义
 *     （"xian" 在 2 字词里切 xi+an，在 1 字词里是 xian）。
 *
 * @param {string} raw 带调号或数字调的拼音串，可含空格 / 撇号
 * @param {number} [expected] 期望音节数（通常等于汉字数）
 * @returns {string[]|null} 切好的音节；切不出来返回 null（调用方保留原样）
 */
export function splitSyllables(raw, expected) {
  const s = String(raw ?? '').trim();
  if (!s) return [];
  if (/\s/.test(s)) {
    const parts = s.split(/\s+/).filter(Boolean);
    return expected ? (parts.length === expected ? parts : null) : parts;
  }
  if (!expected || expected < 1) return null;

  const chars = [...s];
  const plainChars = [];
  const map = [];
  chars.forEach((ch, i) => {
    if (ch === "'" || ch === '\u2019' || ch === '\u0060') return;
    // Ōuzhōu 这类大写带调元音，TONED 里只有小写形式
    const hit = TONED[ch] ?? TONED[ch.toLowerCase()];
    // 专有名词的拼音首字母是大写（Zhōngguó / Běijīng），比对时统一小写
    plainChars.push((hit ? hit[0] : ch).toLowerCase());
    map.push(i);
  });
  const plain = plainChars.join('');
  if (plain.length < expected) return null;

  // 末尾带 r 的优先按儿化处理（哪儿 nǎr 是两字一个音节）。
  // 必须先生成 expected-1 段：否则 "nar" 会被错切成 n + ar（"n" 也是合法音节）。
  let bounds = null;
  let allowShort = false;
  // 「女儿 nǚér」「时而 shíér」里的 er 是独立音节，不能当儿化吃掉
  if (expected > 1 && /r$/i.test(plain) && !/er$/i.test(plain)) {
    bounds = cutFrom(plain, 0, expected - 1, new Map());
    allowShort = Boolean(bounds);
  }
  if (!bounds) bounds = cutFrom(plain, 0, expected, new Map());
  if (!bounds) return null;

  const out = [];
  let prev = 0;
  for (const b of bounds) {
    const endChar = b >= map.length ? chars.length : map[b];
    out.push(s.slice(prev, endChar));
    prev = endChar;
  }
  out.push(s.slice(prev));
  const parts = out.filter(Boolean);
  if (allowShort && !/r$/i.test(parts[parts.length - 1] ?? '')) return null;
  return parts;
}

/** 从 start 起把 plain 切成 n 段，返回每段的结束下标 */
function cutFrom(plain, start, n, memo) {
  if (n === 0) return start === plain.length ? [] : null;
  const key = start + ':' + n;
  if (memo.has(key)) return memo.get(key);
  if (plain.length - start < n) { memo.set(key, null); return null; }
  for (let end = start + 1; end <= plain.length; end++) {
    const piece = plain.slice(start, end);
    if (!isSyllable(piece)) continue;
    // n / m / ng 单独成段只会是「嗯」这类语气词，不该出现在多音节词的中间，
    // 否则 "nar" 会被切成 n + ar。
    if (n > 1 && (piece === 'n' || piece === 'm' || piece === 'ng')) continue;
    const rest = cutFrom(plain, end, n - 1, memo);
    if (rest) {
      const r = [end, ...rest];
      memo.set(key, r);
      return r;
    }
  }
  memo.set(key, null);
  return null;
}

function isSyllable(piece) {
  if (!piece) return false;
  // 儿化音：nǎr / huìr / diǎnr / huór —— 末尾的 r 不是独立音节
  if (piece.length > 1 && piece.endsWith('r')) {
    const bare = piece.slice(0, -1);
    if (FINALS.has(bare)) return true;
    for (const ini of INITIALS) {
      if (!ini || !bare.startsWith(ini)) continue;
      const rest = bare.slice(ini.length);
      if (rest && FINALS.has(rest)) return true;
    }
  }
  if (FINALS.has(piece)) return true;
  for (const ini of INITIALS) {
    if (!ini || !piece.startsWith(ini)) continue;
    const rest = piece.slice(ini.length);
    if (!rest) continue;
    if (FINALS.has(rest)) return true;
    // j/q/x/y 后面的 ü 写作 u：jue / que / xue / yue
    if (rest === 'ue' && /^[jqxy]/.test(ini)) return true;
  }
  return false;
}

/** 局部拼音校正规则：词的末尾音节常读轻声，词库里的调号在连读时会变。
 *  这里只放「有据可依」的规则，放进来就代表判分时两种读法都算对。 */
export const PY_TONE_ALTS = [
  // 「一」的变调：yī / yí / yì 都算对
  { naked: 'yi', tones: [1, 2, 4] },
  // 「不」的变调：bù / bú
  { naked: 'bu', tones: [4, 2] },
  // 「没」：méi / mò
  { naked: 'mei', tones: [2, 4] }
];

/**
 * 由「汉字读音表」生成候选读法，供匹配层使用。
 * 关键点：**调用方可以直接喂标好的拼音**。
 * 这样即使词库漏收了某个字（或识别器吐回一个生僻同音字），
 * 只要能拿到拼音，判分依然成立 —— 判分不该依赖词典覆盖率。
 *
 * @param {string} ch 汉字
 * @param {string} [pinyin] 该字在此上下文里的标定读音（带调号或数字调号）
 * @returns {{naked:string, tone:number, marked:string}[]}
 */
export function readingsFor(ch, pinyin, lexReadings = []) {
  const out = [];
  const push = (marked) => {
    const naked = stripTone(marked);
    if (!naked) return;
    const tone = toneOf(marked);
    if (!out.some((r) => r.naked === naked && r.tone === tone)) {
      out.push({ naked, tone, marked });
    }
  };
  // 词库读音优先入列
  for (const r of lexReadings) push(r);
  if (!pinyin) return out;
  push(pinyin);
  // 变调候选：只对「有据可依」的音节补充可选调类。
  // 关键陷阱：push 进去的必须是**带调号**的写法。直接 push 无声调串会让
  // toneOf 落到 5（轻声），那是个不会报错的静默错误。
  const naked = stripTone(pinyin);
  const baseTone = toneOf(pinyin);
  for (const rule of PY_TONE_ALTS) {
    if (rule.naked !== naked) continue;
    for (const t of rule.tones) {
      if (t === baseTone) continue;
      const alt = applyTone(pinyin, t);
      if (alt) push(alt);
    }
  }
  return out;
}

/**
 * 把变调应用到已经带调号的音节上（先还原成字母再加新调号）。
 * @param {string} marked 带调号拼音
 * @param {number} tone 目标声调 1..4
 * @returns {string|null}
 */
export function applyTone(marked, tone) {
  const bare = stripTone(marked).replace(/v/g, 'ü'); // 去掉调号，v 还原成 ü
  if (!bare) return null;
  return tonify(bare + tone) || null;
}

/** 拼音音节的声调变调候选：把「一个调」扩成「一组可接受的调」 */
export function toneAlternatives(naked, tone) {
  const tones = new Set([tone]);
  for (const rule of PY_TONE_ALTS) {
    if (rule.naked === naked) for (const t of rule.tones) tones.add(t);
  }
  return [...tones];
}

export { TONED, VOWEL_PRIORITY };
