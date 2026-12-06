/**
 * 侧栏面板：诊断、日志、发音要点参考。
 *
 * 诊断面板不是装饰品 —— 这个游戏的体验高度依赖"哪一环在工作"：
 * 麦克风采样率、Vosk 模型是否加载、受限语法是否生效、SOE 走的是近似分还是真实调用。
 * 这些东西一旦坏了，玩家只会觉得「我念得不对」，而实际上是链路坏了。
 * 把这个信息明确摊开，是把「系统的失败」和「学习者的失败」分开的关键一步。
 */

import { DIAG_NOTES } from './copy.js';

/**
 * 初次挂载。历史上这里会填「声调参考」「发音要点」两块静态卡片，
 * 用户 m05171 要求去掉这两个面板，于是只剩一个空实现（保留导出，
 * 因为 app.js 的 start() 仍按原顺序调用它）。
 */
export function mountPanels(_dom) { /* 已移除静态参考面板 */ }

/**
 * 渲染诊断面板。
 * @param {object} dom
 * @param {{checks:object[], diagnostics:object[], settings:object, soeStats:object, dialogueStats:object}} data
 */
export function renderDiagnostics(dom, data) {
  const { checks = [] } = data;

  dom.diagBody.innerHTML = checks.map((c) => `
    <div class="diag-row diag-${c.status}">
      <span class="diag-dot"></span>
      <span class="diag-name">${esc(c.name)}</span>
      <span class="diag-detail">${esc(c.detail)}</span>
    </div>`).join('');

  // 关键说明只在相关检查非 ok 时展示，避免面板变成一堵墙
  const problems = [];
  if (checks.find((c) => c.name === '麦克风' && c.status !== 'ok')) problems.push(DIAG_NOTES.mic);
  if (checks.find((c) => c.name === 'Vosk 离线识别' && c.status !== 'ok')) problems.push(DIAG_NOTES.vosk);
  if (checks.find((c) => c.name === '腾讯云 SOE' && c.status === 'warn')) problems.push(DIAG_NOTES.soe);

  const notes = [
    ...problems.filter(Boolean).map((p) => `<p class="diag-note warn">${esc(p)}</p>`),
    ...(DIAG_NOTES.scores ? [`<p class="diag-note">${esc(DIAG_NOTES.scores)}</p>`] : []),
    ...(DIAG_NOTES.pingo ? [`<p class="diag-note muted">${esc(DIAG_NOTES.pingo)}</p>`] : [])
  ];
  dom.diagNotes.innerHTML = notes.join('');
  // 没有要说的就整块收起来，别在面板底部留一条空虚线
  dom.diagNotes.hidden = notes.length === 0;
}

/** 追加一行日志（最新的在最上面） */
export function logLine(dom, entry) {
  if (!dom.logBody) return;
  const data = entry.data && Object.keys(entry.data).length
    ? `<span class="log-data">${esc(JSON.stringify(entry.data))}</span>`
    : '';
  const row = document.createElement('div');
  row.className = 'log-row';
  row.innerHTML = `<span class="log-time">${esc(entry.t.slice(11, 19))}</span><span class="log-msg">${esc(entry.msg)}</span>${data}`;
  dom.logBody.prepend(row);
  while (dom.logBody.childElementCount > 120) dom.logBody.lastElementChild.remove();
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
