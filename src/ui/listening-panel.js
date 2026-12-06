/**
 * 听力先行模式 —— 界面层（DOM + 音频）。
 *
 * 分三层职责，和项目其它模块保持一致：
 *   1. core/listening.js   纯逻辑（出题 / 判分 / 统计），可在 Node 里测；
 *   2. 本文件              把逻辑接到 DOM，并负责「怎么发声」；
 *   3. app.js              只决定「什么时候能进来」。
 *
 * 为什么发声要分两路：
 *   · 首选 Web Speech（系统中文语音包）—— 自然、带真实声调；
 *   · 没有中文语音包 / 浏览器不支持时，用 Web Audio 合成按声调轮廓变化
 *     的谐波音作为降级。合成音不像人声，但**声调轮廓是对的**，
 *     用来练「听辨四声」仍然成立，而且会明确告知用户降级了。
 *   两路都没有时，练习仍然能进行（只能靠听不见来判断是不行的，
 *   所以要如实告知，而不是假装成功）。
 *
 * 交互约定：练习入口只在「战斗间隙」可用（isBusy 由 app.js 注入）。
 * 理由很实际：战斗中弹幕仍在推进，盖一层练习浮层会让玩家白白掉心，
 * 而玩家在练习时根本看不到弹幕。与其做一个半吊子的暂停，不如把入口
 * 放在结算、开场、重来这些本来就在等待的阶段。
 */

import {
  buildToneGroups, makeRound, judgeChoice, summarize, weakestGroup, ROUND_SIZE
} from '../core/listening.js';
import { TONE_NAME, TONE_TIP } from '../core/pinyin.js';

/** 声调轮廓（1 / 2 / 3 / 4 声的相对基频），用于降级合成音 */
const SYNTH_CONTOUR = {
  1: [1.0, 1.0],
  2: [0.55, 1.0],
  3: [0.55, 0.32, 0.55],
  4: [1.0, 0.35],
};

/**
 * 挂载听力练习。
 *
 * @param {Record<string, any>} dom collectDom() 的结果
 * @param {{log?:Function, isBusy?:() => boolean}} [opts]
 * @returns {{open:Function, close:Function, dispose:Function, isOpen:() => boolean}}
 */
export function mountListening(dom, { log = () => {}, isBusy = () => false } = {}) {
  const groups = buildToneGroups();
  const state = {
    round: null,
    records: [],          // [{ok, round}]
    answered: false,
    finished: false,
  };

  let playing = false;
  let warnedNoVoice = false;
  let audioCtx = null;
  let disposed = false;
  let voicePromise = null;

  /* ── 小工具 ─────────────────────────────────────── */

  const el = (name) => (dom[name] && !dom[name].__missing ? dom[name] : null);

  function setFeedback(html, tone = 'idle') {
    const box = el('listenFeedback');
    if (!box) return;
    box.className = `listen-feedback ${tone}`;
    box.innerHTML = html;
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  /**
   * TONE_TIP 是纯文本资源（命令行/日志里也会用），强调写作 **x**。
   * 直接塞进 innerHTML 会把星号显示出来，所以先转义再做这一层转换。
   */
  const emphasize = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

  /* ── 音频：首选 Web Speech，其次合成音 ──────────── */

  function getSynth() {
    return typeof window !== 'undefined' ? (window.speechSynthesis ?? null) : null;
  }

  /** 找到中文语音；voiceschanged 是异步的，所以给一次等待机会 */
  function ensureVoice() {
    if (voicePromise) return voicePromise;
    voicePromise = (async () => {
      const synth = getSynth();
      if (!synth || typeof synth.speak !== 'function') return { ok: false, reason: 'unsupported' };
      let voices = synth.getVoices?.() ?? [];
      if (!voices.length && typeof synth.addEventListener === 'function') {
        voices = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve([]), 1500);
          synth.addEventListener('voiceschanged', () => {
            clearTimeout(timer);
            resolve(synth.getVoices?.() ?? []);
          }, { once: true });
        });
      }
      const zh = voices.find((v) => /^zh(-|_)?/i.test(v.lang ?? ''));
      return zh ? { ok: true, voice: zh } : { ok: false, reason: 'no-zh-voice' };
    })();
    return voicePromise;
  }

  /** 用 Web Speech 读一个词；带 4 秒兜底，避免 onend 不触发卡死 */
  function speakOnce(text) {
    const synth = getSynth();
    if (!synth) return Promise.resolve({ ok: false, reason: 'unsupported' });
    return ensureVoice().then((v) => {
      if (!v.ok) return v;
      return new Promise((resolve) => {
        let done = false;
        const finish = (r) => { if (!done) { done = true; resolve(r); } };
        const u = new window.SpeechSynthesisUtterance(text);
        u.lang = 'zh-CN';
        u.voice = v.voice;
        u.rate = 0.75;        // 略慢，声调轮廓更清楚
        u.pitch = 1;
        u.onend = () => finish({ ok: true });
        u.onerror = (e) => finish({ ok: false, reason: (e && e.error) || 'speech-error' });
        // 有些环境（无音频设备的 headless）不会触发 onend，兜底放行
        setTimeout(() => finish({ ok: true, timedOut: true }), 4000);
        try {
          synth.cancel();
          synth.speak(u);
        } catch (err) {
          finish({ ok: false, reason: String(err && err.message ? err.message : err) });
        }
      });
    });
  }

  /** 降级：按声调轮廓合成一段谐波音（像电子元音，但轮廓正确） */
  function synthTone(tone) {
    const AC = typeof window !== 'undefined'
      ? (window.AudioContext || window.webkitAudioContext)
      : null;
    if (!AC) return false;
    try {
      audioCtx ??= new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume?.().catch(() => {});
      const contour = SYNTH_CONTOUR[tone] ?? [0.8, 0.8];
      const base = 190;
      const t0 = audioCtx.currentTime + 0.02;
      const dur = 0.75;

      const osc = audioCtx.createOscillator();
      osc.type = 'sawtooth';
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      filter.Q.value = 0.7;
      const gain = audioCtx.createGain();

      const N = 48;
      const curve = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const p = (i / (N - 1)) * (contour.length - 1);
        const a = Math.floor(p);
        const b = Math.min(a + 1, contour.length - 1);
        const f = p - a;
        curve[i] = base * (contour[a] * (1 - f) + contour[b] * f);
      }
      osc.frequency.setValueCurveAtTime(curve, t0, dur);

      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(0.17, t0 + 0.06);
      gain.gain.setValueAtTime(0.17, t0 + dur - 0.12);
      gain.gain.linearRampToValueAtTime(0, t0 + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
      return true;
    } catch (err) {
      log('听音练习：合成音不可用', { error: String(err && err.message ? err.message : err) });
      return false;
    }
  }

  async function play() {
    if (disposed || playing) return;
    const round = state.round;
    const btn = el('listenPlay');
    if (!round || !btn) return;
    playing = true;
    btn.disabled = true;
    try {
      const r = await speakOnce(round.target.cn);
      if (!r.ok) {
        const ok = synthTone(round.target.tone);
        if (!ok) {
          setFeedback('这一题暂时发不出声音：系统没有中文语音包，浏览器也不支持合成音。' +
            '可以先用眼睛看下面的正确答案继续练。', 'warn');
        } else if (!warnedNoVoice) {
          warnedNoVoice = true;
          setFeedback('没找到中文语音包，已改用<b>合成音</b>（声调轮廓正确，但不像人声）。', 'idle');
          log('听音练习：没有中文语音包，降级为合成音');
        }
      }
    } finally {
      playing = false;
      if (!disposed) btn.disabled = false;
    }
  }

  /* ── 渲染 ───────────────────────────────────────── */

  function renderStep() {
    const step = el('listenStep');
    const done = state.records.length;
    if (step) step.textContent = `第 ${Math.min(done + 1, ROUND_SIZE)} / ${ROUND_SIZE} 题`;
    renderScore();
  }

  function renderScore() {
    const box = el('listenScore');
    if (!box) return;
    const s = summarize(state.records);
    if (!s.total) {
      box.textContent = '听发音，从这组「同音不同调」的词里选出你听到的那个。';
      return;
    }
    box.textContent = `已答 ${s.total} 题 · 答对 ${s.correct} 题 · 正确率 ${Math.round(s.accuracy * 100)}%`;
  }

  function renderChoices() {
    const box = el('listenChoices');
    if (!box || !state.round) return;
    box.innerHTML = '';
    for (const [i, item] of state.round.choices.entries()) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'listen-choice';
      b.dataset.cn = item.cn;
      // 数字键与 aria-label 共用同一个序号：读屏念「2. 糖，sugar」，
      // 键盘用户按 2 选它 —— 两边说的必须是同一个编号。
      b.dataset.index = String(i);
      b.setAttribute('aria-label', `${i + 1}. ${item.cn}${item.en ? '，' + item.en : ''}`);
      const cn = document.createElement('span');
      cn.className = 'lc-cn';
      cn.textContent = item.cn;
      const en = document.createElement('span');
      en.className = 'lc-en';
      en.textContent = item.en || '';
      b.append(cn, en);
      b.addEventListener('click', () => answer(item.cn));
      box.appendChild(b);
    }
  }

  function markResult(j) {
    const box = el('listenChoices');
    if (!box) return;
    for (const b of box.querySelectorAll('.listen-choice')) {
      b.disabled = true;
      if (b.dataset.cn === state.round.target.cn) b.classList.add('correct');
      else if (b.dataset.cn === j.picked) b.classList.add('wrong');
    }
  }

  function renderFeedback(j) {
    const name = TONE_NAME[j.target.tone]?.zh ?? '';
    const tip = TONE_TIP[j.target.tone]?.zh ?? '';
    if (j.ok) {
      setFeedback(
        '答对了：<b>' + esc(j.target.cn) + '</b> ' + esc(j.target.pinyin) + '（' + esc(name) + '）' +
        '<br><span class="muted">' + emphasize(tip) + '</span>',
        'good'
      );
      return;
    }
    const picked = state.round.choices.find((c) => c.cn === j.picked);
    const pickedName = picked ? (TONE_NAME[picked.tone]?.zh ?? '') : '';
    const pickedPart = picked ? ' ' + esc(picked.pinyin) + '（' + esc(pickedName) + '）' : '';
    setFeedback(
      '这次听到的是 <b>' + esc(j.target.cn) + '</b> ' + esc(j.target.pinyin) + '（' + esc(name) + '）。' +
      '<br>你选的是 <b>' + esc(j.picked) + '</b>' + pickedPart + ' —— ' +
      '两个字声母韵母相同，只差在声调上。' +
      '<br><span class="muted">' + emphasize(tip) + '</span>',
      'warn'
    );
  }

  function showQuestion() {
    state.answered = false;
    state.finished = false;
    state.round = makeRound(groups);
    const next = el('listenNext');
    const restart = el('listenRestart');
    const playBtn = el('listenPlay');
    if (next) next.hidden = true;
    if (restart) restart.hidden = true;
    if (playBtn) { playBtn.hidden = false; playBtn.disabled = false; }
    setFeedback('');
    renderStep();
    renderChoices();
    play();   // 打开面板是用户手势，自动播一次
  }

  function answer(cn) {
    if (state.answered || !state.round) return;
    state.answered = true;
    const j = judgeChoice(state.round, cn);
    state.records.push({ ok: j.ok, round: state.round });
    markResult(j);
    renderFeedback(j);
    renderScore();

    const next = el('listenNext');
    if (next) {
      next.hidden = false;
      next.textContent = state.records.length >= ROUND_SIZE ? '查看成绩 →' : '下一题 →';
    }
  }

  function showSummary() {
    state.finished = true;
    state.round = null;
    const box = el('listenChoices');
    if (box) box.innerHTML = '';
    const playBtn = el('listenPlay');
    if (playBtn) playBtn.hidden = true;
    const next = el('listenNext');
    if (next) next.hidden = true;
    const restart = el('listenRestart');
    if (restart) restart.hidden = false;

    const s = summarize(state.records);
    const weak = weakestGroup(state.records);
    const weakGroup = weak ? groups.find((g) => g.key === weak.key) : null;
    const weakText = weakGroup
      ? '<br><span class="muted">建议再听：<b>' + esc(weakGroup.items.map((i) => i.cn).join(' / ')) + '</b>' +
        '（这一组错了 ' + weak.misses + ' 次）</span>'
      : '<br><span class="muted">全部答对 —— 可以试着提高语速了。</span>';
    setFeedback(
      `本轮结束：${s.total} 题答对 <b>${s.correct}</b> 题（正确率 ${Math.round(s.accuracy * 100)}%）。${weakText}`,
      s.accuracy >= 0.8 ? 'good' : 'idle'
    );
    const step = el('listenStep');
    if (step) step.textContent = '本轮结束';
  }

  /* ── 生命周期 ───────────────────────────────────── */

  function open() {
    if (disposed) return;
    if (isBusy()) {
      log('听音练习：战斗进行中，先打完这一段再练');
      return;
    }
    const panel = el('listenPanel');
    if (!panel) return;
    state.records = [];
    state.answered = false;
    state.finished = false;
    panel.hidden = false;
    // 记住是谁打开的面板，关闭时把焦点还回去 —— 否则焦点留在 body 上，
    // 键盘用户关掉浮层后就「不知道自己在哪」了。
    // 没有真实焦点（activeElement 是 body，例如用脚本触发 click）时，
    // 退回入口按钮本身：如果连这个都没有，焦点就无处可还。
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    state.prevFocus = active && active !== document.body ? active : el('listenBtn');
    showQuestion();
    // 焦点先给播放按钮；但它可能正处在「合成音播放中」的禁用态（headless、
    // 无声设备、语音包缺失都会走到这里），禁用元素聚焦不了 —— 那就落在卡片上，
    // 至少保证焦点已经进了 dialog，读屏才会念标题与说明。
    el('listenPlay')?.focus?.();
    if (typeof document !== 'undefined' && !panel.contains(document.activeElement)) {
      el('listenCard')?.focus?.();
    }
  }

  function close() {
    const panel = el('listenPanel');
    if (panel) panel.hidden = true;
    try { getSynth()?.cancel?.(); } catch { /* ignore */ }
    const back = state.prevFocus;
    state.prevFocus = null;
    if (back && typeof back.focus === 'function' && back.isConnected) back.focus();
  }

  function restart() {
    state.records = [];
    showQuestion();
  }

  function isOpen() {
    const panel = el('listenPanel');
    return !!panel && !panel.hidden;
  }

  const isTyping = (t) => {
    const tag = t?.tagName?.toLowerCase();
    return tag === 'input' || tag === 'textarea' || t?.isContentEditable;
  };

  /**
   * 浮层内的键盘约定：
   *   1-4  选第 N 个候选（与选项上的序号、aria-label 一致）
   *   Enter 下一题 / 查看成绩
   *   Esc   关闭
   * 只在面板打开时生效；app.js 的全局键盘处理会让位（它先 return）。
   */
  function onKeyDown(e) {
    if (!isOpen() || isTyping(e.target)) return;

    if (e.code === 'Escape') { e.preventDefault(); close(); return; }

    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      const next = el('listenNext');
      if (next && !next.hidden) { e.preventDefault(); next.click(); }
      return;
    }

    const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (!m || state.answered || !state.round) return;
    const item = state.round.choices[Number(m[1]) - 1];
    if (!item) return;
    e.preventDefault();
    answer(item.cn);
  }

  function dispose() {
    disposed = true;
    document.removeEventListener('keydown', onKeyDown);
    close();
    try { audioCtx?.close?.(); } catch { /* ignore */ }
    audioCtx = null;
  }

  /* ── 事件绑定 ───────────────────────────────────── */

  el('listenBtn')?.addEventListener('click', open);
  document.addEventListener('keydown', onKeyDown);
  el('listenClose')?.addEventListener('click', close);
  el('listenPlay')?.addEventListener('click', play);
  el('listenNext')?.addEventListener('click', () => {
    if (state.records.length >= ROUND_SIZE) showSummary();
    else showQuestion();
  });
  el('listenRestart')?.addEventListener('click', restart);

  return { open, close, restart, dispose, isOpen };
}
