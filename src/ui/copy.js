/**
 * 教学文案集中处。
 *
 * 规则：凡是给学习者看的解释性文字都放这里，不要散在各个模块里拼字符串 ——
 * 一是方便统一语气（**永远不指责学习者**），二是方便以后做多语言。
 * 注意：Boss 的台词不在这里，在 dialogue/index.js。两者必须物理分离。
 */

/** 错因标签 -> 中文提示（match.js 的 errorTag / tags 产出这些 key） */
export const TONE_CONFUSION_HINTS = {
  retroflex: '翘舌音：zh / ch / sh 要把舌尖抬到硬腭前部；z / c / s 是舌尖抵上齿背。这组对英语母语者最难，慢慢来。',
  jqx: 'j / q / x 是舌面音，舌面贴近硬腭，不要碰到牙齿。',
  n_l: 'n 和 l 要分开：n 让气流从鼻子出来，l 让气流从舌头两边走。',
  r_l: 'r 要卷舌但不碰到任何地方；读成 l 是最常见的替代。',
  f_h: 'f 是上牙轻碰下唇；h 是从喉咙摩擦出来、嘴唇不动。',
  nasal: '前后鼻音：-n 舌尖抵上齿龈收尾，-ng 舌根抬起收尾。差别只在最后一下。',
  umlaut: 'ü 要先摆好「i」的口型，再把嘴唇收圆。读成 u 就变成另一个字了。',
  initial: '声母的口型可以再慢一点、夸张一点。',
  final: '韵母要念满，别把尾音吞掉。',
  missing: '有几个字漏掉了。慢一点，一个字一个字分清楚再连起来。',
  extra: '识别器多补了几个字（环境噪音常见），这不影响你自己念得对不对。',
  'no-voice': '系统没有采到声音。靠近麦克风、正常音量再说一次就好 —— 这一轮不会扣你的分。',
  'asr-empty': '系统听到了声音，但没识别出内容。这是识别器的问题，不是你的问题。',
  'no-target': '没有目标词。这通常是程序问题，请刷新页面。'
};

/** 阶段的玩家指引 */
export const PHASE_TIPS = {
  intro: '先看 Boss 的开场。',
  barrage: '空格招架粉色弹幕；红色躲开就行。被碰到只掉一颗心。',
  playerTurn: '念出屏幕上的词。念错不是失败 —— 系统会告诉你偏在哪里，并让你重念。',
  stagger: '连击窗口：每次命中都会提高倍率。超时也不会丢已经打出的伤害。',
  finisher: '念完整句话。长句本来就难，按 CEFR 的形状，A2 水平「被要求重复」是常态。'
};

/** 诊断面板顶部的说明，让玩家知道每条检查意味着什么 */
export const DIAG_NOTES = {
  mic: '必须通过 http(s) 或 localhost 打开页面；file:// 下浏览器不给麦克风权限。',
  vosk: '离线识别需要先下载中文模型（约 40MB），并且必须用受限语法才能把误判降到最低。',
  // 用户 m09349：SOE 的技术解释（密钥/CORS）玩家不需要看，状态行已经写明「本地近似分数」
  soe: '',
  // 用户 m04185：环境自检里不再显示 pingo.ai 的说明（留空即跳过渲染）
  pingo: '',
  // 用户 m09349：环境自检里「评分顺序」那段说明对玩家没用，留空即不渲染
  scores: ''
};

/**
 * 把「第几个字念错了」渲染成一行给学习者看的东西。
 *
 * 这是逐音节评分（score/tone.js 的 scoreTonePerSyllable）的唯一出口。
 * 教学价值在于：学习者最需要知道的是"错在哪一个字"，
 * 而不是一个笼统的整词分数。
 *
 * @param {{cn:string}} target  目标词/句
 * @param {object[]} syllables  scoreTonePerSyllable 的 syllables
 * @returns {string} HTML（安全：只输出词库里的汉字与数字）
 */
export function renderSyllableBreakdown(target, syllables) {
  const chars = [...String(target?.cn ?? '')].filter((c) => /[\u4e00-\u9fff]/.test(c));
  const list = (syllables ?? []).filter((s) => !s.missing);
  if (!list.length) return '';
  const cells = list.map((s) => {
    const ch = chars[s.index] ?? '?';
    const ok = s.recognized === s.target;
    const pct = Math.round((s.accuracy ?? 0) * 100);
    const title = ok
      ? `第 ${s.index + 1} 字「${ch}」：声调正确`
      : `第 ${s.index + 1} 字「${ch}」：念成了第 ${s.recognized} 声，应该是第 ${s.target} 声`;
    return `<span class="syl ${ok ? 'ok' : 'bad'}" title="${title}">`
      + `<b>${ch}</b>`
      + `<i>${s.target}${ok ? '✓' : '→' + s.recognized}</i>`
      + `<em>${pct}</em>`
      + `</span>`;
  }).join('');

  const missing = (syllables ?? []).filter((s) => s.missing).length;
  const note = missing ? `<span class="syl-note">（${missing} 个字没采到声音，未计分）</span>` : '';
  return `<div class="syl-row">逐字声调：${cells}${note}</div>`;
}

/**
 * 把证据翻译成「下一步该做什么」的一句话。
 * 与 core/damage.js 的 explain() 的区别：explain 说「发生了什么」，
 * 这里说「所以你现在该做什么」。
 * @param {{tier:string, tags:string[], voiceDetected:boolean}} evidence
 * @param {number} hintsShown
 */
export function nextActionHint(evidence, hintsShown) {
  if (!evidence) return '准备开始。';
  if (!evidence.voiceDetected) {
    return hintsShown >= 2
      ? '如果麦克风确实有问题，可以直接用下面的手动输入框继续玩，流程完全一样。'
      : '靠近麦克风一点，正常音量。如果一直采不到声音，诊断面板会告诉你原因。';
  }
  switch (evidence.tier) {
    case 'exact': return '完美。可以直接进入下一回合。';
    case 'text_tone': return '字都对了。看屏幕上的金色虚线，把起伏贴上去就是暴击。';
    case 'phonetic': return '意思通了。把提示里的那个发音点单独练两遍再念整词。';
    case 'partial': return '擦到了。先一个字一个字念，再连起来，速度不用快。';
    default:
      return hintsShown >= 3
        ? '已经试了很多次了。点「就这样」直接过关 —— 转换到下一个词往往比死磕更有效。'
        : '再来一次。每次失败都会给你更多提示，这是设计好的。';
  }
}
