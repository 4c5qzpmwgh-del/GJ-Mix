/* ==========================================================
   注单核算 · 计算引擎
   牌面解析、各游戏牌型判定、金额截断（与后台一致：算到精确值后截断两位小数）
   ========================================================== */
(function (global) {
  'use strict';

  /* ---------------- 金额 ---------------- */
  // 后台显示为「精确值截断到两位」：87.4286 → 87.42（不四舍五入）
  function tr2(x) {
    if (!isFinite(x)) return x;
    const s = x < 0 ? -1 : 1;
    return s * Math.floor(Math.abs(x) * 100 + 1e-6) / 100;
  }
  function fmt(x, d = 2) {
    if (x === null || x === undefined || x === '' || !isFinite(x)) return '—';
    const t = tr2(x);
    return (Object.is(t, -0) ? 0 : t).toFixed(d);
  }
  // 精确值（最多 4 位）用于计算过程
  function fx(x) {
    if (!isFinite(x)) return String(x);
    const r = Math.round(x * 10000) / 10000;
    return String(r);
  }
  function num(v) {
    if (v === null || v === undefined) return NaN;
    const s = String(v).replace(/[,，\s]/g, '').replace(/^\+/, '');
    if (s === '' || s === '-' || s === '--') return NaN;
    return Number(s);
  }

  /* ---------------- 扑克牌 ---------------- */
  // s: 0 黑桃 1 红桃 2 梅花 3 方块（花色大小 黑>红>梅>方，数字越小越大）
  const SUIT_SYM = ['♠', '♥', '♣', '♦'];
  const SUIT_NAME = ['黑桃', '红桃', '梅花', '方块'];
  const RANK_TXT = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  const rankTxt = r => RANK_TXT[r] || String(r);
  const suitPow = s => 3 - s; // 黑桃 3 … 方块 0

  function cardTxt(c) {
    if (c.joker) return c.joker === 'big' ? '大王' : '小王';
    return SUIT_SYM[c.s] + rankTxt(c.r);
  }

  function normPokerText(str) {
    return String(str || '')
      .replace(/黑桃|黑/g, '♠').replace(/红桃|红心|紅桃|红|紅/g, '♥')
      .replace(/梅花|草花|梅/g, '♣').replace(/方块|方片|方塊|方/g, '♦')
      .replace(/♤/g, '♠').replace(/♡/g, '♥').replace(/♧/g, '♣').replace(/♢/g, '♦')
      .toUpperCase();
  }
  const SUIT_OF = { '♠': 0, 'S': 0, '♥': 1, 'H': 1, '♣': 2, 'C': 2, '♦': 3, 'D': 3 };
  function rankOf(t) {
    if (t === 'A' || t === '1') return 1;
    if (t === 'J') return 11; if (t === 'Q') return 12; if (t === 'K') return 13;
    if (t === 'T') return 10;
    return Number(t);
  }

  // 解析「8h Kc ♥K 红桃5 大王」之类文字
  function parseCards(str, opt = {}) {
    const s = normPokerText(str);
    const re = /(大王|大鬼|小王|小鬼)|([♠♥♣♦SHCD])\s*(10|[2-9AJQKT1])|(10|[2-9AJQKT1])\s*([♠♥♣♦SHCD])/g;
    const cards = [];
    let m, rest = s;
    while ((m = re.exec(s))) {
      if (m[1]) {
        if (!opt.jokers) return { cards, error: '这款游戏没有大小王' };
        cards.push({ joker: /大/.test(m[1]) ? 'big' : 'small' });
      } else {
        const suitCh = m[2] || m[5];
        const rk = m[3] || m[4];
        cards.push({ r: rankOf(rk), s: SUIT_OF[suitCh] });
      }
      rest = rest.replace(m[0], ' ');
    }
    const left = rest.replace(/[\s,，、;；|/+]+/g, '');
    if (left) return { cards, error: `看不懂「${left.slice(0, 8)}」，牌面请写成 ♥8、8h 或 红桃8` };
    if (opt.n && cards.length && cards.length !== opt.n) return { cards, error: `应为 ${opt.n} 张，目前 ${cards.length} 张` };
    return { cards, error: '' };
  }

  // 同一副牌内重复检查
  function dupCheck(list) {
    const seen = new Map(); const dups = [];
    list.forEach(c => {
      if (c.joker) { const k = c.joker; if (seen.has(k)) dups.push(cardTxt(c)); seen.set(k, 1); return; }
      const k = c.s + '-' + c.r;
      if (seen.has(k)) dups.push(cardTxt(c)); else seen.set(k, 1);
    });
    return dups;
  }

  function cmpKey(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = a[i] ?? -Infinity, y = b[i] ?? -Infinity;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }
  // 最大单张（K 最大、A 最小，同点比花色）
  function maxCardLowA(cards) {
    return cards.filter(c => !c.joker).slice().sort((a, b) => (b.r - a.r) || (suitPow(b.s) - suitPow(a.s)))[0];
  }
  const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

  /* ---------------- 牛牛（经典） ---------------- */
  // lvl: 0 没牛, 1-9 牛几, 10 牛牛, 11 四花, 12 五花, 13 四炸, 14 五小牛
  function niuClassic(cards) {
    const v = c => Math.min(c.r, 10);
    const total = cards.reduce((a, c) => a + v(c), 0);
    const cnt = {}; cards.forEach(c => cnt[c.r] = (cnt[c.r] || 0) + 1);
    const mx = maxCardLowA(cards);
    const tie = [mx.r, suitPow(mx.s)];
    const bombR = Object.keys(cnt).find(r => cnt[r] === 4);
    let lvl, name, how = '';
    if (cards.every(c => c.r < 5) && total <= 10) { lvl = 14; name = '五小牛'; how = `5 张都小于 5，合计 ${total} ≤ 10`; }
    else if (bombR) { lvl = 13; name = '四炸'; how = `4 张 ${rankTxt(+bombR)}`; return { lvl, name, key: [lvl, +bombR], how }; }
    else if (cards.every(c => c.r >= 11)) { lvl = 12; name = '五花牛'; how = '5 张都是 J/Q/K'; }
    else if (cards.filter(c => c.r >= 11).length === 4 && cards.some(c => c.r === 10)) { lvl = 11; name = '四花牛'; how = '4 张 J/Q/K + 1 张 10'; }
    else {
      const t = findTriple(cards, v);
      if (!t) { lvl = 0; name = '没牛'; how = '任意 3 张点数和都不是 10 的倍数'; }
      else {
        const n = total % 10;
        lvl = n === 0 ? 10 : n; name = n === 0 ? '牛牛' : '牛' + CN[n];
        const rest = cards.filter((c, i) => !t.includes(i));
        how = `${t.map(i => cardTxt(cards[i])).join('+')}=${t.reduce((a, i) => a + v(cards[i]), 0)}，余 ${rest.map(cardTxt).join('+')}=${rest.reduce((a, c) => a + v(c), 0)} → ${name}`;
      }
    }
    return { lvl, name, key: [lvl, ...tie], how };
  }
  function findTriple(cards, v) {
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) for (let k = j + 1; k < 5; k++)
      if ((v(cards[i]) + v(cards[j]) + v(cards[k])) % 10 === 0) return [i, j, k];
    return null;
  }
  // 倍数方案
  const NIU_MULT = {
    qz: { label: '官方：没牛~牛六 1 倍 / 牛七~牛九 2 倍 / 牛牛 3 倍 / 四花牛以上 4 倍', f: lvl => lvl >= 11 ? 4 : lvl >= 10 ? 3 : lvl >= 7 ? 2 : 1 },
    classic: { label: '没牛~牛六 1 倍 / 牛七~牛九 2 倍 / 牛牛以上 3 倍', f: lvl => lvl >= 10 ? 3 : lvl >= 7 ? 2 : 1 },
    dt: { label: '单挑：没牛 1 倍 / 牛几就几倍 / 牛牛 10 倍 / 四花牛以上 15 倍', f: lvl => lvl === 0 ? 1 : lvl <= 10 ? lvl : 15 },
    linear: { label: '牛几就几倍（没牛 1 倍、牛牛 10 倍、特殊牌型 11 倍以上）', f: lvl => lvl === 0 ? 1 : lvl <= 10 ? lvl : 10 + (lvl - 10) },
  };

  /* ---------------- 癞子牛牛（大小王百搭） ---------------- */
  const LZ = { // lvl → [名称, 倍数]
    25: ['氢弹牛', 15], 24: ['同花顺', 15], 23: ['炸弹', 14], 22: ['五小牛', 13], 21: ['葫芦牛', 13],
    20: ['五花牛', 12], 19: ['同花牛', 12], 18: ['四花牛', 11], 17: ['顺子牛', 11], 10: ['牛牛', 10],
  };
  function lzConcrete(cards) { // 5 张真牌（王已代入）
    const v = c => Math.min(c.r, 10);
    const total = cards.reduce((a, c) => a + v(c), 0);
    const cnt = {}; cards.forEach(c => cnt[c.r] = (cnt[c.r] || 0) + 1);
    const counts = Object.values(cnt).sort((a, b) => b - a);
    const rs = cards.map(c => c.r).sort((a, b) => a - b);
    const flush = cards.every(c => c.s === cards[0].s);
    const straight = counts[0] === 1 && rs[4] - rs[0] === 4;
    const rk = n => +Object.keys(cnt).find(r => cnt[r] === n);
    if (counts[0] === 5) return { lvl: 25, sub: [rk(5)] };
    if (flush && straight) return { lvl: 24, sub: rs.slice().reverse() };
    if (counts[0] === 4) return { lvl: 23, sub: [rk(4)] };
    if (cards.every(c => c.r < 5) && total <= 10) return { lvl: 22 };
    if (counts[0] === 3 && counts[1] === 2) return { lvl: 21, sub: [rk(3), rk(2)] };
    if (cards.every(c => c.r >= 11)) return { lvl: 20 };
    if (flush) return { lvl: 19, sub: rs.slice().reverse() };
    if (cards.filter(c => c.r >= 11).length === 4 && cards.some(c => c.r === 10)) return { lvl: 18 };
    if (straight) return { lvl: 17, sub: [rs[4]] };
    const t = findTriple(cards, v);
    if (!t) return { lvl: 0 };
    const n = total % 10;
    return { lvl: n === 0 ? 10 : n };
  }
  function niuLaizi(cards) {
    const nat = cards.filter(c => !c.joker);
    const jokers = cards.filter(c => c.joker);
    let best = null, bestSub = null;
    const all = []; for (let s = 0; s < 4; s++) for (let r = 1; r <= 13; r++) all.push({ r, s });
    const tryHand = (h, subs) => {
      const e = lzConcrete(h);
      const k = [e.lvl, ...(e.sub || [])];
      if (!best || cmpKey(k, best.k) > 0) { best = { e, k }; bestSub = subs; }
    };
    if (!jokers.length) tryHand(nat, []);
    else if (jokers.length === 1) all.forEach(a => tryHand([...nat, a], [a]));
    else all.forEach(a => all.forEach(b => tryHand([...nat, a, b], [a, b])));
    const lvl = best.e.lvl;
    const name = LZ[lvl] ? LZ[lvl][0] : lvl === 0 ? '没牛' : '牛' + CN[lvl];
    const mult = LZ[lvl] ? LZ[lvl][1] : lvl === 0 ? 1 : lvl;
    // 比牌键（官方帮助「牌型大小」）：
    //  氢弹牛 / 炸弹：比炸弹点数。同花顺：先比顺子大小，再比花色（王不参与）。
    //  葫芦牛：先比三条点数，再比对子点数，再比三条中的大小王（大王 > 小王 > 没有王）。
    //  顺子牛：先比顺子大小，再比最大单牌（大王 > 小王 > K > … > A，王参与）。
    //  五小牛 / 五花牛 / 同花牛 / 四花牛 / 没牛 ~ 牛牛：比最大单牌（大王 > 小王 > K > … > A），点数相同比花色。
    let tie;
    const mx = maxCardLowA(nat);
    const jtop = jokers.some(j => j.joker === 'big') ? 15 : jokers.length ? 14 : 0;
    const top = jtop || (mx ? mx.r : 0), topSuit = jtop ? 9 : mx ? suitPow(mx.s) : -1;
    if ([25, 23].includes(lvl)) tie = best.e.sub;
    else if (lvl === 24) tie = [...best.e.sub, mx ? suitPow(mx.s) : -1];
    else if (lvl === 21) {
      const jt = Math.max(0, ...jokers.map((j, i) => bestSub[i] && bestSub[i].r === best.e.sub[0] ? (j.joker === 'big' ? 2 : 1) : 0));
      tie = [...best.e.sub, jt];
    } else if (lvl === 17) tie = [best.e.sub[0], top, topSuit];
    else tie = [top, topSuit];
    const how = jokers.length ? `王牌代入 ${bestSub.map(cardTxt).join('、')}，组成最大牌型` : '';
    return { lvl, name, mult, key: [lvl, ...tie], how };
  }

  /* ---------------- 三公 ---------------- */
  function sangong(cards) {
    const pt = c => c.r >= 10 ? 0 : c.r;
    const gz = cards.filter(c => c.r >= 11).length;
    const mx = maxCardLowA(cards);
    if (cards.every(c => c.r === 3)) return { lvl: 13, name: '爆玖', mult: 5, key: [13], how: '三张 3' };
    if (cards.every(c => c.r === cards[0].r)) return { lvl: 12, name: '炸弹', mult: 4, key: [12, cards[0].r], how: `三张 ${rankTxt(cards[0].r)}` };
    if (gz === 3) return { lvl: 11, name: '三公', mult: 3, key: [11, mx.r, suitPow(mx.s)], how: '三张 J/Q/K（不全相同）' };
    const p = cards.reduce((a, c) => a + pt(c), 0) % 10;
    return {
      lvl: p, name: p === 0 ? '零点' : CN[p] + '点', mult: p >= 7 ? 2 : 1,
      key: [p, gz, mx.r, suitPow(mx.s)],
      how: `${cards.map(c => pt(c)).join('+')} 取个位 = ${p}，公仔牌 ${gz} 张`,
    };
  }

  /* ---------------- 三张牌（金花 / 红黑） ---------------- */
  // 点数 A 最大：A=14
  function zjh(cards, opt = {}) {
    const hv = c => c.r === 1 ? 14 : c.r;
    const vs = cards.map(hv).sort((a, b) => b - a);
    const flush = cards.every(c => c.s === cards[0].s);
    let straightTop = 0;
    if (vs[0] - vs[1] === 1 && vs[1] - vs[2] === 1) straightTop = vs[0];
    else if (vs[0] === 14 && vs[1] === 3 && vs[2] === 2) straightTop = 3; // 32A 最小
    const mx = cards.slice().sort((a, b) => (hv(b) - hv(a)) || (suitPow(b.s) - suitPow(a.s)))[0];
    const ms = suitPow(mx.s);
    const is235 = !flush && vs.join() === '5,3,2';
    let r;
    if (vs[0] === vs[2]) r = { lvl: 5, name: '豹子', key: [5, vs[0]] };
    else if (flush && straightTop) r = { lvl: 4, name: opt.sj ? '顺金' : '同花顺', key: [4, straightTop, ms] };
    else if (flush) r = { lvl: 3, name: '金花', key: [3, ...vs, ms] };
    else if (straightTop) r = { lvl: 2, name: '顺子', key: [2, straightTop, ms] };
    else if (vs[0] === vs[1] || vs[1] === vs[2]) {
      const p = vs[1]; const k = vs[0] === vs[1] ? vs[2] : vs[0];
      const pairMax = Math.max(...cards.filter(c => hv(c) === p).map(c => suitPow(c.s)));
      r = { lvl: 1, name: '对子', key: [1, p, k, pairMax], pair: p };
    } else r = { lvl: 0, name: opt.dan ? '单张' : '高牌', key: [0, ...vs, ms] };
    r.is235 = is235; r.isAAA = r.lvl === 5 && vs[0] === 14;
    if (is235 && opt.dl) r.name = '地龙(235)';
    return r;
  }
  // a>b 回 1；special235=true 时 235 只赢 AAA
  function zjhCmp(a, b, special235) {
    if (special235) {
      if (a.is235 && b.isAAA) return 1;
      if (b.is235 && a.isAAA) return -1;
    }
    return cmpKey(a.key, b.key);
  }

  /* ---------------- 二八杠（筒子 + 白板） ---------------- */
  function parseTiles(str, n = 2) {
    const s = String(str || '').replace(/白板|白皮/g, '白').replace(/[筒饼餅\s,，、]/g, '').toUpperCase();
    const tiles = [];
    for (const ch of s) {
      if (/[1-9]/.test(ch)) tiles.push(+ch);
      else if (ch === '白' || ch === 'B' || ch === '0') tiles.push(0.5);
      else if ('一二三四五六七八九'.includes(ch)) tiles.push('一二三四五六七八九'.indexOf(ch) + 1);
      else return { tiles, error: `看不懂「${ch}」，请输入 1~9 或「白」` };
    }
    if (tiles.length && tiles.length !== n) return { tiles, error: `应为 ${n} 张，目前 ${tiles.length} 张` };
    return { tiles, error: '' };
  }
  const tileTxt = t => t === 0.5 ? '白' : CN[t] + '筒';
  function erba(tiles) {
    const [a, b] = tiles.slice().sort((x, y) => y - x);
    if (a === 0.5 && b === 0.5) return { name: '天王', key: [4], how: '两张白板' };
    if (a === b) return { name: CN[a] + '宝', key: [3, a], how: '对子' };
    if (a === 8 && b === 2) return { name: '二八杠', key: [2], how: '二筒 + 八筒' };
    let p, name;
    if (b === 0.5) { p = a + 0.5; name = CN[a] + '点半'; }
    else { p = (a + b) % 10; name = p === 0 ? '鳖十' : CN[p] + '点'; }
    return { name, key: [1, p, a], how: b === 0.5 ? `${a} + 白(半点) = ${p}` : `${a}+${b}=${a + b}，取个位 ${p}` };
  }

  /* ---------------- 二十一点 ---------------- */
  function bjValue(cards) {
    let s = 0, ace = false;
    cards.forEach(c => { s += Math.min(c.r, 10); if (c.r === 1) ace = true; });
    const soft = ace && s + 10 <= 21;
    return { v: soft ? s + 10 : s, soft };
  }


  /* ---------------- 百家乐 ---------------- */
  const bacV = c => c.r >= 10 ? 0 : c.r;
  const bacPts = cs => cs.reduce((a, c) => a + bacV(c), 0) % 10;
  // 依补牌规则检查张数；回传 { p, b, msgs[] }
  function baccarat(P, Bk) {
    const msgs = [];
    const p2 = bacPts(P.slice(0, 2)), b2 = bacPts(Bk.slice(0, 2));
    const natural = p2 >= 8 || b2 >= 8;
    let pDraw = false, bDraw = false, why = [];
    if (natural) why.push(`起手 闲 ${p2} 点 / 庄 ${b2} 点，有「天生赢家」(8/9 点) → 双方都不补牌`);
    else {
      pDraw = p2 <= 5;
      why.push(`闲起手 ${p2} 点 → ${pDraw ? '须补牌' : '不须补牌'}`);
      if (!pDraw) { bDraw = b2 <= 5; why.push(`闲没补牌，庄起手 ${b2} 点 → ${bDraw ? '须补牌（≤5 点）' : '不须补牌'}`); }
      else if (P.length >= 3) {
        const t = bacV(P[2]);
        const no = { 3: [8], 4: [0, 1, 8, 9], 5: [0, 1, 2, 3, 8, 9], 6: [0, 1, 2, 3, 4, 5, 8, 9] };
        bDraw = b2 <= 2 ? true : b2 >= 7 ? false : !no[b2].includes(t);
        why.push(`闲第三张 ${t} 点，庄起手 ${b2} 点 → ${bDraw ? '须补牌' : '不须补牌'}`);
      }
    }
    const pn = pDraw ? 3 : 2;
    if (P.length !== pn) msgs.push(`闲家依规则应有 ${pn} 张牌，输入 ${P.length} 张`);
    if (pDraw && P.length < 3) return { p: bacPts(P), b: bacPts(Bk), why, msgs };
    const bn = bDraw ? 3 : 2;
    if (Bk.length !== bn) msgs.push(`庄家依规则应有 ${bn} 张牌，输入 ${Bk.length} 张`);
    return { p: bacPts(P), b: bacPts(Bk), why, msgs, p2, b2 };
  }

  /* ---------------- 牌九（32 张，两张一副） ---------------- */
  // [名称, 点数(未取个位), 单牌大小, 点子]
  const PJ = [
    ['天', 12, 16, ['66']], ['地', 2, 15, ['11']], ['人', 8, 14, ['44']], ['鹅', 4, 13, ['13']],
    ['梅', 10, 12, ['55']], ['长三', 6, 11, ['33']], ['板凳', 4, 10, ['22']], ['斧头', 11, 9, ['56']],
    ['红头', 10, 8, ['46']], ['高脚', 7, 7, ['16']], ['零霖', 6, 6, ['15']],
    ['杂九', 9, 5, ['45', '36']], ['杂八', 8, 4, ['35', '26']], ['杂七', 7, 3, ['34', '25']], ['杂五', 5, 2, ['14', '23']],
    ['二四', 6, 1, ['24']], ['丁三', 3, 1, ['12']],
  ];
  const PJ_ALIAS = { 红头十: '红头', 高脚七: '高脚', 零霖六: '零霖', 鹅牌: '鹅', 梅花: '梅', 天牌: '天', 地牌: '地', 人牌: '人', 梅牌: '梅' };
  function parsePJ(str) {
    const toks = String(str || '').replace(/[，,、;；|/+]/g, ' ').trim().split(/\s+/).filter(Boolean);
    const tiles = [];
    for (let t of toks) {
      t = PJ_ALIAS[t] || t;
      const pip = t.replace(/[-:：xX*]/g, '');
      let d;
      if (/^[1-6]{2}$/.test(pip)) {
        const k = [...pip].sort().join('');
        d = PJ.find(x => x[3].includes(k));
        if (!d) return { tiles, error: `${t} 不是牌九的牌` };
        tiles.push({ name: d[0], pts: d[1], rank: d[2], pip: k });
      } else if ((d = PJ.find(x => x[0] === t))) tiles.push({ name: d[0], pts: d[1], rank: d[2], pip: d[3][0] });
      else return { tiles, error: `看不懂「${t}」，请写牌名（天、地、杂九…）或点子（如 6-6、2-5）` };
    }
    if (tiles.length && tiles.length !== 2) return { tiles, error: `应为 2 张，目前 ${tiles.length} 张` };
    return { tiles, error: '' };
  }
  const pjTxt = t => t.name + (/^杂/.test(t.name) ? `(${t.pip[0]}-${t.pip[1]})` : '');
  const PJ_PAIRS = ['至尊', '双天', '双地', '双人', '双鹅', '双梅', '双长三', '双板凳', '双斧头', '双红头', '双高脚', '双零霖', '杂九', '杂八', '杂七', '杂五', '天王', '地王', '天杠', '地杠', '天高九', '地高九'];
  function paijiu(tiles) {
    const [a, b] = tiles.slice().sort((x, y) => y.rank - x.rank || y.pts - x.pts);
    const has = (n, m) => (a.name === n && b.name === m) || (a.name === m && b.name === n);
    let pair = null;
    if (has('丁三', '二四')) pair = '至尊';
    else if (a.name === b.name) pair = /^杂/.test(a.name) ? a.name : '双' + a.name;
    else if (has('天', '杂九')) pair = '天王';
    else if (has('地', '杂九')) pair = '地王';
    else if (has('天', '人') || has('天', '杂八')) pair = '天杠';
    else if (has('地', '人') || has('地', '杂八')) pair = '地杠';
    else if (has('天', '杂七') && [a, b].some(t => t.pip === '25')) pair = '天高九';
    else if (has('地', '高脚')) pair = '地高九';
    const sum = a.pts + b.pts, p = sum % 10;
    if (pair) return { name: pair, key: [1, PJ_PAIRS.length - PJ_PAIRS.indexOf(pair)], how: `对牌「${pair}」` };
    return { name: p + ' 点', key: [0, p, a.rank, b.rank], how: `${a.pts}+${b.pts}=${sum}，取个位 ${p}；单牌大：${a.name}，单牌小：${b.name}` };
  }

  /* ---------------- 推筒子（白板算 10 点） ---------------- */
  function tuitong(tiles) {
    const t = tiles.map(x => x === 0.5 ? 10 : x);
    const [a, b] = t.slice().sort((x, y) => y - x);
    const tx = x => x === 10 ? '白' : x;
    if (a === b) return { name: (a === 10 ? '白板' : CN[a] + '筒') + '豹子', key: [3, a], how: '两张相同' };
    if (a === 8 && b === 2) return { name: '二八杠', key: [2], how: '二筒 + 八筒' };
    const p = (a + b) % 10;
    return { name: p + '点', key: [1, p, a], how: `${tx(a)}+${tx(b)}=${a + b}，取个位 ${p}；大牌 ${tx(a)}` };
  }

  global.BC = {
    tr2, fmt, fx, num, cmpKey, CN,
    SUIT_SYM, SUIT_NAME, rankTxt, suitPow, cardTxt, parseCards, dupCheck,
    niuClassic, NIU_MULT, niuLaizi, sangong, zjh, zjhCmp, parseTiles, tileTxt, erba, bjValue,
    bacV, bacPts, baccarat, PJ, parsePJ, pjTxt, paijiu, tuitong,
  };
})(window);
