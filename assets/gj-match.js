/* ==========================================================
   繁→简转换 + 游戏名称比对（DSG / SSP 公告共用）
   - 繁简转换用 OpenCC（assets/vendor/opencc/t2cn.js，MIT / Apache-2.0）
   - batch()：一次贴多行（例：「WH58 幸運快餐」），逐行找出我们有接入的游戏
   ========================================================== */
(function (global) {
  'use strict';
  let conv = null;
  function t2s(str) {
    const s = String(str == null ? '' : str);
    if (!conv && global.OpenCC) conv = global.OpenCC.Converter({ from: 't', to: 'cn' });
    return conv ? conv(s) : s;
  }
  const hasTrad = s => t2s(s) !== String(s);

  // 比对用：转简体、全形转半形、去空格与符号、转小写
  function norm(str) {
    return t2s(str)
      .replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .toLowerCase()
      .replace(/[\s\-_：:【】\[\]（）()·・'"`.,，。!！?？、;；/\\|]/g, '');
  }

  // 一行 → 游戏名称：去掉前后的游戏代码（WH58、A01、1123 之类）与编号
  const CODE_RE = /^(?:[A-Za-z]{1,6}[-_]?\d{1,6}[A-Za-z]?|\d{1,6}|#\d+|\d+[.、)）])$/;
  function nameOf(line) {
    const toks = String(line).trim().split(/[\s\t]+/).filter(Boolean);
    const hasZh = toks.some(t => /[\u4e00-\u9fff]/.test(t));
    const keep = toks.filter(t => !CODE_RE.test(t) && !(hasZh && /^[A-Za-z0-9_-]+$/.test(t) && /\d/.test(t)));
    return { code: toks.filter(t => !keep.includes(t)).join(' '), name: keep.join(hasZh ? '' : ' ') };
  }

  function bigrams(s) { const a = []; for (let i = 0; i < s.length - 1; i++) a.push(s.slice(i, i + 2)); return a.length ? a : [s]; }
  function dice(a, b) {
    const A = bigrams(a), B = bigrams(b).slice(); let m = 0;
    A.forEach(x => { const k = B.indexOf(x); if (k >= 0) { m++; B.splice(k, 1); } });
    return 2 * m / (A.length + bigrams(b).length);
  }

  // 找一个名称：exact 完全相同 / near 包含或很像（不自动勾选，给使用者确认）
  function find(name, games, getName) {
    const n = norm(name);
    if (!n) return { exact: [], near: [] };
    const list = games.map(g => ({ g, k: norm(getName(g)) })).filter(x => x.k);
    const exact = list.filter(x => x.k === n).map(x => x.g);
    if (exact.length) return { exact, near: [] };
    const near = list
      .map(x => {
        let sc = dice(n, x.k);
        if (n.length >= 2 && x.k.length >= 2 && (x.k.includes(n) || n.includes(x.k))) sc = Math.max(sc, 0.75);
        return { g: x.g, sc };
      })
      .filter(x => x.sc >= 0.6)
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 3)
      .map(x => x.g);
    return { exact: [], near };
  }

  // 批量：文字 → 每行结果
  function batch(text, games, getName) {
    const lines = String(text || '').split(/\r?\n|[，,；;]|、(?=\S)/).map(s => s.trim()).filter(Boolean);
    const seen = new Set();
    return lines.map(line => {
      const { code, name } = nameOf(line);
      const key = norm(name);
      if (!key || seen.has(key)) return null;
      seen.add(key);
      return { line, code, name, simp: t2s(name), ...find(name, games, getName) };
    }).filter(Boolean);
  }

  global.GJ_MATCH = { t2s, hasTrad, norm, nameOf, find, batch };
})(window);
