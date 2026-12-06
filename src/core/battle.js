/**
 * 回合制战斗状态机 —— 纯函数 reducer，零 DOM、零计时器、零随机。
 *
 * 时间由外部注入（tick 传 now），因此整局流程可以在 Node 里用假时钟跑完回归测试。
 * UI 只做两件事：把 action 派进来；按 state 渲染。所有计数都在 reducer 内部完成，
 * 不允许 UI 替 reducer 记账（否则两边一定会漂移）。
 *
 * 一局的节奏（对应原始需求）：
 *   Boss 3 轮弹幕 → 玩家攻击 → 每轮攻击占一个「攻击位」，
 *   3 个攻击位结算完 → Boss 僵直 → 第 3 次僵直触发终结技（长难句）
 *
 * 「不惩罚识别失败」在流程层的落点：
 *   - 没采到人声  = 不消耗攻击位、不计尝试次数，直接让玩家重来（no_voice）
 *   - 识别没对上  = 仍然消耗一次尝试，但尝试用尽后**无条件放行**该攻击位（mercy）
 *   - 玩家血量为 0 = 软失败，回满半血原地重来，不结束游戏、不清战果
 */

import { BALANCE, computeDamage, applyBarrageHit } from './damage.js';
import { shouldMercyPass, hintLevelForAttempt, MATCH_TIER } from './match.js';

export const PHASE = {
  INTRO: 'intro',
  BARRAGE: 'barrage',
  PLAYER_TURN: 'player-turn',
  LISTENING: 'listening',
  RESULT: 'result',
  /** 打出了伤害但结果不理想：显示识别结果，允许在窗口内重念一次（重念不消耗攻击位） */
  RETRY: 'retry',
  STAGGER: 'stagger',
  FINISHER_PROMPT: 'finisher-prompt',
  FINISHER_LISTEN: 'finisher-listen',
  FINISHER_RESULT: 'finisher-result',
  VICTORY: 'victory',
  SOFT_FAIL: 'soft-fail'
};

/** 会把控制权交给玩家的阶段，UI 据此决定按钮状态 */
export const INPUT_PHASES = new Set([
  PHASE.BARRAGE, PHASE.PLAYER_TURN, PHASE.STAGGER, PHASE.FINISHER_LISTEN, PHASE.RETRY
]);

/** 判定结果里代表「玩家没开口」的集合 */
const SILENT_TIERS = new Set([MATCH_TIER.N]);

export function createBattle(opt = {}) {
  return {
    bossId: opt.bossId ?? 'tone-lord',
    bossMaxHp: opt.bossMaxHp ?? 100,
    phase: PHASE.INTRO,
    round: 1,
    cycle: 1,
    wave: 1,
    /** 本循环内已结算的攻击位数量 0..3 */
    attackSlot: 0,
    /** 已触发僵直次数 0..3 */
    staggerCount: 0,
    hp: opt.bossMaxHp ?? 100,
    playerHp: opt.playerHp ?? BALANCE.PLAYER_MAX_HP,
    hitsThisWave: 0,
    combo: 0,
    attempt: 0,
    hintsShown: 0,
    /** 本回合判定历史（用于宽恕闸门） */
    history: [],
    /** 本次僵直内已打出的有效命中数 */
    staggerHits: 0,
    /**
     * 待结算的攻击位伤害。
     * 关键规则：**同一个攻击位只有最好的一次尝试计入伤害**。
     * 玩家可以在窗口内重念，取最好成绩；已经打出的伤害不会因为重念而退回，
     * 所以重念永远不是惩罚，最多是「没有变得更好」。
     */
    slotBest: { damage: 0, tier: null, evidence: null },
    lastJudgement: null,
    finisher: false,
    startedAt: 0,
    phaseSince: 0,
    deadline: 0,
    events: [],
    stats: { attempts: 0, hits: 0, misses: 0, mercyPasses: 0, noVoice: 0, damage: 0 }
  };
}

/**
 * 生成新状态并清空事件缓冲。
 * 用 JSON 字符串作为事件载体，是为了让 reducer 保持零依赖、可序列化。
 */
function step(s, patch = {}) {
  return { ...s, ...patch, events: [] };
}

function enter(s, phase, now) {
  const out = step(s, { phase, phaseSince: now });
  const timed = phase === PHASE.STAGGER || phase === PHASE.FINISHER_LISTEN;
  out.deadline = timed ? now + BALANCE.STAGGER_WINDOW_MS : 0;
  return out;
}

function emit(s, ...events) {
  s.events = [...s.events, ...events];
  return s;
}

/**
 * 攻击位结算后，判断是否该进入僵直。
 * @param {ReturnType<typeof createBattle>} s
 * @param {number} now
 */
function afterSlotResolved(s, now) {
  if (s.attackSlot < BALANCE.CYCLES_PER_ROUND) return enter(s, PHASE.BARRAGE, now);
  const staggerCount = s.staggerCount + 1;
  const isFinisher = staggerCount >= BALANCE.FINISHER_STAGGER_INDEX;
  const out = step(s, {
    staggerCount,
    attackSlot: 0,
    combo: 0,
    staggerHits: 0,
    attempt: 0,
    history: [],
    finisher: isFinisher
  });
  emit(out, 'stagger', `stagger-count:${staggerCount}`);
  return enter(out, isFinisher ? PHASE.FINISHER_PROMPT : PHASE.STAGGER, now);
}

/**
 * 处理一次判定结果（核心分支）。
 *
 * 结算规则（这三条是「不惩罚」原则在流程层的完整表达）：
 *   1. 没开口        -> 什么都不消耗，原地重来。
 *   2. 开口了但没对上 -> 仍然造成保底伤害，攻击位**不关闭**，进入重念窗口。
 *   3. 对上 / 宽恕放行 -> 关闭攻击位，推进流程。
 *
 * 攻击位的伤害取「本回合最好的一次尝试」（slotBest），所以重念只会更好，
 * 不会更差 —— 重念在数值上是免费的。
 *
 * @param {ReturnType<typeof createBattle>} s
 * @param {number} now
 * @param {{evidence:object, toneAccuracy?:number|null, soeScore?:number|null, soeSource?:string|null, audioUrl?:string|null}} j
 */
function judge(s, now, j) {
  const evidence = j.evidence;
  const inStagger = s.phase === PHASE.STAGGER;
  const inFinisher = s.phase === PHASE.FINISHER_LISTEN;

  const history = [...s.history, evidence];
  const attemptsForSlot = s.attempt + 1;

  // ── A. 完全没开口：不消耗任何资源，直接退回
  const silent = SILENT_TIERS.has(evidence.tier) && !evidence.voiceDetected;
  if (silent) {
    const out = step(s, {
      hintsShown: Math.max(s.hintsShown, hintLevelForAttempt(attemptsForSlot)),
      stats: { ...s.stats, noVoice: s.stats.noVoice + 1 }
    });
    emit(out, 'no-voice');
    return enter(out, inFinisher ? PHASE.FINISHER_LISTEN : inStagger ? PHASE.STAGGER : PHASE.PLAYER_TURN, now);
  }

  // ── B. 开口了，计算伤害
  const dmg = computeDamage({
    evidence,
    toneAccuracy: j.toneAccuracy ?? null,
    soeScore: j.soeScore ?? null,
    combo: inStagger ? s.combo : 0,
    isFinisher: inFinisher || s.finisher,
    mercyPass: false
  });

  // 同一攻击位只取最好的一次尝试
  const keepBest = dmg.damage > s.slotBest.damage;
  const best = keepBest
    ? { damage: dmg.damage, tier: dmg.tier, evidence }
    : s.slotBest;
  // 伤害只补差额：Boss 血量不会因为重念而回升
  const hpDelta = best.damage - s.slotBest.damage;
  const hp = Math.max(0, s.hp - Math.max(0, hpDelta));

  // 是否达到「结算这个攻击位」的强度。用伤害量而不是 tier 判定，
  // 因为伤害已经融合了档位 / 声学证据 / 连击 / 终结技加成。
  const clean = dmg.damage >= BALANCE.SLOT_THRESHOLD;
  const exhausted = attemptsForSlot >= BALANCE.MAX_ATTEMPTS_PER_WORD;
  const mercy = shouldMercyPass(history, BALANCE.MERCY_STREAK);
  const forcedPass = !clean && (exhausted || mercy);

  const out = step(s, {
    hp,
    history,
    attempt: s.attempt + 1,
    slotBest: best,
    combo: evidence.tier !== MATCH_TIER.N ? s.combo + 1 : s.combo,
    staggerHits: inStagger ? s.staggerHits + 1 : s.staggerHits,
    hintsShown: Math.max(s.hintsShown, hintLevelForAttempt(attemptsForSlot)),
    lastJudgement: {
      ...dmg,
      evidence,
      toneAccuracy: j.toneAccuracy ?? null,
      soeSource: j.soeSource ?? null,
      forcedPass,
      /** 本次尝试实际加进血量的部分（重念没变好时是 0） */
      applied: Math.max(0, hpDelta),
      bestDamage: best.damage
    },
    stats: {
      ...s.stats,
      attempts: s.stats.attempts + 1,
      hits: s.stats.hits + (clean ? 1 : 0),
      misses: s.stats.misses + (clean ? 0 : 1),
      mercyPasses: s.stats.mercyPasses + (forcedPass ? 1 : 0),
      damage: s.stats.damage + Math.max(0, hpDelta)
    }
  });
  emit(out, 'judged', `damage:${Math.max(0, hpDelta)}`, `tier:${dmg.tier}`);

  // ── C. Boss 倒下
  if (hp <= 0) {
    emit(out, 'boss-down');
    return enter(out, PHASE.VICTORY, now);
  }

  // ── D. 终结技：无论成败都收束（长句允许失败，但一定给出战果）
  if (inFinisher) {
    const out2 = step(out, { finisher: false, slotBest: { damage: 0, tier: null, evidence: null } });
    emit(out2, 'finisher-resolved');
    return enter(out2, PHASE.FINISHER_RESULT, now);
  }

  // ── E. 僵直期
  if (inStagger) {
    const done = out.staggerHits >= BALANCE.STAGGER_HITS_TO_BREAK || forcedPass;
    if (done) {
      return afterSlotResolved(step(out, { combo: 0, staggerHits: 0, slotBest: { damage: 0, tier: null, evidence: null } }), now);
    }
    return enter(out, PHASE.STAGGER, now);
  }

  // ── F. 普通玩家回合
  if (clean) {
    // 干脆的命中：收招，推进攻击位
    const out2 = step(out, {
      attackSlot: s.attackSlot + 1,
      attempt: 0,
      history: [],
      slotBest: { damage: 0, tier: null, evidence: null }
    });
    emit(out2, `slot:${out2.attackSlot}`);
    return enter(out2, PHASE.RESULT, now);
  }
  if (forcedPass) {
    // 试到极限了：无条件放行，进展归玩家
    emit(out, 'mercy-pass');
    const out2 = step(out, {
      attackSlot: s.attackSlot + 1,
      attempt: 0,
      history: [],
      slotBest: { damage: 0, tier: null, evidence: null }
    });
    return enter(out2, PHASE.RESULT, now);
  }
  // 打出了伤害但结果不理想：给重念窗口，攻击位保持打开
  const out2 = step(out, {});
  out2.deadline = now + BALANCE.STAGGER_WINDOW_MS;
  return enter(out2, PHASE.RETRY, now);
}

/**
 * @param {ReturnType<typeof createBattle>} state
 * @param {{type:string, now?:number, [k:string]:any}} action
 */
export function reduce(state, action) {
  const now = action.now ?? state.phaseSince;
  switch (action.type) {
    case 'start':
      return enter(step(state, { startedAt: now }), PHASE.BARRAGE, now);

    case 'intro-done':
      return enter(state, PHASE.BARRAGE, now);

    case 'barrage-hit': {
      if (state.phase !== PHASE.BARRAGE) return state;
      const { hp, cost, lethal } = applyBarrageHit({
        hp: state.playerHp,
        hitsThisWave: state.hitsThisWave,
        waveIndex: (state.round - 1) * BALANCE.CYCLES_PER_ROUND + state.cycle - 1
      });
      const out = step(state, { playerHp: hp, hitsThisWave: state.hitsThisWave + 1 });
      emit(out, `barrage-hit:${cost.toFixed(2)}`);
      if (lethal) {
        const soft = step(out, { playerHp: Math.ceil(BALANCE.PLAYER_MAX_HP / 2), hitsThisWave: 0 });
        emit(soft, 'soft-fail');
        return enter(soft, PHASE.SOFT_FAIL, now);
      }
      return out;
    }

    case 'wave-clear': {
      if (state.phase !== PHASE.BARRAGE) return state;
      if (state.wave < BALANCE.BARRAGE_WAVES_PER_CYCLE) {
        return enter(step(state, { wave: state.wave + 1, hitsThisWave: 0 }), PHASE.BARRAGE, now);
      }
      return enter(step(state, { hitsThisWave: 0 }), PHASE.PLAYER_TURN, now);
    }

    case 'soft-retry':
      // 重来要满血：soft-fail 时把血量压到一半，重来却不补满的话，
      // 玩家每次复活都只剩 2 颗心 —— 越打越亏，这是 bug 不是设计。
      return enter(step(state, { combo: 0, attempt: 0, history: [], playerHp: BALANCE.PLAYER_MAX_HP }), PHASE.BARRAGE, now);

    case 'press-mic': {
      const ok = state.phase === PHASE.PLAYER_TURN
        || state.phase === PHASE.STAGGER
        || state.phase === PHASE.FINISHER_LISTEN
        || state.phase === PHASE.RETRY;
      if (!ok) return state;
      return enter(state, PHASE.LISTENING, now);
    }

    case 'cancel-mic': {
      if (state.phase !== PHASE.LISTENING) return state;
      // 取消录音同样不算失败：回到原来的阶段，不消耗任何东西
      const back = state.finisher ? PHASE.FINISHER_LISTEN
        : state.staggerCount > 0 && state.staggerHits > 0 && state.attackSlot < BALANCE.CYCLES_PER_ROUND
          ? PHASE.STAGGER
          : state.slotBest.damage > 0 ? PHASE.RETRY : PHASE.PLAYER_TURN;
      return enter(state, back, now);
    }

    /** 重念窗口里点「就这样」：用当前最好成绩收招 */
    case 'accept-slot': {
      if (state.phase !== PHASE.RETRY) return state;
      const out = step(state, {
        attackSlot: state.attackSlot + 1,
        attempt: 0,
        history: [],
        slotBest: { damage: 0, tier: null, evidence: null }
      });
      emit(out, 'accept-best', `slot:${out.attackSlot}`);
      return enter(out, PHASE.RESULT, now);
    }

    /** 重念窗口里点「再念一次」：不消耗任何东西，回到录音待命 */
    case 'retry-slot': {
      if (state.phase !== PHASE.RETRY) return state;
      return enter(step(state, {}), PHASE.PLAYER_TURN, now);
    }

    case 'set-word':
      return step(state, { currentWordId: action.wordId, attempt: 0, history: [] });

    case 'evaluated':
      return judge(state, now, action.judgement);

    /** RESULT 阶段 Player 点「继续」 */
    case 'result-done': {
      if (state.phase !== PHASE.RESULT) return state;
      if (state.attackSlot >= BALANCE.CYCLES_PER_ROUND) return afterSlotResolved(state, now);
      return enter(step(state, { wave: 1, cycle: state.cycle + 1 }), PHASE.BARRAGE, now);
    }

    case 'finisher-started':
      return enter(step(state, { finisher: true }), PHASE.FINISHER_LISTEN, now);

    case 'finisher-done': {
      if (state.hp <= 0) return enter(state, PHASE.VICTORY, now);
      if (state.staggerCount >= BALANCE.ROUNDS) return enter(state, PHASE.VICTORY, now);
      return enter(step(state, { finisher: false, wave: 1, cycle: state.cycle + 1 }), PHASE.BARRAGE, now);
    }

    case 'tick': {
      if (!state.deadline || now <= state.deadline) return state;
      if (state.phase === PHASE.STAGGER) {
        // 僵直超时：战果保留，进入下一个攻击位（不判失败）
        const out = step(state, { combo: 0, staggerHits: 0, slotBest: { damage: 0, tier: null, evidence: null } });
        emit(out, 'stagger-timeout');
        return afterSlotResolved(out, now);
      }
      if (state.phase === PHASE.FINISHER_LISTEN) {
        // 终结技超时：给一个「收尾」结果，仍然结算战果
        const out = step(state, { finisher: false });
        emit(out, 'finisher-timeout');
        return enter(out, PHASE.FINISHER_RESULT, now);
      }
      if (state.phase === PHASE.RETRY) {
        // 重念窗口超时 = 等同于「就这样」：放行，绝不惩罚犹豫
        const out = step(state, {
          attackSlot: state.attackSlot + 1,
          attempt: 0,
          history: [],
          slotBest: { damage: 0, tier: null, evidence: null }
        });
        emit(out, 'retry-timeout', `slot:${out.attackSlot}`);
        return enter(out, PHASE.RESULT, now);
      }
      return state;
    }

    default:
      return state;
  }
}

/** 把事件缓冲解析出来（UI 消费一次后 reduce 会自动清空） */
export function drainEvents(state) {
  return state.events.map((raw) => {
    const [type, arg] = String(raw).split(':');
    return { type, arg: arg === undefined ? undefined : Number.isNaN(Number(arg)) ? arg : Number(arg) };
  });
}

/**
 * 假时钟整局自动对战 —— 用于回归测试与数值平衡验证。
 * @param {Object} input
 * @param {(ctx:{state:object, now:number}) => {tier:string, score:number, voiceDetected:boolean, toneAccuracy?:number|null, said?:string}} input.judge
 * @param {(ctx:{state:object}) => boolean} [input.dodge]  返回 true 表示躲开了弹幕
 * @param {number} [input.stepMs]
 * @param {number} [input.maxSteps]
 */
export function simulateBattle(input) {
  const { judge, dodge = () => true, stepMs = 250, maxSteps = 50000 } = input;
  let s = createBattle();
  let now = 0;
  s = reduce(s, { type: 'start', now });
  const trace = [];
  let guard = 0;
  while (s.phase !== PHASE.VICTORY && guard++ < maxSteps) {
    now += stepMs;
    s = reduce(s, { type: 'tick', now });
    switch (s.phase) {
      case PHASE.INTRO:
        s = reduce(s, { type: 'intro-done', now });
        break;
      case PHASE.BARRAGE:
        if (!dodge({ state: s })) s = reduce(s, { type: 'barrage-hit', now });
        else s = reduce(s, { type: 'wave-clear', now });
        break;
      case PHASE.SOFT_FAIL:
        s = reduce(s, { type: 'soft-retry', now });
        break;
      case PHASE.PLAYER_TURN:
      case PHASE.STAGGER:
      case PHASE.FINISHER_LISTEN: {
        const j = judge({ state: s, now });
        const before = s.hp;
        s = reduce(s, { type: 'evaluated', now, judgement: { evidence: j } });
        trace.push({
          phase: s.phase, tier: j.tier, damage: before - s.hp,
          attackSlot: s.attackSlot, staggerCount: s.staggerCount
        });
        break;
      }
      case PHASE.RETRY:
        // 重念窗口：模拟玩家决定再念一次（真实 UI 里这是玩家点的按钮）
        s = reduce(s, { type: 'retry-slot', now });
        break;
      case PHASE.RESULT:
        s = reduce(s, { type: 'result-done', now });
        break;
      case PHASE.FINISHER_PROMPT:
        s = reduce(s, { type: 'finisher-started', now });
        break;
      case PHASE.FINISHER_RESULT:
        s = reduce(s, { type: 'finisher-done', now });
        break;
      default:
        break;
    }
  }
  return { state: s, steps: guard, trace, stalled: guard >= maxSteps };
}
