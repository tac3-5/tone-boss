/**
 * 联机救援的候选字。
 *
 * 队友倒下时，屏幕上给出几个「和目标字读音或意思相近」的字，念出任一即救起。
 * 纯函数、零 DOM：词库由调用方传进来（浏览器里是 HSK 2.0 的整表）。
 *
 * rows 的格式与 web/src/data/hsk2-vocab.js 一致：[汉字, 拼音, 英文释义, 等级]。
 */

/** 拼音去声调，只留音节（mí → mi；mā ma → ma）。 */
export function stripTone(pinyin) {
  const text = String(pinyin || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return text.trim().split(/[ \t]+/)[0] || '';
}

/** 英文释义拆成有意义的单词（跳过 to / a 这类短词）。 */
export function enTokens(en) {
  return String(en || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
}

/**
 * 给目标词生成 3–4 个候选字：先同音（去声调相同），再近义（英文释义有交集）。
 * 一个都找不到时退回目标字本身 —— 弹窗不能空着，否则玩家没法救。
 */
export function buildRescueCandidates(targetCn, rows) {
  const target = String(targetCn || '');
  const first = [...target][0] || '';
  if (!first) return [];
  const list = Array.isArray(rows) ? rows : [];
  const targetRow = list.find((r) => r[0] === target)
    || list.find((r) => String(r[0]).startsWith(first))
    || null;
  const base = stripTone(targetRow?.[1]);
  const wantEn = new Set(enTokens(targetRow?.[2]));
  const sameSound = [];
  const sameMeaning = [];
  const seen = new Set([first]);
  for (const row of list) {
    const c0 = [...String(row[0])][0];
    if (!c0 || seen.has(c0) || c0 === first) continue;
    if (base && stripTone(row[1]) === base) {
      seen.add(c0);
      sameSound.push(c0);
    } else if (wantEn.size && enTokens(row[2]).some((w) => wantEn.has(w))) {
      seen.add(c0);
      sameMeaning.push(c0);
    }
    if (sameSound.length >= 2 && sameMeaning.length >= 2) break;
  }
  const out = [...new Set([...sameSound.slice(0, 2), ...sameMeaning.slice(0, 2)])];
  return out.length ? out.slice(0, 4) : [first];
}
