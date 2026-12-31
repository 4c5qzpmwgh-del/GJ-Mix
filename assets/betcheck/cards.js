/* ==========================================================
   注单截图：扑克牌图片辨识（纯影像比对，本机执行）
   - 在「牌」栏里找出一张张白色牌面
   - 点数：数字牌数中间的花色图案数量；人头牌 / A / 被截断的牌看角落索引字
   - 花色：颜色（红 / 黑）+ 形状比对
   ========================================================== */
(function (global) {
  'use strict';

  /* ---------- 基本工具 ---------- */
  function lum(a, i) { return 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]; }
  function isRed(a, i) { const r = a[i], g = a[i + 1], b = a[i + 2]; return r > 140 && r - g > 70 && r - b > 60; }
  function isDark(a, i) { return lum(a, i) < 120 && !isRed(a, i); }

  // 连通区块（4 连通）；mask 为 Uint8Array(w*h)
  function components(mask, w, h, minArea) {
    const lab = new Int32Array(w * h).fill(-1), out = [], st = [];
    for (let s = 0; s < w * h; s++) {
      if (!mask[s] || lab[s] >= 0) continue;
      const id = out.length; let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
      lab[s] = id; st.push(s);
      while (st.length) {
        const p = st.pop(), x = p % w, y = (p - x) / w; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[p - 1] && lab[p - 1] < 0) { lab[p - 1] = id; st.push(p - 1); }
        if (x < w - 1 && mask[p + 1] && lab[p + 1] < 0) { lab[p + 1] = id; st.push(p + 1); }
        if (y > 0 && mask[p - w] && lab[p - w] < 0) { lab[p - w] = id; st.push(p - w); }
        if (y < h - 1 && mask[p + w] && lab[p + w] < 0) { lab[p + w] = id; st.push(p + w); }
      }
      out.push({ id, x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, n });
    }
    return { list: minArea ? out.filter(c => c.n >= minArea) : out, lab };
  }

  /* ---------- 找牌 ---------- */
  // rgba：整张截图；[cx0, cx1]：牌栏的左右边界
  function findCards(rgba, W, H, cx0, cx1) {
    const x0 = cx0 + 3, x1 = cx1 - 2, w = x1 - x0, colW = w;
    const mask = new Uint8Array(w * H);
    // 截图上下边缘常有整条白边，会把牌和背景连在一起，先切掉
    // 也把边缘的单色细线（视窗外框的灰线）一起切掉，否则白边会被灰线挡住切不到
    const blank = y => { let lo = 255, hi = 0; for (let x = x0; x < x1; x++) { const v = lum(rgba, (y * W + x) * 4); if (v < lo) lo = v; if (v > hi) hi = v; } return lo >= 205 || hi - lo < 12; };
    let T0 = 0, B0 = H - 1; while (T0 < H && blank(T0)) T0++; while (B0 > T0 && blank(B0)) B0--;
    T0 += 2; B0 -= 2;
    for (let y = T0; y <= B0; y++) for (let x = 0; x < w; x++) { const i = (y * W + x + x0) * 4; mask[y * w + x] = lum(rgba, i) >= 205 ? 1 : 0; }
    const { list } = components(mask, w, H, 400);
    let cards = list.filter(c => {
      if (c.w < colW * 0.13 || c.w > colW * 0.32) return false;
      const cutT = c.y0 <= T0, cutB = c.y1 >= B0, ar = c.h / c.w;
      if (cutT || cutB) return c.h >= c.w * 0.35 && ar < 1.75;
      return ar > 1.25 && ar < 1.75;
    }).map(c => ({ x: c.x0 + x0, y: c.y0, w: c.w, h: c.h, cutT: c.y0 <= T0, cutB: c.y1 >= B0 }));
    // 被截断的牌：用同图完整牌的高度推回原本大小
    const full = cards.filter(c => !c.cutT && !c.cutB);
    const ratio = full.length ? full.reduce((s, c) => s + c.h / c.w, 0) / full.length : 1.48;
    cards.forEach(c => { c.fh = Math.round(c.w * ratio); if (c.cutT) c.fy = c.y + c.h - c.fh; else c.fy = c.y; });
    // 去掉包在别张牌里面的（人头牌里的白色区块）
    cards = cards.filter(c => !cards.some(o => o !== c && o.x <= c.x && o.y <= c.y && o.x + o.w >= c.x + c.w && o.y + o.h >= c.y + c.h && o.w * o.h > c.w * c.h));
    return cards;
  }

  /* ---------- 取出牌上的局部 ---------- */
  // 取牌面上 [fx0,fx1]×[fy0,fy1]（相对于完整牌面）的区域；rot=true 表示右下角转 180°
  function region(rgba, W, H, card, fx0, fx1, fy0, fy1, rot) {
    if (rot) [fx0, fx1, fy0, fy1] = [1 - fx1, 1 - fx0, 1 - fy1, 1 - fy0];
    const X0 = Math.round(card.x + card.w * fx0), X1 = Math.round(card.x + card.w * fx1);
    const Y0 = Math.round(card.fy + card.fh * fy0), Y1 = Math.round(card.fy + card.fh * fy1);
    const w = X1 - X0, h = Y1 - Y0, ink = new Uint8Array(w * h), red = new Uint8Array(w * h);
    let ok = true;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = rot ? X1 - 1 - x : X0 + x, sy = rot ? Y1 - 1 - y : Y0 + y;
      if (sy < 0 || sy >= H) { ok = false; continue; }
      const i = (sy * W + sx) * 4, r = isRed(rgba, i);
      red[y * w + x] = r ? 1 : 0; ink[y * w + x] = r || isDark(rgba, i) ? 1 : 0;
    }
    return { w, h, ink, red, ok };
  }

  // 角落索引：上方是点数字，下方是小花色
  function cornerGlyphs(rgba, W, H, card, rot) {
    const R = region(rgba, W, H, card, 0, 0.175, 0.01, 0.36, rot);
    if (!R.ok) return null;
    let list, lab, cs;
    const run = () => {
      ({ list, lab } = components(R.ink, R.w, R.h, 4));
      // 去掉碰到边缘的（牌框阴影 / 图片框）
      cs = list.filter(c => c.x0 > 0 && c.y0 > 0 && c.x1 < R.w - 1 && c.h >= 3).sort((a, b) => a.y0 - b.y0);
    };
    run();
    // 点数字和小花色黏在一起：在最细的那一列切开
    if (cs.length === 1 && cs[0].h > cs[0].w * 1.7) {
      const c = cs[0]; let by = -1, bn = 1e9;
      for (let y = Math.round(c.y0 + c.h * 0.35); y <= Math.round(c.y0 + c.h * 0.72); y++) {
        let n = 0; for (let x = c.x0; x <= c.x1; x++) if (lab[y * R.w + x] === c.id) n++;
        if (n < bn) { bn = n; by = y; }
      }
      if (by > 0) { for (let x = 0; x < R.w; x++) R.ink[by * R.w + x] = 0; run(); }
    }
    if (cs.length < 2) return null;
    // 点数：最上面那个，加上与它垂直重叠的（10 是两个区块）
    const top = cs[0];
    const rankC = cs.filter(c => c.y0 <= top.y1 - 2);
    const rest = cs.filter(c => !rankC.includes(c) && c.y0 > top.y1 - 2);
    if (!rest.length) return null;
    const suitC = [rest[0], ...rest.slice(1).filter(c => c.y0 <= rest[0].y1 - 2)];
    const pack = cl => {
      const bx0 = Math.min(...cl.map(c => c.x0)), by0 = Math.min(...cl.map(c => c.y0)), bx1 = Math.max(...cl.map(c => c.x1)), by1 = Math.max(...cl.map(c => c.y1));
      const ids = new Set(cl.map(c => c.id)), w = bx1 - bx0 + 1, h = by1 - by0 + 1, m = new Uint8Array(w * h); let nr = 0, n = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = (y + by0) * R.w + x + bx0; if (ids.has(lab[p])) { m[y * w + x] = 1; n++; if (R.red[p]) nr++; } }
      return { w, h, m, red: nr > n * 0.4, parts: cl.length };
    };
    return { rank: pack(rankC), suit: pack(suitC) };
  }

  // 缩放成固定大小的灰阶向量（0~1）
  function norm(g, NW, NH) {
    const v = new Float32Array(NW * NH);
    for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) {
      const sx0 = x * g.w / NW, sx1 = (x + 1) * g.w / NW, sy0 = y * g.h / NH, sy1 = (y + 1) * g.h / NH;
      let s = 0, a = 0;
      for (let yy = Math.floor(sy0); yy < Math.ceil(sy1); yy++) for (let xx = Math.floor(sx0); xx < Math.ceil(sx1); xx++) {
        const wx = Math.min(xx + 1, sx1) - Math.max(xx, sx0), wy = Math.min(yy + 1, sy1) - Math.max(yy, sy0);
        if (wx <= 0 || wy <= 0) continue; s += g.m[yy * g.w + xx] * wx * wy; a += wx * wy;
      }
      v[y * NW + x] = a ? s / a : 0;
    }
    return v;
  }
  const enc = v => Array.from(v, x => Math.round(x * 15).toString(16)).join('');
  const dec = s => Float32Array.from(s, c => parseInt(c, 16) / 15);
  function dist(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }

  // 牌中间的大花色图案（不含角落索引）
  // 被截断的牌只看看得到的部分（n 只对完整的牌有意义）
  function pips(rgba, W, H, card) {
    const vy0 = Math.max(0.06, (card.y - card.fy) / card.fh + 0.01), vy1 = Math.min(0.94, (card.y + card.h - card.fy) / card.fh - 0.01);
    if (vy1 - vy0 < 0.25) return null;
    const R = region(rgba, W, H, card, 0.17, 0.83, vy0, vy1, false);
    if (!R.ok) return null;
    const { list, lab } = components(R.ink, R.w, R.h, 8);
    const area = card.w * card.fh;
    let gold = 0, nr = 0, nd = 0;
    const X0 = Math.round(card.x + card.w * 0.2), X1 = Math.round(card.x + card.w * 0.8);
    const Y0 = Math.round(card.fy + card.fh * Math.max(0.2, vy0)), Y1 = Math.round(card.fy + card.fh * Math.min(0.8, vy1));
    const seen = Math.max(1, (X1 - X0) * (Y1 - Y0)) / (0.36 * area); // 看得到的比例
    for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
      const i = (y * W + x) * 4;
      if (rgba[i] > 170 && rgba[i + 1] > 130 && rgba[i + 2] < 110) gold++;
      else if (isRed(rgba, i)) nr++; else if (isDark(rgba, i)) nd++;
    }
    // 人头牌：图片里红、黑、金色混在一起；数字牌只有单一花色颜色
    const face = gold > area * 0.01 * seen || Math.min(nr, nd) > area * 0.015 * seen;
    const big = list.filter(c => c.n > area * 0.006 && c.x0 > 0 && c.x1 < R.w - 1 && c.y0 > 0 && c.y1 < R.h - 1);
    let biggest = null; big.forEach(c => { if (!biggest || c.n > biggest.n) biggest = c; });
    const ry = Math.round(card.fh * vy0); // 区域在牌面上的起点
    const mid = c => (ry + c.y0 + c.h / 2) / card.fh;
    const shape = (c, rot) => {
      const m = new Uint8Array(c.w * c.h);
      for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) { const v = lab[(y + c.y0) * R.w + x + c.x0] === c.id ? 1 : 0; m[rot ? (c.h - 1 - y) * c.w + (c.w - 1 - x) : y * c.w + x] = v; }
      return { w: c.w, h: c.h, m };
    };
    // 下半部的图案是倒过来的：优先取上半部的，没有就把下半部的转正
    const up = big.filter(c => mid(c) < 0.55).sort((a, b) => b.n - a.n)[0];
    const dn = big.filter(c => mid(c) >= 0.55).sort((a, b) => b.n - a.n)[0];
    const sample = up ? shape(up, false) : dn ? shape(dn, true) : null;
    return { face, n: big.length, ace: !!biggest && biggest.n > area * 0.045, sample };
  }

  /* ---------- 比对模板（由样本注单建立） ---------- */
  const T = global.BC_CARD_T || { rank: {}, suit: {}, pip: {} };
  const RANK_N = [10, 14], SUIT_N = [10, 10], PIP_N = [12, 12];
  function best(tpl, v, allow) {
    let bk = null, bd = 9;
    Object.keys(tpl).forEach(k => { if (allow && !allow(k)) return; tpl[k].forEach(s => { const d = dist(v, dec(s)); if (d < bd) { bd = d; bk = k; } }); });
    return { k: bk, d: bd };
  }
  const SUIT_KEY = s => s[0]; // 模板的键：'h' / 'd' / 's' / 'c'（可带编号）

  function readCard(rgba, W, H, card) {
    const out = { card, rank: null, suit: null, conf: 1, why: [] };
    const cg = (!card.cutT && cornerGlyphs(rgba, W, H, card, false)) || (!card.cutB && cornerGlyphs(rgba, W, H, card, true)) || cornerGlyphs(rgba, W, H, card, false) || cornerGlyphs(rgba, W, H, card, true);
    const cut = card.cutT || card.cutB;
    const pp = pips(rgba, W, H, card);
    let red = null;
    if (cg) red = cg.suit.red || cg.rank.red;
    // 花色
    let suitV = null;
    if (pp && !pp.face && pp.sample) { const v = norm(pp.sample, PIP_N[0], PIP_N[1]); suitV = best(T.pip, v, k => (red == null || (k[0] === 'h' || k[0] === 'd') === red)); }
    if ((!suitV || suitV.d > 0.18) && cg) { const v = norm(cg.suit, SUIT_N[0], SUIT_N[1]); const s2 = best(T.suit, v, k => (red == null || (k[0] === 'h' || k[0] === 'd') === red)); if (!suitV || s2.d < suitV.d) suitV = s2; }
    if (suitV && suitV.k) { out.suit = SUIT_KEY(suitV.k); if (suitV.d > 0.2) out.conf = Math.min(out.conf, 0.5); }
    // 点数
    // 被截断的数字牌：看得到几个图案，点数至少就是几
    const RV = { A: 1, J: 11, Q: 12, K: 13 };
    const rankOk = k => { const r = k.replace(/_.*/, ''); if (!pp) return true; if (pp.face) return /^[JQK]$/.test(r); if (/^[JQK]$/.test(r)) return false; return (RV[r] || +r) >= (r === 'A' ? 1 : pp.n); };
    let rankV = cg ? best(T.rank, norm(cg.rank, RANK_N[0], RANK_N[1]), cut ? rankOk : null) : null;
    if (cg && cg.rank.parts >= 2 && cg.rank.w > cg.rank.h * 0.7) rankV = { k: '10', d: 0 };
    if (pp && !cut) {
      if (pp.face) {
        const r = cg ? best(T.rank, norm(cg.rank, RANK_N[0], RANK_N[1]), k => /^[JQK]/.test(k)) : null;
        out.rank = r && r.k ? r.k.replace(/_.*/, '') : null; if (!r || r.d > 0.2) out.conf = Math.min(out.conf, 0.5);
      } else if (pp.ace || pp.n === 1) out.rank = 'A';
      else if (pp.n >= 2 && pp.n <= 10) {
        // 以左上角的点数字为准（梅花图案常黏在一起，数图案会少算）；角落字不清楚才用图案数
        const ck = rankV && rankV.k ? rankV.k.replace(/_.*/, '') : null;
        if (ck && rankV.d < 0.1 && /^([2-9]|10)$/.test(ck)) { out.rank = ck; if (ck !== String(pp.n)) out.why.push(`图案数 ${pp.n}`); }
        else out.rank = String(pp.n);
      }
    }
    if (!out.rank && rankV && rankV.k) { out.rank = rankV.k.replace(/_.*/, ''); if (rankV.d > 0.16) out.conf = Math.min(out.conf, 0.5); }
    // 大小王（癞子牛牛）：没有角落点数，左侧有直排的「JOKER」字母；有彩色为大王，灰黑为小王
    if (!out.rank && !card.cutT) { const jk = joker(rgba, W, H, card); if (jk) { out.rank = '王'; out.suit = jk; out.conf = 1; out.why.push(jk === 'big' ? '大王（彩色）' : '小王（灰黑）'); } }
    if (!out.rank || !out.suit) out.conf = 0;
    out.dist = { suit: suitV && suitV.d, rank: rankV && rankV.d };
    return out;
  }

  function joker(rgba, W, H, card) {
    const { x, w } = card, y = card.fy, h = card.fh, yEnd = card.y + card.h; // 下方被截断时只看得到 yEnd 以上
    // 左侧直条（JOKER 字母）：逐列看有没有深色（大王的字是红色），数出上下分开的字母段
    const sx0 = Math.round(x + w * 0.1), sx1 = Math.round(x + w * 0.32), sy0 = Math.round(y + h * 0.05), sy1 = Math.round(Math.min(y + h * 0.8, yEnd - 2));
    let groups = 0, on = false, gap = 0;
    for (let yy = sy0; yy < sy1; yy++) {
      let d = false; for (let xx = sx0; xx < sx1; xx++) { const i = (yy * W + xx) * 4; if (lum(rgba, i) < 120 || isRed(rgba, i)) { d = true; break; } }
      if (d) { if (!on) groups++; on = true; gap = 0; } else if (++gap >= 2) on = false;
    }
    if (groups < (card.cutB ? 3 : 4) || groups > 7) return null;
    // 右上角要是空白（一般牌的角落字在左上；王牌的右上没有东西）
    let ink = 0; for (let yy = Math.round(y + h * 0.04); yy < y + h * 0.2; yy++) for (let xx = Math.round(x + w * 0.75); xx < x + w * 0.95; xx++) if (lum(rgba, (yy * W + xx) * 4) < 150) ink++;
    if (ink > w * h * 0.004) return null;
    let col = 0, n = 0;
    for (let yy = y; yy < Math.min(y + h, yEnd); yy += 2) for (let xx = x; xx < x + w; xx += 2) { const i = (yy * W + xx) * 4; n++; if (Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) - Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) > 60) col++; }
    return col / n > 0.02 ? 'big' : 'small';
  }

  // 主函式：回传依位置排好的牌
  function read(rgba, W, H, cx0, cx1) {
    return findCards(rgba, W, H, cx0, cx1).map(c => readCard(rgba, W, H, c));
  }
  // 建模板用：回传正规化向量
  function dump(rgba, W, H, card) {
    const cg = (!card.cutT && cornerGlyphs(rgba, W, H, card, false)) || (!card.cutB && cornerGlyphs(rgba, W, H, card, true));
    const pp = pips(rgba, W, H, card);
    return {
      rank: cg && enc(norm(cg.rank, RANK_N[0], RANK_N[1])), suit: cg && enc(norm(cg.suit, SUIT_N[0], SUIT_N[1])),
      pip: pp && !pp.face && pp.sample && enc(norm(pp.sample, PIP_N[0], PIP_N[1])), pp: pp && { face: pp.face, n: pp.n, ace: pp.ace },
      red: cg && (cg.suit.red || cg.rank.red), parts: cg && cg.rank.parts,
    };
  }

  global.BC_CARDS = { findCards, read, readCard, dump, T };
})(window);
