/**
 * 陪练伙伴（用户 m08726）：情景对话里的「对方」不再是一个没有名字的 NPC，
 * 而是小美或阿伟 —— 各自有颜色、头像细节和音色。切人只换搭档，换情景照旧。
 *
 * 为什么放在 core/ 而不是 story/：联机模式、错题本朗读以后也可能用到同一套人设，
 * 这里只有纯数据 + 两个纯函数，不碰 DOM、不碰音频。
 */

export const PEOPLE = [
  {
    id: 'xiaomei',
    name: '小美',
    initial: '美',
    color: '#ff77c8',
    // 本地神经语音（tools/tts-server.py）里的女声；没有服务时退回浏览器语音
    voice: 'zh-CN-XiaoyiNeural',
    rate: '+0%',
    // 没有本地 TTS 时的浏览器语音兜底：Web Speech 的 rate 是 0.1~10 的小数，
    // 不能直接塞 '-8%'（那是 edge_tts 的格式）。
    webRate: 1.0,
    pitch: 1.12,
    // 语速快、尾音上扬，正好练「听清 + 跟上」
    tag: '同学 · 语速偏快',
    intro: '小美说话快、尾音会翘起来 —— 听不懂就点台词本再听一遍。'
  },
  {
    id: 'awei',
    name: '阿伟',
    initial: '伟',
    color: '#4ec3d9',
    voice: 'zh-CN-YunxiNeural',
    rate: '-8%',
    webRate: 0.92,
    pitch: 0.92,
    // 句子短、语速慢，适合先把节奏跟上
    tag: '同事 · 句子短、语速慢',
    intro: '阿伟说话慢、句子短 —— 跟上他之后再换小美练耳朵。'
  }
];

export function personById(id) {
  return PEOPLE.find((p) => p.id === id) ?? PEOPLE[0];
}

/** 另一位（切换按钮用）：不传 id 就返回第二个 */
export function otherPerson(id) {
  return PEOPLE.find((p) => p.id !== id) ?? PEOPLE[1];
}

/**
 * 按情景名稳定分配一个搭档：同一个情景每次进来都是同一个人，
 * 用户不会觉得「刚才还是小美，刷新就变阿伟了」。
 */
export function personForScene(sceneName) {
  const s = String(sceneName ?? '');
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return PEOPLE[h % PEOPLE.length];
}
