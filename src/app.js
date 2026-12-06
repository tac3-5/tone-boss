/**
 * 应用主控 —— 把 core（纯逻辑）、audio、asr、score、render、dialogue 缝到一起。
 *
 * 分工纪律（这是本文件唯一需要守住的东西）：
 *   · core/battle.js 是唯一的流程真相来源。本文件**只派 action 和读 state**，
 *     绝不自己记账（数攻击位、判僵直、算尝试次数全部由 reducer 负责）。
 *   · 一切评分与判定都在 core / score 里完成，本文件只做展示。
 *   · 学习反馈（念得怎么样）走 core/damage.js 的 explain()；
 *     Boss 台词走 dialogue。两者物理隔离，绝不混在一处渲染。
 */

import {
  createBattle, reduce, drainEvents, PHASE
} from './core/battle.js';
import { BALANCE } from './core/damage.js';
import { match, MATCH_TIER, hintLevelForAttempt } from './core/match.js';
import { explain } from './core/damage.js';
import {
  VOCAB_BY_ID, BOSSES, BOSSES_BY_ID, FOCUS_INFO, HSK_SYSTEMS, pickNextWord, pickFinisher, FINISHER_LINES,
  CAMPAIGN, nextBossId
} from './core/levels.js?v=20261125-2130';
import { TONE_CONFUSION_HINTS, renderSyllableBreakdown, nextActionHint } from './ui/copy.js';
import { createCapture } from './audio/capture.js';
import { createAsrChain, ASR_PROVIDER, normalizeZh, buildVoskGrammar } from './asr/providers.js';
import { scoreToneTrace, fuseEvidence, finalizeRange, TONE_K, TONE_NAME } from './score/tone.js';
import { createSoe, SOE_MODE } from './score/soe.js';
import { createDialogue, DIALOGUE_MODE } from './dialogue/index.js';
import { createStage } from './render/stage.js';
import { createAudioBus } from './audio/bus.js';
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from './settings.js';
import { EN_GLOSS } from './data/word-aliases.js';
import { searchVocab } from './core/vocab-search.js';
import { mountPanels, renderDiagnostics, logLine } from './ui/panels.js';
import { mountListening } from './ui/listening-panel.js';
import { recordMistake, markReviewed, intervalFor } from './mistakes.js?v=20261128-1400';

/** 一句话允许的最长录音时间。长难句需要比单字更长。 */
const MAX_REC_WORD = 4.0;
const MAX_REC_SENTENCE = 9.0;

/**
 * 这些阶段里弹幕/计时仍在推进，玩家看不见舞台。
 * 听力练习只能在这些阶段之外打开 —— 否则练到一半心就被打空了。
 */
const LISTEN_BUSY_PHASES = [
  PHASE.BARRAGE, PHASE.PLAYER_TURN, PHASE.STAGGER,
  PHASE.FINISHER_PROMPT, PHASE.FINISHER_LISTEN,
];

/** 阶段名合法集合 —— debugJumpTo 用它挡住拼错的阶段名（曾经因为 'player_turn' 写成下划线，静默跳进了一个不存在的阶段） */
const PHASE_SET = new Set(Object.values(PHASE));

/** 随包附带的模型路径（相对 index.html）。与 tools/build.mjs 的复制目标一致。 */
const DEFAULT_VOSK_MODEL_URL = 'vendor/models/vosk-model-small-cn-0.3.tar.gz';

export function createApp(root) {
  const diagnostics = [];
  const log = (msg, data) => {
    const entry = { t: new Date().toISOString(), msg, data };
    diagnostics.push(entry);
    if (diagnostics.length > 400) diagnostics.shift();
    try { logLine(dom, entry); } catch { /* 日志失败绝不能影响游戏 */ }
  };
  const warn = (msg, data) => { log(`⚠ ${msg}`, data); };

  // 注意顺序：collectDom 需要 log，所以先有 log 再有 dom。
  // （这里曾经反过，导致"缺一个次要 DOM 节点就整页白屏"。）
  const dom = collectDom(root, log);
  const settings = loadSettings();

  /* ── 子系统 ─────────────────────────────────────── */

  const capture = createCapture({
    log,
    onFrame: (f) => {
      stage.setMic(f.rms * 8, f.f0);
      // 采集用的是 analyser 的滑窗（每次 2048 样本、相邻帧大量重叠），
      // 只能取窗口尾部「这一帧新增的那一小段」；增量长度按真实帧间隔算，
      // 固定 60fps 在后台/无头环境会把音频压短，音高被拉高，识别成别的字。
      const chunks = capture.state.pcm;
      const last = chunks[chunks.length - 1];
      let fresh = null;
      if (last && last.length) {
        const nowMs = performance.now();
        const dt = feedLastAt ? (nowMs - feedLastAt) / 1000 : 1 / 60;
        feedLastAt = nowMs;
        const n = Math.max(32, Math.min(last.length, Math.round(capture.state.sampleRate * dt)));
        fresh = last.subarray(last.length - n);
      }
      if (fresh) {
        // 常开模式：VAD 是在「已经听见声音」之后才触发分段的，
        // 如果只从触发点往前后录，会把字头（x / zh / sh 这种短辅音）切掉 ——
        // 「下」就是这样被听成「呀」的。所以一直留一段前置缓冲，分段开始时先补喂。
        preRoll.push(fresh);
        preRollSamples += fresh.length;
        const cap = capture.state.sampleRate * 1.2;
        while (preRollSamples > cap && preRoll.length > 1) {
          preRollSamples -= preRoll.shift().length;
        }
      }
      if (listening.active) {
        listening.lastVoicedAt = f.f0 > 0 ? performance.now() : listening.lastVoicedAt;
        if (f.f0 > 0) listening.voicedFrames++;
        if (fresh) {
          try { asr.feed(fresh, capture.state.sampleRate); } catch { /* 识别层自己记错误 */ }
        }
      }
      // 常开麦克风：弹幕阶段一直听着，出声就录一段，静音 700ms 收尾。
      // 注意静音检测不能放在 !busy 里面：开始录制时 busy 就是 true，
      // 若整块都被 busy 挡住，就永远不会走到收尾，麦克风会一直录下去。
      if (alwaysOn && battle.phase === PHASE.BARRAGE) {
        const now = performance.now();
        if (f.rms > 0.02) {
          alwaysLastVoice = now;
          if (!alwaysSpeaking && !listening.active && !busy) {
            alwaysSpeaking = true;
            startAlwaysSegment();
          }
        } else if (alwaysSpeaking && now - alwaysLastVoice > 700) {
          alwaysSpeaking = false;
          finishAlwaysSegment();
        }
      }
    }
  });

  const asr = createAsrChain({
    modelUrl: settings.voskModelUrl || null,
    localUrl: settings.asrLocalUrl || null,
    log
  });
  // 设置面板的事件在这里就绑好（不等 start）——开始页的「设置」浮层要用
  bindSettings();
  writeSettingsForm();
  const soe = createSoe({
    mode: settings.soeMode ?? SOE_MODE.MOCK,
    endpoint: settings.soeEndpoint ?? '/soe',
    scoreCoeff: settings.soeScoreCoeff ?? 1.0,
    log
  });
  const dialogue = createDialogue({
    mode: settings.dialogueMode ?? DIALOGUE_MODE.SCRIPTED,
    endpoint: settings.dialogueEndpoint ?? '/chat',
    log
  });
  const stage = createStage(dom.stage, { log });
  const bus = createAudioBus({ log });

  /* ── 本地语音合成：把「标准普通话」钉死，不依赖系统语音包 ──────── */

  /**
   * 浏览器自带的 speechSynthesis 用哪个音色，取决于系统装了哪些语音包。
   * 只装了离线包（Huihui 之类）的机器上，「把 bǎ」会被读得很像四声。
   * tools/tts-server.py 把合成挪到本地进程，固定用微软神经语音，
   * 探到了就走它，探不到才退回浏览器语音。
   */
  let ttsBase = settings.ttsLocalUrl || '';
  let ttsVoice = settings.ttsVoice || 'zh-CN-XiaoxiaoNeural';
  let ttsAudio = null;
  let ttsProbed = false;
  let ttsFailedAt = 0;

  async function probeLocalTts() {
    if (ttsProbed) return;
    ttsProbed = true;
    const bases = ttsBase ? [ttsBase] : ['http://127.0.0.1:8789'];
    for (const raw of bases) {
      const base = String(raw).replace(/\/+$/, '');
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 800);
        const res = await fetch(base + '/health', { signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok) continue;
        const info = await res.json().catch(() => ({}));
        ttsBase = base;
        if (info && info.voice) ttsVoice = info.voice;
        log('本地发音服务已启用', { base, voice: ttsVoice });
        return;
      } catch { /* 没起服务就用浏览器自带语音 */ }
    }
    ttsBase = '';
    log('本地发音服务未启动，改用浏览器语音', {});
  }

  /** 播放本地合成的一段语音；成功返回 true，失败返回 false（交给浏览器语音兜底） */
  function speakLocal(text, voice = ttsVoice, rate = '') {
    if (!ttsBase) return Promise.resolve(false);
    if (Date.now() - ttsFailedAt < 60000) return Promise.resolve(false);
    // rate 是 edge_tts 的字符串（'-15%' / '+0%'）；空字符串交给服务端默认值
    const url = ttsBase + '/tts?text=' + encodeURIComponent(text)
      + '&voice=' + encodeURIComponent(voice || ttsVoice)
      + (rate ? '&rate=' + encodeURIComponent(rate) : '');
    return new Promise((resolve) => {
      try {
        if (ttsAudio) ttsAudio.pause();
        const audio = new Audio(url);
        ttsAudio = audio;
        audio.onerror = () => { ttsFailedAt = Date.now(); resolve(false); };
        audio.onended = () => resolve(true);
        const p = audio.play();
        if (p && typeof p.catch === 'function') p.catch(() => { ttsFailedAt = Date.now(); resolve(false); });
        log('朗读（本地神经语音）', { text, voice: voice || ttsVoice });
      } catch {
        ttsFailedAt = Date.now();
        resolve(false);
      }
    });
  }

  // 探一次就好：有服务就全程用它，没有就安静地退回浏览器语音
  probeLocalTts();

  /* ── 运行时状态 ─────────────────────────────────── */

  /**
   * 战役进度：campaignIndex 指向 BOSSES 里的当前关。
   * 三关是**顺序**的（见 levels.js 的 CAMPAIGN），打完一关才解锁下一关。
   */
  let campaignIndex = 0;
  let boss = BOSSES[campaignIndex];
  let battle = createBattle({ bossId: boss.id, bossMaxHp: boss.hp });
  let currentWord = null;
  let currentFinisher = null;
  let range = finalizeRange(settings.rangeLo, settings.rangeHi);
  let calibrated = Boolean(settings.rangeLo && settings.rangeHi);
  let busy = false;
  let targetTones = [];
  let lastResult = null;
  const listening = { active: false, startedAt: 0, lastVoicedAt: 0, voicedFrames: 0, maxSec: MAX_REC_WORD, ticker: 0 };
  const recentWordIds = [];
  const usedFinishers = [];
  let listeningPanel = null;

  /* ── 反馈渲染（与 Boss 台词分离） ───────────────── */

  function setFeedback(kind, headline, detail, extra = '') {
    dom.feedback.className = `feedback ${kind}`;
    dom.feedback.innerHTML = `
      <div class="fb-head">${headline}</div>
      ${detail ? `<div class="fb-detail">${detail}</div>` : ''}
      ${extra ? `<div class="fb-extra">${extra}</div>` : ''}`;
  }

  function clearFeedback() {
    dom.feedback.className = 'feedback idle';
    dom.feedback.innerHTML = '<div class="fb-detail">准备就绪。听清目标词，然后念出来。</div>';
  }

  async function sayBoss(key, { bossId = boss.id, force = false, context = null } = {}) {
    const l = await dialogue.speak({ key, bossId, context, playerSaid: lastResult?.evidence?.said ?? null });
    if (!l) return;
    dom.bossLine.innerHTML = `<span class="zh">${escapeHtml(l.cn)}</span>${l.en ? `<span class="en">${escapeHtml(l.en)}</span>` : ''}`;
  }

  /* ── 出题 ───────────────────────────────────────── */

  let nextWordCalls = 0;

  /**
   * 弹幕是否处于「已就位、等玩家点开始」的状态。
   * 之前一进弹幕阶段就 spawnWave，玩家还没坐稳弹幕已经飞过来了；
   * 现在先摆好目标词与提示，玩家点按钮 / 按空格才真正开打。
   */
  let barrageReady = false;
  /** 上一帧的血量：用来发现「刚刚掉了血」，触发红闪与受击音 */
  let prevPlayerHp = BALANCE.PLAYER_MAX_HP;
  // 常开麦克风（用户 m03584）：弹幕阶段一直听着，说话即录入
  let alwaysOn = false;
  let feedLastAt = 0;
  // 常开识别的前置缓冲：留住 VAD 触发前约 1.2 秒的音频，避免切掉字头
  const preRoll = [];
  let preRollSamples = 0;
  // 这一段录音对应的红弹幕：识别要几百毫秒，收尾时它可能已经飞出判定带
  // 甚至被清掉了，所以要在开始录音那一刻就记住它，别等收尾再从场上找。
  let segmentRed = null;
  let alwaysSpeaking = false;
  let alwaysLastVoice = 0;

  /* ── 新弹幕玩法（m03473）────────────────────────────
     白色弹幕：无字，只能躲。
     红色弹幕：写目标字，进判定带后念出来即可消除，每个 -25 Boss 血。
     每 3 秒一波，每波 10 白；双数波多 1 个红。4 个红消完 = 胜利。 */
  let barrageWave = 0;
  let barrageTimer = 0;
  let redCleared = 0;

  function stopBarrageLoop() {
    if (barrageTimer) {
      clearInterval(barrageTimer);
      barrageTimer = 0;
    }
  }

  /* ── 定向模式：玩家自己搜一个词，整局只练它 ── */
  let guidedMode = false;
  let guidedWordId = null;
  let onlineMode = false;   // 联机：题目由房主广播，两个人锁同一个词
  // 联机钩子：由开始页的大厅注入。有钩子时，念对红弹幕不再本地扣血，
  // 改成上报服务器、等服务器裁定的 hit 事件回来再刷血条（用户 m05844）。
  let onlineHook = null;
  // 联机救援：队友倒地时，屏幕左侧弹出几个「近音/近义」候选字，
  // 念出任一即算救起。钩子由开始页注入（{ name, candidates, onRevive }）。
  let rescueHook = null;

  /** 设置/清除救援窗。候选为空等同于清除。 */
  function setRescueHook(hook) {
    rescueHook = hook && Array.isArray(hook.candidates) && hook.candidates.length ? hook : null;
    if (rescueHook) {
      log(`救援：念出「${rescueHook.candidates.join(' / ')}」里的任意一个，把 ${rescueHook.name ?? '队友'} 扶起来`);
    }
  }
  // 刷新要记住模式与锁定的词，否则定向模式一刷新就掉回随机模式（用户 m05685）
  const MODE_KEY = 'tone-boss-mode';
  const GUIDED_KEY = 'tone-boss-guided-word';
  const remember = (key, value) => {
    try {
      if (value) sessionStorage.setItem(key, String(value));
      else sessionStorage.removeItem(key);
    } catch { /* 隐私模式下忽略 */ }
  };

  /* ── 错题复习队列 ──
     错题本按 Leitner 排期后，一批到期的词要连着练。做法是复用定向模式：
     把队列里的下一个词塞进 guidedWordId，换词时自然就换过去了。
     队列只在这里消费，别的入口（比如「去练」）不受影响。 */
  let reviewQueue = [];

  /**
   * 开始一轮复习。
   * @param {string[]} ids 要练的词条 id（通常来自 dueMistakes()）
   * @returns {number} 实际排进队列的数量
   */
  function startReview(ids) {
    const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
    if (!list.length) {
      log('复习：今天没有到期的词');
      return 0;
    }
    setGuidedMode(true);
    // 先清空再锁第一个词：setGuidedWord 内部的 nextWord 会消费队列，
    // 不清的话上一轮剩下的词会把这一次的开头顶掉。
    reviewQueue = [];
    setGuidedWord(list[0]);
    reviewQueue = list.slice(1);
    log('复习开始：' + list.length + ' 个词' + (reviewQueue.length ? '（念对自动切下一个）' : ''));
    setFeedback('idle', '复习开始', '念对红色弹幕上的字就能消掉它；练完这一组，下次复习会排在 1 天后。');
    render();
    return list.length;
  }

  /** 复习队列里还剩几个（UI 用） */
  function reviewPending() {
    return reviewQueue.length;
  }

  /** 开关定向模式。关掉时顺手释放指定词，免得回到随机模式还一直出同一个。 */
  function setGuidedMode(on) {
    guidedMode = Boolean(on);
    if (!guidedMode) {
      guidedWordId = null;
      reviewQueue.length = 0;
    }
    remember(MODE_KEY, guidedMode ? 'guided' : 'random');
    if (!guidedMode) remember(GUIDED_KEY, '');
    // 立刻重画词卡：刷新恢复模式时 start() 已经按随机模式画过一遍了，
    // 不重画就会显示成「当前词汇（HSK 2.0 · 1 级）」、也没有「换词」按钮（用户 m05685）。
    renderWordCard();
    log(guidedMode ? '定向模式：本局只练你搜出来的那个词' : '已切回随机模式');
    return guidedMode;
  }

  /* ── 联机 ───────────────────────────────────────── */

  /** 退出联机：切回横版，把队友小人与锁住的横坐标都清掉。 */
  function resetLayout() {
    stage.setLayout('side');
    stage.setLockX(null);
    stage.setPeers([]);
    render();
  }

  /** 注入联机钩子（大厅在进入房间后调用）。传 null 断开并复位布局。 */
  function setOnlineHook(hook) {
    onlineHook = hook && typeof hook === 'object' ? hook : null;
    if (onlineHook) {
      // 有钩子 = 联机局 = 竖版。在这里就切好，别等第一次收到房间快照 ——
      // 否则刷新恢复时可能先按横版画一帧。
      stage.setLayout('top');
    } else {
      resetLayout();
    }
  }

  /** 联机：被队友救起 —— 满血继续，把倒地弹窗收掉。 */
  function reviveSelf() {
    if (battle.phase !== PHASE.SOFT_FAIL) return false;
    battle = reduce(battle, { type: 'soft-retry', now: performance.now() });
    if (dom.deadOverlay) dom.deadOverlay.hidden = true;
    if (dom.deadRetry) dom.deadRetry.hidden = false;
    if (dom.deadTitle) dom.deadTitle.textContent = '你被打倒了';
    setFeedback('ok', '队友把你扶起来了', '继续念词，把 Boss 打掉。');
    bus.play('parry');
    log('被队友救起：满血继续');
    render();
    return true;
  }

  /** 联机：队友的小人交给舞台去画（{ name, x, y, color }）。 */
  function setPeers(list) {
    stage.setPeers(list);
    render();
  }

  /**
   * 联机：进入竖版布局（Boss 在上、玩家在正下方），并播种一次初始横坐标。
   * 注意**不锁 x** —— 用户 m06181 要求联机也解锁 A/D，横坐标由玩家自己走。
   */
  function setSelfSlot(x) {
    if (stage.state.layout !== 'top') stage.setLayout('top');
    stage.setLockX(null);
    if (Number.isFinite(x)) {
      stage.state.playerX = Math.max(0.06, Math.min(0.94, x));
    }
    render();
  }

  /** 联机：把血条设成服务器裁定后的值 —— 本地不自己扣血，避免两边显示不一致。 */
  function applyRemoteHit(payload = {}) {
    const hp = Number(payload.bossHp);
    if (Number.isFinite(hp)) battle = { ...battle, hp: Math.max(0, hp) };
    const red = Number(payload.redCleared);
    if (Number.isFinite(red)) redCleared = red;
    render();
    if (battle.hp <= 0) {
      stopBarrageLoop();
      showVictoryPanel();
      setFeedback('ok', '一起打赢了！', '这一关是你们两个人合力打下来的。');
    }
  }

  /**
   * 联机：服务器换词了（有人念对），本地跟着换。
   * 屏幕上的红弹幕还写着上一个字 —— 念它会被服务器判成 mismatch，
   * 所以直接撤掉红色弹幕；下一波（≤3 秒）会带着新字重新落下来。
   */
  function applyRemoteWord(cn) {
    const next = String(cn ?? '').trim();
    if (!next) return false;
    if (currentWord?.cn === next) return true;
    const switched = setWordByCn(next);
    if (!switched) return false;
    stage.state.shots = stage.state.shots.filter((s) => s.kind !== 'red');
    log(`联机：换词 → 「${next}」`);
    setFeedback('idle', '换词了', `下一个要念的是「${next}」。`);
    render();
    return true;
  }

  /** 联机：把这一局的题锁成房间里那道题（按中文反查词条）。 */
  function setWordByCn(cn) {
    onlineMode = true;   // 词卡标题改叫「联机」，也不给「换词」按钮（换了两边就不同题了）
    // searchVocab 返回的是 { entry, score }，id 在 entry 上（别写成 hits[0].id）
    const hits = searchVocab(String(cn ?? ''), { limit: 1 });
    const id = hits?.[0]?.entry?.id;
    if (!id) {
      warn('联机：词库里查不到房间里那道题', { cn });
      return null;
    }
    setGuidedMode(true);
    return setGuidedWord(id);
  }

  /** 联机：当前这道题是什么（房主要拿它去开一局）。 */
  function getWord() {
    return currentWord?.cn ?? null;
  }

    /**
   * 指定本局要练的词。id 是词库里的 id（hsk2:花 / 精选词 id）。
   * 传 null 表示取消。
   */
  function setGuidedWord(id) {
    if (!id) {
      guidedWordId = null;
      remember(GUIDED_KEY, '');
      log('定向模式：已取消指定词');
      return null;
    }
    const entry = VOCAB_BY_ID.get(String(id));
    if (!entry) {
      warn('定向模式：词库里查不到这个词', { id });
      guidedWordId = null;
      remember(GUIDED_KEY, '');
      return null;
    }
    guidedWordId = entry.id;
    remember(GUIDED_KEY, entry.id);
    // 换了词就把「最近出过」清空，否则去重逻辑会以为它刚出过
    recentWordIds.length = 0;
    nextWord();
    renderWordCard();
    render();
    log(`定向模式：本局只练「${entry.cn}」`, { pinyin: entry.pinyin, hsk: entry.hsk ?? null });
    return entry;
  }

  /** 进入弹幕阶段：先安静等着，点一次黄色按钮才放一波 */
  function prepareBarrage() {
    stopBarrageLoop();
    barrageWave = 0;
    barrageReady = true;
    stage.state.mode = 'barrage';
    stage.clearShots();
    setFeedback('idle', '准备好了吗？',
      guidedMode && !guidedWordId
        ? '先在右侧搜索栏输入一个词，锁定后就能开始。'
        : '点下方黄色按钮（或按 空格）放出第 1 波弹幕。');
    render();
  }

  /** 放下一波：10 个白色，双数波再掺 1 个红色 */
  function fireBarrageWave() {
    if (battle.phase !== PHASE.BARRAGE) return;
    // 定向模式还没选词时不放弹幕 —— 否则弹幕上写的是随机词，
    // 玩家以为自己搜的词没生效。
    if (guidedMode && !guidedWordId) {
      setFeedback('warn', '先搜一个词', '在右侧搜索栏输入英文（flower）、拼音（hua）或中文，选中后就会锁定这个词。');
      return;
    }
    barrageWave += 1;
    stage.spawnWave({ wave: barrageWave, cycle: battle.cycle, label: currentWord?.cn ?? '' });
    const even = barrageWave % 2 === 0;
    setFeedback('idle', `第 ${barrageWave} 波弹幕`,
      even
        ? '白色弹幕只能躲；红色弹幕上写着目标字 —— 等它进左侧判定框，念出来就能消掉它（-25 血）。'
        : '白色弹幕只能躲，别被碰到。下一波会掺一个红色弹幕。');
    render();
  }

  /** 自动连发开关（m03669）：打开后点一次黄色按钮，之后每 3 秒自动放一波 */
  let autoBarrage = false;

  function startAutoLoop() {
    stopBarrageLoop();
    if (!autoBarrage) return;
    barrageTimer = setInterval(() => {
      if (battle.phase !== PHASE.BARRAGE) { stopBarrageLoop(); return; }
      fireBarrageWave();
    }, 3000);
  }

  function setAutoBarrage(on) {
    autoBarrage = Boolean(on);
    if (!autoBarrage) stopBarrageLoop();
    else if (battle.phase === PHASE.BARRAGE) startAutoLoop();
    log(autoBarrage ? '自动连发：开（每 3 秒一波）' : '自动连发：关');
  }

  /** 黄色按钮 / 空格：没弹幕就放一波，有红弹幕在判定框里就开始念 */
  function onBarrageAction() {
    const red = stage.state.shots.find((s) => s.kind === 'red' && s.inBand && !s.dead);
    if (red) {
      // 判定框里有红弹幕：这一下是「念它」
      if (listening.active) finishListening(); else startListening();
      return;
    }
    // 没有红弹幕：这一下是「放下一波」。
    // 常开麦克风可能在录（VAD 一直开着），先把这段收掉，但**绝不能吞掉发射** ——
    // 之前这里写的是 `if (listening.active) { finishListening(); return; }`，
    // 常开麦克风下 listening.active 常年为 true，点按钮只会「结束录音」，弹幕再也不发。
    if (listening.active) finishListening();
    fireBarrageWave();
    if (autoBarrage) startAutoLoop();
  }

  /** 玩家确认开始：放出这一波弹幕 */
  function startBarrage() {
    if (!barrageReady) return false;
    barrageReady = false;
    stage.state.mode = 'barrage';
    stage.spawnWave({
      wave: battle.wave,
      cycle: battle.cycle,
      label: currentWord?.cn ?? ''
    });
    setFeedback('idle', `第 ${battle.wave} 波弹幕`, '按 空格 招架粉色弹幕；红色躲开就行。被碰到只掉心，不会结束游戏。');
    render();
    return true;
  }

  /**
   * 切换词汇难度（点开始页的难度弹窗时调用）。
   * level = 0 表示不限等级；>0 时整局只出该 HSK 等级的词。
   */
  /** 当前词库体系的显示名（用户 m09414：只剩 HSK 2.0） */
  function hskSystemLabel() {
    return 'HSK 2.0';
  }

  /** 等级短标签 */
  function levelShort(level) {
    return String(level);
  }

  function setHskLevel(level) {
    const n = Math.max(0, Math.floor(Number(level) || 0));
    settings.hskLevel = n;
    saveSettings(settings);
    // 当前屏幕上这个词如果不属于新难度（或换了词库体系），立刻换掉，别让玩家看到越级的词
    const wrongSystem = currentWord?.system && currentWord.system !== settings.hskSystem;
    if (currentWord && n > 0 && (currentWord.hsk !== n || wrongSystem)) {
      recentWordIds.length = 0;
      nextWord();
    }
    renderWordCard();
    render();
    log(n > 0 ? `词汇难度：只出 ${hskSystemLabel()} ${levelShort(n)} 级的词` : `词汇难度：不限等级（${hskSystemLabel()}）`);
    return n;
  }

  /**
   * 选择识别方式（新用户第一次进游戏时问一次，之后可在设置里改）。
   * 只影响「没有本地识别服务时」的兜底选择；asrLocalUrl 配了永远优先。
   */
  function setAsrChoice(choice) {
    const c = choice === 'online' || choice === 'offline' || choice === 'manual' ? choice : '';
    settings.asrChoice = c;
    // 选了离线模型但地址还空着：填上随包附带的默认模型，省得玩家再找一个路径
    if (c === 'offline' && !settings.voskModelUrl) settings.voskModelUrl = DEFAULT_VOSK_MODEL_URL;
    saveSettings(settings);
    writeSettingsForm();
    if (c === 'manual') log('识别方式：手动输入（念不出来时用底部输入框打拼音或汉字）');
    else if (c === 'offline') log('识别方式：浏览器内离线模型 —— 点顶栏「加载离线语音模型」开始下载（首次较慢）');
    else if (c === 'online') log('识别方式：浏览器在线识别（需要联网，Chrome / Edge 支持最好）');
    else log('识别方式：自动（配了本地识别服务就优先用它）');
    return c;
  }

  /**
   * 切换词库体系。用户 m09414 把 HSK 3.0 整个删掉了，现在只剩 HSK 2.0；
   * 函数保留是因为旧入口/联机调试可能还在调它，传什么都会落到 hsk2。
   */
  function setHskSystem(_system, levelOverride) {
    const sys = 'hsk2';
    settings.hskSystem = sys;
    const n = levelOverride === undefined ? 0 : Math.max(0, Math.floor(Number(levelOverride) || 0));
    settings.hskLevel = n;
    saveSettings(settings);
    recentWordIds.length = 0;
    nextWord();
    renderWordCard();
    render();
    log('词库：HSK 2.0（六级）' + (n > 0 ? `，只出 ${levelShort(n)} 级` : '，不限等级'));
    return sys;
  }

  function nextWord() {
    nextWordCalls++;
    // 复习队列：每换一个新词就取一个，念对 → 进入僵直阶段时 nextWord 会自然把它带出来。
    // 队列空了就停在最后一个词上，不再改 guidedWordId。
    if (reviewQueue.length) {
      guidedWordId = reviewQueue.shift();
      remember(GUIDED_KEY, guidedWordId);
      log('复习：下一个词（还剩 ' + reviewQueue.length + ' 个）');
      if (!reviewQueue.length) log('复习：这一组练完了，下次复习排在 1 天后');
    }
    const id = pickNextWord({
      bossId: boss.id,
      recentWordIds,
      weakFocus: dialogue.profile.weakFocus,
      hskLevel: settings.hskLevel,
      hskSystem: settings.hskSystem,
      guidedWordId
    });
    if (!id) {
      // 出不了题是会让玩家卡死的问题，不能静默返回 —— 至少要在日志里留下证据。
      warn('出题失败：本关词池里没有可用词', { bossId: boss.id, pool: boss.pool?.length ?? 0 });
      return null;
    }
    currentWord = VOCAB_BY_ID.get(id) ?? null;
    if (!currentWord) {
      warn('出题失败：词库里查不到这个词', { bossId: boss.id, id });
      return null;
    }
    recentWordIds.push(id);
    if (recentWordIds.length > 6) recentWordIds.shift();
    targetTones = syllableTones(currentWord.pinyin, currentWord.cn);
    stage.setTarget({
      cn: currentWord.cn,
      pinyin: currentWord.pinyin,
      toneName: TONE_NAME[targetTones[0]]?.zh ?? '',
      hsk: currentWord.hsk,
      stretch: Boolean(currentWord.stretch)
    });
    return currentWord;
  }

  function nextFinisher() {
    currentFinisher = pickFinisher({ bossId: boss.id, usedFinishers });
    if (currentFinisher) usedFinishers.push(currentFinisher.id);
    if (!currentFinisher) return null;
    targetTones = syllableTones(currentFinisher.pinyin, currentFinisher.cn);
    stage.setTarget({
      cn: currentFinisher.cn,
      pinyin: currentFinisher.pinyin,
      toneName: `HSK 1–2 句型 · 难度 ${currentFinisher.tier}/3`
    });
    return currentFinisher;
  }

  /** 当前该念的目标 */
  function currentTarget() {
    if (isFinisherPhase(battle.phase)) {
      if (!currentFinisher) return null;
      return {
        kind: 'sentence',
        cn: currentFinisher.cn,
        pinyin: currentFinisher.pinyin,
        en: currentFinisher.en,
        tones: targetTones,
        focus: currentFinisher.focus,
        id: currentFinisher.id,
        tier: currentFinisher.tier,
        grammar: currentFinisher.grammar
      };
    }
    if (!currentWord) return null;
    return {
      kind: 'word',
      cn: currentWord.cn,
      pinyin: currentWord.pinyin,
      en: currentWord.en,
      tones: targetTones,
      focus: currentWord.focus,
      id: currentWord.id,
      hsk: currentWord.hsk,
      stretch: currentWord.stretch
    };
  }

  /**
   * 给 Vosk 的受限语法候选词。
   *
   * 具体规则（为什么这么建、为什么必须带 [unk] 和语气词）在
   * asr/providers.js 的 buildVoskGrammar 里，那里是纯函数、有测试。
   * 这里只负责提供"本关有哪些词"这个上下文。
   */
  function grammarCandidates() {
    const poolWords = boss.pool
      .map((id) => VOCAB_BY_ID.get(id))
      .filter(Boolean)
      .flatMap((v) => v.cn.split(''));
    return buildVoskGrammar({
      poolWords,
      extraWords: [
        ...boss.pool.map((id) => VOCAB_BY_ID.get(id)?.cn).filter(Boolean),
        ...(currentFinisher ? [currentFinisher.cn] : [])
      ]
    }).grammar;
  }

  /* ── 常开麦克风：说话即录入 ─────────────────────── */

  async function startAlwaysSegment() {
    if (listening.active || busy) return;
    busy = true;
    try {
      await capture.start(range);
      bus.duck(true);
      // 场上有没消掉的红弹幕时，把识别候选收窄到「这一个字 + 当前词」：
      // 小模型在整关几百个候选里挑，很容易把「下」听成「小 / 呀」；
      // 收窄后相当于只在这几个字里选，命中率会高得多。
      const pendingReds = stage.state.shots.filter((s) => s.kind === 'red' && !s.dead && s.text);
      segmentRed = pendingReds[0] || null;
      // 救援窗开着时，候选只留那几个字：念哪个都算，识别也更快更稳。
      const narrow = rescueHook
        ? buildVoskGrammar({ poolWords: rescueHook.candidates, extraWords: rescueHook.candidates }).grammar
        : pendingReds.length
          ? buildVoskGrammar({
              poolWords: pendingReds.map((s) => s.text),
              extraWords: [currentWord?.cn, ...pendingReds.map((s) => s.text)].filter(Boolean)
            }).grammar
          : grammarCandidates();
      await asr.begin({
        sampleRate: capture.sampleRate === 16000 ? 16000 : capture.sampleRate,
        candidates: narrow,
        prefer: settings.asrChoice === 'manual' ? ASR_PROVIDER.MANUAL : undefined
      });
      log('识别候选', { n: narrow.length, sample: narrow.slice(0, 6), red: segmentRed?.text ?? null });
      // 先把触发前那段补喂进去（字头在里面），再开始实时喂。
      // 喂完就清空，否则下一段会把这段旧音频再喂一遍。
      for (const chunk of preRoll) {
        try { asr.feed(chunk, capture.state.sampleRate); } catch { /* ignore */ }
      }
      preRoll.length = 0;
      preRollSamples = 0;
      listening.active = true;
    } catch (e) {
      warn('常开麦克风启动失败', { error: e?.message });
      busy = false;
    }
  }

  async function finishAlwaysSegment() {
    if (!listening.active) return;
    listening.active = false;
    try {
      let segment = { trace: [], samples: new Float32Array(0), sampleRate: capture.sampleRate, durationSec: 0 };
      try { segment = capture.stop(); } catch (e) { warn('停止采集失败', { error: e?.message }); }
      let asrOut = { text: '' };
      try { asrOut = await asr.end(); } catch (e) { warn('识别收尾失败', { error: e?.message }); }
      bus.duck(false);
      busy = false;
      // 识别本身有几百毫秒延迟：玩家念的时候红弹幕在判定带里，
      // 等识别收尾它可能已经飞出带外。所以判定放宽到「已经接近或穿过判定区」，
      // 只要念的时候它确实在附近就算数，不会因为几十毫秒的延迟白念一次。
      // 横版看 x（向左飞），竖版看 y（向下落）—— 两种布局都要留出识别延迟的余量。
      const stNow = stage.state;
      const topNow = stNow.layout === 'top';
      const liveRed = stNow.shots.find((s) => s.kind === 'red' && !s.dead && (topNow
        ? (s.y >= stNow.parryBand.top - 0.06 && s.y <= stNow.parryBand.bottom + 0.20)
        : s.x <= 0.62));
      const red = liveRed || segmentRed;
      segmentRed = null;
      // 常开模式下没有「点击录音」这个动作，玩家看不到识别发生了什么；
      // 留一条日志，念不出来时才能判断是没听见、听错、还是判定框里没红弹幕。
      log('常开分段识别', {
        text: asrOut.text || '',
        redInBand: Boolean(red),
        redAt: red ? Math.round((topNow ? red.y : red.x) * 100) / 100 : null,
        axis: topNow ? 'y' : 'x'
      });
      // 救援优先于打 Boss：救援窗开着时，念出候选里的任意一个字就算救起。
      if (rescueHook) {
        const saidRescue = normalizeZh(asrOut.text);
        const hitChar = rescueHook.candidates.find((c) => saidRescue.includes(c));
        if (hitChar) {
          const hook = rescueHook;
          setRescueHook(null);
          log(`救援成功：念出「${hitChar}」，${hook.name ?? '队友'} 已起身`);
          setFeedback('ok', `救起了 ${hook.name ?? '队友'}！`, `「${hitChar}」念对了。`);
          bus.play('parry');
          render();
          try { hook.onRevive?.(hitChar); } catch (e) { warn('救援上报失败', { error: e?.message }); }
          return;
        }
      }
      if (battle.phase !== PHASE.BARRAGE || !red) return;
      const want = red.text || currentWord?.cn || '';
      const said = normalizeZh(asrOut.text);
      if (said && want && said.includes(want)) {
        stage.state.shots = stage.state.shots.filter((s) => s !== red);
        redCleared += 1;
        if (onlineHook?.onSay) {
          // 联机：血量由服务器裁定，本地只负责把弹幕消掉、上报这一句。
          onlineHook.onSay(want, said);
          log(`念掉红色弹幕「${want}」：已上报，等服务器结算`);
          setFeedback('ok', '消掉了！', `「${want}」念对了，战友那边也会看到这一下。`);
          render();
          return;
        }
        battle = { ...battle, hp: Math.max(0, battle.hp - 25) };
        log(`念掉红色弹幕「${want}」：Boss -25（${redCleared}/4）`);
        setFeedback('ok', '消掉了！', `「${want}」念对了，Boss 掉 25 血（已消 ${redCleared}/4）。`);
        render();
        if (battle.hp <= 0) { stopBarrageLoop(); showVictoryPanel(); }
      } else if (said) {
        setFeedback('warn', '没听清', `再念一次「${want}」。`);
        // 联机（用户 m09578）：说错了才记错题本；识别为空 = 没念出来，不能记。
        // 单人路径不在这里补 —— evaluate() 里已经统一记过了。
        if (onlineHook && currentWord) {
          const cur = currentTarget();
          recordMistake({
            mode: 'coop',
            kind: 'word',
            id: currentWord.id,
            cn: currentWord.cn,
            pinyin: currentWord.pinyin,
            en: currentWord.en,
            expectedTones: cur?.tones ?? [],
            heardTone: null,
            tier: 'nomatch',
            tags: [],
            text: said
          });
        }
      }
    } finally {
      // stop() 会停掉采集循环；常开模式必须把它拉起来，否则下一句就听不到了。
      if (alwaysOn) {
        Promise.resolve(capture.start?.(range)).catch((e) => warn('重启采集失败', { error: e?.message }));
      }
    }
  }

  /* ── 录音流程 ───────────────────────────────────── */

  async function startListening() {
    if (busy || listening.active) return;
    const target = currentTarget();
    if (!target) { warn('没有目标词，无法开始录音'); return; }

    busy = true;
    try {
      if (!calibrated) {
        // 没校准也能玩：用默认音域，并明确告诉玩家可以稍后校准
        log('未校准音域，使用默认 90–230Hz。男声通常合适，女声可能偏低。');
      }
      await capture.start(range);
      // 录音期间必须压低音乐：游戏内音频是语音输入的头号敌人
      bus.duck(true);

      const asrMode = await asr.begin({
        sampleRate: capture.sampleRate === 16000 ? 16000 : capture.sampleRate,
        candidates: grammarCandidates(),
        prefer: settings.asrChoice === 'manual' ? ASR_PROVIDER.MANUAL : undefined
      });
      log('识别通道', { asrMode, isPreferredRate: capture.isPreferredRate });

      listening.active = true;
      listening.startedAt = performance.now();
      listening.lastVoicedAt = 0;
      listening.voicedFrames = 0;
      listening.maxSec = target.kind === 'sentence' ? MAX_REC_SENTENCE : MAX_REC_WORD;
      stage.state.mode = target.kind === 'sentence' ? 'finisher' : 'listen';
      dom.micBtn.classList.add('rec');
      dom.micBtn.textContent = '⏹ 正在听…';
      dom.micHint.textContent = target.kind === 'sentence'
        ? '念完整句话 —— 中间可以自然停顿。'
        : `念出「${target.cn}」—— 正常语速，不要拖长音。`;

      // 自动收尾：说完静音一段时间就结束；同时有硬上限
      const tick = () => {
        if (!listening.active) return;
        const now = performance.now();
        const elapsed = (now - listening.startedAt) / 1000;
        const silentFor = listening.lastVoicedAt ? (now - listening.lastVoicedAt) / 1000 : 0;
        const spokeEnough = listening.voicedFrames >= TONE_K.MIN_VOICED;
        // 长难句给的停顿窗口更长，因为句内本来就有换气
        const silLimit = target.kind === 'sentence' ? 1.1 : TONE_K.SIL_STOP;
        if ((spokeEnough && silentFor > silLimit) || elapsed >= listening.maxSec) {
          finishListening();
          return;
        }
        listening.ticker = requestAnimationFrame(tick);
      };
      listening.ticker = requestAnimationFrame(tick);
    } catch (e) {
      listening.active = false;
      busy = false;
      bus.duck(false);
      const msg = e?.message ?? String(e);
      warn('无法开始录音', { error: msg });
      setFeedback('warn', '麦克风不可用', `${escapeHtml(msg)}<br>你仍然可以用下面的「手动输入」继续玩。`);
      dom.manualRow.hidden = false;
    }
  }

  async function finishListening() {
    if (!listening.active) return;
    listening.active = false;
    cancelAnimationFrame(listening.ticker);

    const target = currentTarget();
    let segment = { trace: [], samples: new Float32Array(0), sampleRate: capture.sampleRate, durationSec: 0 };
    try {
      segment = capture.stop();
    } catch (e) {
      warn('停止采集失败', { error: e?.message });
    }

    let asrOut = { text: '' };
    try {
      // 必须 await：Vosk 要靠 retrieveFinalResult 的事件把尾音冲出来，
      // 不等就会丢掉最后一个字（这正是本作最不能容忍的误判来源）。
      asrOut = await asr.end();
    } catch (e) {
      warn('识别收尾失败', { error: e?.message });
    }

    // 恢复音量：无论后面发生什么，音乐必须回来
    bus.duck(false);
    dom.micBtn.classList.remove('rec');
    dom.micBtn.textContent = '🎤 再念一次（空格）';
    stage.state.mode = battle.phase === PHASE.STAGGER ? 'stagger' : 'idle';

    // 新玩法：红色弹幕进入判定框时，念对上面的字就把它消掉（-25 Boss 血）
    const red = stage.state.shots.find((s) => s.kind === 'red' && s.inBand && !s.dead);
    if (battle.phase === PHASE.BARRAGE && red) {
      const want = red.text || currentWord?.cn || '';
      const saidNow = normalizeZh(asrOut.text);
      if (saidNow && want && saidNow.includes(want)) {
        stage.state.shots = stage.state.shots.filter((s) => s !== red);
        redCleared += 1;
        if (onlineHook?.onSay) {
          onlineHook.onSay(want, saidNow);
          log(`念掉红色弹幕「${want}」：已上报，等服务器结算`);
          setFeedback('ok', '消掉了！', `「${want}」念对了，战友那边也会看到这一下。`);
          render();
          return;
        }
        battle = { ...battle, hp: Math.max(0, battle.hp - 25) };
        log(`念掉红色弹幕「${want}」：Boss -25（${redCleared}/4）`);
        setFeedback('ok', '消掉了！', `「${want}」念对了，Boss 掉 25 血（已消 ${redCleared}/4）。`);
        render();
        if (battle.hp <= 0) {
          stopBarrageLoop();
          showVictoryPanel();
        }
        return;
      }
      setFeedback('warn', '没听清', `再念一次「${want}」。`);
      return;
    }

    await evaluate({ target, segment, asrOut });
  }

  /* ── 判定 ───────────────────────────────────────── */

  async function evaluate({ target, segment, asrOut }) {
    if (!target) return;
    busy = true;
    try {
      const voiceDetected = capture.hasVoice(segment);
      const said = normalizeZh(asrOut.text);

      // ① 本地声调评测（主评分源，离线）
      const tone = scoreToneTrace({
        frames: segment.trace,
        targetTones: target.tones,
        lo: range.lo,
        hi: range.hi
      });

      // ② 文本宽容匹配
      const evidence = match({
        target: target.cn,
        targetPinyin: target.pinyin,
        said,
        voiceDetected,
        // Vosk 的 conf 未经校准，且受限语法下会给出 conf≈1.0 的假高置信 —— 不传。
        asrConfidence: null,
        // 本地 DTW 判出的实际声调，用来收敛候选读音（三声连读变调靠它判对）
        toneHints: target.tones.length === 1 && tone.spoke ? [tone.recognizedTone] : null
      });

      // ③ 腾讯云 SOE（可选，缺失不影响任何分数）
      let soeResult = null;
      if (soe.mode !== SOE_MODE.OFF && voiceDetected && segment.samples.length > 0) {
        soeResult = await soe.evaluate({
          samples: segment.samples,
          sampleRate: segment.sampleRate,
          refText: target.cn,
          isSentence: target.kind === 'sentence',
          tone
        });
      }

      const fused = fuseEvidence({ evidence, tone, soe: soeResult });
      lastResult = { target, evidence, tone, soe: soeResult, fused };

      // ⑥ 发音错题本：只有「确实念错」才记。exact 是念对，no_voice 是没开口/设备没收到，
      //    都不该进错题本 —— 否则本子里全是环境噪音，翻起来只会让人烦。
      if (target.kind !== 'sentence' && target.id) {
        const wrongTiers = ['text_tone', 'phonetic', 'partial', 'nomatch'];
        if (wrongTiers.includes(evidence.tier)) {
          recordMistake({
            mode: onlineHook ? 'coop' : (guidedMode ? 'guided' : 'random'),
            kind: 'word',
            id: target.id,
            cn: target.cn,
            pinyin: target.pinyin,
            en: target.en,
            expectedTones: target.tones,
            heardTone: tone?.spoke ? tone.recognizedTone : null,
            tier: evidence.tier,
            tags: evidence.tags,
            text: said
          });
        }
      }

      // ⑥ 复习闭环：字 + 调全对才算「掌握」，把这条错题的复习间隔推进一格
      //    （1 天 → 3 天 → 7 天 → 16 天）。念错的那次 recordMistake 已把格子打回 0。
      if (target.kind !== 'sentence' && target.id && evidence.tier === 'exact') {
        const reviewed = markReviewed(target.id, true);
        if (reviewed) log('复习：这个词念对了，下次复习 ' + Math.round(intervalFor(reviewed.level) / 86400000) + ' 天后');
      }

      // ④ 交给 reducer 结算 —— 本文件不判断"算不算命中"
      battle = reduce(battle, {
        type: 'evaluated',
        now: performance.now(),
        judgement: {
          evidence,
          toneAccuracy: fused.toneAccuracy,
          soeScore: fused.soeScore,
          soeSource: soeResult?.source ?? null
        }
      });

      // ⑤ 更新学习档案（供自适应出题使用）
      dialogue.observe({ wordId: target.id, focus: target.focus ?? [], tier: evidence.tier });

      consumeEvents();
      render();
      log('判定', {
        said: said || '(空)',
        tier: evidence.tier,
        score: evidence.score,
        tone: fused.toneAccuracy,
        soe: fused.soeScore,
        soeReason: soeResult?.ok === false ? soeResult.reason : undefined,
        sources: fused.sources,
        voiceDetected
      });
    } catch (e) {
      warn('判定过程出错', { error: e?.message ?? String(e), stack: e?.stack });
      // 出错也不能惩罚玩家：把这一轮当成「没听清」，让他重来
      setFeedback('warn', '这一轮没能完成评测', '这是系统问题，不是你的问题。请再念一次。');
      battle = reduce(battle, { type: 'tick', now: performance.now() });
      render();
    } finally {
      busy = false;
    }
  }

  /* ── 事件消费 ───────────────────────────────────── */

  function consumeEvents() {
    for (const e of drainEvents(battle)) {
      switch (e.type) {
        case 'boss-down':
          bus.play('victory');
          break;
        case 'stagger':
          bus.play('stagger');
          break;
        case 'mercy-pass':
          // 宽恕放行：明确告诉玩家「系统在帮你推进」，而不是让他觉得蒙混过关
          log('宽恕放行：连续未对上，已无条件推进攻击位');
          break;
        case 'soft-fail':
          bus.play('fail');
          break;
        default:
          break;
      }
    }
  }

  /* ── 渲染 ───────────────────────────────────────── */

  function render() {
    const hp = battle.bossMaxHp ? battle.hp / battle.bossMaxHp : 0;
    stage.state.bossHp = Math.max(0, hp);
    stage.state.playerHp = battle.playerHp;
    // 弹窗可见性由 render 兜底：enterPhase 有「同一阶段只初始化一次」的去重，
    // 第二次被打倒时 onPhaseEnter 会被直接跳过 —— 只在那里显示弹窗就会漏掉。
    if (dom.deadOverlay) dom.deadOverlay.hidden = battle.phase !== PHASE.SOFT_FAIL;
    stage.state.playerMaxHp = BALANCE.PLAYER_MAX_HP;
    stage.state.combo = battle.combo;
    if (dom.bossName && !dom.bossName.__missing) dom.bossName.textContent = boss.name;
    if (dom.actLabel && !dom.actLabel.__missing) {
      dom.actLabel.textContent = `第 ${campaignIndex + 1}/${BOSSES.length} 关 · ${boss.actName ?? ''}`;
      dom.actLabel.title = `${boss.name}：${boss.tagline}`;
    }
    dom.bossHpText.textContent = `${Math.max(0, Math.round(battle.hp))} / ${battle.bossMaxHp}`;
    dom.bossHpFill.style.width = `${Math.max(0, hp * 100)}%`;
    // 视觉条形图对读屏用户不可见，血量的「真值」必须同时写进 ARIA。
    if (dom.bossHpBar && !dom.bossHpBar.__missing) {
      const nowHp = Math.max(0, Math.round(battle.hp));
      dom.bossHpBar.setAttribute('aria-valuenow', String(nowHp));
      dom.bossHpBar.setAttribute('aria-valuemax', String(battle.bossMaxHp));
      dom.bossHpBar.setAttribute('aria-valuetext', `${boss.name}，剩余 ${nowHp} / ${battle.bossMaxHp}`);
    }
    dom.phaseLabel.textContent = phaseLabel(battle.phase);
    // 画布里的弹幕对读屏是空白，至少让「现在在哪个阶段」能被读出来。
    if (dom.stage && !dom.stage.__missing) dom.stage.setAttribute('aria-label', `战斗舞台：${phaseLabel(battle.phase)}`);
    dom.slotLabel.textContent = `攻击位 ${battle.attackSlot}/${BALANCE.CYCLES_PER_ROUND}`;
    dom.staggerLabel.textContent = `僵直 ${battle.staggerCount}/${BALANCE.ROUNDS}`;
    dom.cycleLabel.textContent = `第 ${battle.cycle} 轮 · 弹幕 ${battle.wave}/${BALANCE.BARRAGE_WAVES_PER_CYCLE}`;
    dom.hintLabel.textContent = hintText(battle.hintsShown);
    renderWordCard();
    renderMicButton();
    renderListenButton();
    refreshVoskButton();
    renderDiagnostics(dom, collectDiagnostics());
  }

  /** 听力练习入口：战斗中禁用，并说清楚为什么 */
  function renderListenButton() {
    if (!dom.listenBtn || dom.listenBtn.__missing) return;
    const busy = LISTEN_BUSY_PHASES.includes(battle.phase);
    dom.listenBtn.disabled = busy;
    dom.listenBtn.title = busy
      ? '战斗进行中 —— 打完这一段再练（否则弹幕会一直打你）'
      : '在战斗间隙听音辨调';
  }

  /**
   * 离线语音入口的文案。
   *
   * 这条链路原来缺东西时的表现是：点一下，等五分钟，然后弹一句 libarchive 原文。
   * 缺的是 SDK 还是模型地址、该跑哪条命令，用户完全看不出来。
   * 把状态直接写在按钮上，让「点之前」就知道能不能点。
   */
  function refreshVoskButton() {
    const btn = dom.loadVoskBtn;
    if (!btn || btn.__missing) return;
    if (btn.dataset.busy === '1') return; // 加载中，别覆盖计时文案
    if (window.__VOSK_MISSING__) {
      btn.textContent = '缺少 vendor/vosk.js';
      btn.title = '跑一次 node tools/fetch-vosk-sdk.mjs，然后刷新页面';
      return;
    }
    // 配了本地识别服务就优先显示它：浏览器内 Vosk 是慢路径（解包 31.7MB 要十几分钟），
    // 不该再引导用户去点那个按钮 —— 点了只会得到一次「加载失败」。
    if (settings.asrLocalUrl) {
      btn.textContent = '本地识别已启用 ✓';
      btn.title = `识别走本地服务：${settings.asrLocalUrl}（不需要加载浏览器内模型）`;
      return;
    }
    if (!settings.voskModelUrl) {
      btn.textContent = '加载离线语音模型';
      btn.title = '先在右侧「设置」里填模型地址（可点「填入默认」），或跑 node tools/fetch-vosk-model.mjs';
      return;
    }
    if (asr.vosk?.state?.ready) {
      btn.textContent = 'Vosk 已就绪 ✓';
      btn.title = '离线识别已就绪';
      return;
    }
    // 失败原因不能只写进日志：点完按钮，视线还在按钮上。
    // 之前这里被 render() 无条件覆盖回「加载离线语音模型」，用户只看到按钮闪了一下。
    const err = asr.vosk?.state?.error;
    if (err) {
      btn.textContent = '加载失败，点此重试';
      btn.title = `上次加载失败：${err}`;
      return;
    }
    btn.textContent = '加载离线语音模型';
    btn.title = `模型：${settings.voskModelUrl}`;
  }

  /**
   * 定向模式的搜索态：右侧「当前词汇」卡片换成搜索框。
   * 用户 m05522 的要求 —— 不是弹一个独立浮层，而是直接进游戏页，
   * 在原来词卡的位置搜词；搜到之后卡片恢复成正常的词卡（带 🔊 发音）。
   */
  let guidedSearchTimer = 0;

  function renderGuidedHits(raw) {
    const box = dom.wordCard?.querySelector?.('#guidedResults');
    if (!box) return;
    const q = String(raw ?? '').trim();
    if (!q) {
      box.innerHTML = '<p class="wc-hint">输入英文、拼音或中文，例如 flower / hua / 花。</p>';
      return;
    }
    const hits = searchVocab(q, { limit: 6 });
    if (!hits.length) {
      box.innerHTML = `<p class="wc-hint">词库里没有「${escapeHtml(q)}」。换个更常见的说法，比如 cat / 水 / shui。</p>`;
      return;
    }
    // 每个候选右边一个 🔊：点它只朗读、不选中（用户 m05631）。
    // 外层不能再用 <button> —— 按钮里套按钮是非法 HTML，点击也会串。
    box.innerHTML = hits.map(({ entry }) => `
      <div class="wc-result" role="button" tabindex="0" data-id="${escapeHtml(entry.id)}">
        <span class="wc-result-cn">${escapeHtml(entry.cn)}</span>
        <span class="wc-result-meta">${escapeHtml((entry.hsk ? 'HSK ' + entry.hsk : '拓展') + ' · ' + entry.pinyin)}</span>
        <button type="button" class="wc-result-speak" data-cn="${escapeHtml(entry.cn)}"
                aria-label="朗读 ${escapeHtml(entry.cn)}" title="朗读">🔊</button>
      </div>`).join('');
  }

  function renderGuidedSearch() {
    dom.wordCard.innerHTML = `
      <div class="wc-search">
        <input class="wc-search-input" type="search" autocomplete="off" spellcheck="false"
               aria-label="搜索要练的词" placeholder="英文 / 拼音 / 中文，例如 flower" />
        <div class="wc-results" id="guidedResults">
          <p class="wc-hint">输入英文、拼音或中文，例如 flower / hua / 花。</p>
        </div>
      </div>`;
    // 还没选词就没有目标词：把画布中间那张卡清掉，
    // 否则会留着上一个随机词（如「打」），跟右边「先搜一个词」对不上。
    stage?.setTarget?.(null);
    dom.wordCard.querySelector?.('.wc-search-input')?.focus?.();
  }

  /** 右侧「当前词汇」卡片：把 HSK 等级明确标出来 */
  function renderWordCard() {
    if (!dom.wordCard) return;
    const title = dom.wordCardTitle;   // 从 root 里查，别直接摸全局 document（测试用的是假 DOM）
    // 定向模式还没选词：这里就是搜索框，不是空白词卡
    if (guidedMode && !guidedWordId) {
      if (title) title.textContent = '当前词汇（定向模式 · 先搜一个词）';
      renderGuidedSearch();
      return;
    }
    if (title) {
      // 定向模式下等级是无关信息：玩家已经点名了要练哪个词，
      // 标题直接写「定向模式」，比显示「HSK 2.0 · 不限等级」更贴合语境。
      title.textContent = guidedWordId
        ? (onlineMode ? '当前词汇（联机 · 同一道题）' : '当前词汇（定向模式 · 只练这个词）')
        : settings.hskLevel > 0
          ? `当前词汇（${hskSystemLabel()} · ${levelShort(settings.hskLevel)} 级）`
          : `当前词汇（${hskSystemLabel()} · 不限等级）`;
    }
    const t = currentTarget();
    if (!t) { dom.wordCard.textContent = '—'; return; }
    const isSentence = t.kind === 'sentence';
    const tags = [];
    if (isSentence) {
      tags.push(`<span class="hsk-tag dim">HSK 1–2 句型 · 难度 ${t.tier ?? 1}/3</span>`);
      if (t.grammar) tags.push(`<span class="hsk-tag dim">${escapeHtml(t.grammar)}</span>`);
    } else {
      const hsk = t.hsk;
      if (hsk === 0) tags.push('<span class="hsk-tag stretch">拓展词</span>');
      else if (t.system) {
        const sysName = 'HSK 2.0';
        tags.push(`<span class="hsk-tag${t.stretch ? ' stretch' : ''}">${sysName} · ${levelShort(hsk)} 级</span>`);
      } else tags.push(`<span class="hsk-tag${t.stretch ? ' stretch' : ''}">HSK ${hsk}${t.stretch ? '（拓展）' : ''}</span>`);
      for (const f of (t.focus ?? []).slice(0, 2)) {
        const info = FOCUS_INFO[f];
        if (info) tags.push(`<span class="hsk-tag dim">${escapeHtml(info.zh.split('：')[0])}</span>`);
      }
    }
    dom.wordCard.innerHTML = `
      <button class="wc-speak" type="button" title="朗读这个词" aria-label="朗读这个词">🔊</button>
      ${guidedMode && !onlineMode ? '<button class="wc-change" type="button" title="换一个词">换词</button>' : ''}
      <div class="wc-han">${escapeHtml(t.cn)}</div>
      <div class="wc-py">${escapeHtml(t.pinyin ?? '')}</div>
      ${(EN_GLOSS[t.cn] || t.en) ? `<div class="wc-en">${escapeHtml(EN_GLOSS[t.cn] || t.en)}</div>` : ''}
      <div class="wc-tags">${tags.join('')}</div>`;
  }

  /** 朗读当前词（Web Speech，中文） */
  /** 真正发声：优先 Edge / Azure 的在线神经语音，其次同语种的任意语音 */
  function speakWithVoice(text, lang = 'zh-CN', opts = {}) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    // webRate：陪练伙伴各自的语速（Web Speech 要小数）；没有就沿用原来的 0.85
    u.rate = typeof opts.webRate === 'number' ? opts.webRate : 0.85;
    if (typeof opts.pitch === 'number') u.pitch = opts.pitch;
    const voices = speechSynthesis.getVoices?.() ?? [];
    const prefix = lang.toLowerCase().slice(0, 2);
    const pick = voices.find((v) => new RegExp('^' + prefix + '[-_]', 'i').test(v.lang) && /online|natural/i.test(v.name))
      ?? voices.find((v) => new RegExp('^' + prefix + '[-_]', 'i').test(v.lang))
      ?? voices.find((v) => new RegExp('^' + prefix, 'i').test(v.lang));
    if (pick) u.voice = pick;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    log('朗读', { voice: pick?.name ?? '(默认)', lang: pick?.lang ?? u.lang });
  }

  /**
   * 念一段中文：本地神经语音优先，失败回退浏览器语音。
   * 词卡 🔊 和定向模式候选词的 🔊 都走这里 —— 同一套音源（用户 m05631）。
   */
  async function speakText(text, lang = 'zh-CN', opts = {}) {
    const t = String(text ?? '').trim();
    if (!t) return;
    // 本地神经语音优先：音色固定、声调准，不受系统语音包影响。
    // 英文（地图辨析的中英切换）走 en-US-AriaNeural，其余还是用户选的中文音色。
    // opts.voice/rate 供陪练伙伴（小美/阿伟）用各自的音色说话；错题本的慢速也走这里。
    const voice = opts.voice || (lang === 'en-US' ? 'en-US-AriaNeural' : ttsVoice);
    if (await speakLocal(t, voice, opts.rate || '')) return;
    if (typeof speechSynthesis === 'undefined') return;
    try {
      // 语音列表是异步加载的：首次调用常常拿到空数组，
      // 要等 voiceschanged（或 600ms 兜底）再挑一次，否则会退回到系统默认语音。
      const voices = speechSynthesis.getVoices?.() ?? [];
      if (!voices.length && speechSynthesis.addEventListener) {
        let fired = false;
        const speakNow = () => {
          if (fired) return;
          fired = true;
          try { speakWithVoice(t, lang, opts); } catch (e) { warn('朗读失败', { error: e?.message ?? String(e) }); }
        };
        speechSynthesis.addEventListener('voiceschanged', speakNow, { once: true });
        setTimeout(speakNow, 600);
        return;
      }
      speakWithVoice(t, lang, opts);
    } catch (e) {
      warn('朗读失败', { error: e?.message ?? String(e) });
    }
  }

  async function speakCurrentWord() {
    await speakText(currentTarget()?.cn);
  }

  function renderMicButton() {
    const p = battle.phase;
    const canMic = p === PHASE.PLAYER_TURN || p === PHASE.STAGGER || p === PHASE.FINISHER_LISTEN || p === PHASE.RETRY || p === PHASE.BARRAGE;
    dom.micBtn.disabled = !canMic || listening.active;
    if (p === PHASE.RETRY) {
      dom.micBtn.textContent = '🎤 再念一次（不消耗攻击位）';
    } else if (p === PHASE.FINISHER_LISTEN) {
      dom.micBtn.textContent = '🎤 念出整句话（终结技）';
    } else if (p === PHASE.STAGGER) {
      dom.micBtn.textContent = `🎤 追击！连击 ${battle.combo}`;
    } else if (p === PHASE.BARRAGE) {
      // 念字不再需要按键：常开麦克风一直听着，红色弹幕进判定区时自动识别。
      dom.micBtn.textContent = '🎤 开始';
    } else if (p === PHASE.PLAYER_TURN) {
      dom.micBtn.textContent = '🎤 念出这个词（空格）';
    }
    dom.acceptBtn.hidden = p !== PHASE.RETRY;
    dom.manualRow.hidden = !(p === PHASE.PLAYER_TURN || p === PHASE.STAGGER || p === PHASE.FINISHER_LISTEN || p === PHASE.RETRY);
  }

  /* ── 阶段驱动 ───────────────────────────────────── */

  let driveTimer = 0;
  /** 已初始化过的阶段键，避免同一阶段重复初始化（例如重复生成弹幕） */
  let lastInitKey = null;
  /** 反馈面板已经为哪个「阶段+尝试」画过，避免每帧重复覆盖 */
  let feedbackDrawnFor = null;

  function phaseKey(b) {
    return `${b.phase}@${b.cycle}.${b.wave}.${b.staggerCount}.${b.attackSlot}`;
  }

  /** 允许同一阶段再次初始化（换局、主动重进时用） */
  function endPhaseInit() { lastInitKey = null; }

  /**
   * 进入某个阶段时做初始化。
   *
   * **这个函数不能被 fire-and-forget 调用。** 踩过的坑：
   * 它内部第一句就是 await，所以任何同步异常都会变成一个未处理的 Promise
   * rejection —— 结果是「阶段切过去了，但弹幕没生成、按钮不通、界面空白」，
   * 而且控制台里什么都看不到。这类静默失败极难排查，必须显式兜住。
   */
  function enterPhase(phase) {
    barrageReady = false;
    stopBarrageLoop();
    const key = phaseKey(battle);
    if (key === lastInitKey) return;
    lastInitKey = key;
    onPhaseEnter(phase).catch((e) => {
      warn(`阶段初始化失败：${phase}`, {
        error: e?.message ?? String(e),
        stack: String(e?.stack ?? '').split('\n').slice(0, 4).join(' | ')
      });
      // 初始化失败也要让玩家有路可走，而不是卡在一个空阶段里
      setFeedback('warn', '这一阶段没能正常开始', `这是程序问题，不是你的问题。已记录到运行日志。<br>${escapeHtml(e?.message ?? String(e))}`);
    });
  }

  // 位置上报节流：140ms 一次、任一轴变化超过 1.5% 才发，别把局域网刷爆。
  let lastMoveAt = 0;
  let lastMoveY = 0.86;
  let lastMoveX = 0.5;

  function drive() {
    driveTimer = requestAnimationFrame(drive);
    const prevPhase = battle.phase;
    if (onlineHook?.onMove) {
      const now = performance.now();
      const y = stage.state.playerY;
      const x = stage.state.playerX;
      if (now - lastMoveAt > 140 && (Math.abs(y - lastMoveY) > 0.015 || Math.abs(x - lastMoveX) > 0.015)) {
        lastMoveAt = now;
        lastMoveY = y;
        lastMoveX = x;
        onlineHook.onMove({ x, y });
      }
    }
    battle = reduce(battle, { type: 'tick', now: performance.now() });
    // stage 内部自己跑 rAF 判弹幕命中，命中后只往信箱里塞一个标记；
    // 消费必须在这里做 —— 之前没人接，弹幕穿身而过却什么都不发生。
    if (stage.events.pendingHit) {
      stage.events.pendingHit = false;
      // 联机也照常扣心（Boss 血由服务器裁定，但自己的心数是本地的）。
      // 早先联机「只做受击反馈不扣心」，玩家反馈「被攻击到不会掉血」—— 那是个 bug。
      battle = reduce(battle, { type: 'barrage-hit', now: performance.now() });
      stage.hitPlayer();
      bus.play('hurt');
      // 每次受击都留一条日志：玩家反馈「只掉一次」时能直接看这里
      log('受到弹幕攻击', { hp: battle.playerHp, phase: battle.phase });
      render();
    }
    if (battle.phase !== prevPhase) {
      consumeEvents();
      enterPhase(battle.phase);
      render();
    }
  }

  async function onPhaseEnter(phase) {
    switch (phase) {
      case PHASE.INTRO:
        // 台词**不能阻塞阶段推进**：/chat 不可达时 fetch 会一直挂到超时，
        // 玩家就卡在「开场」十几秒，界面上没有目标词、按钮也点不动。
        // 台词晚一点回来没关系，阶段必须立刻往前走。
        sayBoss('intro', { force: true });
        battle = reduce(battle, { type: 'intro-done', now: performance.now() });
        // 这里已经直接把阶段改成了「弹幕来袭」，drive() 的「阶段变了」分支
        // 检测不到这次变更（下一帧读到的 prevPhase 已是新值），
        // 所以必须在这里主动初始化下一阶段，否则弹幕永远不生成、界面停住。
        enterPhase(battle.phase);
        render();
        break;

      case PHASE.BARRAGE: {
        stage.state.mode = 'barrage';
        // ★ 在弹幕开始时就把本回合要念的词定下来，理由有两个：
        //   ① 弹幕上写的就是这个词的字，玩家躲弹幕时顺便先混个眼熟；
        //   ② 右侧「当前词汇」卡片在弹幕阶段就能显示，玩家有整个弹幕阶段
        //      预习这个词的拼音和 HSK 等级 —— 而不是轮到他才第一次看到。
        if (!currentWord) nextWord();
        // nextWord 是同步的，但它改了 currentWord，而上面那次 render()
        // 是在本函数（async）之前跑的，所以这里必须补一次卡片刷新，
        // 否则弹幕阶段右栏一直显示空。
        renderWordCard();
        // 新玩法：进来先安静，点黄色按钮才放一波。
        prepareBarrage();
        bus.play('barrage');
        await sayBoss('barrageStart');
        break;
      }

      case PHASE.PLAYER_TURN:
        stage.state.mode = 'idle';
        stage.clearShots();
        // 弹幕阶段已经选好词了；这里只在没有时才补选（例如软失败重来后）
        if (!currentWord) nextWord();
        await sayBoss('playerTurn');
        setFeedback('idle', '轮到你了', `念出「${currentWord?.cn ?? ''}」。念错不算失败 —— 系统会告诉你偏在哪里，并让你重念。`);
        break;

      case PHASE.STAGGER:
        stage.state.mode = 'stagger';
        stage.clearShots();
        if (!currentWord || battle.staggerHits > 0) nextWord();
        await sayBoss('stagger');
        setFeedback('great', 'Boss 僵直了！', '趁现在连续输出 —— 每次命中都会提高倍率。僵直超时也不会丢战果。');
        break;

      case PHASE.FINISHER_PROMPT:
        stage.state.mode = 'finisher';
        stage.clearShots();
        nextFinisher();
        await sayBoss('finisherPrompt', { force: true });
        setFeedback('great', '最后一击 —— 长难句', `把「${currentFinisher?.cn ?? ''}」整句念出来。长度按你的水平分级（难度 ${currentFinisher?.tier ?? 1}/3）。`);
        break;

      case PHASE.RESULT:
        stage.state.mode = 'idle';
        stage.clearShots();
        showResultPanel();
        break;

      case PHASE.RETRY:
        stage.state.mode = 'idle';
        showRetryPanel();
        break;

      case PHASE.FINISHER_RESULT:
        stage.state.mode = 'idle';
        showFinisherResult();
        break;

      case PHASE.SOFT_FAIL:
        stage.state.mode = 'idle';
        stage.clearShots();
        if (onlineHook) {
          // 联机：倒地不是重来，而是等队友救 —— 上报 down，别人的屏幕会弹出救援窗。
          setFeedback('warn', '你倒下了', '等队友念对字来救你。');
          if (dom.deadTitle) dom.deadTitle.textContent = '你倒下了';
          if (dom.deadRetry) dom.deadRetry.hidden = true;
          dom.deadOverlay.hidden = false;
          log('你倒下了：已通知队友，等他们念对字救你');
          try { onlineHook.onDown?.(true); } catch (e) { warn('上报倒地失败', { error: e?.message }); }
        } else {
          // 单人：弹窗确认，不再自动半血重来，由玩家决定是否再来一次
          setFeedback('warn', '你被打倒了', '');
          dom.deadOverlay.hidden = false;
          dom.deadRetry?.focus?.();
        }
        break;

      case PHASE.VICTORY:
        stage.state.mode = 'ko';
        stage.clearShots();
        bus.play('victory');
        await sayBoss('finisherGreat', { force: true });
        showVictoryPanel();
        break;

      default:
        break;
    }
  }

  function showResultPanel() {
    const r = lastResult;
    const e = r ? explain(r.evidence, { toneAccuracy: r.fused?.toneAccuracy ?? null }) : null;
    const j = battle.lastJudgement;
    const dmg = j?.damage ?? 0;
    const kindMap = { great: 'great', ok: 'ok', retry: 'warn' };
    if (!e) { clearFeedback(); return; }
    const focusNotes = (r.target.focus ?? [])
      .map((f) => FOCUS_INFO[f]?.zh)
      .filter(Boolean)
      .slice(0, 2)
      .join('　·　');
    // 逐字声调拆解：只在多音节且确实采到人声时展示
    const breakdown = (r.tone?.perSyllable?.length > 1)
      ? renderSyllableBreakdown(r.target, r.tone.perSyllable)
      : '';
    setFeedback(
      kindMap[e.tone] ?? 'ok',
      `${e.headline}　<span class="dmg">-${dmg}</span>`,
      e.detail,
      [
        breakdown,
        `判定 ${j?.label ?? '—'} · 综合 ${j?.score ?? 0}`,
        r.fused?.sources?.length ? `证据来源：${r.fused.sources.join(' + ')}` : '',
        focusNotes ? `要点：${focusNotes}` : '',
        r.evidence?.said ? `识别听到：${escapeHtml(r.evidence.said)}` : '识别没有返回内容（不计入你的错）'
      ].filter(Boolean).map((s) => `<div>${s}</div>`).join('')
    );
    dom.continueBtn.hidden = false;
  }

  function showRetryPanel() {
    const r = lastResult;
    const said = r?.evidence?.said;
    const hint = TONE_CONFUSION_HINTS[r?.evidence?.tags?.[0]] ?? null;
    const worst = r?.tone?.worstSyllable;
    const chars = [...String(r?.target?.cn ?? '')].filter((c) => /[\u4e00-\u9fff]/.test(c));
    // 明确指出错在第几个字 —— 这是逐音节评分存在的全部意义
    const worstNote = (worst && worst.recognized !== worst.target)
      ? `最需要改的是第 <b>${worst.index + 1}</b> 个字「${chars[worst.index] ?? ''}」：`
        + `你念成了第 ${worst.recognized} 声，应该是第 ${worst.target} 声。`
      : '';
    const breakdown = (r?.tone?.perSyllable?.length > 1)
      ? renderSyllableBreakdown(r.target, r.tone.perSyllable)
      : '';
    setFeedback(
      'warn',
      '结果不理想，但伤害已经算进去了',
      [
        r?.evidence?.voiceDetected
          ? '听到了你的声音，只是没对上目标词 —— 这不算你念错。'
          : '这一轮没有采到声音，系统不判你对错。',
        worstNote || (hint ?? ''),
        breakdown,
        said ? `识别听到：${escapeHtml(said)}` : '',
        nextActionHint(r?.evidence, battle.hintsShown)
      ].filter(Boolean).join('<br>'),
      `你可以点「再念一次」重录（不会消耗攻击位，已经打出的伤害也不会退回），或者点「就这样」继续。`
    );
    dom.continueBtn.hidden = true;
    dom.acceptBtn.hidden = false;
  }

  function showFinisherResult() {
    const j = battle.lastJudgement;
    const r = lastResult;
    const tone = r?.fused?.toneAccuracy;
    const tierKey = tone === null || tone === undefined ? 'finisherPoor' : tone >= 0.8 ? 'finisherGreat' : tone >= 0.5 ? 'finisherOk' : 'finisherPoor';
    sayBoss(tierKey, { force: true });
    setFeedback(
      tone >= 0.5 ? 'great' : 'ok',
      '长难句收招',
      [
        `综合 ${j?.score ?? 0} 分，造成 ${j?.damage ?? 0} 点伤害。`,
        r?.evidence?.missedChars?.length ? `漏念的字：${r.evidence.missedChars.join('')}` : '',
        '长句本来就难。按 CEFR 的形状，A2 水平「被要求重复」是常态，不是失败。'
      ].filter(Boolean).join('<br>')
    );
    dom.continueBtn.hidden = false;
  }

  /**
   * 进入下一关。
   *
   * 和「重开本关」（restartBtn 的常规路径）不是一回事：这里必须把
   * Boss、词池、终结技、统计一起换掉，否则第二关会继续用第一关的 pool、
   * 连已经念过的长句也不重置 —— 玩家会以为换了关，其实什么都没换。
   */
  function advanceBoss() {
    const nextId = nextBossId(boss.id);
    if (!nextId) return false;
    const nextIndex = BOSSES.findIndex((b) => b.id === nextId);
    if (nextIndex < 0) return false;

    campaignIndex = nextIndex;
    boss = BOSSES[campaignIndex];
    battle = createBattle({ bossId: boss.id, bossMaxHp: boss.hp });
    currentWord = null;
    currentFinisher = null;
    lastResult = null;
    targetTones = [];
    recentWordIds.length = 0;
    usedFinishers.length = 0;

    dom.restartBtn.hidden = true;
    dom.restartBtn.dataset.next = '';
    dom.restartBtn.textContent = '再来一局';
    stage.setBoss(boss);
    endPhaseInit();               // 新一关的阶段初始化记录必须清零
    clearFeedback();
    enterPhase(PHASE.INTRO);
    render();
    log('进入下一关', { act: campaignIndex + 1, boss: boss.id, hp: boss.hp });
    return true;
  }

  function showVictoryPanel() {
    const st = battle.stats;
    const nextId = nextBossId(boss.id);
    const nextBoss = nextId ? BOSSES_BY_ID.get(nextId) : null;
    setFeedback(
      'great',
      nextBoss ? `${boss.name} 倒下了！` : '全部通关 —— 三个 Boss 都被你打倒了',
      [
        `总尝试 ${st.attempts} 次，命中 ${st.hits} 次，伤害合计 ${st.damage}。`,
        st.mercyPasses ? `其中 ${st.mercyPasses} 次是系统主动放行 —— 这是设计，不是作弊。` : '',
        st.noVoice ? `有 ${st.noVoice} 次没采到声音，全部没有计分。` : '',
        nextBoss
          ? `第 ${campaignIndex + 2} 关是「${nextBoss.name}」：${nextBoss.tagline}`
          : '三关都过了。可以从第一关重来，也可以回听力练习里补最弱的那一组调。'
      ].filter(Boolean).join('<br>')
    );
    dom.continueBtn.hidden = true;
    dom.restartBtn.hidden = false;
    // 按钮的两副面孔：有下一关 = 过关，没有 = 重开整场战役
    dom.restartBtn.dataset.next = nextBoss ? '1' : '';
    dom.restartBtn.textContent = nextBoss
      ? `进入第 ${campaignIndex + 2} 关：${nextBoss.name} →`
      : '再来一局（从第 1 关）';
  }

  /* ── 诊断 ───────────────────────────────────────── */

  function collectDiagnostics() {
    const capDesc = capture.describe();
    const asrDesc = asr.describe();
    const checks = [
      {
        name: '麦克风',
        status: capDesc.granted ? (capDesc.isPreferredRate ? 'ok' : 'warn') : 'off',
        detail: capDesc.ready
          ? `${capDesc.sampleRate} Hz${capDesc.isPreferredRate ? '（理想）' : '（非 16kHz，识别质量会下降）'}`
          : '尚未授权'
      },
      {
        name: 'Vosk 离线识别',
        status: asrDesc.voskReady ? 'ok' : (asrDesc.voskLoading ? 'warn' : (settings.voskModelUrl ? 'warn' : 'off')),
        detail: asrDesc.voskReady
          ? `受限语法 ${asrDesc.voskGrammar ? `已启用（${asrDesc.voskCandidates} 个候选）` : '不可用，已退回自由识别'}`
          : (asrDesc.voskLoading
            ? (asrDesc.voskProgress ?? '正在加载…')
            : (asrDesc.voskError ?? (settings.voskModelUrl ? '已配置但未加载' : '未配置模型地址')))
      },
      {
        name: '识别通道',
        // 本地识别服务同样是「好」通道：它比浏览器内 Vosk 快两个数量级，
        // 之前这里只认 VOSK，导致本地服务被标成黄色 warn，看起来像降级。
        status: (asrDesc.active === ASR_PROVIDER.VOSK || asrDesc.active === ASR_PROVIDER.LOCAL)
          ? 'ok'
          : (asrDesc.active ? 'warn' : 'off'),
        detail: asrDesc.note || (asrDesc.active ?? '未选择')
      },
      {
        name: '腾讯云 SOE',
        status: soe.mode === SOE_MODE.PROXY ? 'ok' : soe.mode === SOE_MODE.MOCK ? 'warn' : 'off',
        detail: soe.describe().note
      },
      {
        name: '对话引擎',
        status: dialogue.mode === DIALOGUE_MODE.SCRIPTED ? 'ok' : 'ok',
        detail: dialogue.describe().note
      },
      {
        name: '音域校准',
        status: calibrated ? 'ok' : 'warn',
        detail: calibrated
          ? `${Math.round(range.lo)}–${Math.round(range.hi)} Hz（${range.semitones} 半音）`
          : '未校准，使用默认 90–230Hz'
      }
    ];
    return { checks, diagnostics: diagnostics.slice(-40), settings, soeStats: soe.stats, dialogueStats: dialogue.describe().stats };
  }

  /* ── 交互绑定 ───────────────────────────────────── */

  /**
   * 设置面板的绑定。
   *
   * 必须在这里（createApp 阶段）就绑好，而不是等 start()：
   * 开始页的「设置」按钮会在游戏启动前把表单挪进浮层让用户改，
   * 那时 bind() 还没跑过 —— 表单会显示，但按钮全都点不动。
   */
  function bindSettings() {
    dom.settingsForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      readSettingsForm();
      // 地址改了要让 provider 立刻知道，否则还得刷新页面才生效
      asr.setVoskModelUrl(settings.voskModelUrl);
      log('设置已保存');
      renderDiagnostics(dom, collectDiagnostics());
    });

    // 「填入默认」：省掉手打路径 —— 少一个字母就是五分钟白等
    dom.fillVoskUrl?.addEventListener('click', () => {
      settings.voskModelUrl = DEFAULT_VOSK_MODEL_URL;
      writeSettingsForm();
      saveSettings(settings);
      asr.setVoskModelUrl(settings.voskModelUrl);
      log(`已填入默认模型地址：${DEFAULT_VOSK_MODEL_URL}`);
      render();
    });

    // 加载反复失败时最常见的残留是「上次解包到一半的 IndexedDB」：
    // vosk 会直接读那半截缓存，然后报一个看不出所以然的错。
    // 清掉它再重来，比让用户去 DevTools 里手动删库现实得多。
    dom.clearVoskCache?.addEventListener('click', async () => {
      if (!('indexedDB' in window)) {
        log('这个浏览器没有 IndexedDB，无需清除');
        return;
      }
      let removed = 0;
      try {
        const dbs = await indexedDB.databases?.();
        for (const d of dbs ?? []) {
          if (/vosk/i.test(d.name ?? '')) {
            indexedDB.deleteDatabase(d.name);
            removed++;
          }
        }
      } catch (e) {
        warn('清除语音缓存失败', { error: e?.message ?? String(e) });
        return;
      }
      log(`已清除 ${removed} 个语音缓存，页面即将重新加载`);
      setTimeout(() => location.reload(), 400);
    });
  }

  function bind() {
    listeningPanel = mountListening(dom, {
      log,
      isBusy: () => LISTEN_BUSY_PHASES.includes(battle.phase),
    });

    dom.autoBarrage?.addEventListener('change', (e) => setAutoBarrage(e.target.checked));

    // 词卡左上角的小喇叭：点一下朗读当前词（内容每次重建，用事件委托）
    dom.wordCard?.addEventListener('click', (e) => {
      if (e.target.closest('.wc-speak')) { speakCurrentWord(); return; }
      // 候选词右边的喇叭：只朗读，不选中（要阻止冒泡到 .wc-result）
      const speakBtn = e.target.closest?.('.wc-result-speak');
      if (speakBtn) { speakText(speakBtn.dataset?.cn ?? speakBtn.closest?.('.wc-result')?.querySelector?.('.wc-result-cn')?.textContent); return; }
      // 定向模式：点候选项就锁定这个词；点「换词」回到搜索态
      const hit = e.target.closest?.('.wc-result');
      if (hit?.dataset?.id) { setGuidedWord(hit.dataset.id); return; }
      if (e.target.closest?.('.wc-change')) { setGuidedWord(null); renderWordCard(); }
    });
    dom.wordCard?.addEventListener('input', (e) => {
      if (!e.target.classList?.contains('wc-search-input')) return;
      clearTimeout(guidedSearchTimer);
      const q = e.target.value;
      guidedSearchTimer = setTimeout(() => renderGuidedHits(q), 160);
    });
    dom.wordCard?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      // 搜索框里回车 = 选第一条候选
      if (e.target.classList?.contains('wc-search-input')) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        dom.wordCard.querySelector?.('.wc-result')?.click?.();
        return;
      }
      // 候选词行（role=button）回车/空格 = 选中；喇叭上则只朗读
      const row = e.target.closest?.('.wc-result');
      if (!row) return;
      e.preventDefault();
      if (e.target.classList?.contains('wc-result-speak')) {
        speakText(e.target.dataset?.cn);
        return;
      }
      if (row.dataset?.id) setGuidedWord(row.dataset.id);
    });

    // 被打倒的弹窗：再来一次（半血原地）/ 回到开始页
    dom.deadRetry?.addEventListener('click', () => {
      dom.deadOverlay.hidden = true;
      battle = reduce(battle, { type: 'soft-retry', now: performance.now() });
      render();
    });
    dom.deadHome?.addEventListener('click', () => {
      // 「回到开始页」要真的回到开始页：清掉「已进过游戏」的标记再重载，
      // 否则刷新逻辑会把人又送回游戏里。
      try {
        sessionStorage.removeItem('tone-boss-started');
        sessionStorage.removeItem(MODE_KEY);
        sessionStorage.removeItem(GUIDED_KEY);
      } catch { /* ignore */ }
      location.reload();
    });

    dom.micBtn.addEventListener('click', () => {
      if (battle.phase === PHASE.BARRAGE) { onBarrageAction(); return; }
      if (listening.active) finishListening();
      else startListening();
    });
    dom.acceptBtn.addEventListener('click', () => {
      battle = reduce(battle, { type: 'accept-slot', now: performance.now() });
      consumeEvents(); render(); enterPhase(battle.phase);
    });
    dom.retryBtn.addEventListener('click', () => {
      battle = reduce(battle, { type: 'retry-slot', now: performance.now() });
      consumeEvents(); render();
    });
    dom.continueBtn.addEventListener('click', () => {
      battle = reduce(battle, { type: 'result-done', now: performance.now() });
      consumeEvents(); render(); enterPhase(battle.phase);
    });
    dom.restartBtn.addEventListener('click', () => {
      // 胜利面板上这个按钮可能是「进入下一关」，也可能是「再来一局」
      if (dom.restartBtn.dataset.next === '1' && advanceBoss()) return;
      if (dom.restartBtn.dataset.next !== '1' && nextBossId(boss.id) === null) {
        // 通关后重开：应从第 1 关开始，而不是卡在最后一个 Boss 上
        campaignIndex = 0;
        boss = BOSSES[0];
        stage.setBoss(boss);
      }
      battle = createBattle({ bossId: boss.id, bossMaxHp: boss.hp });
      lastResult = null;
      // 重开也要清掉上一局残留的题目与用过的长句，否则新一局第一题
      // 可能还是上一关的词（换关或跨关重开时尤其明显）
      currentWord = null;
      currentFinisher = null;
      targetTones = [];
      recentWordIds.length = 0;
      usedFinishers.length = 0;
      dom.restartBtn.hidden = true;
      dom.restartBtn.dataset.next = '';
      dom.restartBtn.textContent = '再来一局';
      endPhaseInit();               // 重开一局要把阶段初始化记录清掉
      enterPhase(PHASE.INTRO);
      render();
    });

    // 手动输入兜底：识别链路全挂时游戏仍然可玩
    dom.manualForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = dom.manualInput.value.trim();
      if (!text) return;
      dom.manualInput.value = '';
      const target = currentTarget();
      // 用「无音频 + 有文本」的方式走同一条判定路径：声调证据缺失，文本证据保留
      await evaluate({
        target,
        segment: { trace: [], samples: new Float32Array(0), sampleRate: capture.sampleRate || 16000, durationSec: 0 },
        asrOut: { text, manual: true }
      });
    });

    /**
     * 走位按键（WASD）。
     * 这里只记录「哪些键按着」，实际的位移推进在 stage 的 rAF 里按 dt 做 ——
     * 如果在这里直接挪坐标，按住不放只会动一次，松手也不会有惯性。
     */
    const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
    const moveKeys = new Set();
    const syncMoveKeys = () => {
      const x = (moveKeys.has('KeyD') ? 1 : 0) - (moveKeys.has('KeyA') ? 1 : 0);
      const y = (moveKeys.has('KeyS') ? 1 : 0) - (moveKeys.has('KeyW') ? 1 : 0);
      stage.setMoveVector(x, y);
    };

    // 空格：弹幕阶段 = 招架；玩家回合 = 开关录音
    document.addEventListener('keydown', (e) => {
      // 听力浮层开着时，键盘归它管：数字键选答案、Enter 下一题、Esc 关闭。
      // 这里必须让出去，否则空格会同时触发「开始录音」，把练习打断。
      if (listeningPanel?.isOpen()) return;

      if (MOVE_KEYS.has(e.code) && !isTyping(e.target)) {
        e.preventDefault();
        moveKeys.add(e.code);
        syncMoveKeys();
        return;
      }

      // Enter：继续。语音游戏里麦克风是前提，但键盘用户不该被卡住。
      // activeElement 是按钮时浏览器自己会 click，再处理一次就成了双击。
      if (e.code === 'Enter' && !isTyping(e.target) && document.activeElement?.tagName !== 'BUTTON') {
        const btn = [dom.acceptBtn, dom.continueBtn, dom.restartBtn].find((b) => b && !b.hidden && !b.disabled);
        if (btn) { e.preventDefault(); btn.click(); return; }
      }

      if (e.code === 'Space' && !isTyping(e.target)) {
        e.preventDefault();
        if (battle.phase === PHASE.BARRAGE) {
          onBarrageAction();
        } else if (battle.phase === PHASE.PLAYER_TURN || battle.phase === PHASE.STAGGER || battle.phase === PHASE.FINISHER_LISTEN) {
          startListening();
        } else if (listening.active) {
          finishListening();
        }
      }
      if (e.code === 'Escape' && listening.active) {
        listening.active = false;
        cancelAnimationFrame(listening.ticker);
        capture.stop();
        bus.duck(false);
        battle = reduce(battle, { type: 'cancel-mic', now: performance.now() });
        render(); enterPhase(battle.phase);
      }
    });

    document.addEventListener('keyup', (e) => {
      if (!MOVE_KEYS.has(e.code)) return;
      moveKeys.delete(e.code);
      syncMoveKeys();
    });

    // 切走窗口（Alt+Tab、点别的应用）时清空按键，否则回来角色会一直朝一个方向走 ——
    // keyup 丢了是最典型的「角色自己往右跑」来源。
    window.addEventListener('blur', () => {
      if (!moveKeys.size) return;
      moveKeys.clear();
      syncMoveKeys();
    });

    dom.calibBtn.addEventListener('click', () => startCalibration());
    dom.calibSkip.addEventListener('click', () => {
      range = finalizeRange(TONE_K.DEFAULT_LO, TONE_K.DEFAULT_HI);
      calibrated = false;
      dom.calibPanel.hidden = true;
      log('已跳过音域校准，使用默认 90–230Hz');
      render();
    });

    dom.loadVoskBtn.addEventListener('click', async () => {
      if (dom.loadVoskBtn.dataset.busy === '1') return;
      // 本地识别已启用时，这个按钮不该再触发浏览器内模型加载
      if (settings.asrLocalUrl) {
        log(`已启用本地识别服务（${settings.asrLocalUrl}），不需要加载浏览器内模型 —— 录音时会自动走本地服务。`);
        return;
      }
      // 缺 SDK / 缺地址时不必进入五分钟的长等待，直接说清楚该跑哪条命令
      if (window.__VOSK_MISSING__) {
        log('缺少 vendor/vosk.js —— 先运行 node tools/fetch-vosk-sdk.mjs，然后刷新页面');
        return;
      }
      if (!settings.voskModelUrl) {
        log('还没有配置模型地址 —— 先运行 node tools/fetch-vosk-model.mjs，再点「填入默认」');
        return;
      }
      dom.loadVoskBtn.dataset.busy = '1';
      dom.loadVoskBtn.disabled = true;
      // 加载可能要几分钟（32MB 模型解包进 IndexedDB），所以必须持续走表，
      // 否则用户会以为界面卡死了。
      const t0 = performance.now();
      const tick = setInterval(() => {
        const sec = Math.round((performance.now() - t0) / 1000);
        dom.loadVoskBtn.textContent = `加载中… 已等待 ${sec} 秒（首次较慢，请勿刷新）`;
      }, 1000);
      dom.loadVoskBtn.textContent = '加载中… 已等待 0 秒（首次较慢，请勿刷新）';
      try {
        const ok = await asr.vosk?.load();
        dom.loadVoskBtn.textContent = ok
          ? 'Vosk 已就绪 ✓'
          : `加载失败，点此重试（${asr.vosk?.state.error ?? '未知原因'}）`;
        log(ok ? 'Vosk 加载成功' : 'Vosk 加载失败', { error: asr.vosk?.state.error ?? null });
        if (!ok) log('如果反复失败：先点设置里的「清除语音缓存」，再重新加载一次');
      } finally {
        clearInterval(tick);
        dom.loadVoskBtn.disabled = false;
        dom.loadVoskBtn.dataset.busy = '0';
        render();
      }
    });

    dom.stage.addEventListener('pointerdown', (ev) => {
      const rect = dom.stage.getBoundingClientRect();
      const y = (ev.clientY - rect.top) / rect.height;
      if (battle.phase === PHASE.BARRAGE) {
        // 还没开打时，点击 = 确认开始；开打后点弹幕附近 = 尝试招架
        if (barrageReady) { startBarrage(); return; }
        stage.parryInput();
        return;
      }
      if (y > 0.5) startListening();
    });

    window.addEventListener('resize', () => stage.fit());
    // 切走标签页时安全收尾，避免留下悬挂的麦克风
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && listening.active) finishListening();
    });
  }

  /* ── 音域校准 ───────────────────────────────────── */

  async function startCalibration() {
    dom.calibPanel.hidden = false;
    dom.calibStage.textContent = '第一步 / 共两步';
    dom.calibTitle.textContent = '用你最低的音，拖长说「啊——」';
    dom.calibDesc.textContent = '约 2 秒。不用压到难受，自然的低音就行。';
    dom.calibGo.disabled = false;
    dom.calibGo.textContent = '开始采集低音';
    let lowSamples = null;

    dom.calibGo.onclick = async () => {
      if (!lowSamples) {
        dom.calibGo.disabled = true;
        dom.calibGo.textContent = '采集中…';
        const collected = [];
        await capture.start(range);
        const t0 = performance.now();
        await new Promise((resolve) => {
          const tick = () => {
            const f = capture.state.lastFrame;
            if (f && f.f0 > 0) collected.push(f.f0);
            dom.calibMeter.style.width = `${Math.min(100, ((performance.now() - t0) / 2000) * 100)}%`;
            if (performance.now() - t0 >= 2000) return resolve();
            requestAnimationFrame(tick);
          };
          tick();
        });
        capture.stop();
        const clean = collected.filter((f) => f > 0).sort((a, b) => a - b);
        if (clean.length < 10) {
          dom.calibDesc.textContent = '这次没采到足够的声音。靠近麦克风，拖长说「啊——」再试一次。';
          dom.calibGo.disabled = false;
          dom.calibGo.textContent = '重试低音';
          return;
        }
        lowSamples = clean[Math.floor((clean.length - 1) * 0.2)];
        dom.calibStage.textContent = '第二步 / 共两步';
        dom.calibTitle.textContent = '现在用你最高的音，同样说「啊——」';
        dom.calibDesc.textContent = '不要喊，喊出来会破音，评测也会失真。';
        dom.calibGo.disabled = false;
        dom.calibGo.textContent = '开始采集高音';
        dom.calibGo.dataset.stage = 'high';
        return;
      }

      dom.calibGo.disabled = true;
      dom.calibGo.textContent = '采集中…';
      const collected = [];
      await capture.start(range);
      const t0 = performance.now();
      await new Promise((resolve) => {
        const tick = () => {
          const f = capture.state.lastFrame;
          if (f && f.f0 > 0) collected.push(f.f0);
          if (performance.now() - t0 >= 2000) return resolve();
          requestAnimationFrame(tick);
        };
        tick();
      });
      capture.stop();
      const clean = collected.filter((f) => f > 0).sort((a, b) => a - b);
      const hi = clean.length >= 10 ? clean[Math.floor((clean.length - 1) * 0.8)] : null;
      range = finalizeRange(lowSamples, hi);
      calibrated = true;
      settings.rangeLo = range.lo;
      settings.rangeHi = range.hi;
      saveSettings(settings);
      dom.calibTitle.textContent = '校准完成';
      dom.calibDesc.textContent = `你的音域：${Math.round(range.lo)}–${Math.round(range.hi)} Hz（${range.semitones} 半音）。所有评分都以你自己的音域为基准，而不是母语者的固定值。`;
      dom.calibGo.textContent = '开始战斗';
      dom.calibGo.onclick = () => { dom.calibPanel.hidden = true; render(); };
      log('音域校准完成', range);
      render();
    };
  }

  /* ── 设置表单 ───────────────────────────────────── */

  function readSettingsForm() {
    const f = dom.settingsForm;
    settings.voskModelUrl = f.voskModelUrl.value.trim();
    settings.asrLocalUrl = (f.asrLocalUrl?.value ?? '').trim();
    asr.setLocalUrl(settings.asrLocalUrl);
    const nextTts = (f.ttsLocalUrl?.value ?? '').trim();
    if (nextTts !== settings.ttsLocalUrl) {
      settings.ttsLocalUrl = nextTts;
      ttsBase = nextTts;
      ttsProbed = false;
      ttsFailedAt = 0;
      probeLocalTts();
    } else {
      settings.ttsLocalUrl = nextTts;
    }
    if (f.ttsVoice?.value) {
      settings.ttsVoice = f.ttsVoice.value;
      ttsVoice = settings.ttsVoice;
    }
    if (f.asrChoice) settings.asrChoice = f.asrChoice.value || '';
    settings.soeMode = f.soeMode.value;
    settings.soeEndpoint = f.soeEndpoint.value.trim() || '/soe';
    settings.soeScoreCoeff = Number(f.soeScoreCoeff.value) || 1.0;
    settings.dialogueMode = f.dialogueMode.value;
    settings.dialogueEndpoint = f.dialogueEndpoint.value.trim() || '/chat';
    saveSettings(settings);
    soe.mode = settings.soeMode;
    soe.config.endpoint = settings.soeEndpoint;
    soe.config.scoreCoeff = Math.max(1, Math.min(4, settings.soeScoreCoeff));
    dialogue.mode = settings.dialogueMode;
    dialogue.config.endpoint = settings.dialogueEndpoint;
  }

  function writeSettingsForm() {
    const f = dom.settingsForm;
    f.voskModelUrl.value = settings.voskModelUrl ?? '';
    if (f.asrLocalUrl) f.asrLocalUrl.value = settings.asrLocalUrl ?? '';
    if (f.ttsLocalUrl) f.ttsLocalUrl.value = settings.ttsLocalUrl ?? '';
    if (f.ttsVoice) f.ttsVoice.value = settings.ttsVoice ?? 'zh-CN-XiaoxiaoNeural';
    if (f.asrChoice) f.asrChoice.value = settings.asrChoice ?? '';
    f.soeMode.value = settings.soeMode ?? SOE_MODE.MOCK;
    f.soeEndpoint.value = settings.soeEndpoint ?? '/soe';
    f.soeScoreCoeff.value = String(settings.soeScoreCoeff ?? 1.0);
    f.dialogueMode.value = settings.dialogueMode ?? DIALOGUE_MODE.SCRIPTED;
    f.dialogueEndpoint.value = settings.dialogueEndpoint ?? '/chat';
  }

  /* ── 启动 ───────────────────────────────────────── */

  function start() {
    mountPanels(dom);
    writeSettingsForm();
    bind();
    stage.setBoss(boss);
    stage.start();
    // 常开麦克风：在用户点击「开始游戏」的手势里初始化一次（浏览器只认手势）
    Promise.resolve(capture.init?.())
      // 只 init 不 start 的话，采集循环（requestAnimationFrame）根本不会跑，
      // onFrame 永不触发 —— 常开麦克风会看起来"已开启"却永远听不到声音。
      .then(() => capture.start?.(range))
      .then(() => { alwaysOn = true; log('麦克风常开：弹幕阶段说话即录入'); })
      .catch((e) => warn('麦克风初始化失败（常开模式不可用）', { error: e?.message ?? String(e) }));
    // 首次进入不再自动弹校准：它会盖住「开始」按钮，玩家点了没反应
    if (!calibrated) log('尚未校准音域，使用默认 90–230 Hz；需要校准点右上角「重新校准音域」');
    clearFeedback();
    render();
    drive();
    log('游戏启动', {
      settings: { ...settings, /* 不记录任何密钥 —— 本作前端不持有密钥 */ },
      bosses: BOSSES.map((b) => b.id)
    });
    enterPhase(battle.phase);
  }

  /**
   * 停止所有常驻循环并释放麦克风。
   * 必须存在：drive() 用的是 requestAnimationFrame，没有停止路径的话
   * 页面卸载或测试结束时都会留下悬挂的循环和未释放的音频设备。
   */
  function stop() {
    cancelAnimationFrame(driveTimer);
    driveTimer = 0;
    cancelAnimationFrame(listening.ticker);
    listening.active = false;
    try { capture.dispose(); } catch { /* ignore */ }
    try { asr.dispose(); } catch { /* ignore */ }
    // 停掉之前先把走位向量归零：stage 的帧循环一停，最后那个方向会一直留着
    try { stage.setMoveVector(0, 0); } catch { /* ignore */ }
    try { stage.stop(); } catch { /* ignore */ }
    try { bus.stopMusic(); } catch { /* ignore */ }
    try { listeningPanel?.dispose(); } catch { /* ignore */ }
    listeningPanel = null;
  }

  /**
   * 调试/自动化用：把战斗干净地推到指定阶段。
   *
   * 存在的理由：端到端测试需要"从玩家回合开始测录音链路"，但如果测试
   * 自己在外部直接改 `battle.phase`，就会绕过 enterPhase ——
   * 于是弹幕不生成、阶段永远推进不了（我踩过这个坑，排查了很久）。
   * 与其让测试去篡改内部状态，不如让游戏自己提供一个受控的跳转口。
   *
   * @param {string} phase PHASE 里的阶段名
   * @param {{playerHp?:number, bossId?:string}} [opt] bossId 会连同 Boss、词池、长句一起切换
   */
  function debugJumpTo(phase, opt = {}) {
    // 拼错阶段名时不能静默通过：battle.phase 会被设成一个谁都不认识的字符串，
    // 阶段初始化不执行、题目也不出，现场只表现为「画面空着」。
    if (!PHASE_SET.has(phase)) {
      throw new Error('debugJumpTo: 未知阶段「' + phase + '」，可用：' + [...PHASE_SET].join(', '));
    }
    // 支持直接跳到某一关（测试用）：换 Boss 时必须整体重置，不能只改 phase
    if (opt.bossId && BOSSES_BY_ID.has(opt.bossId) && opt.bossId !== boss.id) {
      campaignIndex = BOSSES.findIndex((b) => b.id === opt.bossId);
      boss = BOSSES[campaignIndex];
      battle = createBattle({ bossId: boss.id, bossMaxHp: boss.hp });
      currentWord = null;
      currentFinisher = null;
      targetTones = [];
      recentWordIds.length = 0;
      usedFinishers.length = 0;
      stage.setBoss(boss);
    }
    battle = { ...battle, phase, deadline: 0, hitsThisWave: 0 };
    if (opt.playerHp) battle.playerHp = opt.playerHp;
    // 清掉阶段初始化的去重标记，确保 enterPhase 一定会真的执行
    endPhaseInit();
    feedbackDrawnFor = null;
    if (phase === PHASE.BARRAGE) stage.clearShots();
    if (phase === PHASE.PLAYER_TURN || phase === PHASE.STAGGER || phase === PHASE.FINISHER_LISTEN) {
      if (!currentWord) nextWord();
    }
    // 终结技相关阶段要另外准备长句，否则卡片上会是空的
    if (isFinisherPhase(phase) && !currentFinisher) nextFinisher();
    enterPhase(phase);
    // 冒烟脚本依赖「跳进 barrage 就有弹幕」：这里替它按下开始
    if (phase === PHASE.BARRAGE) startBarrage();
    render();
    return { phase: battle.phase, word: currentWord?.cn ?? null, finisher: currentFinisher?.cn ?? null };
  }

  return {
    start, stop, debugJumpTo, setHskLevel, setHskSystem, setAsrChoice,
    /** 识别方式的当前选择（'' / 'online' / 'offline' / 'manual'），首次进入时用来决定要不要问 */
    getAsrChoice: () => settings.asrChoice || '',
    // 本机已经跑着本地识别服务时，第一次进游戏没必要再问识别方式。
    hasLocalAsr: () => Boolean(settings.asrLocalUrl),
    setGuidedMode, setGuidedWord,
    /** 错题复习：传入到期词条 id 数组，开一轮连续复习 */
    startReview, reviewPending,
    setOnlineHook, applyRemoteHit, applyRemoteWord, setWordByCn, getWord, setPeers, setSelfSlot, resetLayout,
    setRescueHook, reviveSelf,
    /** 情景对话的「先听一遍」要用同一套音源（本地神经语音 → 浏览器语音） */
    speakText,
    /** 调试/测试用：看识别链路当前选的是谁（本地服务 / 浏览器内 Vosk / Web Speech） */
    get asr() { return asr; },
    get battle() { return battle; },
    get stage() { return stage; },
    /** 调试/测试用：直接看内部变量（只读，别用它改状态） */
    get __debug() {
      return {
        word: currentWord,
        recent: recentWordIds.slice(),
        poolLen: boss.pool?.length ?? -1,
        bossId: boss.id,
        lastInitKey,
        vocabSize: VOCAB_BY_ID.size,
        nextWordCalls,
      };
    },
    /** 战役进度（测试与调试用：不要靠读 DOM 猜当前第几关） */
    get campaign() { return { index: campaignIndex, total: BOSSES.length, bossId: boss.id, nextBossId: nextBossId(boss.id) }; },
    log, diagnostics
  };
}

/* ─────────────── 辅助 ─────────────── */

function phaseLabel(p) {
  const map = {
    [PHASE.INTRO]: '开场',
    [PHASE.BARRAGE]: '弹幕来袭',
    [PHASE.PLAYER_TURN]: '你的回合',
    [PHASE.LISTENING]: '录音中',
    [PHASE.RESULT]: '结算',
    [PHASE.RETRY]: '可以重念',
    [PHASE.STAGGER]: 'Boss 僵直',
    [PHASE.FINISHER_PROMPT]: '终结技准备',
    [PHASE.FINISHER_LISTEN]: '终结技',
    [PHASE.FINISHER_RESULT]: '终结技结算',
    [PHASE.VICTORY]: '胜利',
    [PHASE.SOFT_FAIL]: '被打倒（原地重来）'
  };
  return map[p] ?? p;
}

function hintText(level) {
  return [
    '提示等级 0：只有拼音',
    '提示等级 1：给你声调曲线',
    '提示等级 2：给你发音要点 + 慢速示范',
    '提示等级 3：逐音节拆解，并允许跳过判定'
  ][Math.min(level, 3)];
}

function isFinisherPhase(p) {
  return p === PHASE.FINISHER_LISTEN || p === PHASE.FINISHER_PROMPT || p === PHASE.FINISHER_RESULT;
}

function isTyping(el) {
  const tag = el?.tagName?.toLowerCase();
  return tag === 'input' || tag === 'textarea' || el?.isContentEditable;
}

/**
 * 词条拼音 → 每个汉字的目标声调。
 *
 * 拼音按音节带空格（shuì jiào），所以能一段对一字，逐字评分才生效。
 * 儿化词例外：「哪儿 nǎr」两个字只有一个音节，硬对齐会把「儿」错算成前一个字，
 * 这类词退回整词评分（只用首音节）。
 */
function syllableTones(pinyin, cn) {
  const parts = String(pinyin ?? '').split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const chars = [...String(cn ?? '')].filter((c) => /[\u4e00-\u9fff]/.test(c));
  if (chars.length && parts.length !== chars.length) return [toneNumber(parts[0])];
  return parts.map(toneNumber);
}

/** 从带调号拼音里取声调数字 */
function toneNumber(syl) {
  const m = String(syl).match(/[1-5]$/);
  if (m) return Number(m[1]);
  for (const ch of String(syl)) {
    const t = { 'ā': 1, 'á': 2, 'ǎ': 3, 'à': 4, 'ē': 1, 'é': 2, 'ě': 3, 'è': 4, 'ī': 1, 'í': 2, 'ǐ': 3, 'ì': 4, 'ō': 1, 'ó': 2, 'ǒ': 3, 'ò': 4, 'ū': 1, 'ú': 2, 'ǔ': 3, 'ù': 4, 'ǖ': 1, 'ǘ': 2, 'ǚ': 3, 'ǜ': 4 }[ch];
    if (t) return t;
  }
  // 没有调号就是轻声（觉得 jué de 的 de、便宜 pián yi 的 yi）。
  // 早先返回 1 会把轻声音节误判成第一声，学习者永远「念错」。
  return 5;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * 采集必需的 DOM 节点。
 *
 * 这里刻意**不做「缺一个就抛异常」**。原因是这条教训来自一次真实的白屏：
 * collectDom 因为 #manualRow 不存在而抛错，整个应用连初始化都没完成，
 * 用户看到的是一片空白 —— 一个次要元素缺失导致游戏完全不可用，这不可接受。
 *
 * 现在的策略分两层：
 *   · CORE 里的节点缺失 -> 仍然抛错。这些是应用的结构性依赖，
 *     静默降级只会让后面出现更难查的 undefined 错误。
 *   · 其余节点缺失 -> 记一条诊断并给一个安全的空壳元素，
 *     游戏继续跑，同时诊断面板里能看到到底缺了什么。
 *
 * @param {Document|Element} root
 * @param {(msg:string, data?:any)=>void} [log]
 */
function collectDom(root, log = () => {}) {
  /** 结构性依赖：缺了就真的没法运行 */
  const CORE = ['stage', 'feedback', 'micBtn', 'settingsForm', 'calibPanel'];

  /** 所有会被引用的 id */
  const IDS = [
    'stage', 'bossLine', 'feedback', 'bossHpText', 'bossHpBar', 'bossHpFill', 'phaseLabel',
    'slotLabel', 'staggerLabel', 'cycleLabel', 'hintLabel', 'micBtn', 'micHint', 'autoBarrage',
    'acceptBtn', 'retryBtn', 'continueBtn', 'restartBtn', 'manualRow', 'manualForm',
    'manualInput', 'settingsForm', 'calibPanel', 'calibStage', 'calibTitle', 'calibDesc',
    'calibGo', 'calibSkip', 'calibMeter', 'calibBtn', 'loadVoskBtn', 'fillVoskUrl', 'clearVoskCache', 'deadOverlay', 'deadRetry', 'deadHome', 'deadTitle', 'diagBody',
    'diagNotes', 'logBody', 'bossName', 'actLabel', 'wordCard', 'wordCardTitle',
    'listenBtn', 'listenPanel', 'listenStep', 'listenDesc', 'listenScore',
    'listenPlay', 'listenChoices', 'listenFeedback', 'listenClose',
    'listenNext', 'listenRestart', 'listenCard'
  ];

  /**
   * 别名：HTML 里用了别的 id 时兜住。
   * 手动输入那块早期是 #manualForm 包着 #manualRow，顺序反过；
   * 这里两者互为别名，任何一种写法都能工作。
   */
  const ALIAS = {
    manualRow: ['manualForm'],
    manualForm: ['manualRow']
  };

  const missingCore = [];
  const missingOptional = [];

  const find = (id) => {
    const direct = root.querySelector(`#${id}`);
    if (direct) return direct;
    for (const alt of ALIAS[id] ?? []) {
      const el = root.querySelector(`#${alt}`);
      if (el) {
        log(`DOM 别名生效：#${id} 不存在，改用 #${alt}`);
        return el;
      }
    }
    return null;
  };

  const out = {};
  for (const id of IDS) {
    const el = find(id);
    if (el) { out[id] = el; continue; }
    if (CORE.includes(id)) { missingCore.push(id); continue; }
    missingOptional.push(id);
    // 安全空壳：不会让任何 dom.x.hidden = ... 之类的写法炸掉
    out[id] = {
      __missing: true,
      tagName: 'DIV',
      style: {},
      dataset: {},
      classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
      addEventListener() {},
      removeEventListener() {},
      appendChild(c) { return c; },
      prepend() {},
      remove() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      focus() {},
      set innerHTML(v) { /* 丢弃 */ },
      get innerHTML() { return ''; },
      set textContent(v) { /* 丢弃 */ },
      get textContent() { return ''; },
      set value(v) { /* 丢弃 */ },
      get value() { return ''; },
      hidden: true,
      disabled: true
    };
  }

  if (missingCore.length) {
    throw new Error(
      `页面缺少结构性 DOM 节点：${missingCore.map((i) => '#' + i).join(', ')}。`
      + `这通常说明 index.html 与 src/app.js 版本不匹配。`
    );
  }
  if (missingOptional.length) {
    // 不抛错，但必须留痕 —— 否则"某块 UI 一直不出现"会变成很难查的问题
    log(`⚠ 有 ${missingOptional.length} 个可选 DOM 节点缺失，相关 UI 将不可用：`
      + missingOptional.map((i) => '#' + i).join(', '));
  }
  return out;
}

export { PHASE, DEFAULT_SETTINGS };
