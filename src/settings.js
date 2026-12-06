/**
 * 设置持久化。
 *
 * 安全约束：**这个对象里永远没有密钥字段。** 本作是纯静态前端，
 * 任何写进 localStorage 的东西都等于公开。腾讯云 SecretId/SecretKey 只能
 * 存在于 tools/soe-proxy.mjs 那个本地代理进程的环境变量里。
 * 如果将来有人想在前端加一个 "secretKey" 输入框，请先读这段注释。
 */

import { SOE_MODE } from './score/soe.js';
import { DIALOGUE_MODE } from './dialogue/index.js';

const KEY = 'tone-boss-settings-v1';

export const DEFAULT_SETTINGS = {
  /**
   * Vosk 中文模型地址（.tar.gz）。
   * 留空则跳过 Vosk，自动使用 Web Speech 或手动输入。
   * 推荐用 tools/fetch-vosk-model.mjs 下载到只读目录后填相对路径。
   */
  voskModelUrl: '',
  /**
   * 本地识别服务地址（tools/vosk-server.py）。
   * 填了就优先用它：模型在本地进程里加载（约 0.3 秒），
   * 不受浏览器解包 31.7MB 模型的速度影响。留空则退回浏览器内 Vosk。
   */
  asrLocalUrl: '',
  /**
   * 识别方式（新用户第一次进游戏时问一次，之后可在设置里改）：
   *   '' 自动 / 'online' 浏览器在线识别 / 'offline' 浏览器内离线模型 / 'manual' 手动输入
   * 只影响「没有本地识别服务时」怎么选；本地服务配了永远优先。
   */
  asrChoice: '',
  /**
   * 本地语音合成服务地址（tools/tts-server.py）。
   * 留空时会在启动时自动探测 http://127.0.0.1:8789 —— 探到就用它发音，
   * 探不到就退回浏览器自带的 speechSynthesis。
   * 为什么要挪到本地：浏览器用什么音色取决于系统装了哪些语音包，
   * 只有离线包（Huihui 之类）的机器上，「把 bǎ」会被读得很像四声。
   */
  ttsLocalUrl: '',
  /** 本地合成用的发音人（微软神经语音）；服务端不认识的会回落到晓晓 */
  ttsVoice: 'zh-CN-XiaoxiaoNeural',
  /** SOE 模式：mock（默认，离线近似）/ proxy（本地代理调真实 SOE）/ manual / off */
  soeMode: SOE_MODE.MOCK,
  soeEndpoint: '/soe',
  /**
   * SOE 苛刻指数 1.0..4.0。1.0 = 最小儿童（最宽松）。
   * 默认必须是 1.0 —— 初学者用 3.0 只会被系统性地判低分。
   */
  soeScoreCoeff: 1.0,
  /** 对话引擎：scripted（本地脚本，默认）/ openai-compat / off */
  dialogueMode: DIALOGUE_MODE.SCRIPTED,
  dialogueEndpoint: '/chat',
  /**
   * 词汇难度：只出该 HSK 等级的词。0 = 不限（默认，保持原玩法）。
   * 由开始页的「随机模式」难度弹窗写入，不跟着设置表单走。
   */
  hskLevel: 0,
  /**
   * 词库体系。用户 m09414：HSK 3.0 整个删掉，现在只有 'hsk2'。
   * 留着这个字段是为了兼容旧 localStorage（读到 'hsk3' 会被强制改回来）。
   */
  hskSystem: 'hsk2',
  /** 已校准的音域 */
  rangeLo: null,
  rangeHi: null
};

export function loadSettings() {
  const out = { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      for (const k of Object.keys(DEFAULT_SETTINGS)) {
        if (parsed[k] !== undefined && parsed[k] !== null) out[k] = parsed[k];
      }
      // 防御：无论读到什么都把苛刻指数夹回官方区间
      out.soeScoreCoeff = Math.max(1.0, Math.min(4.0, Number(out.soeScoreCoeff) || 1.0));
      // 旧版本存过 'hsk3'：词库已经删了，必须改回 hsk2，否则会去找不存在的体系
      out.hskSystem = 'hsk2';
    }
  } catch { /* 隐私模式或损坏数据 —— 直接用默认值，不要报错打断启动 */ }
  return out;
}

export function saveSettings(s) {
  try {
    // 显式白名单：只写已知字段，避免把任何意外字段（尤其是密钥）带进去
    const safe = {};
    for (const k of Object.keys(DEFAULT_SETTINGS)) safe[k] = s[k];
    localStorage.setItem(KEY, JSON.stringify(safe));
  } catch { /* 存不下也不影响本局游戏 */ }
}

export function resetSettings() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS };
}
