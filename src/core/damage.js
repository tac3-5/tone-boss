/**
 * 伤害与评分档位 —— 全部参数集中在这里，调手感只改这个文件。
 *
 * 「不惩罚识别失败」在数值层的三条硬规则：
 *   R1  只要检测到人声，伤害 >= MIN_DAMAGE。绝不出现 0 伤害回合。
 *   R2  评分下限 SCORE_FLOOR。不给个位数分数，避免学习者自我否定。
 *   R3  暴击只奖励「做对了什么」，不因「没做对」而惩罚。
 *       —— 也就是说，档位曲线是单调上凸的，不会出现负向反馈。
 */

/** 判定等级 -> 伤害档位。nomatch 也照样有进度。 */
export const DAMAGE_LADDER = {
  exact:     { label: 'S', name: '完美',   mult: 1.60, min: 0 },
  text_tone: { label: 'A', name: '很好',   mult: 1.15, min: 0 },
  phonetic:  { label: 'B', name: '不错',   mult: 0.85, min: 0 },
  partial:   { label: 'C', name: '擦到',   mult: 0.55, min: 0 },
  nomatch:   { label: 'D', name: '没对上', mult: 0.35, min: 0 },
  no_voice:  { label: '—', name: '没听到', mult: 0.00, min: 0 }
};

export const BALANCE = {
  PLAYER_MAX_HP: 3,
  /** 弹幕阶段基础伤害（心数），最低保底 0，不会秒杀 */
  BARRAGE_HIT_COST: 1,
  /** 同一次弹幕里连续被击中的惩罚递减，避免手残玩家崩盘 */
  BARRAGE_REPEAT_DISCOUNT: 0.5,

  /** 词汇攻击基础伤害 */
  WORD_BASE_DAMAGE: 6,
  /**
   * 一次尝试「算不算干脆的命中」的伤害门槛。
   * 这是整个流程的分水岭：
   *   damage >= SLOT_THRESHOLD  -> 收招，攻击位推进
   *   damage <  SLOT_THRESHOLD  -> 仍然造成伤害，但攻击位保持打开，给重念窗口
   * 用伤害而不是 tier 来判定，是因为伤害已经把档位、声学证据、连击、
   * 终结技加成全部融合成一个数了。用 tier 判会漏掉 C 档这种「擦到了」的情况。
   */
  SLOT_THRESHOLD: 6,
  /** 保底伤害：只要开口就有 */
  MIN_DAMAGE: 2,
  /** 分数下限（百分制展示用） */
  SCORE_FLOOR: 25,
  /** 分数上限 */
  SCORE_CEIL: 100,

  /** 僵直窗口 */
  STAGGER_WINDOW_MS: 7000,
  STAGGER_HITS_TO_BREAK: 3,
  /** 僵直期连击每层的额外倍率 */
  STAGGER_COMBO_STEP: 0.25,
  STAGGER_COMBO_MAX: 2.0,
  /** 僵直期超时也不清空进度，只把倍率重置 */
  STAGGER_TIMEOUT_KEEPS_PROGRESS: true,

  /** 每轮 Boss 循环 */
  BARRAGE_WAVES_PER_CYCLE: 3,
  CYCLES_PER_ROUND: 3,
  ROUNDS: 3,

  /** 终结技：三次僵直里的最后一次触发 */
  FINISHER_STAGGER_INDEX: 3,
  FINISHER_BONUS_MULT: 2.2,

  /** 宽恕闸门 */
  MERCY_STREAK: 2,
  /** 每个词汇允许的尝试次数（用完后无条件放行） */
  MAX_ATTEMPTS_PER_WORD: 4,
  /** 战斗中 Boss 的台词冷却，避免刷屏 */
  BOSS_LINE_COOLDOWN_MS: 4000
};

/**
 * 分数曲线：把 0..1 的原始分压到 [SCORE_FLOOR, SCORE_CEIL]。
 * 之所以要压，是因为 raw=0 时显示 0 分对学习者的打击远大于信息量。
 * @param {number} raw 0..1
 * @param {{floor?:number, ceil?:number}} [opt]
 */
export function shapeScore(raw, opt = {}) {
  const floor = opt.floor ?? BALANCE.SCORE_FLOOR;
  const ceil = opt.ceil ?? BALANCE.SCORE_CEIL;
  const r = Math.max(0, Math.min(1, Number(raw) || 0));
  // 轻微上凸：低分区抬得更明显，与「鼓励开口」的目标一致
  const curved = Math.pow(r, 1.18);
  return Math.round(floor + (ceil - floor) * curved);
}

/**
 * 计算一次攻击的伤害。
 * @param {Object} input
 * @param {import('./match.js').MatchEvidence} input.evidence
 * @param {number} [input.toneAccuracy]  0..1，来自本地 DTW 或 SOE；null 表示没测到
 * @param {number} [input.soeScore]      0..1，腾讯云 SOE 的 PronAccuracy（可选）
 * @param {number} [input.combo]         僵直期连击层数，从 0 开始
 * @param {boolean} [input.isFinisher]   是否终结技
 * @param {boolean} [input.mercyPass]    是否走了宽恕闸门
 * @returns {{damage:number, tier:string, label:string, crit:boolean, score:number,
 *            multiplier:number, reasons:string[], tierName:string}}
 */
export function computeDamage(input) {
  const {
    evidence,
    toneAccuracy = null,
    soeScore = null,
    combo = 0,
    isFinisher = false,
    mercyPass = false
  } = input;

  const tier = evidence?.tier ?? 'no_voice';
  const rung = DAMAGE_LADDER[tier] ?? DAMAGE_LADDER.no_voice;
  const reasons = [];

  // —— 证据融合 ——
  // 只要存在声学证据（DTW 或 SOE），就用它来平移档位，而不是另起一套评分。
  // 这样「本地评测」和「云端评测」是同一个坐标系里的两个观察者。
  const acoustic = [];
  if (typeof toneAccuracy === 'number' && isFinite(toneAccuracy)) acoustic.push({ src: 'dtw', v: toneAccuracy, w: 0.55 });
  if (typeof soeScore === 'number' && isFinite(soeScore)) acoustic.push({ src: 'soe', v: soeScore, w: 0.45 });
  let acousticScore = null;
  if (acoustic.length) {
    const wsum = acoustic.reduce((s, a) => s + a.w, 0);
    acousticScore = acoustic.reduce((s, a) => s + a.v * a.w, 0) / wsum;
    reasons.push(`acoustic:${acoustic.map((a) => a.src).join('+')}`);
  }

  // 文本证据与声学证据融合。文本占主导，因为「念对了字」是主要学习目标；
  // 声学只负责在同档位内上下浮动，不会把 S 档拉成 C 档。
  const textScore = Math.max(0, Math.min(1, evidence?.score ?? 0));
  let blended = acousticScore === null
    ? textScore
    : 0.72 * textScore + 0.28 * acousticScore;

  if (mercyPass) {
    // 宽恕放行：按 C 档结算，保证有推进但不会盖过真正念对的奖励
    blended = Math.max(blended, DAMAGE_LADDER.partial.mult);
    reasons.push('mercy');
  }

  const base = BALANCE.WORD_BASE_DAMAGE;
  let multiplier = rung.mult;

  // 档位下限优先于融合分数：B 档不可能因为声学分低而掉到 C 档的伤害以下
  multiplier = Math.max(multiplier, blended * 1.35);

  // 僵直连击
  if (combo > 0) {
    const comboMult = Math.min(1 + combo * BALANCE.STAGGER_COMBO_STEP, BALANCE.STAGGER_COMBO_MAX);
    multiplier *= comboMult;
    reasons.push(`combo:${combo}`);
  }
  // 终结技
  if (isFinisher) {
    multiplier *= BALANCE.FINISHER_BONUS_MULT;
    reasons.push('finisher');
  }

  let damage = Math.round(base * multiplier);
  // R1：开口就有伤害
  if (tier !== 'no_voice' || evidence?.voiceDetected) {
    damage = Math.max(BALANCE.MIN_DAMAGE, damage);
  } else {
    damage = 0; // 真的没采到声音，这一击空过 —— 但上层会立刻给重试，不算惩罚
  }

  const score = shapeScore(blended);
  const crit = tier === 'exact' && (acousticScore === null || acousticScore >= 0.6);

  return {
    damage,
    tier,
    tierName: rung.name,
    label: rung.label,
    crit,
    score,
    multiplier: Number(multiplier.toFixed(3)),
    reasons
  };
}

/**
 * 弹幕命中扣血。同一波内重复命中递减，且永远不会把玩家从满血直接打空。
 * @param {Object} input
 * @param {number} input.hp
 * @param {number} [input.hitsThisWave]
 * @param {number} [input.waveIndex]
 * @param {boolean} [input.invulnerable]
 */
export function applyBarrageHit({ hp, hitsThisWave = 0, waveIndex = 0, invulnerable = false }) {
  if (invulnerable) return { hp, cost: 0, invulnerable: true };
  const base = BALANCE.BARRAGE_HIT_COST;
  const discount = Math.pow(BALANCE.BARRAGE_REPEAT_DISCOUNT, hitsThisWave);
  // 第一轮弹幕更温柔，随轮次缓慢加压
  const cyclePressure = 1 + Math.min(0.2 * waveIndex, 0.5);
  // 伤害必须是整数「心」，且至少 1 心 —— 小数心会让血条出现 3.2 这种数字，
  // 既难看也让人误以为系统在算细账。上限 2 心，保证单次不致命。
  const raw = base * discount * cyclePressure;
  const cost = Math.max(1, Math.min(2, Math.round(raw)));
  const next = Math.max(0, hp - cost);
  return { hp: next, cost, lethal: next === 0, invulnerable: false };
}

/**
 * 把证据翻译成给学习者看的一句话。文案原则：
 *   永远先说「你做到了什么」，再说「下一次可以调整什么」。
 * @param {import('./match.js').MatchEvidence} ev
 * @param {{toneAccuracy?:number|null}} [extra]
 * @returns {{headline:string, detail:string, tone:string}} tone: 'great'|'ok'|'retry'
 */
export function explain(ev, extra = {}) {
  const toneAccuracy = extra.toneAccuracy ?? null;
  const said = ev.said || '（没识别到内容）';
  switch (ev.tier) {
    case 'exact':
      return {
        tone: 'great',
        headline: '完全正确，暴击！',
        detail: `字和声调都对上了。识别听到的是「${said}」。`
      };
    case 'text_tone':
      return {
        tone: 'great',
        headline: '字都念对了，声调再稳一点就是暴击。',
        detail: describeTags(ev, toneAccuracy)
      };
    case 'phonetic':
      return {
        tone: 'ok',
        headline: '意思通了，发音点再收一收。',
        detail: describeTags(ev, toneAccuracy)
      };
    case 'partial':
      return {
        tone: 'ok',
        headline: '擦到了。我们把每个字拆开看。',
        detail: `识别听到的是「${said}」。${describeTags(ev, toneAccuracy)}`
      };
    case 'nomatch': {
      const ack = ev.voiceDetected
        ? '听到了你的声音，但识别器没对上目标词 —— 这不算你念错。'
        : '这一轮没有采到声音，不是判你错。';
      return {
        tone: 'retry',
        headline: '再来一次。',
        detail: `${ack}${ev.said ? `（识别结果：${said}）` : ''}`
      };
    }
    default:
      return {
        tone: 'retry',
        headline: '没听清，这一击不算数。',
        detail: '靠近麦克风、正常音量再说一次就好。系统不会因此扣你的分。'
      };
  }
}

function describeTags(ev, toneAccuracy) {
  const map = {
    retroflex: '翘舌音：zh / ch / sh 要把舌尖抬起来，别读成 z / c / s。',
    jqx: 'j / q / x 是舌面音，位置在硬腭，不要在牙齿后面。',
    n_l: 'n 和 l 要分开：n 走鼻子，l 走舌头两边。',
    r_l: 'r 要卷舌，别读成 l。',
    f_h: 'f 是唇齿音（上牙碰下唇），h 从喉咙出来。',
    nasal: '前后鼻音：-n 舌尖抵上齿龈收尾，-ng 舌根抬起收尾。',
    umlaut: 'ü 要先摆好「i」的口型再圆唇，别读成 u。',
    initial: '声母的口型可以再慢一点、夸张一点。',
    final: '韵母要念满，别把尾音吞掉。',
    missing: '有几个字漏掉了，慢一点分清楚再连起来。',
    extra: '识别器多补了字（环境噪音常见），不影响你自己念的对错。'
  };
  const parts = ev.tags.map((t) => map[t]).filter(Boolean);
  if (toneAccuracy !== null && typeof toneAccuracy === 'number') {
    if (toneAccuracy < 0.55) parts.unshift('声调轮廓和标准曲线差得比较远，看屏幕上的金色虚线。');
    else if (toneAccuracy < 0.8) parts.push('声调基本对，起伏可以再夸张一点。');
    else parts.push('声调轮廓贴得很好。');
  }
  return parts.join(' ') || '继续保持，节奏可以再稳一点。';
}

export { explain as explainEvidence };
