/* ==========================================================
   注单截图辨识（本机 OCR，不上传）
   - 用 tesseract.js（assets/ocr/）在浏览器里辨识
   - 先用影像分析把截图切成一条条文字列，再逐列辨识，避开扑克牌图片干扰
   - 依表头位置把每列的字分到对应栏位
   ========================================================== */
(function (global) {
  'use strict';
  const BASE = (document.currentScript && document.currentScript.src.replace(/assets\/betcheck\/ocr\.js.*$/, '')) || '../';
  const OCR_DIR = BASE + 'assets/ocr/';
  let workerP = null;

  function loadLib() {
    if (global.Tesseract) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = OCR_DIR + 'tesseract.min.js'; s.onload = res; s.onerror = () => rej(new Error('辨识程式载入失败'));
      document.head.appendChild(s);
    });
  }
  async function getWorker(onStatus) {
    if (!workerP) workerP = (async () => {
      await loadLib();
      onStatus && onStatus('载入辨识资料（第一次约需下载 6MB，之后会快取）…');
      const w = await global.Tesseract.createWorker('chi_sim', 1, {
        workerPath: OCR_DIR + 'worker.min.js', corePath: OCR_DIR + 'core', langPath: OCR_DIR + 'lang', gzip: true,
      });
      await w.setParameters({ preserve_interword_spaces: '1' });
      return w;
    })().catch(e => { workerP = null; throw e; });
    return workerP;
  }

  /* ---------- 影像处理 ---------- */
  async function loadImg(src) { const im = new Image(); im.src = src; await im.decode(); return im; }
  // 灰阶；深色底的列反相成白底黑字
  function grayCanvas(img) {
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height); const a = d.data; const w = c.width;
    const L = new Uint8ClampedArray(w * c.height);
    for (let i = 0, j = 0; i < a.length; i += 4, j++) L[j] = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
    for (let y = 0; y < c.height; y++) {
      let s = 0; for (let x = 0; x < w; x += 3) s += L[y * w + x];
      if (s / Math.ceil(w / 3) < 110) for (let x = 0; x < w; x++) { const v = 255 - L[y * w + x]; L[y * w + x] = v > 170 ? 255 : v * 0.6; }
    }
    for (let i = 0, j = 0; i < a.length; i += 4, j++) { a[i] = a[i + 1] = a[i + 2] = L[j]; }
    g.putImageData(d, 0, 0);
    return { c, L, w, h: c.height };
  }
  // 找表格直线 → 最宽的那一栏是牌面图片，整栏涂白
  function maskCardColumn(L, w, h) {
    const run = new Array(w).fill(0), y0s = new Array(w).fill(0);
    for (let x = 0; x < w; x++) {
      let r = 0, best = 0, bs = 0;
      for (let y = 0; y < h; y++) { if (L[y * w + x] < 215) { r++; if (r > best) { best = r; bs = y - r + 1; } } else r = 0; }
      run[x] = best; y0s[x] = bs;
    }
    const need = Math.max(180, h * 0.3);
    const xs = []; for (let x = 0; x < w; x++) if (run[x] >= need && (x === 0 || run[x - 1] < need)) xs.push(x);
    if (xs.length < 4) return null;
    const gaps = []; for (let i = 1; i < xs.length; i++) gaps.push([xs[i] - xs[i - 1], xs[i - 1], xs[i]]);
    const sorted = gaps.map(g => g[0]).sort((a, b) => a - b); const med = sorted[Math.floor(sorted.length / 2)];
    const big = gaps.filter(g => g[0] > med * 2.5);
    big.forEach(([, a, b]) => {
      const ys = Math.max(Math.min(y0s[a], y0s[b]), 0), ye = Math.min(Math.max(y0s[a] + run[a], y0s[b] + run[b]), h);
      for (let y = ys; y < ye; y++) for (let x = a + 3; x < b - 2; x++) L[y * w + x] = 255;
    });
    return big.length ? big.map(g => [g[1], g[2]]) : null;
  }
  // 去掉表格线、浅灰底色
  function cleanGrid(L, w, h) {
    for (let i = 0; i < L.length; i++) if (L[i] > 225) L[i] = 255;
    const kill = [];
    for (let y = 0; y < h; y++) { let s = -1; for (let x = 0; x <= w; x++) { const ink = x < w && L[y * w + x] < 225; if (ink && s < 0) s = x; if (!ink && s >= 0) { if (x - s >= 50) kill.push([y, s, x, 0]); s = -1; } } }
    for (let x = 0; x < w; x++) { let s = -1; for (let y = 0; y <= h; y++) { const ink = y < h && L[y * w + x] < 225; if (ink && s < 0) s = y; if (!ink && s >= 0) { if (y - s >= 50) kill.push([x, s, y, 1]); s = -1; } } }
    kill.forEach(([a, s, e, v]) => { for (let k = s; k < e; k++) L[v ? k * w + a : a * w + k] = 255; });
  }
  // 擦掉比文字大很多的图块（麻将牌、扑克牌、图示），避免被当成字
  function eraseBlobs(L, w, h) {
    const m = new Uint8Array(w * h); for (let i = 0; i < L.length; i++) m[i] = L[i] < 200 ? 1 : 0;
    const lab = new Int32Array(w * h).fill(-1), comps = [], st = [];
    for (let s0 = 0; s0 < w * h; s0++) {
      if (!m[s0] || lab[s0] >= 0) continue;
      const id = comps.length; let x0 = w, y0 = h, x1 = -1, y1 = -1; lab[s0] = id; st.push(s0);
      while (st.length) {
        const p = st.pop(), x = p % w, y = (p - x) / w;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx; if (m[q] && lab[q] < 0) { lab[q] = id; st.push(q); }
        }
      }
      comps.push({ x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 });
    }
    const hs = comps.filter(c => c.h >= 6 && c.h < 60 && c.w < 60).map(c => c.h).sort((a, b) => a - b);
    if (hs.length < 20) return;
    const med = hs[Math.floor(hs.length * 0.6)];
    comps.forEach(c => {
      if (c.h < med * 2.1 || c.w < med * 1.2) return;           // 文字大小的不动
      if (c.w > w * 0.45 || c.h > h * 0.6 || c.h > med * 7) return; // 表格线、整条底色不动
      for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) L[y * w + x] = 255;
    });
  }
  function applyL(c, L) {
    const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height); const a = d.data;
    for (let i = 0, j = 0; i < a.length; i += 4, j++) a[i] = a[i + 1] = a[i + 2] = L[j];
    g.putImageData(d, 0, 0);
  }
  // 找文字列：每一列「墨水」像素数超过基线（扣掉表格直线）即视为有字
  function findBands(L, w, h) {
    const cnt = new Array(h).fill(0);
    const isInk = v => v < 170;
    for (let y = 0; y < h; y++) {
      let n = 0, run = 0;
      for (let x = 0; x < w; x++) {
        if (isInk(L[y * w + x])) run++;
        else { if (run > 0 && run < 60) n += run; run = 0; } // 忽略长横线
      }
      cnt[y] = n;
    }
    const sorted = cnt.slice().sort((a, b) => a - b); const base = sorted[Math.floor(h * 0.3)];
    const on = cnt.map(n => n > base + 4);
    const bands = []; let s = -1;
    for (let y = 0; y <= h; y++) {
      if (y < h && on[y]) { if (s < 0) s = y; }
      else if (s >= 0) { if (y - s >= 7) bands.push([s, y]); s = -1; }
    }
    // 合并间距很小的（同一行字被切开）
    const out = [];
    bands.forEach(b => { const p = out[out.length - 1]; if (p && b[0] - p[1] <= 3 && b[1] - p[0] < 40) p[1] = b[1]; else out.push(b.slice()); });
    return out.filter(b => b[1] - b[0] <= 48); // 太高的是扑克牌图
  }
  function cropBand(src, y0, y1, scale) {
    const pad = 5; const top = Math.max(0, y0 - pad), bot = Math.min(src.height, y1 + pad);
    const c = document.createElement('canvas'); c.width = src.width * scale; c.height = (bot - top) * scale + 20;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, top, src.width, bot - top, 0, 10, c.width, (bot - top) * scale);
    return c;
  }

  function rawPixels(img) {
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, c.width, c.height).data;
  }

  /* ---------- 扑克牌：找出牌栏里的牌，并依表格横线分到每位玩家 ---------- */
  function readCardsIn(rgba, W, H, col) {
    const [cx0, cx1] = col;
    const cards = global.BC_CARDS.read(rgba, W, H, cx0, cx1);
    // 牌栏里的横线（玩家之间的分隔线）：整栏几乎都是灰色
    const lines = []; const x0 = cx0 + 3, x1 = cx1 - 2;
    for (let y = 0; y < H; y++) {
      let n = 0; for (let x = x0; x < x1; x++) { const i = (y * W + x) * 4; const v = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]; if (v < 225 && v > 60) n++; }
      if (n > (x1 - x0) * 0.92) { if (!lines.length || y - lines[lines.length - 1] > 3) lines.push(y); }
    }
    return { cards, hlines: lines };
  }
  const SUIT_CH = { h: '♥', d: '♦', s: '♠', c: '♣' };
  function attachCards(res, imgs) {
    // 每张图切成数个「格」（两条横线之间），格内有 ID 就归那位玩家；没有 ID 的，最上面一格接上一张图的最后一位、最下面一格接下一张图的第一位
    const per = imgs.map(im => {
      const cuts = [0, ...im.hlines, im.H];
      const bands = [];
      for (let k = 0; k < cuts.length - 1; k++) {
        const a = cuts[k], b = cuts[k + 1]; if (b - a < 20) continue;
        const idl = im.idLines.find(l => l.y > a && l.y < b);
        bands.push({ a, b, id: idl ? idl.id : null, idY: idl ? idl.y : null, cards: im.cards.filter(c => { const cy = c.card.y + c.card.h / 2; return cy > a && cy < b; }) });
      }
      return bands;
    });
    per.forEach((bands, k) => {
      if (!bands.length) return;
      const first = bands[0], last = bands[bands.length - 1];
      // 只有真的被截断（牌在图边被切到）才接到相邻截图的玩家，避免把下一位玩家的牌并进上一位
      const cutTop = bd => bd.cards.some(c => c.card.cutT), cutBot = bd => bd.cards.some(c => c.card.cutB);
      if (!first.id && k > 0) { const pb = per[k - 1]; const pl = pb[pb.length - 1]; if (pl && pl.id && (cutTop(first) || cutBot(pl))) first.id = pl.id; }
      if (!last.id && k < per.length - 1) { const nb = per[k + 1]; const nf = nb[0]; if (nf && nf.id && (cutBot(last) || cutTop(nf))) last.id = nf.id; }
    });
    const byId = {};
    per.forEach((bands, k) => bands.forEach(bd => {
      if (!bd.id) { if (bd.cards.length >= 2 && !(res.cardOrphans = res.cardOrphans || []).includes(k + 1)) res.cardOrphans.push(k + 1); return; }
      bd.cards.forEach(c => {
        if (!c.rank || !c.suit) { (byId[bd.id] = byId[bd.id] || []).push({ ...c, img: k, yRel: bd.idY != null ? c.card.fy - bd.idY : null, bad: true }); return; }
        (byId[bd.id] = byId[bd.id] || []).push({ ...c, img: k, yRel: bd.idY != null ? c.card.fy - bd.idY : null });
      });
    }));
    Object.keys(byId).forEach(id => {
      const row = res.rows.find(r => r.id === id); if (!row) return;
      const list = [];
      byId[id].forEach(c => {
        const cut = c.card.cutT || c.card.cutB;
        // 不同截图重复出现的同一张牌：同点同花，或同一位置
        const dup = list.find(o => (!c.bad && !o.bad && o.rank === c.rank && o.suit === c.suit) ||
          (o.img !== c.img && Math.abs(o.card.x - c.card.x) < c.card.w * 0.3 && o.yRel != null && c.yRel != null && Math.abs(o.yRel - c.yRel) < c.card.w * 0.3));
        if (!dup) { list.push(c); return; }
        const dcut = dup.card.cutT || dup.card.cutB;
        if ((dup.bad && !c.bad) || (dcut && !cut) || (dcut === cut && c.conf > dup.conf)) Object.assign(dup, c);
      });
      const good = list.filter(c => !c.bad);
      const line = c => c.yRel != null ? Math.round(c.yRel / c.card.w) : Math.round(c.card.fy / c.card.w);
      good.sort((p, q) => (p.yRel != null && q.yRel != null ? line(p) - line(q) : 0) || p.card.x - q.card.x);
      row.cards = good.map(c => ({ t: c.rank === '王' ? (c.suit === 'big' ? '大王' : '小王') : SUIT_CH[c.suit] + c.rank, conf: c.conf, cut: !!(c.card.cutT || c.card.cutB) }));
      row.hand = row.cards.map(c => c.t).join(' ');
      row.cardsBad = list.length - good.length;
    });
  }

  /* ---------- 文字整理 ---------- */
  const NUM_RE = /^[+-]?\d[\d,]*(\.\d+)?$/;
  function cleanTok(t) {
    return String(t).replace(/[|“”"'‘’`_~]/g, '').replace(/[，]/g, ',').replace(/[。]/g, '.').replace(/^[—–]/, '-').trim();
  }
  // 依水平间距把字组成「格」
  function cellsOf(words, gap) {
    const ws = words.slice().sort((a, b) => a.x0 - b.x0); const cells = [];
    ws.forEach(w => {
      const p = cells[cells.length - 1];
      if (p && w.x0 - p.x1 <= gap && !(NUM_RE.test(p.t) && NUM_RE.test(w.t))) { p.t += w.t; p.x1 = w.x1; p.c = Math.min(p.c, w.c); }
      else cells.push({ t: w.t, x0: w.x0, x1: w.x1, c: w.c });
    });
    cells.forEach(c => { c.t = cleanTok(c.t); c.cx = (c.x0 + c.x1) / 2; });
    return cells.filter(c => c.t);
  }

  // 表头文字 → 栏位
  function headKey(t) {
    if (/有效/.test(t)) return 'valid';
    if (/总/.test(t)) return null;
    if (/抢/.test(t)) return 'grab';
    if (/下注?[倍信位]|下.*数/.test(t)) return 'bet';
    if (/派/.test(t)) return 's_payout';
    if (/抽/.test(t)) return 's_rake';
    if (/[盈亏]/.test(t)) return 's_pnl';
    if (/以小|博/.test(t)) return 'cap';
    if (/身/.test(t)) return 'role';
    if (/型倍|牌型.*数/.test(t)) return 'tmult'; // 通比牛牛「牌型倍数」，不填
    if (/型/.test(t)) return 's_type';
    if (/^牌$/.test(t)) return 'hand';
    if (/ID|玩家/i.test(t)) return 'id';
    if (/投注/.test(t)) return 's_stake';
    return null;
  }
  const DEFAULT_ORDER = ['id', 'hand', 's_type', 'role', 'grab', 'bet', 's_stake', 'valid', 's_payout', 's_rake', 's_pnl', 'cap'];

  const toNum = t => { const v = parseFloat(String(t).replace(/,/g, '')); return isNaN(v) ? null : v; };

  /* ---------- 主流程 ---------- */
  async function scan(srcs, onStatus) {
    const w = await getWorker(onStatus);
    await w.setParameters({ tessedit_pageseg_mode: '6' });
    const res = { info: {}, header: null, rows: [], lines: [] };
    let header = null, headerIdX = null; const cardImgs = [];
    for (let i = 0; i < srcs.length; i++) {
      onStatus && onStatus(`辨识第 ${i + 1} / ${srcs.length} 张…`);
      const img = await loadImg(srcs[i]);
      const rgba = rawPixels(img);
      const { c, L, w: W, h: H } = grayCanvas(img);
      const masked = maskCardColumn(L, W, H);
      // 扑克牌图片（在牌栏里）
      const imgCards = masked && global.BC_CARDS ? readCardsIn(rgba, W, H, masked[0]) : null;
      cleanGrid(L, W, H);
      eraseBlobs(L, W, H);
      applyL(c, L);
      const scale = W < 1500 ? 3 : 2; // 解析度低的截图放大多一点
      const big = document.createElement('canvas'); big.width = W * scale; big.height = H * scale;
      const bg = big.getContext('2d'); bg.imageSmoothingQuality = 'high'; bg.drawImage(c, 0, 0, big.width, big.height);
      const r = await w.recognize(big, {}, { blocks: true });
      const words = [];
      r.data.blocks && r.data.blocks.forEach(b => b.paragraphs.forEach(p => p.lines.forEach(l => l.words.forEach(x => {
        if (x.confidence < 30) return;
        words.push({ t: x.text, x0: x.bbox.x0 / scale, x1: x.bbox.x1 / scale, y: (x.bbox.y0 + x.bbox.y1) / 2 / scale, c: x.confidence });
      }))));
      // 依 y 分列
      const groups = [];
      words.sort((p, q) => p.y - q.y).forEach(wd => { const g = groups.find(G => Math.abs(G.y - wd.y) < 9); if (g) { g.w.push(wd); g.y = (g.y * (g.w.length - 1) + wd.y) / g.w.length; } else groups.push({ y: wd.y, w: [wd] }); });
      const imgLines = [];
      groups.forEach(g => { const cells = cellsOf(g.w, 12); if (cells.length) imgLines.push({ y: g.y, cells, img: i }); });
      res.lines.push(...imgLines);
      const idLines = [];
      // 麻将「牌型」栏：番型(番数) 字很小，单独切出来放大再辨识一次
      const fanCells = [];
      imgLines.forEach(ln => ln.cells.forEach(cl => { if (/[(（][\dIlTD|]{1,2}[)）]?|\d[)）]/.test(cl.t) && /[\u4e00-\u9fa5]/.test(ln.cells.map(x => x.t).join(''))) fanCells.push({ ...cl, y: ln.y }); }));
      if (fanCells.length) {
        const fx0 = Math.max(0, Math.min(...fanCells.map(f => f.x0)) - 10), fx1 = W;
        const ys = [...new Set(fanCells.map(f => Math.round(f.y)))].sort((p, q) => p - q);
        const lineYs = []; ys.forEach(y => { if (!lineYs.length || y - lineYs[lineYs.length - 1] > 8) lineYs.push(y); });
        // 番型太多会折行：紧接在下面、同一栏位的行也一起辨识
        for (let more = true; more;) {
          more = false; const last = lineYs[lineYs.length - 1];
          const nx = imgLines.find(l => l.y - last > 8 && l.y - last < 30 && l.cells.some(cl => cl.x0 >= fx0 - 5));
          if (nx) { lineYs.push(Math.round(nx.y)); more = true; }
        }
        const names = global.BC_MJ_NAMES || [];
        const wl = [...new Set(names.join('') + '0123456789()、')].join('');
        await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: wl });
        let txt = '';
        for (const ly of lineYs) {
          const fy0 = Math.max(0, ly - 11), fy1 = Math.min(H, ly + 11);
          const k = 4, cc = document.createElement('canvas'); cc.width = (fx1 - fx0) * k + 40; cc.height = (fy1 - fy0) * k + 40;
          const cg = cc.getContext('2d'); cg.fillStyle = '#fff'; cg.fillRect(0, 0, cc.width, cc.height); cg.imageSmoothingQuality = 'high';
          cg.drawImage(img, fx0, fy0, fx1 - fx0, fy1 - fy0, 20, 20, (fx1 - fx0) * k, (fy1 - fy0) * k); // 用原图（灰字较清楚）
          const id = cg.getImageData(0, 0, cc.width, cc.height), a = id.data;
          for (let q = 0; q < a.length; q += 4) { const v = 0.299 * a[q] + 0.587 * a[q + 1] + 0.114 * a[q + 2]; const o = v > 215 ? 255 : v; a[q] = a[q + 1] = a[q + 2] = o; }
          cg.putImageData(id, 0, 0);
          const r2 = await w.recognize(cc);
          txt += r2.data.text.replace(/\s+/g, '') + '、';
        }
        await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
        res.mjFanText = (res.mjFanText || '') + txt;
      }

      for (const ln of imgLines) {
        const txt = ln.cells.map(c => c.t).join(' ');
        // 表头
        const keys = ln.cells.map(c => headKey(c.t));
        if (keys.filter(Boolean).length >= 4 && !ln.cells.some(c => /^\d{5,}$/.test(c.t))) {
          header = ln.cells.map((c, k) => ({ key: keys[k], cx: c.cx })).filter(x => x.key);
          const idc = header.find(x => x.key === 'id'); headerIdX = idc ? idc.cx : null;
          res.header = header.map(x => x.key);
          continue;
        }
        // 上方资讯区（键值对）
        const kv = (re) => { const k = ln.cells.findIndex(c => re.test(c.t)); return k >= 0 && ln.cells[k + 1] ? ln.cells[k + 1].t : null; };
        let v;
        if ((v = kv(/^游戏$/))) res.info.game = v;
        if ((v = kv(/^房间$/)) && /房|场|体验|初级|中级|高级|至尊|王者/.test(v)) res.info.room = /[房场]$/.test(v) ? v : v + '房';
        if ((v = kv(/玩家[I1l|]?D|^玩家$/i)) && /^\d{4,}$/.test(v)) res.info.pid = v;
        if ((v = kv(/前.*额|前余/)) && toNum(v) !== null) res.info.before = toNum(v);
        if ((v = kv(/后.*额|后余/)) && toNum(v) !== null) res.info.after = toNum(v);
        if (/^房间$/.test(ln.cells[0].t) && ln.cells.slice(1).every(c => NUM_RE.test(c.t)) && ln.cells.length >= 4) {
          const n = ln.cells.slice(1).map(c => toNum(c.t));
          res.info.totals = { stake: n[0], payout: n[1], rake: n[2], pnl: n[3] };
        }
        // 纯数字列（如麻将「玩家投注信息」：座位、携带、胜败、番数、投注、有效、派彩、抽水、盈亏）
        {
          const nums = ln.cells.map(c => c.t.replace(/,(?=\.)|,(?=\d{0,2}$)/g, '').replace(/,/g, '')).filter(t => NUM_RE.test(t));
          if (nums.length >= 6 && !/^房间$/.test(ln.cells[0].t) && !ln.cells.some(c => /^\d{5,}$/.test(c.t))) {
            (res.numRows = res.numRows || []).push({ nums, win: ln.cells.some(c => /胜/.test(c.t)), lose: ln.cells.some(c => /败/.test(c.t)), img: i, y: ln.y });
          }
        }
        // 资料列：以 ID（5 位以上数字，在最左侧）开头
        const first = ln.cells[0];
        // ID 偶尔被认成 O / l / I / |，先换回数字
        if (/^[\dOoIl|]{5,}$/.test(first.t) && /\d{3}/.test(first.t)) first.t = first.t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
        if (!/^\d{5,}$/.test(first.t) || first.x0 > W * 0.12) continue;
        const row = { id: first.t, _img: i };
        // ① 以「身份」为锚点，依预设顺序
        const ri = ln.cells.findIndex(c => /^[闲庄]$/.test(c.t));
        if (ri > 0) {
          row.role = ln.cells[ri].t;
          // 身份前面：牌型（癞子牛牛等还有一栏「牌型倍数」数字，分开放）
          const pre = ln.cells.slice(1, ri);
          const tm = pre.length > 1 && /^\d{1,2}$/.test(pre[pre.length - 1].t) ? pre.pop().t : null;
          if (tm) row.tmult = tm;
          const ty = pre.map(c => c.t).join('');
          if (ty) row.s_type = ty;
          const nums = ln.cells.slice(ri + 1).filter(c => NUM_RE.test(c.t)).map(c => c.t);
          if (nums.length >= 7) ['grab', 'bet', 's_stake', 'valid', 's_payout', 's_rake', 's_pnl'].forEach((k, j) => { row[k] = nums[j]; });
        } else if (ln.cells[1] && !NUM_RE.test(ln.cells[1].t) && /[牛点對对公杠豹王\u4e00-\u9fa5]/.test(ln.cells[1].t)) {
          // 没有「身份」栏（如通比牛牛）：牌型、牌型倍数、下注倍数、投注、有效下注、派彩、抽水、盈亏
          const nums = ln.cells.slice(2).map(c => c.t.replace(/^\+/, '')).filter(t => NUM_RE.test(t));
          if (nums.length === 7) {
            row.s_type = ln.cells[1].t;
            ['tmult', 'bet', 's_stake', 'valid', 's_payout', 's_rake', 's_pnl'].forEach((k, j) => { row[k] = nums[j]; });
          }
        }
        // ② 表头位置补上其余栏位
        if (header) {
          const shift = headerIdX != null ? first.cx - headerIdX : 0;
          const used = new Set();
          ln.cells.slice(1).forEach(c => {
            let best = null, bd = 1e9;
            header.forEach(hc => { const d = Math.abs(hc.cx + shift - c.cx); if (d < bd) { bd = d; best = hc; } });
            if (!best || bd > 45 || best.key === 'hand' || best.key === 'id' || used.has(best.key)) return;
            used.add(best.key); if (row[best.key] == null) row[best.key] = c.t;
          });
        }
        // 栏位清理
        ['grab', 'bet', 's_stake', 'valid', 's_payout', 's_rake', 's_pnl'].forEach(k => {
          if (row[k] == null) return;
          const t = String(row[k]).replace(/^\+/, '').replace(/^[了丁](?=\d)/, '');
          if (NUM_RE.test(t)) row[k] = t; else delete row[k];
        });
        if (row.role && !/^[闲庄]$/.test(row.role)) row.role = /庄/.test(row.role) ? '庄' : /闲/.test(row.role) ? '闲' : undefined;
        if (row.s_type) {
          row.s_type = row.s_type.replace(/\s/g, '');
          // 牌型和「牌型倍数」黏在一起（牛四4、牛牛10）：拆开
          const m = row.s_type.match(/^(\D*[\u4e00-\u9fa5])(\d{1,2})$/);
          if (m) { row.s_type = m[1]; if (row.tmult == null) row.tmult = m[2]; }
          // 「牛」常被认成 于 / 午 / 干 / 千 / 丰 / 斗 / 生（如 牛一 → 于一）
          row.s_type = row.s_type.replace(/^[于午干千丰半斗生牜](?=[一二三四五六七八九牛]$)/, '牛');
        }
        // 输家（派彩 0、抽水 0）的盈亏应为 −投注；多认出一个数字（如 −15 → −195）时依投注修正并提示
        if (row.s_stake != null && row.s_pnl != null && +row.s_payout === 0 && +row.s_rake === 0) {
          const st = String(row.s_stake).replace(/,/g, ''), pl = String(row.s_pnl).replace(/^[+-]/, '').replace(/,/g, '');
          if (+pl !== +st && pl.length === st.length + 1 && [...pl].some((_, j) => +(pl.slice(0, j) + pl.slice(j + 1)) === +st)) {
            (res.fixes = res.fixes || []).push(`${row.id} 的盈亏辨识为 ${row.s_pnl}，与投注 ${st} 不合，已改为 -${st}（请对照截图）`);
            row.s_pnl = '-' + st;
          }
        }
        if (!res.rows.some(r => r.id === row.id)) res.rows.push(row);
        idLines.push({ id: row.id, y: ln.y });
      }
      if (imgCards) cardImgs.push({ i, H, idLines, ...imgCards });
    }
    if (cardImgs.length) attachCards(res, cardImgs);
    return res;
  }

  global.BC_OCR = { scan, warm: onStatus => getWorker(onStatus) };
})(window);
