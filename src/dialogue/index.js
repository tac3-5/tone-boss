/**
 * 对话层 —— Boss 台词与「中文对话」环节。
 *
 * ═══════════════════════════════════════════════════════════════════
 *  关于 pingo.ai，必须先说清楚一件事（这是实测结论，不是猜测）：
 *
 *  pingo.ai 是 Pingo AI, Inc. 的**消费者移动应用**（YC S25，旧金山）。
 *  它**没有公开发布的 API / SDK / Webhook / 嵌入组件**；官网只提供
 *  iOS/Android 下载路径。它的服务条款把使用许可限定为
 *  「personal, non-commercial use」，并明确禁止自动化访问与反向工程。
 *
 *  所以「把 pingo.ai 的中文对话引进游戏」这件事**无法按字面实现**。
 *  本模块的做法是：把 pingo 的产品形态当作**设计参照**（对话式、带纠错、
 *  记住学习者水平），用**可替换的对话引擎**来实现，并保留接入通道 ——
 *  如果将来 pingo 开放了 API，或者你换成任何 OpenAI 兼容的服务，
 *  只需要在设置面板里填 base URL 与 key，这个文件一行都不用改。
 *
 *  同时请注意：pingo 被媒体实测批评的两个点，正是本作刻意规避的 ——
 *  ① 难度失控（零基础直接教「询问登机口」）；② ASR 要求接近母语才通过，
 *  用户要重复三四次。我们的对策分别是「按客观难度排序的关卡梯度」与
 *  「永不因识别失败扣分」。
 * ═══════════════════════════════════════════════════════════════════
 *
 * 另一条设计纪律（来自对同类产品的复盘）：**Boss 的人格与游戏的反馈必须分家。**
 * Boss 可以嘲讽、可以嘴硬；但「你实际念的是什么、哪个调偏了」这类信息
 * 必须由一个冷静、精确、不评价人格的通道给出。所以本模块只生产台词，
 * 学习反馈全部由 core/damage.js 的 explain() 生成，两者不会混在一起。
 */

/** 对话引擎模式 */
export const DIALOGUE_MODE = {
  /** 本地脚本。默认值：零网络、零密钥、完全可预测。 */
  SCRIPTED: 'scripted',
  /** 任意 OpenAI 兼容的 chat completions 服务（经代理或直连）。 */
  OPENAI_COMPAT: 'openai-compat',
  /** 关闭对话（只保留静态台词）。 */
  OFF: 'off'
};

/**
 * Boss 台词的静态脚本。
 *
 * 写台词的约束（对学习者友好）：
 *  · 尽量用已在课程词库里出现过的字，这样台词本身也是可读的输入；
 *  · 句子短，一句最多一个难点；
 *  · 嘲讽指向「游戏局势」，不指向「你的发音水平」—— 后者会变成羞辱。
 */
export const BOSS_LINES = {
  intro: {
    'tone-lord': { cn: '妈、麻、马、骂。你敢念错一个调，我就变成另一个词。', en: 'One tone off and I become a different word.' },
    'retroflex-king': { cn: '四不是十，脏不是张。舌尖抬不起来，就别想碰我。', en: 'Four is not ten. Lift your tongue tip or you will not touch me.' },
    'nasal-queen': { cn: '前面还是后面？差一点点，就是另一个世界。', en: 'Front or back? One little difference, another world.' }
  },
  barrageStart: [
    { cn: '听好了 ——', en: 'Listen carefully —' },
    { cn: '再来一轮。', en: 'Here comes another round.' },
    { cn: '你躲得掉这个吗？', en: 'Can you dodge this?' }
  ],
  barrageHit: [
    { cn: '就这样？', en: 'Is that all?' },
    { cn: '站稳一点。', en: 'Stand steady.' },
    { cn: '太慢了。', en: 'Too slow.' }
  ],
  playerTurn: [
    { cn: '轮到你了。说清楚点。', en: 'Your turn. Speak clearly.' },
    { cn: '念吧，我听着。', en: "Go on, I'm listening." },
    { cn: '让我听听你的声音。', en: 'Let me hear your voice.' }
  ],
  /** 命中 Boss 时 —— 注意仍然只吐槽局势，不评价发音 */
  bossHurt: [
    { cn: '哼，有点意思。', en: 'Hmph. Not bad.' },
    { cn: '这一下我记住了。', en: 'I will remember that one.' },
    { cn: '别得意。', en: "Don't get cocky." }
  ],
  /** 玩家没打中（但系统不认为是玩家的错时，Boss 也不该嘲讽发音） */
  bossMiss: [
    { cn: '嗯？我没听清。再来。', en: "Hm? I did not catch that. Again." },
    { cn: '风太大了。再说一次。', en: 'Too much noise. Say it again.' },
    { cn: '这次不算。重来。', en: 'That one does not count. Try again.' }
  ],
  stagger: [
    { cn: '啊 —— 我的节奏乱了……', en: 'Ah — my rhythm is broken…' },
    { cn: '不、不可能！', en: 'No — impossible!' },
    { cn: '现在……现在是你最好的机会。', en: 'Now… now is your best chance.' }
  ],
  staggerLow: [
    { cn: '还差一点！', en: 'Almost!' },
    { cn: '再来！', en: 'Again!' }
  ],
  finisherPrompt: [
    { cn: '这就是最后一击了。把整句话念给我听。', en: 'This is the last strike. Say the whole sentence to me.' },
    { cn: '来吧。让我听听你能说多长。', en: 'Come. Let me hear how far you can go.' }
  ],
  finisherGreat: [
    { cn: '……我输了。你的声音比我的响。', en: '…I lose. Your voice is louder than mine.' }
  ],
  finisherOk: [
    { cn: '只差一点点。我还能站起来。', en: 'So close. I can still stand.' }
  ],
  finisherPoor: [
    { cn: '断断续续的。不过我承认，你说完了。', en: 'Choppy. But I admit it — you finished it.' }
  ],
  victory: [
    { cn: '好。这一局是你的。', en: 'Fine. This round is yours.' }
  ],
  softFail: [
    { cn: '歇口气吧。我不会趁人之危 —— 我们重来这一轮。', en: "Take a breath. I won't kick you while you're down — we restart this round." }
  ]
};

/** 按 key 取一条随机台词 */
export function pickLine(key, bossId = null, rng = Math.random) {
  const group = BOSS_LINES[key];
  if (!group) return null;
  if (bossId && !Array.isArray(group) && group[bossId]) return group[bossId];
  if (Array.isArray(group)) {
    if (!group.length) return null;
    return group[Math.floor(rng() * group.length)];
  }
  return null;
}

/**
 * 创建对话引擎。
 *
 * @param {Object} [cfg]
 * @param {string} [cfg.mode]     DIALOGUE_MODE 之一
 * @param {string} [cfg.endpoint] OPENAI_COMPAT 模式的地址
 * @param {string} [cfg.model]
 * @param {number} [cfg.timeoutMs]
 * @param {(m:string,d?:any)=>void} [cfg.log]
 */
export function createDialogue(cfg = {}) {
  const log = cfg.log ?? (() => {});
  const state = {
    mode: cfg.mode ?? DIALOGUE_MODE.SCRIPTED,
    endpoint: cfg.endpoint ?? '/chat',
    model: cfg.model ?? 'default',
    temperature: cfg.temperature ?? 0.7,
    // 台词是锦上添花，不该让玩家等。端点不可达时 fetch 可能挂很久，
    // 3 秒足够本地代理回复；超时就退回静态台词。
    timeoutMs: cfg.timeoutMs ?? 3000,
    /** 冷却：避免 Boss 台词刷屏打断节奏 */
    lastLineAt: 0,
    cooldownMs: cfg.cooldownMs ?? 3500,
    stats: { lines: 0, llmCalls: 0, llmOk: 0, llmFail: 0 }
  };

  /** 学习者档案 —— 对应 pingo「记住你的水平、错误、词汇」的产品形态 */
  const profile = {
    level: 'A1',
    wordsSeen: [],
    weakFocus: {},
    sessions: 0
  };

  /**
   * 记一次表现，更新档案。这是「自适应」的全部实现：
   * 只累计弱项标签，出题时由 pickNextWord 消费。
   */
  function observe({ wordId, focus = [], tier }) {
    if (wordId) profile.wordsSeen.push(wordId);
    if (tier === 'exact' || tier === 'text_tone') return;
    for (const f of focus) profile.weakFocus[f] = (profile.weakFocus[f] ?? 0) + 1;
  }

  /** 台词冷却判断：冷却中返回 null，而不是排队等待 */
  function maySpeak(now, force = false) {
    if (force) return true;
    return now - state.lastLineAt >= state.cooldownMs;
  }

  /** 取一条静态台词 */
  function line(key, { bossId = null, now = Date.now(), force = false, rng = Math.random } = {}) {
    if (!maySpeak(now, force)) return null;
    const l = pickLine(key, bossId, rng);
    if (l) state.lastLineAt = now;
    state.stats.lines++;
    return l;
  }

  /**
   * 生成一句「有上下文」的 Boss 台词。
   *
   * 只有显式配置了 OPENAI_COMPAT 才会走网络；其余情况一律返回静态脚本，
   * 且**任何网络失败都会静默退回静态脚本**。对话生成绝不能影响游戏可玩性。
   *
   * @param {Object} req
   * @param {string} req.key        台词类别
   * @param {string} [req.bossId]
   * @param {object} [req.context]  局势信息（回合、血量、玩家刚才念的词）
   * @param {string} [req.playerSaid] 玩家刚才说了什么（可空）
   */
  async function speak(req) {
    const fallback = line(req.key, { bossId: req.bossId });
    if (state.mode !== DIALOGUE_MODE.OPENAI_COMPAT) return fallback;

    state.stats.llmCalls++;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), state.timeoutMs);
    try {
      const res = await fetch(state.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          system: buildSystemPrompt(req.bossId),
          messages: [{ role: 'user', content: buildContextPrompt(req, profile) }],
          temperature: state.temperature,
          max_tokens: 80,
          json: true
        }),
        signal: ctrl.signal
      });
      const data = await res.json().catch(() => null);
      const text = typeof data?.content === 'string' ? data.content : '';
      const parsed = extractJson(text);
      if (parsed?.cn) {
        state.stats.llmOk++;
        return { cn: String(parsed.cn).slice(0, 60), en: parsed.en ? String(parsed.en).slice(0, 120) : '', generated: true };
      }
      state.stats.llmFail++;
      log('对话生成返回了不可用的内容，已退回静态台词', { sample: text.slice(0, 120) });
      return fallback;
    } catch (e) {
      state.stats.llmFail++;
      log('对话生成失败，已退回静态台词', { error: e?.message ?? String(e) });
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    speak, line, observe, profile,
    get mode() { return state.mode; },
    set mode(m) { state.mode = m; },
    config: state,
    describe() {
      return {
        mode: state.mode,
        endpoint: state.endpoint,
        note: state.mode === DIALOGUE_MODE.SCRIPTED
          ? '本地脚本台词（离线、零密钥、完全可预测）'
          : state.mode === DIALOGUE_MODE.OPENAI_COMPAT
            ? 'OpenAI 兼容对话服务；失败会自动退回本地脚本'
            : '对话已关闭',
        pingoNote: 'pingo.ai 没有公开 API，且条款限定个人非商业使用 —— 因此本作把它作为设计参照，而不是依赖项。',
        stats: { ...state.stats }
      };
    },
    resetCooldown() { state.lastLineAt = 0; }
  };
}

function buildSystemPrompt(bossId) {
  return [
    '你在一个帮助外国人学中文的语音格斗游戏里扮演 Boss。',
    '你的台词会同时显示中文原文和英文翻译，所以必须极短、极口语、且用常见字。',
    '硬性要求：',
    '1. 中文台词不超过 20 个字，用最常用的字，不要成语，不要书面语。',
    '2. 你只能嘲讽「游戏局势」（玩家躲弹幕、打你的血量、你的节奏被打乱），',
    '   绝对不可以评价玩家的发音好坏、口音、或语言水平 —— 那会让人放弃学习。',
    '3. 输出 JSON：{"cn":"中文台词","en":"English translation"}，不要输出任何其他内容。',
    `当前 Boss：${bossId ?? '未知'}`
  ].join('\n');
}

function buildContextPrompt(req, profile) {
  const c = req.context ?? {};
  return JSON.stringify({
    台词类别: req.key,
    回合: c.cycle ?? null,
    我的血量百分比: c.hpPct ?? null,
    玩家血量: c.playerHp ?? null,
    玩家刚才念的词: c.wordCn ?? null,
    玩家这次的判定档位: c.tier ?? null,
    学习者弱项统计: profile.weakFocus
  });
}

/** 从可能带 markdown 围栏的文本里抠出 JSON */
function extractJson(text) {
  if (!text) return null;
  const t = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch { /* 继续尝试 */ }
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch { return null; } }
  return null;
}
