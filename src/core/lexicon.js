/**
 * 汉字 -> 拼音 词库。
 *
 * 只需要覆盖本作出现过的字。多音字标 main（主读音，用于展示）
 * 和 alts（可接受读音，用于判分时宽容对待）。判分只看 alts ∪ {main}。
 *
 * 声调约定：带调号，轻声用无调号 + tone 5。
 */

/** @typedef {{ main: string, alts?: string[] }} Reading */

/** @type {Record<string, Reading>} */
export const LEXICON = {
  // ── 声调最小对立组 ────────────────────────────────
  妈: { main: 'mā' }, 麻: { main: 'má' }, 马: { main: 'mǎ' }, 骂: { main: 'mà' },
  汤: { main: 'tāng' }, 糖: { main: 'táng' }, 躺: { main: 'tǎng' }, 烫: { main: 'tàng' },
  书: { main: 'shū' }, 熟: { main: 'shú' }, 属: { main: 'shǔ' }, 树: { main: 'shù' },
  衣: { main: 'yī' }, 姨: { main: 'yí' }, 椅: { main: 'yǐ' }, 意: { main: 'yì' },
  烟: { main: 'yān' }, 盐: { main: 'yán' }, 眼: { main: 'yǎn' }, 燕: { main: 'yàn' },
  猫: { main: 'māo' }, 毛: { main: 'máo' }, 卯: { main: 'mǎo' }, 帽: { main: 'mào' },
  乌: { main: 'wū' }, 无: { main: 'wú' }, 五: { main: 'wǔ' }, 雾: { main: 'wù' },

  // ── 翘舌 / 平舌 / 舌面 ────────────────────────────
  四: { main: 'sì' }, 十: { main: 'shí' },
  脏: { main: 'zāng' }, 张: { main: 'zhāng' },
  草: { main: 'cǎo' }, 吵: { main: 'chǎo' },
  字: { main: 'zì' }, 纸: { main: 'zhǐ' }, 吃: { main: 'chī' }, 次: { main: 'cì' },
  是: { main: 'shì' }, 死: { main: 'sǐ' }, 知: { main: 'zhī' }, 资: { main: 'zī' },
  鸡: { main: 'jī' }, 七: { main: 'qī' }, 西: { main: 'xī' },
  猪: { main: 'zhū' }, 租: { main: 'zū' }, 出: { main: 'chū' }, 粗: { main: 'cū' },
  山: { main: 'shān' }, 三: { main: 'sān' }, 上: { main: 'shàng' },
  绕: { main: 'rào' }, 老: { main: 'lǎo' }, 脑: { main: 'nǎo' }, 男: { main: 'nán' },
  蓝: { main: 'lán' }, 花: { main: 'huā' }, 发: { main: 'fā' },

  // ── ü / u、前后鼻音 ──────────────────────────────
  女: { main: 'nǚ' }, 怒: { main: 'nù' }, 绿: { main: 'lǜ' }, 路: { main: 'lù' },
  鱼: { main: 'yú' }, 雨: { main: 'yǔ' }, 云: { main: 'yún' }, 月: { main: 'yuè' },
  银: { main: 'yín' }, 迎: { main: 'yíng' }, 因: { main: 'yīn' }, 英: { main: 'yīng' },
  船: { main: 'chuán' }, 床: { main: 'chuáng' }, 温: { main: 'wēn' }, 文: { main: 'wén' },
  王: { main: 'wáng' }, 忘: { main: 'wàng' }, 心: { main: 'xīn' }, 星: { main: 'xīng' },

  // ── 常用词 ───────────────────────────────────────
  你: { main: 'nǐ' }, 好: { main: 'hǎo' }, 我: { main: 'wǒ' }, 他: { main: 'tā' },
  她: { main: 'tā' }, 们: { main: 'men', alts: ['mén'] },
  早: { main: 'zǎo' }, 晚: { main: 'wǎn' }, 安: { main: 'ān' },
  再: { main: 'zài' }, 见: { main: 'jiàn' }, 谢: { main: 'xiè' }, 不: { main: 'bù', alts: ['bú'] },
  客: { main: 'kè' }, 气: { main: 'qì' }, 对: { main: 'duì' }, 起: { main: 'qǐ' },
  请: { main: 'qǐng' }, 问: { main: 'wèn' }, 什: { main: 'shén' }, 么: { main: 'me', alts: ['mó'] },
  名: { main: 'míng' }, 字: { main: 'zì' }, 叫: { main: 'jiào' },
  朋: { main: 'péng' }, 友: { main: 'yǒu' }, 认: { main: 'rèn' }, 识: { main: 'shi', alts: ['shí'] },
  很: { main: 'hěn' }, 高: { main: 'gāo' }, 兴: { main: 'xìng', alts: ['xīng'] },
  今: { main: 'jīn' }, 天: { main: 'tiān' }, 明: { main: 'míng' }, 昨: { main: 'zuó' },
  上: { main: 'shàng' }, 下: { main: 'xià' }, 午: { main: 'wǔ' },
  中: { main: 'zhōng' }, 国: { main: 'guó' }, 人: { main: 'rén' }, 语: { main: 'yǔ' },
  学: { main: 'xué' }, 习: { main: 'xí' }, 说: { main: 'shuō' }, 听: { main: 'tīng' },
  读: { main: 'dú' }, 写: { main: 'xiě' }, 看: { main: 'kàn' }, 想: { main: 'xiǎng' },
  要: { main: 'yào' }, 能: { main: 'néng' }, 会: { main: 'huì' }, 做: { main: 'zuò' },
  去: { main: 'qù' }, 来: { main: 'lái' }, 走: { main: 'zǒu' }, 到: { main: 'dào' },
  大: { main: 'dà' }, 小: { main: 'xiǎo' }, 多: { main: 'duō' }, 少: { main: 'shǎo' },
  长: { main: 'cháng', alts: ['zhǎng'] }, 短: { main: 'duǎn' },
  快: { main: 'kuài' }, 慢: { main: 'màn' }, 热: { main: 'rè' }, 冷: { main: 'lěng' },
  吃: { main: 'chī' }, 喝: { main: 'hē' }, 睡: { main: 'shuì' }, 觉: { main: 'jiào', alts: ['jué'] },
  喜: { main: 'xǐ' }, 欢: { main: 'huān' }, 爱: { main: 'ài' },
  水: { main: 'shuǐ' }, 茶: { main: 'chá' }, 饭: { main: 'fàn' }, 面: { main: 'miàn' },
  钱: { main: 'qián' }, 车: { main: 'chē' }, 路: { main: 'lù' }, 家: { main: 'jiā' },
  电: { main: 'diàn' }, 话: { main: 'huà' }, 手机: { main: 'shǒu jī' },
  时: { main: 'shí' }, 候: { main: 'hou', alts: ['hòu'] }, 点: { main: 'diǎn' },
  分: { main: 'fēn' }, 钟: { main: 'zhōng' }, 年: { main: 'nián' }, 号: { main: 'hào' },
  星: { main: 'xīng' }, 期: { main: 'qī' }, 星: { main: 'xīng' },

  // ── 长难句用字 ───────────────────────────────────
  虽: { main: 'suī' }, 然: { main: 'rán' }, 但: { main: 'dàn' }, 因: { main: 'yīn' },
  为: { main: 'wèi', alts: ['wéi'] }, 所: { main: 'suǒ' }, 以: { main: 'yǐ' },
  如: { main: 'rú' }, 果: { main: 'guǒ' }, 就: { main: 'jiù' }, 都: { main: 'dōu' },
  已: { main: 'yǐ' }, 经: { main: 'jīng' }, 还: { main: 'hái', alts: ['huán'] },
  没: { main: 'méi', alts: ['mò'] }, 有: { main: 'yǒu' }, 把: { main: 'bǎ' },
  让: { main: 'ràng' }, 被: { main: 'bèi' }, 给: { main: 'gěi' }, 跟: { main: 'gēn' },
  和: { main: 'hé', alts: ['hàn', 'huó'] }, 或: { main: 'huò' }, 者: { main: 'zhě' },
  而: { main: 'ér' }, 且: { main: 'qiě' }, 也: { main: 'yě' }, 才: { main: 'cái' },
  只: { main: 'zhǐ', alts: ['zhī'] }, 更: { main: 'gèng' }, 最: { main: 'zuì' },
  非: { main: 'fēi' }, 常: { main: 'cháng' }, 特: { main: 'tè' }, 别: { main: 'bié' },
  真: { main: 'zhēn' }, 太: { main: 'tài' }, 好: { main: 'hǎo' }, 极: { main: 'jí' }, 了: { main: 'le', alts: ['liǎo'] },
  感: { main: 'gǎn' }, 觉: { main: 'jué', alts: ['jiào'] }, 得: { main: 'de', alts: ['dé', 'děi'] },
  知: { main: 'zhī' }, 道: { main: 'dào' }, 明: { main: 'míng' }, 白: { main: 'bái' },
  希: { main: 'xī' }, 望: { main: 'wàng' }, 需: { main: 'xū' }, 要: { main: 'yào' },
  应: { main: 'yīng', alts: ['yìng'] }, 该: { main: 'gāi' }, 可: { main: 'kě' }, 以: { main: 'yǐ' },
  能: { main: 'néng' }, 够: { main: 'gòu' }, 试: { main: 'shì' }, 着: { main: 'zhe', alts: ['zháo', 'zhuó'] },
  过: { main: 'guò' }, 完: { main: 'wán' }, 成: { main: 'chéng' }, 始: { main: 'shǐ' },
  结: { main: 'jié' }, 束: { main: 'shù' }, 变: { main: 'biàn' }, 化: { main: 'huà' },
  世: { main: 'shì' }, 界: { main: 'jiè' }, 生: { main: 'shēng' }, 活: { main: 'huó' },
  工: { main: 'gōng' }, 作: { main: 'zuò' }, 事: { main: 'shì' }, 情: { main: 'qíng' },
  问: { main: 'wèn' }, 题: { main: 'tí' }, 办: { main: 'bàn' }, 法: { main: 'fǎ' },
  时: { main: 'shí' }, 间: { main: 'jiān' }, 地: { main: 'dì' }, 方: { main: 'fāng' },
  东: { main: 'dōng' }, 南: { main: 'nán' }, 北: { main: 'běi' },
  前: { main: 'qián' }, 后: { main: 'hòu' }, 左: { main: 'zuǒ' }, 右: { main: 'yòu' },
  里: { main: 'lǐ' }, 外: { main: 'wài' }, 边: { main: 'biān' }, 面: { main: 'miàn' },
  开: { main: 'kāi' }, 关: { main: 'guān' }, 门: { main: 'mén' }, 窗: { main: 'chuāng' },
  走: { main: 'zǒu' }, 跑: { main: 'pǎo' }, 飞: { main: 'fēi' }, 跳: { main: 'tiào' },
  力: { main: 'lì' }, 量: { main: 'liàng' }, 声: { main: 'shēng' }, 音: { main: 'yīn' },
  调: { main: 'diào', alts: ['tiáo'] }, 歌: { main: 'gē' }, 曲: { main: 'qǔ' },
  练: { main: 'liàn' }, 教: { main: 'jiāo', alts: ['jiào'] }, 师: { main: 'shī' },
  抖: { main: 'dǒu' }, 挑: { main: 'tiāo', alts: ['tiǎo'] }, 战: { main: 'zhàn' },
  败: { main: 'bài' }, 胜: { main: 'shèng' }, 利: { main: 'lì' }, 输: { main: 'shū' },
  赢: { main: 'yíng' }, 王: { main: 'wáng' }, 者: { main: 'zhě' }, 魔: { main: 'mó' },
  谁: { main: 'shéi', alts: ['shuí'] }, 怕: { main: 'pà' }, 敢: { main: 'gǎn' },
  敢: { main: 'gǎn' }, 击: { main: 'jī' }, 破: { main: 'pò' }, 碎: { main: 'suì' },
  嗓: { main: 'sǎng' }, 子: { main: 'zi', alts: ['zǐ'] }, 嘴: { main: 'zuǐ' }, 巴: { main: 'ba', alts: ['bā'] },
  舌: { main: 'shé' }, 头: { main: 'tóu' }, 牙: { main: 'yá' }, 齿: { main: 'chǐ' },
  一: { main: 'yī', alts: ['yí', 'yì'] }, 二: { main: 'èr' }, 两: { main: 'liǎng' },
  的: { main: 'de', alts: ['dí', 'dì'] }, 地: { main: 'de', alts: ['dì'] },
  烦: { main: 'fán' }, 恼: { main: 'nǎo' }, 静: { main: 'jìng' }, 吵: { main: 'chǎo' },

  // ── 长难句补字 ───────────────────────────────────
  汉: { main: 'hàn' }, 强: { main: 'qiáng', alts: ['qiǎng', 'jiàng'] }, 清: { main: 'qīng' }, 楚: { main: 'chǔ' },
  这: { main: 'zhè' }, 句: { main: 'jù' }, 久: { main: 'jiǔ' }, 手: { main: 'shǒu' },

  // ── 语气词 / 噪音词 ──────────────────────────────
  // 这几个是**必须**收的：Vosk 在中文下会把静音和噪声识别成「嗯」，
  // 而填充词「呃 / 啊」是口语里最自然的停顿。它们进词库之后，
  // 匹配层才能正确地把它们归成「多念的字」（扣分极轻），而不是判成另一个词。
  嗯: { main: 'èn', alts: ['ń', 'ňg', 'en'] },
  呃: { main: 'è', alts: ['e'] },
  啊: { main: 'a', alts: ['ā', 'á', 'ǎ', 'à'] },
  哎: { main: 'āi' }, 唉: { main: 'āi', alts: ['ài'] },
  哦: { main: 'ò', alts: ['ó', 'ō'] },
  呀: { main: 'ya', alts: ['yā'] },
  哇: { main: 'wā' },
  嘿: { main: 'hēi' }, 喂: { main: 'wèi', alts: ['wéi'] },
  哈: { main: 'hā' },
  吗: { main: 'ma' }, 呢: { main: 'ne', alts: ['ní'] },
  吧: { main: 'ba', alts: ['bā'] },
  的: { main: 'de', alts: ['dí', 'dì'] },

  // ── 疑问 / 否定（识别器高频吐回） ─────────────────
  哪: { main: 'nǎ', alts: ['něi', 'na'] }, 那: { main: 'nà', alts: ['nèi', 'nā'] },
  谁: { main: 'shéi', alts: ['shuí'] }, 甚: { main: 'shén' },
  怎: { main: 'zěn' }, 样: { main: 'yàng' },
  无: { main: 'wú' }, 未: { main: 'wèi' }, 别: { main: 'bié' },

  // ── 同音字（ASR 必然吐回，且与目标字同音，必须能判成「音对了」） ──
  // 这一类不是「额外内容」，而是判分正确性的前提：语音识别输出的是
  // 声学上最可能的**字**，不是学习者心里想的那个字。没有同音字表，
  // 「念对了但被识成另一个字」会被误判成念错 —— 这正是要规避的错误。
  尼: { main: 'ní' }, 泥: { main: 'ní' }, 拟: { main: 'nǐ' }, 逆: { main: 'nì' },
  抹: { main: 'mǒ', alts: ['mā', 'mò'] }, 嘛: { main: 'ma' }, 码: { main: 'mǎ' }, 玛: { main: 'mǎ' },
  塘: { main: 'táng' }, 唐: { main: 'táng' }, 堂: { main: 'táng' }, 趟: { main: 'tàng' },
  言: { main: 'yán' }, 严: { main: 'yán' }, 研: { main: 'yán' }, 演: { main: 'yǎn' }, 验: { main: 'yàn' },
  梳: { main: 'shū' }, 输: { main: 'shū' }, 叔: { main: 'shū' }, 术: { main: 'shù' },
  衣: { main: 'yī' }, 依: { main: 'yī' }, 疑: { main: 'yí' }, 移: { main: 'yí' },
  已: { main: 'yǐ' }, 议: { main: 'yì' }, 艺: { main: 'yì' },
  跟: { main: 'gēn' }, 根: { main: 'gēn' }, 眼: { main: 'yǎn' }, 淹: { main: 'yān' },
  寺: { main: 'sì' }, 似: { main: 'sì', alts: ['shì'] }, 时: { main: 'shí' }, 实: { main: 'shí' },
  藏: { main: 'cáng', alts: ['zàng'] }, 仗: { main: 'zhàng' }, 章: { main: 'zhāng' },
  早: { main: 'zǎo' }, 澡: { main: 'zǎo' }, 草: { main: 'cǎo' }, 操: { main: 'cāo' },
  只: { main: 'zhǐ', alts: ['zhī'] }, 指: { main: 'zhǐ' }, 纸: { main: 'zhǐ' }, 紫: { main: 'zǐ' },
  次: { main: 'cì' }, 刺: { main: 'cì' }, 词: { main: 'cí' }, 此: { main: 'cǐ' },
  机: { main: 'jī' }, 基: { main: 'jī' }, 积: { main: 'jī' }, 及: { main: 'jí' }, 级: { main: 'jí' },
  欺: { main: 'qī' }, 期: { main: 'qī' }, 齐: { main: 'qí' }, 其: { main: 'qí' },
  溪: { main: 'xī' }, 吸: { main: 'xī' }, 席: { main: 'xí' }, 习: { main: 'xí' }, 洗: { main: 'xǐ' },
  猪: { main: 'zhū' }, 珠: { main: 'zhū' }, 竹: { main: 'zhú' }, 主: { main: 'zhǔ' }, 住: { main: 'zhù' },
  组: { main: 'zǔ' }, 祖: { main: 'zǔ' }, 足: { main: 'zú' }, 族: { main: 'zú' },
  初: { main: 'chū' }, 除: { main: 'chú' }, 处: { main: 'chù', alts: ['chǔ'] },
  醋: { main: 'cù' }, 促: { main: 'cù' }, 粗: { main: 'cū' },
  衫: { main: 'shān' }, 扇: { main: 'shàn', alts: ['shān'] }, 散: { main: 'sàn', alts: ['sǎn'] },
  绕: { main: 'rào' }, 扰: { main: 'rǎo' }, 劳: { main: 'láo' }, 牢: { main: 'láo' },
  恼: { main: 'nǎo' }, 脑: { main: 'nǎo' }, 闹: { main: 'nào' },
  南: { main: 'nán' }, 难: { main: 'nán', alts: ['nàn'] }, 拦: { main: 'lán' }, 懒: { main: 'lǎn' },
  画: { main: 'huà' }, 化: { main: 'huà' }, 华: { main: 'huá' }, 划: { main: 'huá', alts: ['huà'] },
  发: { main: 'fā', alts: ['fà'] }, 法: { main: 'fǎ' }, 罚: { main: 'fá' },
  怒: { main: 'nù' }, 奴: { main: 'nú' }, 努: { main: 'nǔ' },
  虑: { main: 'lǜ' }, 律: { main: 'lǜ' }, 旅: { main: 'lǚ' }, 驴: { main: 'lǘ' },
  逾: { main: 'yú' }, 愉: { main: 'yú' }, 与: { main: 'yǔ', alts: ['yù'] }, 玉: { main: 'yù' },
  晕: { main: 'yūn', alts: ['yùn'] }, 运: { main: 'yùn' }, 允: { main: 'yǔn' },
  越: { main: 'yuè' }, 悦: { main: 'yuè' }, 钥: { main: 'yào', alts: ['yuè'] },
  音: { main: 'yīn' }, 阴: { main: 'yīn' }, 引: { main: 'yǐn' }, 印: { main: 'yìn' },
  婴: { main: 'yīng' }, 应: { main: 'yīng', alts: ['yìng'] }, 影: { main: 'yǐng' }, 硬: { main: 'yìng' },
  蝇: { main: 'yíng' }, 营: { main: 'yíng' }, 赢: { main: 'yíng' },
  传: { main: 'chuán', alts: ['zhuàn'] }, 川: { main: 'chuān' }, 穿: { main: 'chuān' },
  创: { main: 'chuàng', alts: ['chuāng'] }, 窗: { main: 'chuāng' }, 床: { main: 'chuáng' },
  闻: { main: 'wén' }, 问: { main: 'wèn' }, 稳: { main: 'wěn' },
  王: { main: 'wáng' }, 网: { main: 'wǎng' }, 往: { main: 'wǎng' }, 忘: { main: 'wàng' },
  新: { main: 'xīn' }, 辛: { main: 'xīn' }, 信: { main: 'xìn' },
  刑: { main: 'xíng' }, 形: { main: 'xíng' }, 型: { main: 'xíng' }, 醒: { main: 'xǐng' }, 姓: { main: 'xìng' },

  // ── 声调致命的极小对立组 ─────────────────────────
  // 这几组来自教学文献里「一个声调错了就变另一个词、且语境救不回来」的经典例子。
  // 语义上它们才真正配得上「判定有代价」，所以把它们收进 Boss 词池。
  买: { main: 'mǎi' }, 卖: { main: 'mài' },
  里: { main: 'lǐ' }, 理: { main: 'lǐ' }, 力: { main: 'lì' }, 利: { main: 'lì' },
  丑: { main: 'chǒu' }, 臭: { main: 'chòu' },
  杯: { main: 'bēi' }, 背: { main: 'bēi', alts: ['bèi'] }, 被: { main: 'bèi' }, 贝: { main: 'bèi' },
  花: { main: 'huā' }, 滑: { main: 'huá' }, 话: { main: 'huà' },
  鞋: { main: 'xié' }, 谢: { main: 'xiè' }, 写: { main: 'xiě' }, 些: { main: 'xiē' },
  谁: { main: 'shéi', alts: ['shuí'] }, 水: { main: 'shuǐ' }, 睡: { main: 'shuì' },
  汤: { main: 'tāng' }, 医: { main: 'yī' }, 亿: { main: 'yì' }, 椅: { main: 'yǐ' },

  // ── HSK 1-2 课程与终结技补字 ──────────────────────
  // 这些是重写课程（面向 HSK 1-2）后新句子用到的字。
  // 有测试保护：课程与长难句里的每个字都必须在这里查到。
  羊: { main: 'yáng' }, 校: { main: 'xiào', alts: ['jiào'] }, 先: { main: 'xiān' },
  也: { main: 'yě' }, 九: { main: 'jiǔ' }, 六: { main: 'liù' }, 二: { main: 'èr' },
  菜: { main: 'cài' }, 茶: { main: 'chá' }, 走: { main: 'zǒu' }, 做: { main: 'zuò' },
  打: { main: 'dǎ' }, 准: { main: 'zhǔn' }, 洗: { main: 'xǐ' }, 几: { main: 'jǐ', alts: ['jī'] },
  男: { main: 'nán' }, 蓝: { main: 'lán' }, 乌: { main: 'wū' }, 雾: { main: 'wù' },
  糖: { main: 'táng' }, 躺: { main: 'tǎng' }, 烫: { main: 'tàng' },
  姨: { main: 'yí' }, 盐: { main: 'yán' }, 烟: { main: 'yān' },
  脑: { main: 'nǎo' }, 树: { main: 'shù' }, 熟: { main: 'shú' }, 属: { main: 'shǔ' },

  // ── HSK 1-2 复合词用字（衣服 / 准备 / 机场 / 西瓜 / 眼睛 / 运动 / 旅游…）──
  服: { main: 'fú', alts: ['fù'] }, 备: { main: 'bèi' }, 场: { main: 'chǎng', alts: ['cháng'] },
  瓜: { main: 'guā' }, 睛: { main: 'jīng' }, 晴: { main: 'qíng' },
  元: { main: 'yuán' }, 远: { main: 'yuǎn' }, 动: { main: 'dòng' }, 游: { main: 'yóu' },
  热: { main: 'rè' }, 欢: { main: 'huān' }
};

/** 标点 / 空白：不参与判分，只参与节奏 */
export const NON_HAN = /[\s，。！？、；：""''（）《》…—·,.!?;:'"()\[\]<>/\\|-]/;

/**
 * 查一个汉字的可接受读音集合（无声调、ü->v 的规范化形式由调用方处理）。
 * @param {string} ch
 * @returns {string[]} 例如 ['shi','shí'] 这样的原始带调号串
 */
export function readingsOf(ch) {
  const e = LEXICON[ch];
  if (!e) return [];
  return [e.main, ...(e.alts ?? [])];
}

/**
 * 主读音（用于 UI 展示）。
 * @param {string} ch
 */
export function mainReading(ch) {
  const e = LEXICON[ch];
  return e ? e.main : '';
}

/**
 * 词库覆盖率统计 —— 用来在构建/测试阶段发现漏字。
 * @param {string[]} texts
 * @returns {{ missing: string[], covered: number, total: number }}
 */
export function coverage(texts) {
  const missing = new Set();
  let covered = 0, total = 0;
  for (const t of texts) {
    for (const ch of String(t)) {
      if (!/[\u3400-\u4dbf\u4e00-\u9fff]/.test(ch)) continue;
      total++;
      if (LEXICON[ch]) covered++;
      else missing.add(ch);
    }
  }
  return { missing: [...missing], covered, total };
}
