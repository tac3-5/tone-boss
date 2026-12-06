/**
 * Canvas 战斗舞台 —— 弹幕、Boss 演出、声波可视化。
 *
 * 美术是「程序化绘制 + 一张可选立绘」：没有立绘时全部用 Canvas 画，
 * 有立绘（assets/boss-*.jpg）时把它按圆角矩形裁切后贴在 Boss 躯体上。
 * 无论哪种情况，游戏都保持零外部依赖、纯静态。
 *
 * 两个来自实测经验的交互决定：
 *
 *  1. **录音时必须压低音乐与音效。** Skyrim 的 Kinect 龙吼演示里，公开记录的
 *     失败原因就是「游戏内的雨声和音箱把玩家的人声盖住了」。茶杯头风格的音轨
 *     是满的，如果不 duck，识别错误率会在最关键的瞬间飙升。
 *     所以录音窗口内要把主音量降到 25%。
 *
 *  2. **弹幕必须有一眼可见的可招架标记。** 借鉴《只狼》的「危」字样：
 *     可招架的项目用明显的颜色 + 外圈，不可招架的不加标记。
 *     标记不清的即时判定只会变成纯粹的挫败感。
 */

const PALETTE = {
  bg0: '#131017',
  bg1: '#2a1f35',
  cream: '#f7f0e4',
  gold: '#f2c14e',
  red: '#e4572e',
  green: '#66c97a',
  blue: '#6cb6ff',
  purple: '#a06cd5',
  dim: '#3d3149'
};

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{onParry?:(good:boolean)=>void, log?:(m:string,d?:any)=>void}} [opt]
 */
export function createStage(canvas, opt = {}) {
  const log = opt.log ?? (() => {});
  const ctx = canvas.getContext('2d');
  const state = {
    /** 舞台模式：idle | barrage | listen | stagger | finisher | ko */
    mode: 'idle',
    /** 本波弹幕 */
    shots: [],
    /**
     * 画面布局：
     *   side —— 角色在左、Boss 在右，弹幕横穿（单人模式，默认）
     *   top  —— 角色在正下方、Boss 在正上方，弹幕自上而下（联机模式）
     */
    layout: 'side',
    /** 招架判定区（横版是左侧竖带，竖版是下方横带） */
    parryBand: { left: 0.07, right: 0.31, top: 0, bottom: 1 },
    /** 角色站位（画布比例）：默认在左侧正中央，判定带中央 */
    playerX: 0.19,
    playerY: 0.55,
    /** 联机时队友的小人：{ name, x, y, color }，由 app.setPeers 灌进来 */
    peers: [],
    playerHp: 3,
    playerMaxHp: 3,
    /** 受击时间戳：画角色时用来做 220ms 的变红闪 */
    playerHurtAt: 0,
    bossHp: 1,
    bossHue: 280,
    /** 立绘是否为「抠好的透明 PNG」—— 是则不铺底板、不做圆角裁剪 */
    bossTransparent: false,
    bossShake: 0,
    bossExpression: 'idle',
    /** 录音时的实时音量（0..1），用于画声波 */
    micLevel: 0,
    micTrace: [],
    /** 命中/受击的闪光 */
    flash: null,
    /** 目标词（显示在 Boss 面前，让玩家知道要念什么） */
    target: null,
    combo: 0,
    t: 0,
    rafId: 0,
    running: false,
    shake: 0
  };

  /* ─────────────── Boss 立绘 ─────────────── */

  /**
   * 立绘相关参数。
   *
   * 这张猫图是竖版图片（约 3:4），而且是**猫脸特写**：耳朵在左右边角上。
   * 所以刻意**不用圆形裁剪** —— 圆裁会把两只耳朵整个切掉，
   * 反而看不出是哪只猫。改用圆角矩形，轮廓完整、也还融得进画面。
   */
  const ART = {
    /** 立绘高度 = bodyR 的倍数。bodyR 约等于原来的球体半径，所以 2.4 倍 ≈ 视觉大小不变 */
    heightFactor: 2.4,
    /** 圆角占宽度比例 */
    cornerRadius: 0.12,
    /**
     * 透明人像的高度倍数。
     * 抠像立绘是**半身照**，同倍数下人物只占画幅的一半，Boss 会显得没气势；
     * 猫脸立绘是特写，本来就顶满画幅。所以透明立绘单独放大。
     */
    transparentHeightFactor: 3.2,
    /** 默认立绘路径（相对 index.html，构建时 web/assets -> dist/assets） */
    /**
   * 兜底立绘：某个 Boss 没写 art 字段时用它。
   * 三个 Boss 各自有 art（见 core/levels.js 的 BOSSES），这里只是保险。
   */
  defaultSrc: 'assets/boss-portrait-v2.png'
  };

  /**
   * 立绘状态。加载失败时**自动回退**到程序化绘制的球体 Boss ——
   * 少一张图绝不能让画布空掉。
   * 注意 `typeof Image === 'undefined'` 的保护：Node 测试环境里没有 Image。
   */
  const bossArt = { img: null, ready: false, src: '', failed: false };

  /**
   * 设置 Boss 立绘。
   * @param {string} src 相对 index.html 的路径；传空字符串则回退到程序化绘制
   * @returns {boolean} 是否开始加载
   */
  function setBossImage(src) {
    const target = src ?? ART.defaultSrc;
    if (!target) {
      bossArt.ready = false;
      bossArt.img = null;
      bossArt.src = '';
      return false;
    }
    if (typeof Image === 'undefined') {
      // Node / 无 DOM 环境：静默跳过，drawBoss 会用程序化绘制
      bossArt.src = target;
      return false;
    }
    if (bossArt.src === target && (bossArt.ready || bossArt.img)) return true;

    bossArt.src = target;
    bossArt.ready = false;
    bossArt.failed = false;
    const img = new Image();
    img.onload = () => {
      bossArt.img = img;
      bossArt.ready = true;
      log('Boss 立绘已加载', { src: target, w: img.naturalWidth, h: img.naturalHeight });
    };
    img.onerror = () => {
      bossArt.failed = true;
      bossArt.ready = false;
      log('Boss 立绘加载失败，回退程序化绘制', { src: target });
    };
    img.src = target;
    bossArt.img = img;
    return true;
  }

  // 构造时自动加载默认立绘
  setBossImage(ART.defaultSrc);

  let W = 640, H = 360, dpr = 1;

  function fit() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    W = Math.max(320, rect.width || 640);
    H = Math.max(180, rect.height || 360);
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { W, H };
  }

  /* ─────────────── 弹幕 ─────────────── */

  /**
   * 弹幕节奏参数 —— 全部集中在这里，想改手感只改这个对象。
   *
   * ── 为什么把速度调得这么慢 ──
   * 早期参数下，弹幕穿过招架判定带只要 **56 毫秒**，而人类的视觉反应时间
   * 约 250 毫秒 —— 也就是说判定带实际上根本来不及反应，招架全靠瞎猜。
   * 这对语言学习游戏是致命的：玩家的注意力会被弹幕榨干，
   * 就没有余力去看弹幕上写的是什么字了。
   *
   * 现在的目标：
   *   · 一个弹幕从出现落到地面约 3 秒（第一波）；
   *   · 穿过判定带约 1.2 秒，给足反应时间；
   *   · 而且弹幕高度错开，形成一条约 6 秒的"弹雨"，而不是齐刷刷一起落。
   */
  const TUNE = {
    /** 弹幕从右边界飞到判定带右缘所需秒数（第 1 波）。数值越大越慢。 */
    baseCrossSeconds: 3.0,
    /** 每往后一波加快多少秒（负数 = 更快） */
    perWaveSpeedup: 0.35,
    /** 每往后一轮加快多少秒 */
    perCycleSpeedup: 0.25,
    /** 最慢/最快的穿越秒数下限与上限，避免轮次多了之后失控 */
    minCrossSeconds: 1.9,
    maxCrossSeconds: 4.0,
    /** 判定带在画布宽度里的左缘与宽度（角色站在带中央） */
    bandLeft: 0.07,
    bandWidth: 0.24,
    /** 弹幕出生点：贴近 Boss 右侧，视觉上是从它身上发出来的攻击 */
    spawnX: 0.88,
    /** 出生点到判定带左缘的归一化距离 */
    travel: 0.81,
    /** 一发弹幕的纵向漂移幅度 */
    driftY: 0.02
  };

  const isTop = () => state.layout === 'top';

  /** 设置判定带（画布尺寸或布局变化后调用） */
  function applyParryBand() {
    state.parryBand = isTop()
      // 竖版：底部一条横带，弹幕从上往下穿过；左右几乎铺满，角色在带里横向躲。
      ? { left: 0.10, right: 0.90, top: 0.58, bottom: 0.90 }
      // 横版：左侧竖带铺满全高（判定只看 x，上下边框必须接到柱子两端）
      : { left: TUNE.bandLeft, right: TUNE.bandLeft + TUNE.bandWidth, top: 0, bottom: 1 };
  }
  applyParryBand();

  /* ─────────────── 角色走位 ─────────────── */

  /**
   * WASD 走位参数。
   *
   * 速度用「每秒移动多少画布比例」而不是像素：画布会被 fit() 重算尺寸，
   * 用像素的话换个窗口大小手感就变了。
   * 活动范围刻意只给左半边（maxX 0.52）—— 右边是 Boss 的地盘，
   * 让人物跑进立绘里既遮挡又容易和血条打架。
   */
  const PLAYER_MOVE = {
    speedX: 0.42,
    speedY: 0.34,
    minX: 0.06,
    maxX: 0.46,
    minY: 0.18,
    maxY: 0.86
  };
  /**
   * 走位边界：横版只能待在左半幅（右边是 Boss 的地盘）；
   * 竖版在下方横带里左右躲，A/D 与 W/S 都能用。
   */
  const MOVE_BOX = {
    side: { minX: PLAYER_MOVE.minX, maxX: PLAYER_MOVE.maxX, minY: PLAYER_MOVE.minY, maxY: PLAYER_MOVE.maxY },
    top: { minX: 0.08, maxX: 0.92, minY: 0.70, maxY: 0.94 }
  };
  const moveBox = () => MOVE_BOX[isTop() ? 'top' : 'side'];
  let moveVec = { x: 0, y: 0 };

  /**
   * 设置移动方向（各自 -1..1）。
   *
   * 职责划分：app 层只负责「哪些键按着」，这里负责「每帧走多远」。
   * 推进放在 stage 自己的 rAF 里，速度才和帧率无关；
   * 如果让 app 每次 keydown 挪一次，按住不放就完全走不动。
   */
  function setMoveVector(x, y) {
    moveVec = {
      x: Math.max(-1, Math.min(1, Number(x) || 0)),
      y: Math.max(-1, Math.min(1, Number(y) || 0))
    };
  }

  /**
   * Boss 站位：画面右侧。
   * 角色在左、Boss 在右，中间与上方留给词卡和弹幕。
   * 半径同时从 0.17 缩到 0.125 —— 不缩的话右半边会被立绘占满，角色没有活动空间。
   */
  const BOSS_ANCHOR = { x: 0.76, y: 0.5, radius: 0.13 };
  /** 竖版：Boss 在正上方居中，比横版略小，给下方判定带留空间 */
  const BOSS_ANCHOR_TOP = { x: 0.5, y: 0.24, radius: 0.115 };
  const bossAnchor = () => (isTop() ? BOSS_ANCHOR_TOP : BOSS_ANCHOR);

  function stepPlayer(dt) {
    if (!moveVec.x && !moveVec.y) return;
    const box = moveBox();
    // lockX 只给「并排站」的场景用；联机现在放开 A/D，lockX 为 null。
    if (Number.isFinite(state.lockX)) state.playerX = state.lockX;
    else state.playerX = Math.max(box.minX, Math.min(box.maxX,
      state.playerX + moveVec.x * PLAYER_MOVE.speedX * dt));
    state.playerY = Math.max(box.minY, Math.min(box.maxY,
      state.playerY + moveVec.y * PLAYER_MOVE.speedY * dt));
  }

  /**
   * 切换布局。会顺带把判定带、站位、弹幕清干净 ——
   * 横版残留的弹幕坐标在竖版里会出现在奇怪的位置。
   */
  function setLayout(layout) {
    const next = layout === 'top' ? 'top' : 'side';
    if (state.layout === next) return next;
    state.layout = next;
    state.shots = [];
    applyParryBand();
    if (next === 'top') {
      // 竖版：正下方居中，面朝上方的 Boss
      state.playerX = 0.5;
      state.playerY = 0.86;
    } else {
      state.playerX = TUNE.bandLeft + TUNE.bandWidth / 2;
      state.playerY = 0.55;
    }
    return next;
  }

  /**
   * 生成一波弹幕。
   * @param {Object} cfg
   * @param {number} cfg.wave        第几波（1..3），影响密度与速度
   * @param {number} cfg.cycle       第几轮，影响难度
   * @param {string} [cfg.label]     弹幕上写的字（用目标词的字，顺便让玩家看字形）
   * @param {() => number} [cfg.rng]
   */
  function spawnWave(cfg = {}) {
    const wave = cfg.wave ?? 1;
    const cycle = cfg.cycle ?? 1;
    const rng = cfg.rng ?? Math.random;
    const label = cfg.label ?? '';
    const top = isTop();
    // 横版（单人）：每波 8 个白色弹幕（纯躲避），双数波掺 1 个红色（写目标字）。
    // 竖版（联机）：每波 9 白 + 2 红。之前 14 白 + 2 红铺满整条带，像一堵墙，
    // 玩家反馈「太密、没地方躲」—— 数量降下来，槽位留出 6 个空档。
    const WHITE_COUNT = top ? 9 : 8;
    const redCount = top ? 2 : (wave % 2 === 0 ? 1 : 0);
    const count = WHITE_COUNT + redCount;
    const band = state.parryBand;

    // 穿越秒数：波次/轮次越大越快，但夹在上下限内
    const crossSec = Math.max(
      TUNE.minCrossSeconds,
      Math.min(TUNE.maxCrossSeconds, TUNE.baseCrossSeconds - TUNE.perWaveSpeedup * (wave - 1) - TUNE.perCycleSpeedup * (cycle - 1))
    );
    // 横版向左飞，竖版自上而下：两种布局都让「出生点 → 判定带边缘」正好 crossSec 秒
    const vx = top ? 0 : -(TUNE.travel / crossSec);
    const topSpawnY = band.top - 0.30;
    const vyTop = (band.bottom - topSpawnY) / crossSec;

    // 竖版横向怎么排：不能把弹幕均匀铺满整条带 —— 那样是一堵没有
    // 缝隙的墙，「躲」就不存在了。改成把带子切成 count+6 个槽位
    // （11 个弹幕 → 17 个槽，至少空 6 格），白弹幕随机占空槽，
    // 两个红弹幕固定占最右两格，从 Boss 右侧过来。
    const TOP_SLOTS_EXTRA = 6;
    let topSlotOf = null;
    if (top) {
      const slotCount = count + TOP_SLOTS_EXTRA;
      const pool = [];
      for (let i = 0; i < slotCount - redCount; i += 1) pool.push(i);
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
      }
      const whites = pool.slice(0, count - redCount).sort((a, b) => a - b);
      topSlotOf = [...whites, slotCount - 2, slotCount - 1];
    }

    state.shots = [];
    for (let i = 0; i < count; i++) {
      // 红色弹幕放在这一波的最后，让它从白色弹雨里穿出来
      const isRed = i >= count - redCount;
      let x;
      let y;
      let vy;
      if (top) {
        // 槽位中心 + 一点抖动；高度也随机错开，让弹幕分批落下而不是齐刷刷一排
        x = 0.10 + ((topSlotOf[i] + 0.5) / (count + TOP_SLOTS_EXTRA)) * 0.80 + (rng() - 0.5) * 0.02;
        y = topSpawnY + rng() * 0.30;
        vy = vyTop;
      } else {
        const spread = (i / count) * 0.6;
        x = TUNE.spawnX + spread * 0.4;
        y = Math.max(0.14, Math.min(0.86, state.playerY + (rng() - 0.5) * 0.55));
        vy = (rng() - 0.5) * TUNE.driftY;
      }
      state.shots.push({
        kind: isRed ? 'red' : 'white',
        x, y, vx, vy,
        r: isRed ? 22 : 15 + rng() * 3,
        parryable: isRed,
        // 整词写在弹幕上（m10072）：以前只取 label[0]，两个字的词只能看到一个字
        text: isRed ? String(label || '') : '',
        // 红弹幕不旋转：胶囊里是整词，转起来读不出来
        spin: isRed ? 0 : (rng() - 0.5) * 2,
        rot: 0,
        inBand: false
      });
    }
    state.mode = 'barrage';
    return state.shots;
  }

  /**
   * 推进弹幕一帧。
   * @param {number} dt 秒
   * @returns {{result:'hit', shot:object}|null}
   */
  function stepBarrage(dt) {
    if (state.mode !== 'barrage') return null;
    let event = null;
    const band = state.parryBand;
    const top = isTop();
    /** 越过判定带时，横向/纵向多近才算砸中角色（画布比例） */
    const HIT_RADIUS_Y = 0.085;
    const HIT_RADIUS_X = 0.075;
    for (const s of state.shots) {
      if (s.dead) continue;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.rot += s.spin * dt;
      if (top) {
        // 红色弹幕在横带内部时标记，玩家这时念出来才算消掉
        s.inBand = s.kind === 'red' && s.y >= band.top && s.y <= band.bottom;
        if (s.y > band.bottom) {
          s.dead = true;
          // 只有横向落在角色身上才算打中：横向走位就是「躲」
          if (Math.abs(s.x - state.playerX) <= HIT_RADIUS_X) {
            event = event ?? { result: 'hit', shot: s };
          }
        }
      } else {
        s.inBand = s.kind === 'red' && s.x >= band.left && s.x <= band.right;
        if (s.x < band.left) {
          s.dead = true;
          // 越过判定带之后，只有落在角色附近才算打中。
          // 不加这一句，WASD 就只是画面上的位移：站哪儿都会被砸，「躲」就不存在了。
          if (Math.abs(s.y - state.playerY) <= HIT_RADIUS_Y) {
            event = event ?? { result: 'hit', shot: s };
          }
        }
      }
    }
    state.shots = state.shots.filter((s) => !s.dead);
    return event;
  }

  /** 玩家尝试招架某个可招架弹幕（必须在判定带内才有效） */
  function tryParry() {
    const band = state.parryBand;
    const top = isTop();
    // 横版看 x 是否进入左侧竖带；竖版看 y 是否进入下方横带
    const candidates = state.shots.filter((s) => {
      if (!s.parryable || s.dead) return false;
      return top
        ? (s.y >= band.top - 0.06 && s.y <= band.bottom + 0.06)
        : (s.x >= band.left - 0.06 && s.x <= band.right + 0.06);
    });
    if (!candidates.length) return { ok: false, reason: 'no-target' };
    // 横版最靠左的优先；竖版最靠下（最接近角色）的优先
    candidates.sort((a, b) => (top ? b.y - a.y : a.x - b.x));
    const s = candidates[0];
    s.dead = true;
    state.flash = { color: PALETTE.gold, t: 0.35, kind: 'parry' };
    state.shake = Math.min(state.shake + 4, 12);
    if (opt.onParry) opt.onParry(true);
    return { ok: true, shot: s };
  }

  function clearShots() {
    state.shots = [];
    events.pendingHit = false;
  }

  /* ─────────────── 反馈 ─────────────── */

  /** 命中 Boss：抖动 + 闪光 */
  function hitBoss(tier = 'partial') {
    state.bossShake = 0.35;
    state.bossExpression = 'hurt';
    state.shake = Math.min(state.shake + 6, 16);
    state.flash = {
      color: tier === 'exact' ? PALETTE.gold : tier === 'nomatch' ? PALETTE.blue : PALETTE.green,
      t: 0.4,
      kind: tier
    };
  }

  /** 玩家被打 */
  function hitPlayer() {
    state.shake = Math.min(state.shake + 8, 18);
    // 只让角色自己红一下（用户要的是「角色变红一瞬」），
    // 不再整屏闪红 —— 全屏红会把场景和弹幕一起吞掉，反而看不清发生了什么。
    state.playerHurtAt = performance.now();
  }

  function setTarget(target) { state.target = target; }

  /** 联机时锁住自己的横坐标（服务器分配的槽位），传 null 解锁。 */
  function setLockX(x) {
    state.lockX = Number.isFinite(x) ? x : null;
    if (Number.isFinite(x)) state.playerX = x;
  }

  /** 联机时把队友坐标灌进来；传空数组就清掉。 */
  function setPeers(list) {
    state.peers = Array.isArray(list) ? list.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)) : [];
  }

  /** 实时麦克风音量与基频轨迹 */
  function setMic(level, f0) {
    state.micLevel = Math.max(0, Math.min(1, level));
    if (f0 > 0) {
      state.micTrace.push(f0);
      if (state.micTrace.length > 90) state.micTrace.shift();
    } else if (state.micTrace.length) {
      state.micTrace.push(0);
      if (state.micTrace.length > 90) state.micTrace.shift();
    }
  }

  function setBoss(boss) {
    state.bossHp = 1;
    if (!boss) return;
    if (boss.hue !== undefined) state.bossHue = boss.hue;
    state.bossTransparent = Boolean(boss.artTransparent);
    // 换关要换立绘：三关共用一张图的话，玩家根本分不清自己在打谁。
    // art 缺失时回落到默认图，不算错误（老存档/测试用的精简 Boss 也能跑）。
    setBossImage(boss.art || ART.defaultSrc);
  }

  /* ─────────────── 绘制 ─────────────── */

  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (state.shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake);
    }

    drawBackground();
    // 白色弹幕先画、Boss 后画：从它身后飞出来。红色弹幕带整词，
    // 必须画在 Boss 之上 —— 否则经过立绘的那一秒字会被整个吞掉（m10072）。
    drawShots('white');
    drawBoss();
    drawShots('red');
    drawParryBand();
    drawPlayer();
    // 队友画在自己之后：万一重叠，自己的小人永远在最上层，不会被队友盖住
    drawPeers();
    drawMic();
    drawFlash();
    ctx.restore();

    if (state.flash) {
      state.flash.t -= 1 / 60;
      if (state.flash.t <= 0) state.flash = null;
    }
    if (state.shake > 0) state.shake = Math.max(0, state.shake - 22 / 60);
    if (state.bossShake > 0) state.bossShake = Math.max(0, state.bossShake - 1 / 60);
  }

  function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, state.mode === 'stagger' ? '#3a2233' : PALETTE.bg1);
    g.addColorStop(1, PALETTE.bg0);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    const halo = ctx.createRadialGradient(W / 2, H * 0.28, 10, W / 2, H * 0.28, H * 0.75);
    halo.addColorStop(0, `hsla(${state.bossHue},60%,45%,0.28)`);
    halo.addColorStop(1, 'hsla(0,0%,0%,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);
  }

  /**
   * 画立绘图：投影底板 + 圆角裁剪 + 描边，
   * 受击叠红光、僵直叠金光，让状态一眼可见。
   */
  function drawBossArt(img, artW, artH, staggering) {
    const x = -artW / 2;
    const y = -artH / 2;
    const rad = artW * ART.cornerRadius;

    // ── 透明立绘（抠好的 PNG）──
    // 不铺投影底板、不做圆角裁剪：底板一铺，透明区域立刻变回一个深色矩形，
    // 等于白抠。受击/僵直也不能整块蒙色（蒙色会把人物周围涂成色块），
    // 改用「边缘发光」—— shadowBlur 只沿着不透明像素的轮廓外扩。
    if (state.bossTransparent) {
      const hurt = state.bossExpression === 'hurt';
      if (hurt || staggering) {
        ctx.save();
        ctx.shadowColor = hurt ? 'rgba(228,87,46,0.95)' : 'rgba(242,193,78,0.9)';
        ctx.shadowBlur = 28;
        ctx.drawImage(img, x, y, artW, artH);
        ctx.restore();
      }
      ctx.drawImage(img, x, y, artW, artH);
      if (staggering) drawStaggerFrame(x, y, artW, artH, artW * 0.06);
      return;
    }

    // 投影底板：把立绘从背景里"抬"起来
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = 'rgba(15,12,20,0.9)';
    roundRect(ctx, x, y, artW, artH, rad);
    ctx.fill();
    ctx.restore();

    // 图片本体
    ctx.save();
    roundRect(ctx, x, y, artW, artH, rad);
    ctx.clip();
    ctx.drawImage(img, x, y, artW, artH);
    if (state.bossExpression === 'hurt') {
      ctx.fillStyle = 'rgba(228,87,46,0.34)';
      ctx.fillRect(x, y, artW, artH);
    } else if (staggering) {
      ctx.fillStyle = 'rgba(242,193,78,0.20)';
      ctx.fillRect(x, y, artW, artH);
    }
    ctx.restore();

    // 描边
    ctx.strokeStyle = PALETTE.dim;
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, artW, artH, rad);
    ctx.stroke();
  }

  /** 僵直时把立绘框起来（矩形版虚线框，对应程序化 Boss 的虚线圈） */
  function drawStaggerFrame(x, y, w, h, rad) {
    const pad = 10 + Math.sin(state.t * 6) * 3;
    ctx.strokeStyle = PALETTE.gold;
    ctx.lineWidth = 3;
    ctx.setLineDash([9, 7]);
    roundRect(ctx, x - pad, y - pad, w + pad * 2, h + pad * 2, rad + pad);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /**
   * 程序化绘制的 Boss —— 立绘不可用时的回退，也是最初的形态。
   * 存在的意义：少一张图不能让 boss 消失。
   */
  function drawBossProcedural(bodyR) {
    const bodyGrad = ctx.createRadialGradient(-bodyR * 0.3, -bodyR * 0.3, bodyR * 0.15, 0, 0, bodyR);
    bodyGrad.addColorStop(0, `hsl(${state.bossHue},70%,62%)`);
    bodyGrad.addColorStop(1, `hsl(${state.bossHue},65%,32%)`);
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(0, 0, bodyR, 0, Math.PI * 2);
    ctx.fill();

    const eyeY = -bodyR * 0.12;
    const eyeDx = bodyR * 0.36;
    const eyeR = bodyR * (state.bossExpression === 'hurt' ? 0.1 : 0.17);
    ctx.fillStyle = PALETTE.cream;
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(sx * eyeDx, eyeY, eyeR, 0, Math.PI * 2);
      ctx.fill();
    }
    const look = state.mode === 'listen' ? 0 : Math.sin(state.t * 1.5) * 0.25;
    ctx.fillStyle = '#1b1420';
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(sx * eyeDx + look * eyeR, eyeY, eyeR * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#1b1420';
    ctx.lineWidth = Math.max(2, bodyR * 0.06);
    ctx.beginPath();
    if (state.bossExpression === 'hurt') {
      ctx.arc(0, bodyR * 0.42, bodyR * 0.22, Math.PI, 0, true);
    } else {
      ctx.arc(0, bodyR * 0.24, bodyR * 0.34, 0.15 * Math.PI, 0.85 * Math.PI);
    }
    ctx.stroke();
  }

  function drawBoss() {
    const anchor = bossAnchor();
    const cx = W * anchor.x;
    const cy = H * anchor.y;
    const r = Math.min(W, H) * anchor.radius;
    const sh = state.bossShake > 0 ? (Math.random() - 0.5) * 10 * (state.bossShake / 0.35) : 0;

    ctx.save();
    ctx.translate(cx + sh, cy);

    const bodyR = r * (state.bossExpression === 'hurt' ? 0.92 : 1);
    const staggering = state.mode === 'stagger' || state.mode === 'finisher';
    const img = bossArt.ready ? bossArt.img : null;
    const useArt = Boolean(img && img.naturalWidth > 0);

    // 画完之后要把"立绘顶部"留给血条，两条路径各自报告自己的顶部
    let topY;
    if (useArt) {
      const artH = bodyR * (state.bossTransparent ? ART.transparentHeightFactor : ART.heightFactor);
      const artW = artH * (img.naturalWidth / img.naturalHeight);
      drawBossArt(img, artW, artH, staggering);
      topY = -artH / 2;
      if (staggering) drawStaggerFrame(-artW / 2, -artH / 2, artW, artH, artW * ART.cornerRadius);
    } else {
      // 立绘还没加载好（刷新后首帧常见）或加载失败：**留空**，不再画程序化替身。
      // 之前这里会回退成一个手绘球体，玩家看到的就是「一个不是我做的 Boss」，
      // 而且只在刷新后的头几帧出现 —— 这正是用户反馈的「有概率变成别的东西」。
      // 宁可空 100~300ms，也不要画一个不是这个 Boss 的图形。
      topY = -bodyR;
    }

    // 血条：位置跟着立绘顶部走，避免立绘变大时被盖住
    const barW = Math.min(W * 0.5, 300);
    const barH = 9;
    const bx = -barW / 2;
    const by = topY - 26;
    ctx.fillStyle = '#0e0b12';
    roundRect(ctx, bx, by, barW, barH, 4);
    ctx.fill();
    const hpGrad = ctx.createLinearGradient(bx, 0, bx + barW, 0);
    hpGrad.addColorStop(0, PALETTE.red);
    hpGrad.addColorStop(1, PALETTE.gold);
    ctx.fillStyle = hpGrad;
    roundRect(ctx, bx, by, Math.max(0, barW * state.bossHp), barH, 4);
    ctx.fill();
    ctx.strokeStyle = PALETTE.dim;
    ctx.lineWidth = 1;
    roundRect(ctx, bx, by, barW, barH, 4);
    ctx.stroke();

    ctx.restore();
  }

  function drawShots(kind = null) {
    for (const s of state.shots) {
      if (kind && s.kind !== kind) continue;
      const x = s.x * W;
      const y = s.y * H;
      ctx.save();
      ctx.translate(x, y);

      const isRed = s.kind === 'red';
      if (!isRed) ctx.rotate(s.rot * 0.4);

      const base = isRed ? PALETTE.red : '#f2ede2';
      const glow = isRed ? 'rgba(228,87,46,0.5)' : 'rgba(242,237,226,0.35)';

      ctx.shadowColor = glow;
      ctx.shadowBlur = isRed ? 18 : 10;

      if (isRed) {
        // 红色弹幕画成「胶囊」：宽度按整词撑开，字全部写在上面。
        // 以前是固定半径的圆 + 首字，两个字以上的词只能看到一个（m10072）。
        const text = s.text || '';
        const fontSize = Math.round(s.r * 1.05);
        ctx.font = `700 ${fontSize}px "Songti SC","SimSun",serif`;
        const textW = text ? ctx.measureText(text).width : 0;
        const h = s.r * 2;
        const w = Math.max(h, textW + s.r * 1.4);
        ctx.fillStyle = base;
        ctx.beginPath();
        roundRect(ctx, -w / 2, -h / 2, w, h, h / 2);
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.strokeStyle = PALETTE.cream;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        roundRect(ctx, -w / 2 - 5, -h / 2 - 5, w + 10, h + 10, (h + 10) / 2);
        ctx.stroke();

        if (text) {
          ctx.fillStyle = '#1b1420';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, 0, 1);
        }
      } else {
        ctx.fillStyle = base;
        ctx.beginPath();
        ctx.arc(0, 0, s.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.restore();
    }

  }

  // 判定框一直画（开场之后）：之前只在「有可招架弹幕」时才画，
  // 玩家在「你的回合」看不到框，会以为判定线消失了。
  // 判定区只画**两条平行的贯穿虚线**，不封口（m06437：不要做成圈，把上下连起来）。
  // 横版：两条竖线从上贯通到下；竖版：两条横线从左贯通到右。
  // 两端各留 1px，否则起点落在画布边缘，线宽会被裁掉一半。
  function drawParryBand() {
    if (state.mode === 'intro') return;
    const band = state.parryBand;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,119,200,0.45)';
    ctx.setLineDash([10, 8]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (isTop()) {
      const y0 = band.top * H;
      const y1 = band.bottom * H;
      ctx.moveTo(1, y0); ctx.lineTo(W - 1, y0);
      ctx.moveTo(1, y1); ctx.lineTo(W - 1, y1);
    } else {
      const x0 = band.left * W;
      const x1 = band.right * W;
      ctx.moveTo(x0, 1); ctx.lineTo(x0, H - 1);
      ctx.moveTo(x1, 1); ctx.lineTo(x1, H - 1);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  /** 联机队友：同款小人，换成各自的颜色，头顶挂名字。 */
  function drawPeers() {
    if (!state.peers || !state.peers.length) return;
    const s = Math.max(1.2, Math.min(2.4, Math.min(W, H) / 300));
    const font = '600 ' + Math.round(11 * s) + 'px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    for (const p of state.peers) {
      const x = p.x * W;
      const y = p.y * H;
      const color = p.color || PALETTE.gold;
      ctx.save();
      // 影子
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(x, y + 10 * s, 18 * s, 5.5 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      if (p.down) {
        // 倒地：横躺、去色，名字后标「倒地」——左侧救援弹窗之外，画面上也要看得出来
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = '#9a8fa4';
        ctx.beginPath();
        ctx.ellipse(x, y - 3 * s, 20 * s, 7 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.arc(x + 21 * s, y - 4 * s, 7 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.font = font;
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(10,8,14,0.75)';
        ctx.fillText(p.name + ' 倒地', x + 1, y - 33 * s + 1);
        ctx.fillStyle = '#e4572e';
        ctx.fillText(p.name + ' 倒地', x, y - 33 * s);
        ctx.restore();
        continue;
      }
      // 身体 + 头，比自己的小人略透明，视觉上「在后排」
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = color;
      roundRect(ctx, x - 8 * s, y - 14 * s, 16 * s, 22 * s, 5 * s);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y - 22 * s, 9.5 * s, 0, Math.PI * 2);
      ctx.fill();
      // 朝向点（朝 Boss）
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#1b1420';
      ctx.beginPath();
      ctx.arc(x + 4.5 * s, y - 23 * s, 1.8 * s, 0, Math.PI * 2);
      ctx.fill();
      // 名字：先描一层暗色底再上色，压在深紫背景上也看得清
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = 'rgba(10,8,14,0.75)';
      ctx.fillText(p.name, x + 1, y - 33 * s + 1);
      ctx.fillStyle = color;
      ctx.fillText(p.name, x, y - 33 * s);
      ctx.restore();
    }
  }

  function drawPlayer() {
    const x = state.playerX * W;
    const y = H * state.playerY;
    // 画布越大角色越大：固定 9px 的圆在大屏上只是一个小点，
    // 有了 WASD 之后玩家需要一眼找到自己在哪。
    const s = Math.max(1.2, Math.min(2.4, Math.min(W, H) / 300));
    ctx.save();

    // 心形血量固定在左上角（HUD），不随角色移动。
    // 掉掉的心不消失，而是画成「碎掉」：暗色心 + 一道裂纹。
    for (let i = 0; i < state.playerMaxHp; i++) {
      const hx = 14 + i * 22;
      const alive = i < state.playerHp;
      ctx.globalAlpha = alive ? 1 : 0.3;
      ctx.fillStyle = alive ? PALETTE.red : '#5a3a3a';
      heart(ctx, hx, 14, 9);
      if (!alive) {
        ctx.globalAlpha = 0.8;
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(hx - 4, 7);
        ctx.lineTo(hx + 1, 13);
        ctx.lineTo(hx - 2, 20);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // 影子：让人物有「站在地面上」的重量感，上下移动时也更清楚自己在哪一层
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.beginPath();
    ctx.ellipse(x, y + 10 * s, 18 * s, 5.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // 受击后 220ms 内角色整体变红（一瞬），给「被打到」一个即时反馈
    const hurt = performance.now() - state.playerHurtAt < 220;
    const body = hurt ? '#e4572e' : (state.mode === 'listen' ? PALETTE.gold : PALETTE.cream);
    ctx.fillStyle = body;
    // 身体：圆角矩形，比原来的直角块更像一个「人」
    roundRect(ctx, x - 8 * s, y - 14 * s, 16 * s, 22 * s, 5 * s);
    ctx.fill();
    // 头
    ctx.beginPath();
    ctx.arc(x, y - 22 * s, 9.5 * s, 0, Math.PI * 2);
    ctx.fill();
    // 面朝右（Boss 那一侧）：一个朝向点，静止时也能看出人物朝哪
    ctx.fillStyle = '#1b1420';
    ctx.beginPath();
    // 竖版面朝上（朝向 Boss），横版面朝右
    if (isTop()) ctx.arc(x, y - 26 * s, 1.8 * s, 0, Math.PI * 2);
    else ctx.arc(x + 4.5 * s, y - 23 * s, 1.8 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 目标词卡整块不再绘制（用户 m11112：把整个词卡去掉）。
  // 目标词仍然存在于 state.target，弹幕字与判定都照旧用它；
  // 玩家看词的地方改回右侧「当前词汇」卡片与红色弹幕上的字。

  /** 录音时的实时声波 —— 让玩家立刻看到「系统在听」 */
  function drawMic() {
    if (state.mode !== 'listen') return;
    const h = 26;
    const y = H - h - 6;
    const x0 = 14;
    const x1 = W - 14;
    ctx.save();
    ctx.fillStyle = 'rgba(19,16,23,0.6)';
    roundRect(ctx, x0 - 6, y - 6, x1 - x0 + 12, h + 12, 8);
    ctx.fill();
    ctx.strokeStyle = PALETTE.blue;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const n = state.micTrace.length;
    const l80 = Math.log(80), l350 = Math.log(350);
    for (let i = 0; i < n; i++) {
      const v = state.micTrace[i];
      const px = x0 + (i / Math.max(1, n - 1)) * (x1 - x0);
      const norm = v > 0 ? Math.max(0, Math.min(1, (Math.log(v) - l80) / (l350 - l80))) : 0;
      const py = y + h - norm * h;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawFlash() {
    if (!state.flash) return;
    const a = Math.max(0, state.flash.t / 0.4) * 0.35;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = state.flash.color;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  /* ─────────────── 主循环 ─────────────── */

  /**
   * 由 stage 自己维护的事件信箱。
   *
   * 原因：stage 内部有独立的 rAF 循环在调 stepBarrage，它返回的"被打中"事件
   * 没有人接。如果就那样丢掉，玩家会看到弹幕穿过身体却什么都不发生 ——
   * 战斗数值和画面不一致是最难查的一类 bug。
   * 所以改成：stage 把事件写进这个信箱，app 的 drive 循环负责消费并具名处理。
   */
  const events = { pendingHit: false };

  let last = 0;
  function frame(ts) {
    if (!state.running) return;
    state.rafId = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
    last = ts;
    state.t += dt;
    stepPlayer(dt);
    if (state.mode === 'barrage') {
      const ev = stepBarrage(dt);
      if (ev && ev.result === 'hit') events.pendingHit = true;
    }
    draw();
  }

  function start() {
    if (state.running) return;
    fit();
    state.running = true;
    last = 0;
    state.rafId = requestAnimationFrame(frame);
  }

  function stop() {
    state.running = false;
    cancelAnimationFrame(state.rafId);
  }

  /** 招架快捷键（空格/点击）的统一入口，带冷却，防止连点刷判定 */
  let lastParryAt = 0;
  function parryInput(now = performance.now()) {
    if (now - lastParryAt < 180) return { ok: false, reason: 'cooldown' };
    lastParryAt = now;
    return tryParry();
  }

  return {
    state, events, start, stop, fit, draw,
    spawnWave, stepBarrage, tryParry, parryInput, clearShots,
    setMoveVector, setPeers, setLockX, PLAYER_MOVE, setLayout,
    hitBoss, hitPlayer, setTarget, setMic, setBoss, setBossImage,
    get shots() { return state.shots; },
    /** 立绘状态（诊断面板用）：用的是图片还是回退到程序化绘制 */
    get art() { return { src: bossArt.src, ready: bossArt.ready, failed: bossArt.failed }; },
    describe() {
      return {
        mode: state.mode,
        shots: state.shots.length,
        bossHp: state.bossHp,
        micLevel: state.micLevel,
        ready: state.running,
        art: bossArt.ready ? 'image' : (bossArt.failed ? 'fallback(procedural)' : 'loading')
      };
    }
  };
}

/* ─────────────── 绘制小工具 ─────────────── */
/* 注意：这些是独立函数，必须显式接收 ctx 作为第一个参数。
   不要写成依赖 `this` 的方法 —— 模块作用域下 this 是 undefined。 */

function roundRect(c, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

function heart(c, cx, cy, size) {
  c.beginPath();
  c.moveTo(cx, cy + size * 0.35);
  c.bezierCurveTo(cx - size, cy - size * 0.5, cx - size * 0.5, cy - size * 1.1, cx, cy - size * 0.35);
  c.bezierCurveTo(cx + size * 0.5, cy - size * 1.1, cx + size, cy - size * 0.5, cx, cy + size * 0.35);
  c.fill();
}
