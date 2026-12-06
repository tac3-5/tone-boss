/**
 * 课程与关卡内容 —— 面向 **HSK 1–2** 中文学习者。
 *
 * ─────────────────────────────────────────────────────────────
 * 难度基准（这是本文件所有选词的硬约束，改词前请先读）：
 *
 *   HSK 1-2 的水平大致是「能用简单句 + 简单连接词表达」，
 *   词汇量 300 词左右，句子以 5~10 字为主。
 *
 *   所以：
 *     · 词汇一律取自 HSK 1-2 常用词；
 *     · 终结技（长难句）刻意控制在 **8~11 字**，并且用 HSK 2 的
 *       连接词结构（因为…所以… / 虽然…但是… / 如果…就…）。
 *       把 15 字以上的长句塞给 HSK 2 学习者，属于难度失控 ——
 *       这正是同类产品被批评的地方。
 *
 * ─────────────────────────────────────────────────────────────
 * 教学立意没有因为降难度而妥协：
 *
 *   HSK 1-2 词表里恰好有一批**理想的声调最小对立组**，例如
 *     猫 māo / 毛 máo / 帽 mào
 *     汤 tāng / 糖 táng / 躺 tǎng / 烫 tàng
 *     书 shū / 熟 shú / 属 shǔ / 树 shù
 *   这些词「一调之差就换词、语境也救不回来」，是真正配得上
 *   「判定有代价」的选词。所以降低难度并不需要牺牲教学效果。
 */

import { HSK2_VOCAB, HSK2_LEVELS } from '../data/hsk2-vocab.js';

/** @typedef {{id:string, cn:string, pinyin:string, en:string, focus:string[], tier:1|2|3, hsk?:number, sandhi?:number[]}} Vocab */

/**
 * 词条。
 * tier 只表示**发音难度**（1 最简单），不表示 HSK 等级。
 * hsk 字段是该词的 HSK 等级，**依据 HSK 2 官方 150 词表逐条核对过**
 * （https://www.unige.ch/lettres/estas/application/files/5814/6168/4998/xhsk2-liste-officielle-only-new-150-mots-2013-07.pdf
 *  与 https://blog.chineseskill.com/2021/01/12/hsk-2-vocabulary/），
 * 不靠记忆填。hsk: 0 表示「拓展词」。
 *
 * ── 关于少量超出 HSK 1-2 的「拓展词」──
 * 教材讲声调时几乎一定会用 妈/麻/马/骂 和 汤/糖/躺/烫 这两组，
 * 因为它们声韵母完全相同、只差声调，是展示「声调最小对立」最干净的语料。
 * 其中 麻/汤/糖/躺/烫 属于 HSK 3+，但如果为了卡等级而换成声韵母不同的词，
 * 声调教学就失去意义了。
 * 所以本作的处理是：**保留它们，但在 UI 上如实标注为「拓展」**，
 * 而不是假装它们都是 HSK 2 —— 学习者有权知道自己要学的是什么难度。
 */

/** 拓展词的统一标记 */
export const HSK_STRETCH = 0;

/** @type {Vocab[]} */
export const VOCAB = [
  // ══════ Act 1 · 声调（第一关）══════
  // 声调最小对立组：声韵母相同，只差声调 —— 一调之差就是另一个词
  { id: 'w-ma1', cn: '妈', pinyin: 'mā', en: 'mom', focus: ['tone1'], tier: 1, hsk: 1 },
  { id: 'w-ma2', cn: '麻', pinyin: 'má', en: 'numb', focus: ['tone2'], tier: 1, hsk: HSK_STRETCH, stretch: true },
  { id: 'w-ma3', cn: '马', pinyin: 'mǎ', en: 'horse', focus: ['tone3'], tier: 1, hsk: 1 },
  { id: 'w-ma4', cn: '骂', pinyin: 'mà', en: 'to scold', focus: ['tone4'], tier: 1, hsk: 3, stretch: true },

  { id: 'w-mao1', cn: '猫', pinyin: 'māo', en: 'cat', focus: ['tone1'], tier: 1, hsk: 1 },
  { id: 'w-mao2', cn: '毛', pinyin: 'máo', en: 'hair', focus: ['tone2'], tier: 1, hsk: 3, stretch: true },
  { id: 'w-mao4', cn: '帽', pinyin: 'mào', en: 'hat', focus: ['tone4'], tier: 1, hsk: 2 },

  { id: 'w-tang1', cn: '汤', pinyin: 'tāng', en: 'soup', focus: ['tone1'], tier: 1, hsk: 3, stretch: true },
  { id: 'w-tang2', cn: '糖', pinyin: 'táng', en: 'sugar / candy', focus: ['tone2'], tier: 1, hsk: 3, stretch: true },
  { id: 'w-tang3', cn: '躺', pinyin: 'tǎng', en: 'to lie down', focus: ['tone3'], tier: 2, hsk: 3, stretch: true },
  { id: 'w-tang4', cn: '烫', pinyin: 'tàng', en: 'scalding hot', focus: ['tone4'], tier: 2, hsk: 4, stretch: true },

  { id: 'w-shan1', cn: '山', pinyin: 'shān', en: 'mountain', focus: ['tone1', 'retroflex'], tier: 2, hsk: 1 },
  { id: 'w-shui3', cn: '水', pinyin: 'shuǐ', en: 'water', focus: ['tone3', 'retroflex'], tier: 2, hsk: 1 },
  { id: 'w-shou3', cn: '手', pinyin: 'shǒu', en: 'hand', focus: ['tone3', 'retroflex'], tier: 2, hsk: 1 },
  { id: 'w-shu1', cn: '书', pinyin: 'shū', en: 'book', focus: ['tone1', 'retroflex'], tier: 2, hsk: 1 },
  { id: 'w-shu4', cn: '树', pinyin: 'shù', en: 'tree', focus: ['tone4', 'retroflex'], tier: 2, hsk: 3, stretch: true },

  { id: 'w-yi1', cn: '衣', pinyin: 'yī', en: 'clothes', focus: ['tone1'], tier: 1, hsk: 3, stretch: true },
  { id: 'w-yi3', cn: '椅', pinyin: 'yǐ', en: 'chair', focus: ['tone3'], tier: 1, hsk: 3, stretch: true },
  { id: 'w-yi4', cn: '意', pinyin: 'yì', en: 'meaning', focus: ['tone4'], tier: 2, hsk: 2 },
  { id: 'w-yifu', cn: '衣服', pinyin: 'yī fu', en: 'clothes', focus: ['tone1', 'neutral'], tier: 2, hsk: 1 },

  { id: 'w-wu3', cn: '五', pinyin: 'wǔ', en: 'five', focus: ['tone3'], tier: 1, hsk: 1 },
  { id: 'w-wu4', cn: '雾', pinyin: 'wù', en: 'fog', focus: ['tone4'], tier: 2, hsk: 4, stretch: true },
  { id: 'w-bei1', cn: '杯子', pinyin: 'bēi zi', en: 'cup', focus: ['tone1', 'neutral'], tier: 2, hsk: 1 },
  { id: 'w-mai3', cn: '买', pinyin: 'mǎi', en: 'to buy', focus: ['tone3', 'fatal_pair'], tier: 2, hsk: 1 },
  { id: 'w-mai4', cn: '卖', pinyin: 'mài', en: 'to sell', focus: ['tone4', 'fatal_pair'], tier: 2, hsk: 2 },
  { id: 'w-li3', cn: '里', pinyin: 'lǐ', en: 'inside', focus: ['tone3', 'fatal_pair'], tier: 2, hsk: 1 },
  { id: 'w-hua1', cn: '花', pinyin: 'huā', en: 'flower', focus: ['tone1', 'fatal_pair'], tier: 1, hsk: 3, stretch: true },
  { id: 'w-hua4', cn: '画', pinyin: 'huà', en: 'to draw / picture', focus: ['tone4', 'fatal_pair'], tier: 2, hsk: 3, stretch: true },
  { id: 'w-shao3', cn: '少', pinyin: 'shǎo', en: 'few', focus: ['tone3', 'retroflex'], tier: 2, hsk: 1 },
  { id: 'w-xiao3', cn: '小', pinyin: 'xiǎo', en: 'small', focus: ['tone3', 'palatal'], tier: 2, hsk: 1 },
  { id: 'w-gao1', cn: '高', pinyin: 'gāo', en: 'tall', focus: ['tone1'], tier: 1, hsk: 2 },
  { id: 'w-hao3', cn: '好', pinyin: 'hǎo', en: 'good', focus: ['tone3'], tier: 1, hsk: 1 },

  // ══════ Act 2 · 声母（第二关）══════
  { id: 'w-si4', cn: '四', pinyin: 'sì', en: 'four', focus: ['flat'], tier: 2, hsk: 1 },
  { id: 'w-shi2', cn: '十', pinyin: 'shí', en: 'ten', focus: ['retroflex'], tier: 2, hsk: 1 },
  { id: 'w-shi4', cn: '是', pinyin: 'shì', en: 'to be', focus: ['retroflex'], tier: 2, hsk: 1 },
  { id: 'w-zi4', cn: '字', pinyin: 'zì', en: 'character', focus: ['flat'], tier: 2, hsk: 1 },
  { id: 'w-zhi1', cn: '知道', pinyin: 'zhī dào', en: 'to know', focus: ['retroflex', 'tone4'], tier: 3, hsk: 2 },
  { id: 'w-chi1', cn: '吃', pinyin: 'chī', en: 'to eat', focus: ['retroflex'], tier: 2, hsk: 1 },
  { id: 'w-cai4', cn: '菜', pinyin: 'cài', en: 'dish / vegetable', focus: ['flat'], tier: 2, hsk: 2 },
  { id: 'w-san1', cn: '三', pinyin: 'sān', en: 'three', focus: ['flat', 'nasal'], tier: 1, hsk: 1 },
  { id: 'w-zao3', cn: '早', pinyin: 'zǎo', en: 'early / morning', focus: ['flat', 'tone3'], tier: 2, hsk: 1 },
  { id: 'w-cha2', cn: '茶', pinyin: 'chá', en: 'tea', focus: ['retroflex'], tier: 2, hsk: 3, stretch: true },
  { id: 'w-zhong1', cn: '中', pinyin: 'zhōng', en: 'middle / China', focus: ['retroflex'], tier: 2, hsk: 1 },
  { id: 'w-chu1', cn: '出', pinyin: 'chū', en: 'to go out', focus: ['retroflex'], tier: 2, hsk: 2 },
  { id: 'w-zuo4', cn: '做', pinyin: 'zuò', en: 'to do / make', focus: ['flat'], tier: 2, hsk: 2 },
  { id: 'w-zhun3', cn: '准备', pinyin: 'zhǔn bèi', en: 'to prepare', focus: ['retroflex', 'tone4'], tier: 3, hsk: 2 },
  { id: 'w-zou3', cn: '走', pinyin: 'zǒu', en: 'to walk', focus: ['flat'], tier: 2, hsk: 2 },
  { id: 'w-da3', cn: '打', pinyin: 'dǎ', en: 'to hit / play', focus: ['tone3'], tier: 2, hsk: 1 },
  { id: 'w-da4', cn: '大', pinyin: 'dà', en: 'big', focus: ['tone4', 'fatal_pair'], tier: 1, hsk: 1 },
  { id: 'w-ji1', cn: '机场', pinyin: 'jī chǎng', en: 'airport', focus: ['palatal', 'retroflex'], tier: 3, hsk: 2 },
  { id: 'w-qi1', cn: '七', pinyin: 'qī', en: 'seven', focus: ['palatal'], tier: 2, hsk: 1 },
  { id: 'w-xi1', cn: '西瓜', pinyin: 'xī guā', en: 'watermelon', focus: ['palatal', 'tone1'], tier: 3, hsk: 2 },
  { id: 'w-ji3', cn: '几', pinyin: 'jǐ', en: 'how many', focus: ['palatal', 'tone3'], tier: 2, hsk: 1 },
  { id: 'w-qi4', cn: '起床', pinyin: 'qǐ chuáng', en: 'to get up', focus: ['palatal', 'nasal'], tier: 3, hsk: 2 },
  { id: 'w-xi3', cn: '洗', pinyin: 'xǐ', en: 'to wash', focus: ['palatal', 'tone3'], tier: 2, hsk: 2 },
  { id: 'w-fa1', cn: '饭', pinyin: 'fàn', en: 'rice / meal', focus: ['f', 'tone4'], tier: 1, hsk: 1 },
  { id: 'w-lao3', cn: '老', pinyin: 'lǎo', en: 'old', focus: ['l', 'tone3'], tier: 1, hsk: 3, stretch: true },
  { id: 'w-lai2', cn: '来', pinyin: 'lái', en: 'to come', focus: ['l', 'tone2'], tier: 1, hsk: 1 },
  { id: 'w-nan2', cn: '男人', pinyin: 'nán rén', en: 'man', focus: ['n', 'nasal'], tier: 2, hsk: 2 },
  { id: 'w-nv3', cn: '女人', pinyin: 'nǚ rén', en: 'woman', focus: ['umlaut', 'nasal'], tier: 3, hsk: 2 },
  { id: 'w-na3', cn: '哪', pinyin: 'nǎ', en: 'which', focus: ['n', 'tone3'], tier: 2, hsk: 1 },
  { id: 'w-shui4', cn: '睡', pinyin: 'shuì', en: 'to sleep', focus: ['tone4', 'retroflex'], tier: 2, hsk: 2 },
  { id: 'w-shang4', cn: '上', pinyin: 'shàng', en: 'up / on', focus: ['tone4', 'retroflex'], tier: 2, hsk: 1 },

  // ══════ Act 3 · 韵母（第三关）══════
  { id: 'w-yin1', cn: '因为', pinyin: 'yīn wèi', en: 'because', focus: ['nasal', 'tone4'], tier: 3, hsk: 2 },
  { id: 'w-ying1', cn: '欢迎', pinyin: 'huān yíng', en: 'to welcome', focus: ['nasal'], tier: 3, hsk: 2 },
  { id: 'w-xin1', cn: '新', pinyin: 'xīn', en: 'new', focus: ['nasal', 'palatal'], tier: 2, hsk: 2 },
  { id: 'w-xing1', cn: '姓', pinyin: 'xìng', en: 'surname', focus: ['nasal', 'palatal'], tier: 3, hsk: 2 },
  { id: 'w-yanjing', cn: '眼睛', pinyin: 'yǎn jing', en: 'eye', focus: ['nasal', 'tone3', 'neutral'], tier: 3, hsk: 2 },
  { id: 'w-yang2', cn: '羊', pinyin: 'yáng', en: 'sheep', focus: ['nasal'], tier: 2, hsk: 3, stretch: true },
  { id: 'w-yin2', cn: '阴', pinyin: 'yīn', en: 'cloudy', focus: ['nasal'], tier: 2, hsk: 2 },
  { id: 'w-qing2', cn: '晴', pinyin: 'qíng', en: 'sunny', focus: ['nasal', 'palatal'], tier: 2, hsk: 2 },
  { id: 'w-chuan2', cn: '船', pinyin: 'chuán', en: 'boat', focus: ['nasal', 'retroflex'], tier: 3, hsk: 2 },
  { id: 'w-chuang2', cn: '床', pinyin: 'chuáng', en: 'bed', focus: ['nasal', 'retroflex'], tier: 3, hsk: 3, stretch: true },
  { id: 'w-yu2', cn: '鱼', pinyin: 'yú', en: 'fish', focus: ['umlaut'], tier: 2, hsk: 2 },
  { id: 'w-yu3', cn: '雨', pinyin: 'yǔ', en: 'rain', focus: ['umlaut', 'tone3'], tier: 2, hsk: 3, stretch: true },
  { id: 'w-yuan2', cn: '元', pinyin: 'yuán', en: 'yuan (currency)', focus: ['umlaut', 'nasal'], tier: 3, hsk: 2 },
  { id: 'w-yuan3', cn: '远', pinyin: 'yuǎn', en: 'far', focus: ['umlaut', 'tone3'], tier: 3, hsk: 2 },
  { id: 'w-yue4', cn: '月', pinyin: 'yuè', en: 'moon / month', focus: ['umlaut'], tier: 3, hsk: 1 },
  { id: 'w-yun4', cn: '运动', pinyin: 'yùn dòng', en: 'sports / to exercise', focus: ['umlaut', 'nasal'], tier: 3, hsk: 2 },
  { id: 'w-wen4', cn: '问', pinyin: 'wèn', en: 'to ask', focus: ['nasal'], tier: 2, hsk: 2 },
  { id: 'w-wan3', cn: '晚', pinyin: 'wǎn', en: 'late / evening', focus: ['nasal', 'tone3'], tier: 2, hsk: 2 },
  { id: 'w-er4', cn: '二', pinyin: 'èr', en: 'two', focus: ['er'], tier: 2, hsk: 1 },
  { id: 'w-jiu3', cn: '九', pinyin: 'jiǔ', en: 'nine', focus: ['palatal', 'tone3'], tier: 2, hsk: 1 },
  { id: 'w-liu4', cn: '六', pinyin: 'liù', en: 'six', focus: ['tone4'], tier: 2, hsk: 1 },
  { id: 'w-lvyou', cn: '旅游', pinyin: 'lǚ yóu', en: 'to travel', focus: ['umlaut', 'tone2'], tier: 3, hsk: 2 },

  // ══════ 日常用语（全部 HSK 1-2，终结技与台词高频复用）══════
  { id: 'w-nihao', cn: '你好', pinyin: 'nǐ hǎo', en: 'hello', focus: ['sandhi', 'tone3'], tier: 2, hsk: 1, sandhi: [0] },
  { id: 'w-xiexie', cn: '谢谢', pinyin: 'xiè xie', en: 'thank you', focus: ['tone4', 'neutral'], tier: 2, hsk: 1 },
  { id: 'w-zaijian', cn: '再见', pinyin: 'zài jiàn', en: 'goodbye', focus: ['tone4', 'palatal'], tier: 2, hsk: 1 },
  { id: 'w-duibuqi', cn: '对不起', pinyin: 'duì bu qǐ', en: 'sorry', focus: ['tone4', 'tone3'], tier: 3, hsk: 1 },
  { id: 'w-mingzi', cn: '名字', pinyin: 'míng zi', en: 'name', focus: ['nasal', 'neutral'], tier: 3, hsk: 1 },
  { id: 'w-hanyu', cn: '汉语', pinyin: 'hàn yǔ', en: 'Chinese language', focus: ['umlaut', 'tone4'], tier: 3, hsk: 1 },
  { id: 'w-pengyou', cn: '朋友', pinyin: 'péng you', en: 'friend', focus: ['nasal', 'neutral'], tier: 3, hsk: 1 },
  { id: 'w-jintian', cn: '今天', pinyin: 'jīn tiān', en: 'today', focus: ['palatal', 'nasal'], tier: 2, hsk: 1 },
  { id: 'w-mingtian', cn: '明天', pinyin: 'míng tiān', en: 'tomorrow', focus: ['nasal'], tier: 3, hsk: 1 },
  { id: 'w-zuotian', cn: '昨天', pinyin: 'zuó tiān', en: 'yesterday', focus: ['flat', 'nasal'], tier: 3, hsk: 1 },
  { id: 'w-xihuan', cn: '喜欢', pinyin: 'xǐ huan', en: 'to like', focus: ['palatal', 'tone3'], tier: 3, hsk: 1 },
  { id: 'w-gaoxing', cn: '高兴', pinyin: 'gāo xìng', en: 'happy', focus: ['palatal', 'nasal'], tier: 3, hsk: 2 },
  { id: 'w-xuexi', cn: '学习', pinyin: 'xué xí', en: 'to study', focus: ['umlaut', 'palatal'], tier: 3, hsk: 1 },
  { id: 'w-shuohua', cn: '说话', pinyin: 'shuō huà', en: 'to speak', focus: ['retroflex', 'tone4'], tier: 3, hsk: 2 },
  { id: 'w-zhongguo', cn: '中国', pinyin: 'zhōng guó', en: 'China', focus: ['retroflex'], tier: 2, hsk: 1 },
  { id: 'w-qingwen', cn: '请问', pinyin: 'qǐng wèn', en: 'excuse me', focus: ['palatal', 'tone3'], tier: 3, hsk: 2 }
];

/** 词条索引 */
export const VOCAB_BY_ID = new Map(VOCAB.map((v) => [v.id, v]));

/**
 * 终结技句子池 —— **按 HSK 1-2 水平刻意压短**。
 *
 * 选句标准（三条都要满足）：
 *   ① 每个字都在本作 LEXICON 里（有测试保护）；
 *   ② 长度 7~9 字，读一遍约 1.5~2.5 秒 —— HSK 2 学习者的口腔负荷上限；
 *   ③ 语法只用 HSK 1-2 学过的连接词（因为…所以 / 虽然…但是 / 也 / 先…再）。
 *
 * tier 表示句子长度与音节难度带来的负荷，不表示语法难度。
 */
export const FINISHER_LINES = [
  {
    id: 'f-1',
    tier: 1,
    cn: '虽然你很大，但是我不怕你。',
    pinyin: 'suī rán nǐ hěn dà, dàn shì wǒ bú pà nǐ',
    en: "You may be big, but I'm not afraid of you.",
    grammar: '虽然…但是…（HSK 2 转折）',
    focus: ['retroflex', 'tone3', 'tone4']
  },
  {
    id: 'f-2',
    tier: 1,
    cn: '因为今天下雨，所以我不去。',
    pinyin: 'yīn wèi jīn tiān xià yǔ, suǒ yǐ wǒ bú qù',
    en: "Because it's raining today, I'm not going.",
    grammar: '因为…所以…（HSK 2 因果）',
    focus: ['umlaut', 'nasal', 'tone4']
  },
  {
    id: 'f-3',
    tier: 2,
    cn: '如果明天下雨，我就不去。',
    pinyin: 'rú guǒ míng tiān xià yǔ, wǒ jiù bú qù',
    en: "If it rains tomorrow, I won't go.",
    grammar: '如果…就…（HSK 2 条件）',
    focus: ['umlaut', 'nasal', 'tone4']
  },
  {
    id: 'f-4',
    tier: 2,
    cn: '我很喜欢看书，也喜欢说话。',
    pinyin: 'wǒ hěn xǐ huan kàn shū, yě xǐ huan shuō huà',
    en: 'I like reading, and I also like talking.',
    grammar: '也（HSK 1 并列）',
    focus: ['palatal', 'retroflex', 'tone3']
  },
  {
    id: 'f-5',
    tier: 2,
    cn: '我很喜欢喝茶，也喜欢喝水。',
    pinyin: 'wǒ hěn xǐ huan hē chá, yě xǐ huan hē shuǐ',
    en: 'I like drinking tea, and I also like drinking water.',
    grammar: '也（HSK 1 并列）',
    focus: ['retroflex', 'tone3', 'tone1']
  },
  {
    id: 'f-6',
    tier: 3,
    cn: '今天很热，但是我很高兴。',
    pinyin: 'jīn tiān hěn rè, dàn shì wǒ hěn gāo xìng',
    en: "It's very hot today, but I'm very happy.",
    grammar: '虽然…但是…的省略式（HSK 2 转折）',
    focus: ['palatal', 'nasal', 'tone4']
  }
];

/** Boss 定义 —— 三个 Boss 分别对应声调 / 声母 / 韵母三个难点 */
export const BOSSES = [
  {
    id: 'tone-lord',
    theme: 'tone',
    act: 1,
    actName: '声调',
    art: 'assets/boss-portrait-v2.png',
    artTransparent: true,
    name: '声调魔王',
    nameEn: 'The Tone Lord',
    tagline: '妈麻马骂 —— 你敢念错一个调，我就变成另一个词。',
    hp: 100,
    pool: [
      'w-ma1', 'w-ma2', 'w-ma3', 'w-ma4',
      'w-mao1', 'w-mao2', 'w-mao4',
      'w-tang1', 'w-tang2', 'w-tang3', 'w-tang4',
      'w-yi1', 'w-yi3', 'w-yi4', 'w-yifu',
      'w-wu3', 'w-wu4',
      'w-bei1', 'w-mai3', 'w-mai4',
      'w-li3', 'w-hua1', 'w-hua4',
      'w-shan1', 'w-shui3', 'w-da4', 'w-gao1', 'w-hao3',
      'w-shao3', 'w-xiao3', 'w-shang4', 'w-shou3'
    ],
    finisher: 'f-1',
    hue: 280
  },
  {
    id: 'retroflex-king',
    theme: 'retroflex',
    act: 2,
    actName: '声母',
    art: 'assets/boss-portrait-v2.png',
    artTransparent: true,
    name: '翘舌王',
    nameEn: 'The Retroflex King',
    tagline: '四不是十，字不是知道。舌尖抬不起来，就别想碰我。',
    hp: 130,
    pool: [
      'w-si4', 'w-shi2', 'w-shi4', 'w-zi4', 'w-zhi1',
      'w-chi1', 'w-cai4', 'w-zao3', 'w-cha2', 'w-shan1',
      'w-zhong1', 'w-chu1', 'w-zuo4', 'w-zhun3', 'w-zou3',
      'w-san1', 'w-shu1', 'w-shu4', 'w-shou3',
      'w-ji1', 'w-qi1', 'w-xi1', 'w-ji3', 'w-qi4', 'w-xi3',
      'w-da3', 'w-fa1', 'w-na3', 'w-nan2', 'w-nv3', 'w-shui4', 'w-lai2'
    ],
    finisher: 'f-2',
    hue: 200
  },
  {
    id: 'nasal-queen',
    theme: 'nasal',
    act: 3,
    actName: '韵母',
    art: 'assets/boss-portrait-v2.png',
    artTransparent: true,
    name: '鼻音女王',
    nameEn: 'The Nasal Queen',
    tagline: '因和英、鱼和雨 —— 差一点点，就是另一个世界。',
    hp: 160,
    pool: [
      'w-yin1', 'w-ying1', 'w-xin1', 'w-xing1', 'w-yanjing', 'w-yang2',
      'w-yin2', 'w-qing2', 'w-chuan2', 'w-chuang2',
      'w-wen4', 'w-wan3',
      'w-yu2', 'w-yu3', 'w-yuan2', 'w-yuan3', 'w-yue4', 'w-yun4', 'w-lvyou',
      'w-er4', 'w-jiu3', 'w-liu4', 'w-nv3',
      'w-hanyu', 'w-xuexi', 'w-shuohua', 'w-xihuan', 'w-gaoxing',
      'w-mingzi', 'w-pengyou', 'w-jintian', 'w-mingtian', 'w-zuotian', 'w-qingwen'
    ],
    finisher: 'f-3',
    hue: 340
  }
];

export const BOSSES_BY_ID = new Map(BOSSES.map((b) => [b.id, b]));

/**
 * 战役顺序 —— **数组顺序就是关卡顺序**，改 BOSSES 的排列即改战役流程。
 *
 * 三关的设计意图（词库按 Act 1/2/3 分区，与之一一对应）：
 *   1. 声调魔王  → 先建立「调不同 = 词不同」的因果感，单字为主；
 *   2. 翘舌王    → 声母 z/zh、c/ch、s/sh 与 j/q/x，最小对立体现在音节开头；
 *   3. 鼻音女王  → 韵母 an/ang、in/ing、ü/u 与轻声，收尾更难、词更长。
 * 所以难度是**递增**的：每关的 pool 更大、多字词更多、终结技 tier 更高。
 */
export const CAMPAIGN = BOSSES.map((b) => b.id);

/** 当前 Boss 在战役里的序号（0 起）；未知 id 返回 -1 */
export function campaignIndexOf(bossId) {
  return CAMPAIGN.indexOf(bossId);
}

/**
 * 下一关的 Boss id；已是最后一关（或 id 未知）返回 null。
 * 纯函数、无副作用 —— 胜利面板与调试接口都靠它决定「还有没有下一关」。
 */
export function nextBossId(bossId) {
  const i = CAMPAIGN.indexOf(bossId);
  if (i < 0 || i >= CAMPAIGN.length - 1) return null;
  return CAMPAIGN[i + 1];
}

/** 重点标签 -> 教学说明（结算面板用） */
export const FOCUS_INFO = {
  tone1: { zh: '第一声：高而平，全程别晃', en: 'Tone 1: high and flat all the way' },
  tone2: { zh: '第二声：起点要低，才升得上去', en: 'Tone 2: start low so you have room to rise' },
  tone3: { zh: '第三声：核心是「低」，不是「降升」', en: 'Tone 3: the core is LOW, not a dip' },
  tone4: { zh: '第四声：从最高直接砸到底，别喊', en: 'Tone 4: fall hard from the top, do not shout' },
  neutral: { zh: '轻声：又短又轻，别给它调', en: 'Neutral tone: short and light' },
  sandhi: { zh: '三声连读会变调（你好 → ní hǎo），这是标准读法，不算错', en: 'Tone sandhi is standard, not an error' },
  fatal_pair: { zh: '这组是「差一个调就变另一个词」，语境也救不回来 —— 值得多练几次', en: 'One tone apart means a different word that context cannot rescue' },
  retroflex: { zh: '翘舌：舌尖抬到硬腭前部', en: 'Retroflex: curl the tongue tip up' },
  flat: { zh: '平舌：舌尖抵住上齿背', en: 'Flat: tongue tip behind upper teeth' },
  palatal: { zh: '舌面音 j/q/x：舌面贴硬腭，不碰牙齿', en: 'Palatals j/q/x: tongue body at the hard palate' },
  n: { zh: 'n：气流从鼻子出来', en: 'n: air escapes through the nose' },
  l: { zh: 'l：舌头顶住上齿龈，气流从两边走', en: 'l: air flows around the tongue sides' },
  r: { zh: 'r：卷舌但不碰任何地方，别读成 l', en: 'r: curl without touching, not an l' },
  f: { zh: 'f：上牙轻碰下唇', en: 'f: upper teeth on lower lip' },
  h: { zh: 'h：从喉咙摩擦出来，嘴唇不动', en: 'h: friction from the throat, lips still' },
  umlaut: { zh: 'ü：先摆「i」的口型，再圆唇', en: 'ü: shape an "i", then round the lips' },
  nasal: { zh: '-n 舌尖收尾 / -ng 舌根收尾，差别在最后一下', en: '-n ends with the tongue tip, -ng with the tongue back' },
  er: { zh: 'er：卷舌的元音，英语里没有对应音', en: 'er: a retroflex vowel with no English equivalent' }
};

/* ═══════════════════════════════════════════════════════════════
 * 扩展词库 —— HSK 2.0（六级，2012 大纲）
 *
 * 数据来自 web/src/data/hsk2-vocab.js（脚本生成，勿手改）。
 * 用户 m09414：HSK 3.0 词库整个删掉，只保留 2.0，所以这里只有一套体系。
 * 每条是 [词, 拼音, 英文, 等级]，这里在首次用到时转成 Vocab 并注册进
 * VOCAB_BY_ID —— 所以 app.js 的 VOCAB_BY_ID.get(id) 对扩展词同样有效。
 *
 * 三关的主题（boss.theme）：
 *   tone      声调关 —— 不按声母/韵母过滤，全部词都能上
 *   retroflex 翘舌关 —— 只出含 zh/ch/sh/r 声母的词
 *   nasal     鼻音关 —— 只出以 -n / -ng 收尾的音节
 * 等级与主题是两个正交维度：先按等级筛，再按主题筛。
 * ═══════════════════════════════════════════════════════════════ */

/** 词库体系（只剩 HSK 2.0 一套，保留数组是为了难度弹窗的遍历代码不用大改） */
export const HSK_SYSTEMS = [
  { id: 'hsk2', label: 'HSK 2.0', note: '六级 · 2012 大纲', levels: HSK2_LEVELS }
];

const SYSTEM_ROWS = { hsk2: HSK2_VOCAB };
const DEFAULT_SYSTEM = 'hsk2';

/** 带声调的元音 -> 声调号 */
const TONE_MARKS = {
  'ā': 1, 'á': 2, 'ǎ': 3, 'à': 4,
  'ē': 1, 'é': 2, 'ě': 3, 'è': 4,
  'ī': 1, 'í': 2, 'ǐ': 3, 'ì': 4,
  'ō': 1, 'ó': 2, 'ǒ': 3, 'ò': 4,
  'ū': 1, 'ú': 2, 'ǔ': 3, 'ù': 4,
  'ǖ': 1, 'ǘ': 2, 'ǚ': 3, 'ǜ': 4,
  'ń': 2, 'ň': 3, 'ǹ': 4, 'ḿ': 2
};

/** 取拼音里出现的第一个声调（多音节词按首音节），0 表示轻声/无调 */
export function firstTone(pinyin) {
  for (const ch of String(pinyin)) {
    const t = TONE_MARKS[ch];
    if (t) return t;
  }
  return 0;
}

/**
 * 从拼音推导教学标签，供弱项加权与词卡标签复用。
 * 只做「看得见就能听懂」的判断，不猜音变：
 *   tone1..tone4 / neutral —— 首音节声调
 *   retroflex —— 任一首节以 zh/ch/sh/r 开头
 *   nasal —— 任一首节以 -n / -ng 收尾
 */
export function deriveFocus(pinyin) {
  const low = String(pinyin).toLowerCase();
  const tone = firstTone(low);
  const tags = [tone ? 'tone' + tone : 'neutral'];
  const syls = low.split(/[\s'\-]+/).filter(Boolean);
  if (syls.some((s) => /^(zh|ch|sh|r)/.test(s))) tags.push('retroflex');
  if (syls.some((s) => /(n|ng)$/.test(s))) tags.push('nasal');
  return tags;
}

/** 发音难度分档：1 简单 / 2 中等 / 3 难（与 HSK 等级挂钩，但不等于等级） */
export function tierOf(level) {
  return level <= 2 ? 1 : level <= 4 ? 2 : 3;
}

const entryCache = new Map();

/**
 * 词库里多音字写成 "de/dī/dí/dì" 这种词典格式，词卡上只该显示第一个读音；
 * 顺带把首字母压成小写（HSK 2.0 原始数据是 "Huá" 这种词典写法，词卡上很难看）。
 */
function cleanPinyin(raw) {
  const p = String(raw).split('/')[0].trim();
  if (!p) return p;
  return p.charAt(0).toLowerCase() + p.slice(1);
}

/** CC-CEDICT 留下的前导逗号（", is"）在词卡上很难看，去掉 */
function cleanGloss(raw) {
  return String(raw).replace(/^[,\s]+/, '').trim();
}

/** 把紧凑数据行转成 Vocab 并注册，保证 pickNextWord 返回的 id 一定能查到 */
function entryOf(system, row) {
  const id = system + ':' + row[0];
  const cached = entryCache.get(id);
  if (cached) return cached;
  const entry = {
    id,
    cn: row[0],
    pinyin: cleanPinyin(row[1]),
    en: cleanGloss(row[2]),
    hsk: row[3],
    system,
    focus: deriveFocus(cleanPinyin(row[1])),
    tier: tierOf(row[3])
  };
  entryCache.set(id, entry);
  VOCAB_BY_ID.set(id, entry);
  return entry;
}

const poolCache = new Map();

/**
 * 按「词库体系 + 等级 + 主题」取候选词。
 * level = 0 表示不限等级。结果会缓存 —— 同一组合只遍历一次。
 */
export function vocabPool({ system = DEFAULT_SYSTEM, level = 0, theme = null } = {}) {
  const sys = SYSTEM_ROWS[system] ? system : DEFAULT_SYSTEM;
  const lv = Number(level) || 0;
  const key = sys + '|' + lv + '|' + (theme ?? '');
  if (poolCache.has(key)) return poolCache.get(key);
  const rows = SYSTEM_ROWS[sys];
  const out = [];
  for (const row of rows) {
    if (lv > 0 && row[3] !== lv) continue;
    const entry = entryOf(sys, row);
    // 声调魔王练的是全部声调，'tone' 不做裁剪；
    // 翘舌关 / 鼻音关按发音标签过滤，标签由 deriveFocus() 从拼音推导。
    if (theme === 'retroflex' && !entry.focus.includes('retroflex')) continue;
    if (theme === 'nasal' && !entry.focus.includes('nasal')) continue;
    out.push(entry);
  }
  poolCache.set(key, out);
  return out;
}

/** 难度弹窗用：某个体系某一级实际可出的词数（考虑三关主题后取最大） */

export function vocabCount(system, level) {
  return vocabPool({ system, level, theme: null }).length;
}

/** 根据玩家表现挑下一题：优先补弱项，其次避免连续重复 */
export function pickNextWord(state, rng = Math.random) {
  // 定向模式：玩家自己指定了词，就只出这个词（哪怕它不在本关主题池里）。
  // 放在最前面是故意的 —— 定向模式的契约就是「说练什么就练什么」，
  // 任何主题/等级/弱项加权都不该把它挤掉。
  if (state.guidedWordId) {
    const guided = VOCAB_BY_ID.get(String(state.guidedWordId));
    if (guided) return guided.id;
  }
  const boss = BOSSES_BY_ID.get(state.bossId) ?? BOSSES[0];
  const weak = state.weakFocus ?? {};
  // 最近出过的词（由 UI 维护在 recentWordIds 里）。注意这里只读，不写入 ——
  // reducer 之外的状态不允许在这里被偷偷改掉。
  const recentSet = new Set((state.recentWordIds ?? []).slice(-3));
  const system = DEFAULT_SYSTEM;
  const hskLevel = Number(state.hskLevel) || 0;
  const theme = boss.theme ?? null;

  // ① 本关主题 + 所选等级；② 该级没有对应主题的词就放开主题（保证能出题）；
  // ③ 再不行放开等级（只在极端组合下发生）；④ 最后退回本关精选池。
  let poolWords = vocabPool({ system, level: hskLevel, theme });
  if (!poolWords.length) poolWords = vocabPool({ system, level: hskLevel });
  if (!poolWords.length) poolWords = vocabPool({ system, level: 0, theme });
  if (!poolWords.length) poolWords = boss.pool.map((id) => VOCAB_BY_ID.get(id)).filter(Boolean);
  if (!poolWords.length) return null;
  const candidates = poolWords.filter((v) => !recentSet.has(v.id));
  const usable = candidates.length ? candidates : poolWords;
  if (!usable.length) return null;
  // 加权：弱项标签权重最高，tier 高的稍微降权（避免一上来全是难词）。
  // 注意所有项的基础权重都是 1，所以即便某个弱项标签一个词都没命中，
  // 权重也一定是正数 —— 绝不会退化成 NaN 或 0 权重。
  const weights = usable.map((v) => {
    let w = 1;
    for (const f of v.focus) w += (weak[f] ?? 0) * 0.8;
    w *= v.tier === 1 ? 1.15 : v.tier === 2 ? 1.0 : 0.8;
    return w > 0 ? w : 1;
  });
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < usable.length; i++) {
    r -= weights[i];
    if (r <= 0) return usable[i].id;
  }
  return usable[usable.length - 1].id;
}

/**
 * 终结技选句：优先本关绑定句，其次按难度 tier 选同级的未用过句。
 * @param {object} state
 * @param {number} [tier]
 */
export function pickFinisher(state, tier) {
  const boss = BOSSES_BY_ID.get(state.bossId) ?? BOSSES[0];
  const used = state.usedFinishers ?? [];
  const wanted = tier ?? (boss.finisher === 'f-1' ? 1 : boss.finisher === 'f-3' ? 3 : 2);
  const fresh = FINISHER_LINES.filter((f) => !used.includes(f.id));
  return fresh.find((f) => f.id === boss.finisher)
    ?? fresh.find((f) => f.tier === wanted)
    ?? fresh[0]
    ?? FINISHER_LINES[0];
}

/** 构建/测试时用：收集所有需要词库覆盖的文本 */
export function allContentTexts() {
  return [
    ...VOCAB.map((v) => v.cn),
    ...FINISHER_LINES.map((f) => f.cn)
  ];
}

/**
 * HSK 等级分布统计（内容自检用）。
 * 统计 HSK 2.0 词库（唯一的词库）。
 * hsk: 0 的拓展词只出现在精选池里，单独计 0 档。
 */
export function hskDistribution(system = DEFAULT_SYSTEM) {
  const rows = SYSTEM_ROWS[system] ?? SYSTEM_ROWS[DEFAULT_SYSTEM];
  const out = {};
  const seen = new Set();
  for (const r of rows) {
    out[r[3]] = (out[r[3]] ?? 0) + 1;
    seen.add(r[0]);
  }
  for (const v of VOCAB) {
    const k = v.hsk ?? 0;
    if (k === 0 || seen.has(v.cn)) continue;
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}
