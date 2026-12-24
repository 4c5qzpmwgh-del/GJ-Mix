/* ==========================================================
   注单核算 · 游戏定义（规则说明 + 输入栏位 + 结算）
   规则内容整理自各游戏「帮助」截图；标「⚠ 待注单验证」者为规则未写明、按常见做法推定之处
   ========================================================== */
(function (global) {
  'use strict';
  const B = global.BC;
  const { fmt, fx, num, cmpKey, CN } = B;

  const ROOMS = ['体验房', '初级房', '中级房', '高级房'];
  const SLIP_ROW = [
    { key: 's_type', label: '牌型', type: 'text', slip: true, w: 70 },
    { key: 's_stake', label: '投注', type: 'num', slip: true },
    { key: 's_payout', label: '派彩', type: 'num', slip: true },
    { key: 's_rake', label: '抽水', type: 'num', slip: true },
    { key: 's_pnl', label: '盈亏', type: 'num', slip: true },
  ];
  const SLIP_TOTAL = [
    { key: 'stake', label: '总投注' }, { key: 'payout', label: '总派彩' },
    { key: 'rake', label: '总抽水' }, { key: 'pnl', label: '总盈亏' },
  ];
  const tbl = (head, rows) => ({ head, rows });

  /* =========================================================
     通用：庄闲对战结算（抢庄牛牛 / 癞子牛牛 / 三公 / 二八杠）
     ========================================================= */
  function duel(v, cfg) {
    const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
    const A = num(v.base);
    const rows = (v.seats || []).filter(r => r.hand && String(r.hand).trim());
    const bi = rows.findIndex(r => r.role === '庄');
    if (bi < 0) { out.warns.push('请指定一位「庄」'); return out; }
    if (rows.filter(r => r.role === '庄').length > 1) { out.warns.push('只能有一位庄家'); return out; }

    // 牌型
    const all = [];
    for (const r of rows) {
      const e = cfg.evaluate(r.hand);
      if (e.error) { out.warns.push(`${r.id || r.role}：${e.error}`); return out; }
      r._e = e; if (e.cards) all.push(...e.cards);
    }
    if (cfg.oneDeck) { const d = B.dupCheck(all); if (d.length) out.warns.push(`出现重复的牌：${d.join('、')}（单副牌不应重复，请检查输入）`); }

    const bk = rows[bi];
    const X = cfg.useGrab ? (num(bk.grab) > 0 ? num(bk.grab) : 1) : 1;
    const unit = isNaN(A) ? 1 : A;
    const unknownA = isNaN(A);
    out.steps.push(`<b>① 牌型判定</b>`);
    rows.forEach(r => out.steps.push(`${r.role === '庄' ? '庄' : '闲'} ${esc(r.id || '')}：${r._e.disp} → <b>${r._e.name}</b>${cfg.showMult ? `（${r._e.mult} 倍）` : ''}${r._e.how ? `<span class="dim">　${r._e.how}</span>` : ''}`));

    out.steps.push(`<b>② 理论输赢</b>　${cfg.formulaTxt(X)}${unknownA ? '　<span class="warn-t">底注未填，以「底注=1」计算权重</span>' : `，底注 A = ${A}`}`);
    let W = 0, L = 0;
    rows.forEach((r, i) => {
      if (i === bi) return;
      const c = cfg.compare(r._e, bk._e);
      const Y = num(r.bet) || 0;
      const tie = c === 0 && cfg.tie;
      let t = tie ? 0 : c > 0 ? cfg.win(unit, r._e, bk._e, Y, X) : -cfg.lose(unit, r._e, bk._e, Y, X);
      const bal = num(r.bal);
      let capTxt = '';
      if (!isNaN(bal) && bal > 0 && Math.abs(t) > bal && !unknownA) { capTxt = `，超过带入 ${bal} → 以小博大封顶`; t = Math.sign(t) * bal; r._capped = true; }
      r._theo = t;
      if (t > 0) W += t; else L += -t;
      out.steps.push(`闲 ${esc(r.id || '')}：${tie ? '和局' : c > 0 ? '赢' : c < 0 ? '输' : '平（算庄赢）'} → ${tie ? '不输不赢，0' : c > 0 ? cfg.winTxt(r._e, bk._e, Y, X, unit) : cfg.loseTxt(r._e, bk._e, Y, X, unit)} = ${t > 0 ? '+' : ''}${fx(t)}${capTxt}`);
    });

    // 庄家上限
    const Bbal = num(bk.bal);
    let Bcap = !isNaN(Bbal) && Bbal > 0 ? Bbal : Infinity;
    if (cfg.grabCap && !unknownA) { Bcap = Math.min(Bcap, unit * X); }
    out.steps.push(`<b>③ 庄家上限检查</b>　闲家理论共赢 ${fx(W)}，共输 ${fx(L)}；庄家可输赢上限 ${isFinite(Bcap) ? fx(Bcap) : '（未填庄家带入，不检查）'}${cfg.grabCap ? '（取 庄家带入 与 底注×抢庄倍数 的较小者）' : ''}`);
    let scaleW = 1, scaleL = 1, capped = false;
    if (unknownA) {
      if (isFinite(Bcap) && W > 0) { scaleW = (Bcap + L) / W; capped = true; out.steps.push(`底注未填 → 视为庄家已以小博大，赢家按理论比例分配 ${fx(Bcap)}${L ? ` + 输家 ${fx(L)}` : ''}`); }
      else out.warns.push('没有底注，也无法判断庄家是否以小博大：请填写房间底注');
    } else if (W - L > Bcap) {
      scaleW = (L + Bcap) / W; capped = true;
      out.steps.push(`庄家不够赔（应赔净额 ${fx(W - L)} > ${fx(Bcap)}）→ 按各闲家理论盈利比例分配 ${fx(L + Bcap)}：每家实得 = 理论赢 ÷ ${fx(W)} × ${fx(L + Bcap)}`);
    } else if (L - W > Bcap) {
      scaleL = (W + Bcap) / L; capped = true;
      out.steps.push(`庄家赢额超过带入（${fx(L - W)} > ${fx(Bcap)}）→ 输家按比例只输 ${fx(W + Bcap)}`);
    } else out.steps.push('庄家足够赔付，不触发以小博大');

    // 实际
    const rate = cfg.rake ?? 0.05;
    let net = 0;
    out.steps.push(`<b>④ 实际输赢与抽水</b>　抽水 = 赢额 × ${rate * 100}%；派彩 = 赢额 × 2 − 抽水（含返还）；盈亏 = 赢额 − 抽水。所有金额按精确值计算后截断到两位小数`);
    rows.forEach((r, i) => {
      if (i === bi) return;
      const amt = r._theo > 0 ? r._theo * scaleW : r._theo * scaleL;
      r._amt = amt; net -= amt;
    });
    bk._amt = net;
    rows.forEach((r, i) => {
      const amt = r._amt;
      const rk = amt > 0 ? amt * rate : 0;
      r._res = { stake: Math.abs(amt), payout: amt > 0 ? amt * 2 - rk : 0, rake: rk, pnl: amt > 0 ? amt - rk : amt };
      if (amt > 0) out.steps.push(`${i === bi ? '庄' : '闲'} ${esc(r.id || '')}：赢额 ${fx(amt)} → 抽水 ${fx(rk)} → 盈亏 ${fmt(amt - rk)}，派彩 ${fmt(amt * 2 - rk)}`);
      else if (amt === 0) out.steps.push(`${i === bi ? '庄' : '闲'} ${esc(r.id || '')}：和局 → 输赢 0`);
      else out.steps.push(`${i === bi ? '庄' : '闲'} ${esc(r.id || '')}：输 ${fmt(-amt)} → 盈亏 ${fmt(amt)}，派彩 0`);
    });

    out.cols = [
      { key: 'who', label: '玩家' }, { key: 'type', label: '牌型', cmp: 's_type' },
      { key: 'res', label: '胜负' }, { key: 'stake', label: '投注', cmp: 's_stake', money: 1 },
      { key: 'payout', label: '派彩', cmp: 's_payout', money: 1 }, { key: 'rake', label: '抽水', cmp: 's_rake', money: 1 },
      { key: 'pnl', label: '盈亏', cmp: 's_pnl', money: 1 }, { key: 'cap', label: '以小博大' },
    ];
    out.rows = rows.map((r, i) => ({
      src: r,
      cells: {
        who: `${i === bi ? '庄' : '闲'} ${esc(r.id || '')}`,
        type: r._e.name + (cfg.showMult ? `·${r._e.mult}倍` : ''), typeName: r._e.name,
        res: r._amt > 0 ? '赢' : r._amt < 0 ? '输' : '和',
        stake: r._res.stake, payout: r._res.payout, rake: r._res.rake, pnl: r._res.pnl,
        cap: (i === bi && capped) || r._capped ? '√' : '--',
      },
    }));
    return out;
  }

  function cardsEval(fn, opt) {
    return str => {
      const p = B.parseCards(str, opt);
      if (p.error) return { error: p.error };
      if (p.cards.length !== opt.n) return { error: `应为 ${opt.n} 张牌` };
      const e = fn(p.cards);
      e.cards = p.cards; e.disp = p.cards.map(B.cardTxt).join(' ');
      return e;
    };
  }

  function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  const seatsCols = (extra = []) => [
    { key: 'id', label: '玩家ID', type: 'text', w: 90 },
    { key: 'hand', label: '牌', type: 'cards' },
    { key: 'role', label: '身份', type: 'select', options: ['闲', '庄'], w: 58 },
    ...extra,
    { key: 'bal', label: '带入', type: 'num', hint: '游戏前余额，选填' },
    ...SLIP_ROW,
  ];

  /* =========================================================
     通用：押注点结算（百人 / 转盘类）
     items: [{label, bet, profit(含本金以外的盈利, 输为负), rake, note}]
     ========================================================= */
  function betSettle(items, out, opt = {}) {
    let stake = 0, payout = 0, rake = 0, pnl = 0;
    out.cols = [
      { key: 'pt', label: '下注点' }, { key: 'bet', label: '下注', money: 1 }, { key: 'res', label: '结果' },
      { key: 'odds', label: '赔率' }, { key: 'win', label: '输赢', money: 1 }, { key: 'rake', label: '抽水', money: 1 },
    ];
    out.rows = items.map(it => {
      stake += it.bet;
      const rk = it.profit > 0 ? it.profit * (it.rate ?? opt.rate ?? 0) : 0;
      rake += rk;
      const p = it.profit - rk;
      pnl += p;
      payout += Math.max(0, it.bet + p) * (it.loseAll ? 0 : 1);
      return { cells: { pt: it.label, bet: it.bet, res: it.res, odds: it.odds, win: it.profit, rake: rk } };
    });
    if (opt.payoutFromPnl) payout = stake + pnl;
    out.totals = { stake, payout, rake, pnl };
    return out;
  }

  /* =========================================================
     各游戏
     ========================================================= */
  const G = [];

  /* ---------- 抢庄牛牛（注单样本） ---------- */
  const niuEval = cardsEval(B.niuClassic, { n: 5 });
  G.push({
    id: 'qznn', name: '抢庄牛牛', group: '对战',
    rules: [
      { t: '玩法', p: ['一副牌去掉大小王共 52 张。', '定庄：开局玩家抢庄，抢庄倍数最高者坐庄；倍数相同时携带游戏币越多坐庄机率越大。超时不抢视为不抢；所有人都不抢，随机一名玩家坐庄。', '闲家：定庄后闲家选择下注倍数，携带越多可下倍数越大；超时不下注，系统自动下最小倍数。', '发牌：每人 5 张，拿到后拼牌；拼完后亮牌，闲家只与庄家比牌，闲家之间不比。'] },
      { t: '牌型', p: ['牌面：10、J、Q、K 算 10 点，其余按牌面。', '没牛：任意 3 张和都不是 10 的倍数。', '牛几：有 3 张和为 10 的倍数，另 2 张和的个位即牛几；个位为 0 为牛牛。', '四花牛：4 张 J/Q/K + 1 张 10；五花牛：5 张 J/Q/K；四炸：4 张同点；五小牛：5 张都小于 5 且合计 ≤ 10。'] },
      { t: '牌型大小', p: ['五小牛 > 四炸 > 五花牛 > 四花牛 > 牛牛 > 牛九 > … > 牛一 > 没牛。', '同牌型比最大单张：K > Q > J > 10 > … > A；最大单张点数相同比花色：黑桃 > 红桃 > 梅花 > 方块。四炸比炸弹点数。'] },
      { t: '牌型倍数', table: tbl(['牌型', '倍数'], [['没牛 ~ 牛六', '1'], ['牛七 ~ 牛九', '2'], ['牛牛', '3'], ['四花牛 / 五花牛 / 四炸 / 五小牛', '4']]), note: '官方帮助：没牛、牛一~牛六 1 倍；牛七~牛九 2 倍；牛牛 3 倍；四花牛、五花牛、四炸、五小牛 4 倍。已由注单样本验证（抢庄牛牛初级房：庄牛牛 3 倍 × 底注 4 × 抢庄 3 × 下注 1 = 36）。' },
      { t: '结算公式', p: ['A 房间底注、M 庄家牌型倍数、N 闲家牌型倍数、X 庄家抢庄倍数、Y 闲家下注倍数。', '庄胜所赢 = A × M × X × Y − 抽水；庄败所输 = A × N × X × Y。', '闲胜所赢 = A × N × X × Y − 抽水；闲败所输 = A × M × X × Y。', '抽水：赢家所赢金额 5%。', '防以小博大：本局带入多少，最多输赢多少（带入 80、理论应得 200，最多也只赢 80）。庄家不够赔时，按各闲家理论盈利比例分配。'] },
      { t: '注单栏位', p: ['投注 = 实际输赢额（未扣抽水）；有效下注 = 投注。', '赢家：抽水 = 投注 × 5%，盈亏 = 投注 − 抽水，派彩 = 投注 × 2 − 抽水。', '输家：派彩 0，盈亏 = −投注。', '所有金额按精确值计算后「截断」到两位小数（不四舍五入）。'] },
    ],
    inputs: [
      { type: 'num', key: 'base', label: '房间底注', hint: '庄家输光（以小博大√）时可不填' },
      { type: 'select', key: 'mult', label: '倍数方案', options: [['qz', B.NIU_MULT.qz.label], ['classic', B.NIU_MULT.classic.label], ['linear', B.NIU_MULT.linear.label]] },
      { type: 'seats', key: 'seats', rows: 5, cols: seatsCols([{ key: 'grab', label: '抢庄倍数', type: 'num', w: 60 }, { key: 'bet', label: '下注倍数', type: 'num', w: 60 }]), cardN: 5 },
    ],
    sample: {
      base: '', mult: 'qz',
      seats: [
        { id: '5581952', hand: '♥8 ♣K ♥K ♣5 ♥J', role: '闲', grab: 2, bet: 15, s_type: '牛三', s_stake: 87.42, s_payout: 170.48, s_rake: 4.37, s_pnl: 83.05 },
        { id: '9393953', hand: '♦10 ♠A ♦Q ♣7 ♥10', role: '闲', grab: 2, bet: 15, s_type: '牛八', s_stake: 174.85, s_payout: 340.97, s_rake: 8.74, s_pnl: 166.11 },
        { id: '2347008', hand: '♣A ♦2 ♥7 ♥A ♠7', role: '闲', grab: 3, bet: 11, s_type: '牛八', s_stake: 128.22, s_payout: 250.04, s_rake: 6.41, s_pnl: 121.81 },
        { id: '7529105', hand: '♠5 ♠Q ♣10 ♥2 ♠3', role: '闲', grab: 1, bet: 15, s_type: '牛牛', s_stake: 262.28, s_payout: 511.45, s_rake: 13.11, s_pnl: 249.17 },
        { id: '10221385', hand: '♦A ♠K ♠2 ♠9 ♥9', role: '庄', grab: 3, bet: 0, bal: 652.8, s_type: '牛一', s_stake: 652.8, s_payout: 0, s_rake: 0, s_pnl: -652.8 },
      ],
    },
    compute(v) {
      const mf = (B.NIU_MULT[v.mult] || B.NIU_MULT.qz).f;
      return duel(v, {
        oneDeck: true, useGrab: true, showMult: true,
        evaluate: s => { const e = niuEval(s); if (!e.error) e.mult = mf(e.lvl); return e; },
        compare: (a, b) => cmpKey(a.key, b.key),
        win: (A, p, b, Y, X) => A * p.mult * Y * X, lose: (A, p, b, Y, X) => A * b.mult * Y * X,
        winTxt: (p, b, Y, X, A) => `${A} × ${p.mult}(闲牌型) × ${Y} × ${X}`,
        loseTxt: (p, b, Y, X, A) => `−${A} × ${b.mult}(庄牌型) × ${Y} × ${X}`,
        formulaTxt: X => `闲赢 = 底注 × 闲牌型倍数 × 下注倍数 × 庄抢庄倍数(${X})；闲输 = 底注 × 庄牌型倍数 × 下注倍数 × ${X}`,
      });
    },
  });

  const qz = G[G.length - 1];
  [['kszqznn', '看三张抢庄牛牛', '开牌后先发 3 张，玩家抢庄、下注完成后再发剩余 2 张'], ['ksizqznn', '看四张抢庄牛牛', '开牌后先发 4 张，玩家抢庄、下注完成后再发剩余 1 张']].forEach(([id, name, deal]) => {
    G.push({
      id, name, group: '对战',
      rules: [
        { t: '玩法', p: [deal + '。', '抢庄倍数最高者坐庄（同倍数时携带游戏币越多机率越大）；定庄后闲家选择下注倍数；摊牌后系统自动拼牌。', '闲家只与庄家比牌，闲家之间不比。'] },
        ...qz.rules.slice(1, 4),
        { t: '结算公式', p: ['A 房间底注、M 庄家牌型倍数、N 闲家牌型倍数、X 庄家抢庄倍数、Y 闲家下注倍数。', '庄胜所赢 = A × M × X × Y − 抽水；庄败所输 = A × N × X × Y。', '闲胜所赢 = A × N × X × Y − 抽水；闲败所输 = A × M × X × Y。', '防以小博大：本局带入多少，最多输赢多少（带入 80、理论应得 200，最多也只赢 80）。', '抽水：赢家所赢金额 5%。', '庄家不够输：按各闲家理论盈利比例分配。例：庄有 100，A、B、C 理论应赢 200 / 200 / 400 → 实得 25 / 25 / 50。'] },
        qz.rules[5],
      ],
      inputs: qz.inputs,
      compute: qz.compute,
    });
  });

  /* ---------- 癞子牛牛 ---------- */
  const lzEval = cardsEval(B.niuLaizi, { n: 5, jokers: true });
  G.push({
    id: 'lznn', name: '癞子牛牛', group: '对战',
    rules: [
      { t: '玩法', p: ['每位玩家 5 张牌；抢庄可选不抢 / 1 / 2 / 3 倍，最高者坐庄（同倍数时带入越多机率越大，全不抢则随机坐庄）。', '闲家选择下注倍数，带入越多可选倍数越大。大、小王为癞子，可当任意牌。', '闲家只与庄家比牌。'] },
      { t: '牌型', p: ['没牛 / 牛一~牛九 / 牛牛：同一般牛牛。', '顺子牛：5 张连续（顺序 A 2 3 … 10 J Q K）。四花牛：4 张 J/Q/K + 1 张 10。同花牛：5 张同花色。五花牛：5 张 J/Q/K。', '葫芦牛：AAA + BB。五小牛：5 张都小于 5 且合计 ≤ 10。炸弹：4 张同点。同花顺：同花色顺子。氢弹牛：5 张相同（例 AAA + 癞子 + 癞子）。'] },
      { t: '牌型倍数', table: tbl(['牌型', '倍数'], [['氢弹牛 / 同花顺', '15'], ['炸弹', '14'], ['五小牛 / 葫芦牛', '13'], ['五花牛 / 同花牛', '12'], ['四花牛 / 顺子牛', '11'], ['牛牛', '10'], ['牛九 ~ 牛一', '9 ~ 1'], ['没牛', '1']]) },
      { t: '牌型大小', p: ['氢弹牛 > 同花顺 > 炸弹 > 五小牛 > 葫芦牛 > 五花牛 > 同花牛 > 四花牛 > 顺子牛 > 牛牛 > 牛九 > … > 没牛。', '花色：黑桃 > 红桃 > 梅花 > 方块。', '同花牛 / 同花顺：依序比点，点数都相同比最大单张花色。炸弹比炸弹点数；葫芦牛比三条点数。', '顺子牛以上同牌型：先比最大牌点数（K > … > A），相同再比最大牌花色（大小王不参与比牌）。', '没牛 ~ 牛牛同牌型：大王 > 小王 > K > Q > … > A。', '王癞：优先组合成最大牌型；出现相同特殊牌型时王牌不参与比牌。'] },
      { t: '结算公式', p: ['庄胜所赢 = A × M × Y × X − 抽水；庄败所输 = A × N × Y × X。', '闲胜所赢 = A × N × Y × X − 抽水；闲败所输 = A × M × Y × X。', '（A 房间底注、M 庄牌型倍数、N 闲牌型倍数、X 庄抢庄倍数、Y 闲下注倍数）', '防以小博大：带入多少最多输赢多少。抽水：赢家所赢 5%。', '庄家不够输：按各闲家理论盈利比例分配。例：庄有 100，A、B、C 理论应赢 200 / 200 / 400 → 实得 25 / 25 / 50。'] },
    ],
    inputs: [
      { type: 'num', key: 'base', label: '房间底注', hint: '庄家输光时可不填' },
      { type: 'seats', key: 'seats', rows: 5, cols: seatsCols([{ key: 'grab', label: '抢庄倍数', type: 'num', w: 60 }, { key: 'bet', label: '下注倍数', type: 'num', w: 60 }]), cardN: 5, jokers: true },
    ],
    compute(v) {
      return duel(v, {
        oneDeck: true, useGrab: true, showMult: true, evaluate: lzEval,
        compare: (a, b) => cmpKey(a.key, b.key),
        win: (A, p, b, Y, X) => A * p.mult * Y * X, lose: (A, p, b, Y, X) => A * b.mult * Y * X,
        winTxt: (p, b, Y, X, A) => `${A} × ${p.mult} × ${Y} × ${X}`, loseTxt: (p, b, Y, X, A) => `−${A} × ${b.mult} × ${Y} × ${X}`,
        formulaTxt: X => `闲赢 = A × N × Y × X；闲输 = A × M × Y × X（X = ${X}）`,
      });
    },
  });

  /* ---------- 三公 ---------- */
  const sgEval = cardsEval(B.sangong, { n: 3 });
  G.push({
    id: 'sg', name: '三公', group: '对战',
    rules: [
      { t: '玩法', p: ['每人 3 张牌；抢庄定庄（多人抢庄时带入越多机率越大，全不抢则随机）。闲家选择下注倍数，与庄比牌，闲家之间不比。'] },
      { t: '牌型', p: ['J、Q、K 为公仔牌，算 0 点；10 也算 0 点。', '爆玖：三张 3。炸弹：三张同点（如 QQQ、222）。三公：三张不全相同的公仔牌（如 KKQ、KQJ）。', '点数牌：三张点数相加取个位（KQ9 = 9 点，553 = 3 点，235 = 0 点）。'] },
      { t: '牌型大小', p: ['爆玖 > 炸弹 > 三公 > 9 点 > 8 点 > … > 0 点。点数大小 K > Q > J > 10 > 9 > … > 2 > A；花色 黑桃 > 红桃 > 梅花 > 方块。', '炸弹：KKK > QQQ > JJJ > 101010 > 999 > … > 444 > 222 > AAA。', '都是三公：先比最大公仔牌（KQJ > QQJ），再比最大公仔牌花色。', '点数相同：先比公仔牌数量（JQ9 > J109），再比最大单牌（KQ9 > JQ9），再比最大牌花色。'] },
      { t: '牌型倍数', table: tbl(['牌型', '倍数'], [['爆玖', '5'], ['炸弹', '4'], ['三公', '3'], ['九点 / 八点 / 七点', '2'], ['零点 ~ 六点', '1']]) },
      { t: '结算公式', p: ['庄胜所赢 = A × M × Y − 抽水；庄败所输 = A × N × Y。', '闲胜所赢 = A × N × Y − 抽水；闲败所输 = A × M × Y。（A 底注、M 庄牌型倍数、N 闲牌型倍数、Y 闲下注倍数）', '防以小博大：带入多少最多输赢多少；庄家不够输按各闲家理论盈利比例分配。抽水：赢家所赢 5%。'] },
    ],
    inputs: [
      { type: 'num', key: 'base', label: '房间底注', hint: '庄家输光时可不填' },
      { type: 'seats', key: 'seats', rows: 5, cols: seatsCols([{ key: 'bet', label: '下注倍数', type: 'num', w: 60 }]), cardN: 3 },
    ],
    compute(v) {
      return duel(v, {
        oneDeck: true, useGrab: false, showMult: true, evaluate: sgEval,
        compare: (a, b) => cmpKey(a.key, b.key),
        win: (A, p, b, Y) => A * p.mult * Y, lose: (A, p, b, Y) => A * b.mult * Y,
        winTxt: (p, b, Y, X, A) => `${A} × ${p.mult} × ${Y}`, loseTxt: (p, b, Y, X, A) => `−${A} × ${b.mult} × ${Y}`,
        formulaTxt: () => '闲赢 = A × N × Y；闲输 = A × M × Y（三公无抢庄倍数）',
      });
    },
  });

  /* ---------- 对战二八杠 ---------- */
  const ebEval = s => {
    const p = B.parseTiles(s, 2);
    if (p.error) return { error: p.error };
    if (p.tiles.length !== 2) return { error: '应为 2 张牌' };
    const e = B.erba(p.tiles); e.disp = p.tiles.map(B.tileTxt).join(' '); e.tiles = p.tiles; return e;
  };
  G.push({
    id: 'ebg', name: '对战二八杠', group: '对战',
    rules: [
      { t: '用牌', p: ['筒子 1~9 各 4 张（36 张）+ 白板 4 张，共 40 张；发完一轮共五轮。', '四人对战：1 庄 3 闲；掷 2 颗骰子决定发牌顺序（1 为庄、2 为庄的下家，逆时针）。'] },
      { t: '抢庄 / 下注', p: ['抢庄倍数最高 200 倍：表示庄家本局能承受的最大赔付金额是底注的多少倍。', '下注倍数：闲家本局实际下注金额是底注的多少倍。'] },
      { t: '牌型大小', p: ['天王（白白）> 九宝 > 八宝 > … > 一宝 > 二八杠 > 九点半 > 九点 > 八点半 > 八点 > … > 一点半 > 一点 > 鳖十。', '点数 = 两张相加取个位；白板算半点（如 9 + 白 = 九点半）；合计 10 为鳖十（最小）。', '同点数比较单张大的那张：九点 8+1 > 7+2 > 6+3 > 5+4；鳖十 9+1 > 7+3 > 6+4。', '牌型完全一样时，庄赢。'] },
      { t: '赔率', p: ['赔率 1 : 1。玩家赢钱由庄家赔付，庄家赢钱收取玩家下注金额。', '庄家、玩家赢钱都抽水 5%。'] },
    ],
    inputs: [
      { type: 'num', key: 'base', label: '房间底注' },
      { type: 'seats', key: 'seats', rows: 4, tiles: true, cols: [
        { key: 'id', label: '玩家ID', type: 'text', w: 90 },
        { key: 'hand', label: '牌（如 2 8 / 9 白）', type: 'tiles' },
        { key: 'role', label: '身份', type: 'select', options: ['闲', '庄'], w: 58 },
        { key: 'grab', label: '抢庄倍数', type: 'num', w: 60 }, { key: 'bet', label: '下注倍数', type: 'num', w: 60 },
        { key: 'bal', label: '带入', type: 'num' }, ...SLIP_ROW] },
    ],
    compute(v) {
      const o = duel(v, {
        oneDeck: false, useGrab: true, grabCap: true, showMult: false, evaluate: ebEval,
        compare: (a, b) => { const c = cmpKey(a.key, b.key); return c === 0 ? -1 : c; },
        win: (A, p, b, Y) => A * Y, lose: (A, p, b, Y) => A * Y,
        winTxt: (p, b, Y, X, A) => `${A} × ${Y}（1:1）`, loseTxt: (p, b, Y, X, A) => `−${A} × ${Y}`,
        formulaTxt: X => `下注额 = 底注 × 下注倍数，1:1 赔付；庄家最多赔 底注 × 抢庄倍数(${X})`,
      });
      o.warns.push('⚠ 待注单验证：庄家赔付上限按「底注 × 抢庄倍数」与带入取小，不够赔时按比例分配。');
      return o;
    },
  });

  /* ---------- 二人麻将 ---------- */
  const MJ = [
    [88, [['大四喜', '三风刻,碰碰胡,幺九刻'], ['大三元', '箭刻,双箭刻'], ['九连宝灯', '清一色,不求人,门前清,幺九刻'], ['四杠', '三杠,双暗杠,双明杠,明杠,暗杠,单钓将'], ['连七对', '清一色,不求人,单钓将,门前清,七对,一般高,平胡'], ['八仙过海', '季花,花牌,梅兰竹菊']]],
    [64, [['小四喜', '三风刻,幺九刻'], ['小三元', '箭刻,双箭刻'], ['字一色', '碰碰胡,混幺九,全带幺,幺九刻'], ['一色双龙会', '平胡,七对,清一色,老少副,一般高'], ['四暗刻', '不求人,门前清,碰碰胡,三暗刻,双暗刻']]],
    [48, [['一色四同顺', '一色三节高,四归一,一色三同顺,七对,一般高'], ['一色四节高', '一色三同顺,一色三节高,碰碰胡,一般高'], ['天胡', '天听,听牌,自摸,不求人,门前清']]],
    [32, [['一色四步高', '一色三步高'], ['三杠', '双明杠,双暗杠,明杠,暗杠'], ['混幺九', '碰碰胡,幺九刻,全带幺,混一色'], ['地胡', '自摸,不求人,门前清']]],
    [24, [['一色三同顺', '一色三节高,一般高'], ['一色三节高', '一色三同顺,一般高'], ['七对', '不求人,单钓将,门前清'], ['清一色', ''], ['人胡', '门前清']]],
    [16, [['青龙', '连六,老少副'], ['一色三步高', ''], ['天听', '听牌'], ['三暗刻', '双暗刻']]],
    [12, [['大于五', ''], ['小于五', ''], ['三风刻', '']]],
    [8, [['妙手回春', '自摸'], ['海底捞月', ''], ['杠上开花', '自摸'], ['抢杠胡', '胡绝张']]],
    [6, [['碰碰胡', ''], ['混一色', ''], ['全求人', '单钓将'], ['双暗杠', '双暗刻,暗杠'], ['双箭刻', '箭刻']]],
    [4, [['全带幺', ''], ['不求人', '门前清,自摸'], ['双明杠', '明杠'], ['胡绝张', '']]],
    [2, [['箭刻', ''], ['门前清', ''], ['平胡', ''], ['四归一', ''], ['双暗刻', ''], ['暗杠', ''], ['断幺', ''], ['听牌', '']]],
    [1, [['一般高', ''], ['连六', ''], ['老少副', ''], ['幺九刻', ''], ['明杠', ''], ['边张', ''], ['坎张', ''], ['单钓将', ''], ['自摸', ''], ['二五八将', ''], ['季花', ''], ['幺九头', ''], ['梅兰竹菊', '']]],
  ];
  global.BC_MJ_NAMES = [...MJ.flatMap(([, l]) => l.map(x => x[0])), '花牌']; // 给截图辨识用
  global.BC_MJ_FAN = Object.fromEntries(MJ.flatMap(([f, l]) => l.map(x => [x[0], f])));
  const MJ_DESC = {
    '大四喜': '4 副风刻（杠）+ 将', '大三元': '中、发、白 3 副刻子或杠', '九连宝灯': '同花色 1112345678999 + 任一张', '四杠': '4 副杠，明暗均可', '连七对': '同花色序数相连的 7 个对子', '八仙过海': '手里有全部 8 张花牌',
    '小四喜': '3 副风刻（杠）+ 风牌将', '小三元': '2 副箭刻 + 箭牌将', '字一色': '全由字牌刻子（杠）、将组成', '一色双龙会': '同花色两个老少副，5 为将', '四暗刻': '4 个暗刻（暗杠）',
    '一色四同顺': '同花色序数相同的 4 副顺子', '一色四节高': '同花色依次递增一位的 4 副刻子', '天胡': '庄家发完牌就胡（补花后也算；有暗杠不算）',
    '一色四步高': '同花色 4 副依次递增一位或两位的顺子', '三杠': '3 副杠，明暗均可', '混幺九': '字牌、一九刻子及将组成', '地胡': '闲家摸到第一张牌就胡',
    '一色三同顺': '同花色序数相同的 3 副顺子', '一色三节高': '同花色依次递增一位的 3 副刻子', '七对': '7 个对子', '清一色': '一种花色序数牌', '人胡': '庄家打出第一张牌闲家就胡',
    '青龙': '同花色 123、456、789', '一色三步高': '同花色 3 副依次递增一位或两位的顺子', '天听': '发完牌即报听（胡牌后才算番）', '三暗刻': '3 个暗刻',
    '大于五': '全由 6~9 的顺子、刻子、将组成', '小于五': '全由 1~4 的顺子、刻子、将组成', '三风刻': '3 个风刻',
    '妙手回春': '自摸牌墙最后一张', '海底捞月': '胡打出的最后一张牌', '杠上开花': '开杠抓进的牌成胡（不含补花）', '抢杠胡': '胡别人续杠的牌',
    '碰碰胡': '4 副刻子（杠）+ 将', '混一色': '一种花色序数牌 + 字牌', '全求人': '全靠吃、碰、单钓别人出的牌胡', '双暗杠': '2 副暗杠', '双箭刻': '2 副箭刻（杠）',
    '全带幺': '每副牌、将都有幺九或字牌', '不求人': '无吃碰（含明杠），自摸胡', '双明杠': '2 个明杠', '胡绝张': '胡桌面已亮 3 张的第 4 张（抢杠胡不计）',
    '箭刻': '中、发、白任一刻子', '门前清': '无吃、碰、明杠，胡别人打出的牌', '平胡': '4 副顺子 + 序数牌将', '四归一': '4 张相同牌归于一家（不含杠）', '双暗刻': '2 个暗刻', '暗杠': '自抓 4 张相同并开杠', '断幺': '没有一、九及字牌', '听牌': '听牌后胡牌加 2 番',
    '一般高': '同花色 2 副相同顺子', '连六': '同花色序数相连 6 张', '老少副': '同花色 123、789', '幺九刻': '一、九或风牌刻子', '明杠': '碰后开杠或明杠', '边张': '单胡 123 的 3、789 的 7', '坎张': '胡两张牌中间那张', '单钓将': '钓单张作将', '自摸': '自己抓牌成胡', '二五八将': '将是 2、5、8', '季花': '与门风同序号的花牌', '幺九头': '将是一或九', '梅兰竹菊': '手里有梅兰竹菊 4 张花牌',
  };
  G.push({
    id: 'mj2', name: '二人麻将', group: '对战',
    rules: [
      ...MJ.map(([f, list]) => ({ t: `${f} 番`, table: tbl(['番型', '说明', '不计番'], list.map(([n, x]) => [n, MJ_DESC[n] || '', x ? x.replace(/,/g, '、') : '—'])) })),
      { t: '花牌', p: ['春夏秋冬、梅兰竹菊，每花计 1 分；不计在起胡分内，胡牌后才能计分。'] },
      { t: '结算', p: ['结算游戏币 = 房间底注 × 番数 − 抽水。', '抽水：赢家所赢金额 5%。', '防以小博大：本局带入多少，最多输赢多少。'] },
    ],
    inputs: [
      { type: 'num', key: 'base', label: '房间底注' },
      { type: 'num', key: 'flowers', label: '花牌数', hint: '每张 1 分' },
      { type: 'num', key: 'winBal', label: '赢家带入', hint: '选填' },
      { type: 'num', key: 'loseBal', label: '输家带入', hint: '选填' },
      { type: 'mj', key: 'fans' },
      { type: 'slip', fields: [{ key: 'fan', label: '番数' }, { key: 'stake', label: '投注（赢额）' }, { key: 'payout', label: '赢家派彩' }, { key: 'rake', label: '抽水' }, { key: 'pnl', label: '赢家盈亏' }] },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const picked = new Set(v.fans || []);
      const cnt = n => Math.max(1, parseInt((v.fanN || {})[n], 10) || 1); // 同一番型可计多次（如季花 2 张）
      const excl = new Map();
      MJ.forEach(([f, list]) => list.forEach(([n, x]) => { if (picked.has(n) && x) x.split(',').forEach(e => { if (!excl.has(e)) excl.set(e, n); }); }));
      let total = 0;
      out.steps.push('<b>① 番型</b>');
      MJ.forEach(([f, list]) => list.forEach(([n]) => {
        if (!picked.has(n)) return;
        if (excl.has(n)) out.steps.push(`<s>${n} ${f} 番</s>　<span class="warn-t">不计番（被「${excl.get(n)}」包含）</span>`);
        else { const c = cnt(n); total += f * c; out.steps.push(c > 1 ? `${n}：${f} 番 × ${c} = ${f * c} 番` : `${n}：${f} 番`); }
      }));
      const fl = num(v.flowers) || 0;
      if (fl && !excl.has('花牌')) { total += fl; out.steps.push(`花牌 ${fl} 张：${fl} 番`); }
      if (!picked.size && !fl) { out.warns.push('请勾选胡牌番型'); return out; }
      const A = num(v.base);
      out.steps.push(`<b>② 合计 ${total} 番</b>`);
      if (isNaN(A)) { out.warns.push('请填写房间底注'); out.totals = { fan: total }; return out; }
      let win = A * total;
      out.steps.push(`理论赢额 = 底注 ${A} × ${total} 番 = ${fx(win)}`);
      const caps = [num(v.winBal), num(v.loseBal)].filter(x => x > 0);
      if (caps.length && win > Math.min(...caps)) { win = Math.min(...caps); out.steps.push(`以小博大：带入上限 ${fx(win)}，赢额封顶为 ${fx(win)}`); }
      const rk = win * 0.05;
      out.steps.push(`抽水 = ${fx(win)} × 5% = ${fx(rk)}；赢家派彩 = ${fx(win)} × 2 − ${fx(rk)} = ${fx(win * 2 - rk)}（含返还投注）；赢家盈亏 = ${fmt(win - rk)}；输家盈亏 = ${fmt(-win)}`);
      out.totals = { fan: total, stake: win, payout: win * 2 - rk, rake: rk, pnl: win - rk };
      out.cols = [{ key: 'k', label: '项目' }, { key: 'v', label: '数值' }];
      out.rows = [
        { cells: { k: '番数', v: total } }, { cells: { k: '赢额 / 投注（底注×番数）', v: fmt(win) } },
        { cells: { k: '抽水 5%', v: fmt(rk) } }, { cells: { k: '赢家派彩（含返还）', v: fmt(win * 2 - rk) } }, { cells: { k: '赢家盈亏', v: fmt(win - rk) } }, { cells: { k: '输家盈亏', v: fmt(-win) } },
      ];
      return out;
    },
  });

  /* ---------- 喜钱炸金花 ---------- */
  const zjhEval = cardsEval(c => B.zjh(c), { n: 3 });
  G.push({
    id: 'xqzjh', name: '喜钱炸金花', group: '对战',
    rules: [
      { t: '牌型', p: ['豹子 > 同花顺 > 金花 > 顺子 > 对子 > 高牌。特殊牌（花色不完全相同的 2、3、5）只赢 AAA 豹子。', '豹子 AAA 最大 222 最小；同花顺 AKQ 最大 A23 最小；金花 AKJ 最大 235 最小；顺子 AKQ > KQJ > … > 432 > 32A；对子 AAK 最大 223 最小；高牌 AKJ 最大 235 最小。', '先比牌型，同牌型按顺序比点，点数相同按顺序比花色。点数 A > K > … > 2；花色 黑桃 > 红桃 > 梅花 > 方块。', '对子：先比对子点数，再比单张点数，单张也相同再比对子内最大花色。'] },
      { t: '玩法', p: ['2~5 人一桌，发牌前每人自动投入与底注相同的筹码作为锅底。每人 3 张，默认牌面朝下。', '随机一家先操作，从其下家开始逆时针轮流；第二轮开始才可比牌，比牌需投注与跟注相同金额。', '看牌后加注、比牌、跟注的筹码是未看牌的 2 倍。每局最多 20 轮，到上限时依序与下家强制比牌（无需下注）。', '携带金额低于所需投注金额时跟注会触发孤注一掷：投注身上所有筹码，并从下家逆时针依序比牌。', '比牌输或弃牌即淘汰，每局只有一位获胜玩家。'] },
      { t: '赔率 / 喜钱', p: ['系统抽取赢家胜利筹码 5%。', '牌型为豹子的玩家，本局不论输赢、弃牌、未看牌直接弃牌，都获系统赠送的喜钱 = 房间底注 × 3，喜钱不抽水。', '非孤注一掷获胜：赢得桌面所有筹码。', '孤注一掷获胜：返还其他玩家多余投注筹码并赢得桌面剩余筹码。其他玩家多余投注 = 其他玩家本轮投注 × (本身应投注 − 本身实际投注) ÷ 本身应投注。', '例：A 应投 10 仅投 5 并获胜；B 本轮投 20 → 返还 B 20 × (10 − 5) ÷ 10 = 10；C 本轮未投 → 返还 0。'] },
    ],
    inputs: [
      { type: 'num', key: 'base', label: '房间底注' },
      { type: 'seats', key: 'seats', rows: 5, cols: [
        { key: 'id', label: '玩家ID', type: 'text', w: 90 }, { key: 'hand', label: '牌', type: 'cards' },
        { key: 'st', label: '状态', type: 'select', options: ['比牌', '弃牌'], w: 64 },
        { key: 'put', label: '总投注(含锅底)', type: 'num' }, { key: 'refund', label: '孤注返还', type: 'num', hint: '选填' },
        ...SLIP_ROW], cardN: 3 },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const A = num(v.base);
      const rows = (v.seats || []).filter(r => r.hand && String(r.hand).trim());
      if (rows.length < 2) { out.warns.push('至少输入 2 位玩家'); return out; }
      const all = [];
      for (const r of rows) { r._e = zjhEval(r.hand); if (r._e.error) { out.warns.push(`${r.id || '玩家'}：${r._e.error}`); return out; } all.push(...r._e.cards); }
      const d = B.dupCheck(all); if (d.length) out.warns.push(`出现重复的牌：${d.join('、')}`);
      out.steps.push('<b>① 牌型</b>');
      rows.forEach(r => out.steps.push(`${esc(r.id || '')}：${r._e.disp} → <b>${r._e.name}</b>${r._e.is235 ? '（特殊牌 235）' : ''}${r.st === '弃牌' ? '　<span class="dim">已弃牌</span>' : ''}`));
      const live = rows.filter(r => r.st !== '弃牌');
      if (!live.length) { out.warns.push('没有未弃牌的玩家'); return out; }
      let w = live[0];
      live.slice(1).forEach(r => { if (B.zjhCmp(r._e, w._e, true) > 0) w = r; });
      out.steps.push(`<b>② 胜者</b>：${esc(w.id || '')}（${w._e.name}）${live.length > 1 ? '——在未弃牌玩家中牌最大（特殊牌 235 只赢 AAA）' : '——其他玩家都已弃牌'}`);
      const refundSum = rows.reduce((a, r) => a + (num(r.refund) || 0), 0);
      const pot = rows.reduce((a, r) => a + (num(r.put) || 0), 0);
      const wPut = num(w.put) || 0;
      const gain = pot - refundSum - wPut;
      const rk = gain > 0 ? gain * 0.05 : 0;
      out.steps.push(`<b>③ 结算</b>　桌面筹码 ${fx(pot)}${refundSum ? ` − 孤注返还 ${fx(refundSum)}` : ''} − 胜者自己投注 ${fx(wPut)} = 赢得 ${fx(gain)}；抽水 5% = ${fx(rk)}`);
      const xq = isNaN(A) ? 0 : A * 3;
      rows.forEach(r => {
        const put = num(r.put) || 0, ref = num(r.refund) || 0;
        const bao = r._e.lvl === 5;
        let pnl = r === w ? gain - rk : -(put - ref);
        if (bao) { pnl += xq; out.steps.push(`${esc(r.id || '')} 持豹子 → 喜钱 底注 × 3 = ${fx(xq)}（不抽水）`); }
        r._res = { stake: put, payout: r === w ? put + gain - rk : ref, rake: r === w ? rk : 0, pnl };
      });
      if (isNaN(A) && rows.some(r => r._e.lvl === 5)) out.warns.push('有豹子：请填写房间底注以计算喜钱');
      out.cols = [{ key: 'who', label: '玩家' }, { key: 'type', label: '牌型', cmp: 's_type' }, { key: 'res', label: '胜负' }, { key: 'stake', label: '投注', cmp: 's_stake', money: 1 }, { key: 'payout', label: '派彩', cmp: 's_payout', money: 1 }, { key: 'rake', label: '抽水', cmp: 's_rake', money: 1 }, { key: 'pnl', label: '盈亏', cmp: 's_pnl', money: 1 }];
      out.rows = rows.map(r => ({ src: r, cells: { who: esc(r.id || ''), type: r._e.name, typeName: r._e.name, res: r === w ? '赢' : r.st === '弃牌' ? '弃牌' : '输', ...r._res } }));
      out.warns.push('⚠ 待注单验证：派彩 = 投注 + 赢得 − 抽水（胜者）；喜钱计入盈亏。');
      return out;
    },
  });

  /* ---------- 二十一点 ---------- */
  G.push({
    id: 'bj', name: '二十一点', group: '对战',
    rules: [
      { t: '玩法', p: ['8 副牌（无大小王），系统为庄家。闲家按座位 1~5 发牌，每轮每家一张；庄家第一张明牌、第二张暗牌。', '可在无人座位多下注（一人玩多个座位）。超时不下注自动下最小注。'] },
      { t: '点数', p: ['2~10 按牌面，J/Q/K 为 10 点。A 可算 1 或 11，停牌时取不爆的最大值。'] },
      { t: '操作', p: ['双倍下注：只有两张时可加倍，再拿一张后强制停牌。', '分牌：两张点数相同时可加倍并一分为二，两手各再拿一张，可各自双倍。', '要牌：不超过 21 点且不超过 5 张可一直要牌。停牌：不再要牌。', '庄家要牌：庄家小于 17 点必须要牌，大于等于 17 点必须停牌。'] },
      { t: '买保险', p: ['庄家明牌为 A 时可买保险，费用为原下注一半。', '庄家是黑杰克：保险 1 : 2 赔付并结束本局；否则保险归庄家，游戏继续。'] },
      { t: '牌型与赔率', p: ['黑杰克 > 五小龙 > 普通 21 点 > 其他点数。', '黑杰克：仅两张，A + 10 点牌（分牌后的 21 点不算）；庄家不是黑杰克时赔 3 : 2。', '五小龙：5 张且没爆牌；庄家牌型小于你的五小龙时赔 3 : 2。', '其余赢 1 : 1。庄闲牌型且点数相同为平局，退还下注。双方都是五小龙则比点，大者赢。双方都爆牌，庄家赢。', '抽水：赢家所赢金额 5%。'] },
    ],
    inputs: [
      { type: 'cardsField', key: 'dealer', label: '庄家牌' },
      { type: 'seats', key: 'seats', rows: 2, cols: [
        { key: 'id', label: '手牌', type: 'text', w: 70, hint: '如 座位1 / 分牌A' },
        { key: 'hand', label: '闲家牌', type: 'cards' },
        { key: 'bet', label: '原下注', type: 'num' },
        { key: 'dbl', label: '双倍', type: 'select', options: ['否', '是'], w: 54 },
        { key: 'split', label: '分牌手', type: 'select', options: ['否', '是'], w: 60 },
        { key: 'ins', label: '买保险', type: 'select', options: ['否', '是'], w: 60 },
        ...SLIP_ROW.slice(1)] },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const dp = B.parseCards(v.dealer);
      if (dp.error || dp.cards.length < 2) { out.warns.push('庄家牌：' + (dp.error || '至少 2 张')); return out; }
      const dv = B.bjValue(dp.cards);
      const dBJ = dp.cards.length === 2 && dv.v === 21;
      const dFive = dp.cards.length === 5 && dv.v <= 21;
      const dBust = dv.v > 21;
      const dName = dBJ ? '黑杰克' : dFive ? '五小龙' : dBust ? `爆牌(${dv.v})` : `${dv.v} 点`;
      out.steps.push(`<b>庄家</b>：${dp.cards.map(B.cardTxt).join(' ')} → <b>${dName}</b>`);
      if (!dBJ && !dBust && dv.v < 17 && !dFive) out.warns.push(`庄家只有 ${dv.v} 点（< 17 必须要牌），请确认牌是否输入完整`);
      const rows = (v.seats || []).filter(r => r.hand && String(r.hand).trim());
      out.rows = [];
      let T = { stake: 0, payout: 0, rake: 0, pnl: 0 };
      for (const r of rows) {
        const p = B.parseCards(r.hand);
        if (p.error) { out.warns.push(`${r.id || '闲家'}：${p.error}`); return out; }
        const pv = B.bjValue(p.cards);
        const split = r.split === '是';
        const bj = !split && p.cards.length === 2 && pv.v === 21;
        const five = p.cards.length === 5 && pv.v <= 21;
        const bust = pv.v > 21;
        const name = bj ? '黑杰克' : five ? '五小龙' : bust ? `爆牌(${pv.v})` : `${pv.v} 点`;
        const bet0 = num(r.bet) || 0;
        const bet = r.dbl === '是' ? bet0 * 2 : bet0;
        let profit, why;
        const rank = (isBJ, isFive, val) => isBJ ? 3 : isFive ? 2 : val === 21 ? 1 : 0;
        if (bust) { profit = -bet; why = '闲家爆牌 → 输'; }
        else if (dBJ && !bj) { profit = -bet; why = '庄家黑杰克 → 输'; }
        else if (bj && !dBJ) { profit = bet * 1.5; why = '黑杰克，庄家非黑杰克 → 赔 3:2'; }
        else if (bj && dBJ) { profit = 0; why = '双方黑杰克 → 平局退还'; }
        else if (five && !dFive) { profit = bet * 1.5; why = '五小龙，庄家较小 → 赔 3:2'; }
        else if (five && dFive) { profit = pv.v > dv.v ? bet * 1.5 : pv.v < dv.v ? -bet : 0; why = '双方五小龙 → 比点'; }
        else if (dFive) { profit = -bet; why = '庄家五小龙 → 输'; }
        else if (dBust) { profit = bet; why = '庄家爆牌 → 赢 1:1'; }
        else {
          const a = rank(false, false, pv.v), b = rank(false, false, dv.v);
          profit = pv.v > dv.v ? bet : pv.v < dv.v ? -bet : 0;
          why = pv.v === dv.v ? '同点 → 平局退还' : pv.v > dv.v ? '点数大 → 赢 1:1' : '点数小 → 输';
          void a; void b;
        }
        let ins = 0, insTxt = '';
        if (r.ins === '是') {
          const cost = bet0 / 2;
          ins = dBJ ? cost * 2 : -cost;
          insTxt = `；保险 ${fx(cost)} → ${dBJ ? `庄家黑杰克，赔 1:2 = +${fx(cost * 2)}` : '庄家非黑杰克，保险输'}`;
        }
        const win = profit + ins;
        const rk = (profit > 0 ? profit * 0.05 : 0) + (ins > 0 ? ins * 0.05 : 0);
        const stake = bet + (r.ins === '是' ? bet0 / 2 : 0);
        const res = { stake, payout: Math.max(0, stake + win - rk), rake: rk, pnl: win - rk };
        Object.keys(T).forEach(k => T[k] += res[k]);
        out.steps.push(`${esc(r.id || '闲家')}：${p.cards.map(B.cardTxt).join(' ')} → <b>${name}</b>；下注 ${fx(bet)}${r.dbl === '是' ? '（双倍）' : ''}；${why}${insTxt}；抽水 ${fx(rk)}；盈亏 ${fmt(win - rk)}`);
        out.rows.push({ src: r, cells: { who: esc(r.id || ''), type: name, res: win > 0 ? '赢' : win < 0 ? '输' : '和', ...res } });
      }
      out.cols = [{ key: 'who', label: '手牌' }, { key: 'type', label: '牌型' }, { key: 'res', label: '胜负' }, { key: 'stake', label: '投注', cmp: 's_stake', money: 1 }, { key: 'payout', label: '派彩', cmp: 's_payout', money: 1 }, { key: 'rake', label: '抽水', cmp: 's_rake', money: 1 }, { key: 'pnl', label: '盈亏', cmp: 's_pnl', money: 1 }];
      out.warns.push('⚠ 待注单验证：派彩 = 投注 + 输赢 − 抽水；保险赢额同样抽水 5%。');
      return out;
    },
  });

  /* ---------- 百人牛牛 ---------- */
  const AREAS = ['天', '地', '玄', '黄'];
  G.push({
    id: 'brnn', name: '百人牛牛', group: '百人',
    rules: [
      { t: '玩法', p: ['一副牌去掉大小王共 52 张。共 4 个下注点：天、地、玄、黄，下注状态时可下注。', '闲家所有下注点只和庄家比，下注点之间不比。'] },
      { t: '牌型', p: ['10、J、Q、K 算 10 点，其余按牌面。', '没牛 / 有牛（牛几）/ 牛牛 / 四花（4 张 J/Q/K + 10）/ 五花（5 张 J/Q/K）/ 四炸（4 张同点）/ 五小牛（5 张都小于 5 且和 ≤ 10）。'] },
      { t: '牌型比较', p: ['五小牛 > 四炸 > 五花牛 > 四花牛 > 牛牛 > 牛九 > … > 牛一 > 没牛。', '四炸比炸弹点数；其余同牌型比最大牌点数（K > … > A），再比最大牌花色（黑桃 > 红桃 > 梅花 > 方块）。'] },
      { t: '赔率', table: tbl(['牌型', '倍数'], [['没牛 ~ 牛六', '1'], ['牛七 ~ 牛九', '2'], ['牛牛 ~ 五小牛', '3']]) },
      { t: '限红（单个下注点下注总额）', table: tbl(['房间', '天', '地', '玄', '黄'], [['体验房', '2-200', '2-200', '2-200', '2-200'], ['初级房', '10-1000', '10-1000', '10-1000', '10-1000'], ['中级房', '50-5000', '50-5000', '50-5000', '50-5000'], ['高级房', '200-20000', '200-20000', '200-20000', '200-20000']]) },
      { t: '赔付', p: ['抽水 5%，按单个下注区域单独抽水。下注后结算前无法退出。下注超过携带游戏币的 1/3 时无法下注。', '⚠ 待注单验证：下注点赢 → 下注额 × 该下注点牌型倍数；输 → 下注额 × 庄家牌型倍数。'] },
    ],
    inputs: [
      { type: 'cardsField', key: 'banker', label: '庄家牌', n: 5 },
      ...AREAS.map(a => ({ type: 'cardsField', key: 'h_' + a, label: a + ' 的牌', n: 5 })),
      { type: 'bets', key: 'bets', label: '玩家下注', points: AREAS.map(a => ({ k: a, l: a })) },
      { type: 'slip', fields: SLIP_TOTAL },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const bk = niuEval(v.banker || '');
      if (bk.error) { out.warns.push('庄家牌：' + bk.error); return out; }
      const mf = B.NIU_MULT.classic.f;
      bk.mult = mf(bk.lvl);
      out.steps.push(`庄家：${bk.disp} → <b>${bk.name}</b>（${bk.mult} 倍）`);
      const items = [], all = [...bk.cards];
      for (const a of AREAS) {
        const bet = num((v.bets || {})[a]) || 0;
        const h = v['h_' + a];
        if (!h || !String(h).trim()) { if (bet) { out.warns.push(`${a}：有下注但没输入牌`); return out; } continue; }
        const e = niuEval(h); if (e.error) { out.warns.push(`${a}：${e.error}`); return out; }
        all.push(...e.cards);
        e.mult = mf(e.lvl);
        const c = cmpKey(e.key, bk.key);
        const profit = !bet ? 0 : c > 0 ? bet * e.mult : -bet * bk.mult;
        out.steps.push(`${a}：${e.disp} → <b>${e.name}</b>（${e.mult} 倍）${c > 0 ? '赢庄' : '输庄'}${bet ? `；下注 ${bet} → ${c > 0 ? `+${bet} × ${e.mult}` : `−${bet} × ${bk.mult}(庄)`} = ${fx(profit)}${profit > 0 ? `，抽水 ${fx(profit * 0.05)}` : ''}` : '（未下注）'}`);
        if (bet) items.push({ label: a, bet, res: c > 0 ? '赢' : '输', odds: c > 0 ? `${e.mult} 倍` : `庄 ${bk.mult} 倍`, profit, rate: 0.05 });
      }
      const d = B.dupCheck(all); if (d.length) out.warns.push(`出现重复的牌：${d.join('、')}`);
      betSettle(items, out, { payoutFromPnl: false });
      out.steps.push(`合计：投注 ${fx(out.totals.stake)}，抽水 ${fx(out.totals.rake)}，盈亏 ${fmt(out.totals.pnl)}（派彩 = 赢的下注点 本金 + 赢额 − 抽水）`);
      return out;
    },
  });

  /* ---------- 万人金花 ---------- */
  G.push({
    id: 'wrjh', name: '万人金花', group: '百人',
    rules: [
      { t: '玩法', p: ['一副牌去掉大小王共 52 张。4 个下注点天、地、玄、黄，只和庄家比，下注点之间不比。'] },
      { t: '牌型', p: ['豹子（AAA 最大、222 最小）> 同花顺（AKQ 最大、A23 最小）> 金花（AKJ 最大、352 最小）> 顺子（AKQ 最大、32A 最小）> 对子（AAK 最大、223 最小）> 高牌（AKJ 最大、352 最小）。', '特殊牌型（地龙）：高牌中的 352，只大于 AAA。当前牌局庄家与任意闲家同时存在 AAA 和 235 时，235 > AAA。'] },
      { t: '比较', p: ['点数 A > K > Q > … > 2。同牌型按顺序比点，点数相同按顺序比花色（黑桃 > 红桃 > 梅花 > 方块）。', '对子：先比对子点数，再比单牌，单牌也相同比对子里最大花色。顺子 AKQ > KQJ > … > 432 > 32A；KA2 不是顺子。'] },
      { t: '赔付', table: tbl(['下注点', '赔付', '获胜条件'], AREAS.map(a => [a, '1 赔 2', `${a} 的牌面大于庄家`])), note: '下注多少均为有效投注；每局可下多个区域；按下注点抽取赢取金币的 5%。例：天赢 100 抽 5，地输 100 → 本局 100 × 0.95 − 100 = −5。' },
      { t: '限红', table: tbl(['房间', '天/地/玄/黄'], [['体验房', '5-250'], ['初级房', '50-2500'], ['中级房', '200-12000'], ['高级房', '500-30000']]) },
    ],
    inputs: [
      { type: 'cardsField', key: 'banker', label: '庄家牌', n: 3 },
      ...AREAS.map(a => ({ type: 'cardsField', key: 'h_' + a, label: a + ' 的牌', n: 3 })),
      { type: 'bets', key: 'bets', label: '玩家下注', points: AREAS.map(a => ({ k: a, l: a })) },
      { type: 'slip', fields: SLIP_TOTAL },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const ev = s => cardsEval(c => B.zjh(c, { dl: true }), { n: 3 })(s);
      const bk = ev(v.banker || ''); if (bk.error) { out.warns.push('庄家牌：' + bk.error); return out; }
      out.steps.push(`庄家：${bk.disp} → <b>${bk.name}</b>`);
      const items = [], all = [...bk.cards];
      for (const a of AREAS) {
        const bet = num((v.bets || {})[a]) || 0;
        const h = v['h_' + a];
        if (!h || !String(h).trim()) { if (bet) { out.warns.push(`${a}：有下注但没输入牌`); return out; } continue; }
        const e = ev(h); if (e.error) { out.warns.push(`${a}：${e.error}`); return out; }
        all.push(...e.cards);
        const c = B.zjhCmp(e, bk, true);
        const profit = !bet ? 0 : c > 0 ? bet : -bet;
        out.steps.push(`${a}：${e.disp} → <b>${e.name}</b> ${c > 0 ? '大于庄家 → 赢' : '小于庄家 → 输'}${(e.is235 && bk.isAAA) || (bk.is235 && e.isAAA) ? '（235 吃 AAA）' : ''}${bet ? `；下注 ${bet} → ${profit > 0 ? `+${bet}，抽水 ${fx(bet * 0.05)}` : `−${bet}`}` : ''}`);
        if (bet) items.push({ label: a, bet, res: c > 0 ? '赢' : '输', odds: '1赔2', profit, rate: 0.05 });
      }
      const d = B.dupCheck(all); if (d.length) out.warns.push(`出现重复的牌：${d.join('、')}`);
      betSettle(items, out, { payoutFromPnl: true });
      out.steps.push(`合计：投注 ${fx(out.totals.stake)}，抽水 ${fx(out.totals.rake)}，盈亏 ${fmt(out.totals.pnl)}，派彩 = 投注 + 盈亏 = ${fmt(out.totals.payout)}`);
      return out;
    },
  });

  /* ---------- 红黑大战 ---------- */
  G.push({
    id: 'hhdz', name: '红黑大战', group: '百人',
    rules: [
      { t: '玩法', p: ['一副牌去掉大小王共 52 张，红、黑区域各发 3 张。先比牌型，牌型一致按从大到小顺序比牌值，再相同按花色 黑桃 > 红桃 > 梅花 > 方块 决定胜负。'] },
      { t: '牌型', p: ['豹子 > 顺金（同花顺子）> 金花（同花非顺子）> 顺子 > 对子 > 单张。', '豹子、金花、对子、单张按顺序比点：A > K > Q > J > 10 > … > 2。', '顺金、顺子：AKQ > KQJ > … > 432 > 32A。', '对子先比对子，同样大再比另一张；单张先比最大，再比第二大，以此类推。'] },
      { t: '投注区域与赔率', table: tbl(['玩法', '赔率'], [['红', '1:1'], ['黑', '1:1'], ['对 8 以上（对 9 ~ 对 A）', '1:1'], ['顺子', '1:2'], ['金花', '1:3'], ['顺金', '1:5'], ['豹子', '1:10']]), note: '特殊牌型：当场出现特殊牌型时获得对应赔率；同时出现按赔率最大的赔付，不双重赔付。抽取所赢区域金额 5% 服务费。' },
      { t: '⚠ 待注单验证', p: ['「特殊牌型」按获胜方手牌判定（业界常见做法）。', '「对 8 以上」与括号「对 9 ~ 对 A」不一致，目前按对 9 ~ 对 A 计算。'] },
    ],
    inputs: [
      { type: 'cardsField', key: 'red', label: '红方牌', n: 3 },
      { type: 'cardsField', key: 'black', label: '黑方牌', n: 3 },
      { type: 'bets', key: 'bets', label: '玩家下注', points: [{ k: 'red', l: '红' }, { k: 'black', l: '黑' }, { k: 'lucky', l: '特殊牌型' }] },
      { type: 'slip', fields: SLIP_TOTAL },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const ev = cardsEval(c => B.zjh(c, { sj: true, dan: true }), { n: 3 });
      const r = ev(v.red || ''), b = ev(v.black || '');
      if (r.error) { out.warns.push('红方：' + r.error); return out; }
      if (b.error) { out.warns.push('黑方：' + b.error); return out; }
      const d = B.dupCheck([...r.cards, ...b.cards]); if (d.length) out.warns.push(`出现重复的牌：${d.join('、')}`);
      const c = cmpKey(r.key, b.key);
      const winH = c > 0 ? r : b;
      out.steps.push(`红：${r.disp} → <b>${r.name}</b>；黑：${b.disp} → <b>${b.name}</b> → <b>${c > 0 ? '红' : '黑'}胜</b>`);
      const LUCK = { 5: ['豹子', 10], 4: ['顺金', 5], 3: ['金花', 3], 2: ['顺子', 2] };
      let lk = LUCK[winH.lvl];
      if (!lk && winH.lvl === 1 && winH.pair >= 9) lk = ['对 9~A', 1];
      out.steps.push(`特殊牌型（胜方 ${winH.name}）：${lk ? `${lk[0]} 赔 1:${lk[1]}` : '无（不中）'}`);
      const bets = v.bets || {}, items = [];
      const add = (k, label, win, odds) => { const bet = num(bets[k]) || 0; if (!bet) return; items.push({ label, bet, res: win ? '中' : '不中', odds, profit: win ? bet * (+odds.split(':')[1]) : -bet, rate: 0.05 }); };
      add('red', '红', c > 0, '1:1'); add('black', '黑', c < 0, '1:1');
      add('lucky', '特殊牌型', !!lk, lk ? '1:' + lk[1] : '—');
      betSettle(items, out, { payoutFromPnl: true });
      out.steps.push(`合计：投注 ${fx(out.totals.stake)}，抽水 ${fx(out.totals.rake)}，盈亏 ${fmt(out.totals.pnl)}，派彩 ${fmt(out.totals.payout)}`);
      return out;
    },
  });

  /* ---------- 龙虎斗 ---------- */
  G.push({
    id: 'lhd', name: '龙虎斗', group: '百人',
    rules: [
      { t: '玩法', p: ['8 副牌（不含大小鬼）共 416 张，每靴随机使用其中一部分。', '先比点数：K 最大、A 最小，2~10 按牌面，10 < J < Q < K。相同点数比花色：黑 > 红 > 梅 > 方。点数和花色都相同为「和」。'] },
      { t: '赔率', table: tbl(['投注点', '赔付倍数', '获胜条件'], [['龙', '2', '龙的牌大于虎'], ['虎', '2', '虎的牌大于龙'], ['和', '20', '龙、虎点数和花色均相同']]), note: '赔付倍数含本金（龙虎 2 倍 = 1 赔 1）。⚠ 「和 20」按含本金计（净赢 19 倍），待注单验证。' },
      { t: '限红', table: tbl(['房间', '龙', '虎', '和'], [['体验房', '4~250', '4~250', '4~250'], ['初级房', '40~2500', '40~2500', '40~500'], ['中级房', '200~10000', '200~10000', '200~1000'], ['高级房', '500~30000', '500~30000', '500~1500']]), note: '限红指此下注点单局单个玩家下注金额之和的范围。' },
      { t: '赔付', p: ['按赔率赔付，不抽水。', '同时下注龙、虎：这 2 个下注点不计有效投注。', '开「和」：龙虎下注点通杀，且计有效投注。', '其他情况有效下注 = 实际下注。'] },
    ],
    inputs: [
      { type: 'cardsField', key: 'dragon', label: '龙', n: 1 },
      { type: 'cardsField', key: 'tiger', label: '虎', n: 1 },
      { type: 'bets', key: 'bets', label: '玩家下注', points: [{ k: 'd', l: '龙' }, { k: 't', l: '虎' }, { k: 'tie', l: '和' }] },
      { type: 'slip', fields: [...SLIP_TOTAL, { key: 'valid', label: '有效投注' }] },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const dp = B.parseCards(v.dragon, { n: 1 }), tp = B.parseCards(v.tiger, { n: 1 });
      if (dp.error || dp.cards.length !== 1) { out.warns.push('龙：请输入 1 张牌'); return out; }
      if (tp.error || tp.cards.length !== 1) { out.warns.push('虎：请输入 1 张牌'); return out; }
      const D = dp.cards[0], T = tp.cards[0];
      const c = cmpKey([D.r, B.suitPow(D.s)], [T.r, B.suitPow(T.s)]);
      const res = c > 0 ? '龙' : c < 0 ? '虎' : '和';
      out.steps.push(`龙 ${B.cardTxt(D)} vs 虎 ${B.cardTxt(T)} → <b>${res}</b>${D.r === T.r && c ? '（同点比花色）' : ''}`);
      const bets = v.bets || {};
      const bd = num(bets.d) || 0, bt = num(bets.t) || 0, bh = num(bets.tie) || 0;
      const items = [];
      if (bd) items.push({ label: '龙', bet: bd, res: res === '龙' ? '中' : '不中', odds: '2', profit: res === '龙' ? bd : -bd });
      if (bt) items.push({ label: '虎', bet: bt, res: res === '虎' ? '中' : '不中', odds: '2', profit: res === '虎' ? bt : -bt });
      if (bh) items.push({ label: '和', bet: bh, res: res === '和' ? '中' : '不中', odds: '20', profit: res === '和' ? bh * 19 : -bh });
      betSettle(items, out, { payoutFromPnl: true, rate: 0 });
      let valid = out.totals.stake;
      if (bd && bt && res !== '和') { valid -= bd + bt; out.steps.push(`同时下注龙、虎 → 龙虎 ${bd + bt} 不计有效投注`); }
      if (res === '和' && (bd || bt)) out.steps.push('开和 → 龙虎下注通杀，计有效投注');
      out.totals.valid = valid;
      out.steps.push(`合计：投注 ${fx(out.totals.stake)}，有效投注 ${fx(valid)}，盈亏 ${fmt(out.totals.pnl)}，派彩 ${fmt(out.totals.payout)}（不抽水）`);
      return out;
    },
  });

  /* ---------- 百人骰宝 ---------- */
  const SB = [
    ['big', '大', 1], ['small', '小', 1], ['odd', '单', 1], ['even', '双', 1], ['anyT', '任意豹子', 33],
    ...[1, 2, 3, 4, 5, 6].map(n => ['t' + n, n + '点豹子', 200]),
    ...[[4, 60], [5, 30], [6, 17], [7, 12], [8, 8], [9, 6], [10, 6], [11, 6], [12, 6], [13, 8], [14, 12], [15, 17], [16, 30], [17, 60]].map(([n, o]) => ['s' + n, n + '点', o]),
    ...[1, 2, 3, 4, 5, 6].map(n => ['f' + n, '骰面 ' + n, '1/2/3']),
  ];
  G.push({
    id: 'sicbo', name: '百人骰宝', group: '百人',
    rules: [
      { t: '玩法', p: ['各闲家向庄家下注；庄家摇三颗骰子，开盅派彩。总点数 4~10 为小、11~17 为大（围骰除外）。'] },
      { t: '倍数说明', table: tbl(['下注点', '说明', '赔付'], [
        ['大', '总点数 11~17，豹子通吃', '1 赔 1'], ['小', '总点数 4~10，豹子通吃', '1 赔 1'], ['单', '总点数 5、7、9、11、13、15、17，豹子通吃', '1 赔 1'], ['双', '总点数 4、6、8、10、12、14、16，豹子通吃', '1 赔 1'],
        ['任意豹子', '任意三个点数相同', '1 赔 33'], ['1~6 点豹子', '指定点数的三个相同', '1 赔 200'],
        ['4 / 17 点', '总点数', '1 赔 60'], ['5 / 16 点', '总点数', '1 赔 30'], ['6 / 15 点', '总点数', '1 赔 17'], ['7 / 14 点', '总点数', '1 赔 12'], ['8 / 13 点', '总点数', '1 赔 8'], ['9 ~ 12 点', '总点数', '1 赔 6'],
        ['骰面（单骰/双骰/三骰）', '指定点数出现 1 / 2 / 3 次', '1 赔 1 / 2 / 3']]) },
      { t: '限额', table: tbl(['下注点', '体验房', '初级房', '中级房', '高级房'], [['大/小/单/双', '800', '3000', '10000', '40000'], ['任意豹子', '50', '300', '800', '1000'], ['1~6 点豹子', '50', '100', '200', '400'], ['4 / 17 点', '100', '200', '400', '600'], ['5 ~ 16 点', '150', '300', '800', '1000'], ['骰面', '500', '2000', '4000', '8000']]) },
      { t: '说明', p: ['「1 赔 N」= 净赢 N 倍（另返还本金）。规则未提抽水，按不抽水计算。⚠ 待注单验证。'] },
    ],
    inputs: [
      { type: 'dice', key: 'dice', label: '开奖骰子' },
      { type: 'bets', key: 'bets', label: '玩家下注', points: SB.map(([k, l]) => ({ k, l })), dense: true },
      { type: 'slip', fields: SLIP_TOTAL },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const d = (v.dice || []).map(Number).filter(x => x >= 1 && x <= 6);
      if (d.length !== 3) { out.warns.push('请输入 3 颗骰子点数（1~6）'); return out; }
      const sum = d[0] + d[1] + d[2];
      const triple = d[0] === d[1] && d[1] === d[2];
      out.steps.push(`开奖 ${d.join(' · ')}，总点数 <b>${sum}</b>${triple ? '，<b>豹子</b>（大小单双通吃）' : ''}`);
      const bets = v.bets || {}, items = [];
      SB.forEach(([k, l, o]) => {
        const bet = num(bets[k]) || 0; if (!bet) return;
        let mult = 0;
        if (k === 'big') mult = !triple && sum >= 11 ? 1 : 0;
        else if (k === 'small') mult = !triple && sum <= 10 ? 1 : 0;
        else if (k === 'odd') mult = !triple && sum % 2 ? 1 : 0;
        else if (k === 'even') mult = !triple && !(sum % 2) ? 1 : 0;
        else if (k === 'anyT') mult = triple ? 33 : 0;
        else if (k[0] === 't') mult = triple && d[0] === +k.slice(1) ? 200 : 0;
        else if (k[0] === 's') mult = sum === +k.slice(1) ? o : 0;
        else if (k[0] === 'f') mult = d.filter(x => x === +k.slice(1)).length;
        items.push({ label: l, bet, res: mult ? '中' : '不中', odds: k[0] === 'f' ? `1赔${mult || 0}` : `1赔${o}`, profit: mult ? bet * mult : -bet });
      });
      betSettle(items, out, { payoutFromPnl: true, rate: 0 });
      out.steps.push(`合计：投注 ${fx(out.totals.stake)}，盈亏 ${fmt(out.totals.pnl)}，派彩 ${fmt(out.totals.payout)}`);
      return out;
    },
  });

  /* ---------- 水果机 ---------- */
  const FRUIT = [['bar', 'BAR', 100], ['seven', '7', 40], ['star', '星星', 30], ['bell', '铃铛', 20], ['melon', '西瓜', 20], ['orange', '橙子', 15], ['grape', '葡萄', 10], ['apple', '苹果', 5], ['cherry', '樱桃', 2]];
  G.push({
    id: 'fruit', name: '水果机', group: '转盘',
    rules: [
      { t: '玩法', p: ['可于单点或多点下注，每局跑灯结束后，灯号停留位置即该局派彩奖项。另有翻倍、火车两项特殊奖项。', '翻倍：开奖结果为 LUCKY x2 时再跑一次灯，并将下次开出奖项的奖金翻倍，最多累计至八倍。', '火车：相连的四个灯号一起跑灯并开出四个奖项。'] },
      { t: '倍数说明', table: tbl(['投注点', '倍率'], FRUIT.map(f => [f[1], f[2]])) },
      { t: '限额', table: tbl(['投注点', '体验房', '初级房', '中级房', '高级房'], [['BAR', '50', '120', '250', '500'], ['7', '80', '200', '400', '800'], ['星星 / 铃铛 / 西瓜 / 橙子', '100', '250', '500', '1000'], ['葡萄', '150', '350', '700', '1400'], ['苹果', '250', '600', '1200', '2400'], ['樱桃', '600', '1500', '3000', '6000']]) },
      { t: '说明', p: ['⚠ 待注单验证：派彩 = 中奖点下注 × 倍率 × 翻倍（含本金），盈亏 = 派彩 − 总下注；规则未提抽水。'] },
    ],
    inputs: [
      { type: 'multi', key: 'hits', label: '开奖结果（火车可多选）', options: FRUIT.map(f => [f[0], f[1]]) },
      { type: 'select', key: 'lucky', label: '翻倍', options: [['1', '无'], ['2', 'x2'], ['4', 'x4'], ['8', 'x8']] },
      { type: 'bets', key: 'bets', label: '玩家下注', points: FRUIT.map(f => ({ k: f[0], l: f[1] })) },
      { type: 'slip', fields: SLIP_TOTAL },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const hits = v.hits || []; const L = num(v.lucky) || 1;
      if (!hits.length) { out.warns.push('请选择开奖结果'); return out; }
      out.steps.push(`开奖：${hits.map(h => FRUIT.find(f => f[0] === h)[1]).join('、')}${L > 1 ? `，翻倍 x${L}` : ''}`);
      const bets = v.bets || {}; let total = 0, pay = 0;
      out.cols = [{ key: 'pt', label: '下注点' }, { key: 'bet', label: '下注', money: 1 }, { key: 'res', label: '结果' }, { key: 'odds', label: '倍率' }, { key: 'win', label: '派彩', money: 1 }];
      out.rows = [];
      FRUIT.forEach(([k, l, o]) => {
        const bet = num(bets[k]) || 0; if (!bet) return;
        total += bet;
        const n = hits.filter(h => h === k).length;
        const w = n ? bet * o * L * n : 0; pay += w;
        out.rows.push({ cells: { pt: l, bet, res: n ? '中' : '不中', odds: `${o}${L > 1 ? ` × ${L}` : ''}`, win: w } });
        if (n) out.steps.push(`${l}：${bet} × ${o}${L > 1 ? ` × ${L}` : ''} = ${fx(w)}`);
      });
      out.totals = { stake: total, payout: pay, rake: 0, pnl: pay - total };
      out.steps.push(`盈亏 = 派彩 ${fx(pay)} − 总下注 ${fx(total)} = ${fmt(pay - total)}`);
      return out;
    },
  });

  /* ---------- 森林舞会 ---------- */
  const COLORS = [['r', '红'], ['g', '绿'], ['y', '黄']];
  const ANIMALS = [['lion', '狮子'], ['panda', '熊猫'], ['monkey', '猴子'], ['rabbit', '兔子']];
  const FT = { // 倍率表 [表][颜色][动物]
    1: { r: [46, 23, 13, 8], g: [40, 10, 11, 7], y: [25, 12, 7, 4] },
    2: { r: [35, 17, 10, 6], g: [31, 15, 8, 5], y: [40, 20, 11, 7] },
    3: { r: [28, 14, 8, 5], g: [35, 20, 11, 8], y: [31, 17, 10, 6] },
  };
  const FPTS = []; COLORS.forEach(([c, cl]) => ANIMALS.forEach(([a, al], i) => FPTS.push({ k: c + '_' + a, l: cl + al, c, i })));
  G.push({
    id: 'forest', name: '森林舞会', group: '转盘',
    rules: [
      { t: '玩法', p: ['押注时间内可押任意下注点，押注结束后开盘，每局转盘轮数不定，最多 5 轮。押中对应颜色动物时，下注点分值乘以倍数返还。', '下注点：3 种颜色（绿、黄、红）× 4 种动物（兔子、猴子、熊猫、狮子）= 12 个。'] },
      { t: '结算公式', p: ['A = 本局开奖点倍数；X = 玩家在该开奖点下注；Y = 玩家本局总下注。', '玩家中奖所赢 = A × X − Y。本游戏不抽水。'] },
      { t: '特殊奖项', p: ['大三元：所中动物的三种颜色都中奖（3 个开奖点）。', '大四喜：所中颜色的四种动物都中奖（4 个开奖点）。', '送灯：额外赠送一个开奖点（共 2 个，与原开奖点不同）。', '霹雳闪电：开奖点倍数翻倍（如红狮 40 倍押 100，原本 4000，实际 8000）。'] },
      { t: '倍率表（每局随机一张）', table: tbl(['表', '颜色', '狮子', '熊猫', '猴子', '兔子'], [1, 2, 3].flatMap(t => COLORS.map(([c, cl]) => ['表' + CN[t], cl, ...FT[t][c]]))) },
      { t: '限额', table: tbl(['下注点（各颜色同）', '体验房', '初级房', '中级房', '高级房'], [['狮子', '150', '250', '500', '1000'], ['熊猫', '300', '500', '1000', '2000'], ['猴子', '600', '1000', '2000', '4000'], ['兔子', '900', '1500', '3000', '6000']]) },
    ],
    inputs: [
      { type: 'select', key: 'table', label: '本局倍率表', options: [['1', '表一'], ['2', '表二'], ['3', '表三']] },
      { type: 'multi', key: 'hits', label: '开奖点（大三元 / 大四喜 / 送灯请全选）', options: FPTS.map(p => [p.k, p.l]) },
      { type: 'select', key: 'flash', label: '霹雳闪电', options: [['1', '无'], ['2', '有（倍数翻倍）']] },
      { type: 'bets', key: 'bets', label: '玩家下注', points: FPTS.map(p => ({ k: p.k, l: p.l })) },
      { type: 'slip', fields: SLIP_TOTAL },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const t = FT[v.table || '1']; const F = num(v.flash) || 1; const hits = new Set(v.hits || []);
      if (!hits.size) { out.warns.push('请选择开奖点'); return out; }
      out.steps.push(`倍率表${CN[+(v.table || 1)]}；开奖：${[...hits].map(h => FPTS.find(p => p.k === h).l).join('、')}${F > 1 ? '；霹雳闪电 x2' : ''}`);
      const bets = v.bets || {}; let Y = 0, AX = 0;
      out.cols = [{ key: 'pt', label: '下注点' }, { key: 'bet', label: '下注 X', money: 1 }, { key: 'res', label: '结果' }, { key: 'odds', label: '倍数 A' }, { key: 'win', label: 'A × X', money: 1 }];
      out.rows = [];
      FPTS.forEach(p => {
        const bet = num(bets[p.k]) || 0; if (!bet) return;
        Y += bet; const A = t[p.c][p.i] * F; const hit = hits.has(p.k);
        const w = hit ? A * bet : 0; AX += w;
        out.rows.push({ cells: { pt: p.l, bet, res: hit ? '中' : '不中', odds: A, win: w } });
        if (hit) out.steps.push(`${p.l}：${t[p.c][p.i]}${F > 1 ? ' × 2' : ''} × ${bet} = ${fx(w)}`);
      });
      out.totals = { stake: Y, payout: AX, rake: 0, pnl: AX - Y };
      out.steps.push(`所赢 = Σ(A × X) − Y = ${fx(AX)} − ${fx(Y)} = ${fmt(AX - Y)}`);
      return out;
    },
  });

  /* ---------- 飞禽走兽 ---------- */
  const BIRDS = [['gold', '金鲨', 50, ''], ['silver', '银鲨', 25, ''], ['eagle', '老鹰', 12, 'bird'], ['peacock', '孔雀', 9, 'bird'], ['pigeon', '鸽子', 8, 'bird'], ['swallow', '燕子', 6, 'bird'], ['lion', '狮子', 12, 'beast'], ['panda', '熊猫', 9, 'beast'], ['monkey', '猴子', 8, 'beast'], ['rabbit', '兔子', 6, 'beast'], ['bird', '飞禽', 2, ''], ['beast', '走兽', 2, '']];
  G.push({
    id: 'fqzs', name: '飞禽走兽', group: '转盘',
    rules: [
      { t: '玩法', p: ['每局 25 秒押注时间，可押任意下注点；押注结束后开奖，灯光最终停留位置即开奖结果，押中的下注点分值乘以倍数返还。', '共 12 个下注点。下注飞禽 = 同时下注老鹰、孔雀、鸽子、燕子；下注走兽 = 同时下注兔子、猴子、熊猫、狮子。'] },
      { t: '赔付', p: ['按赔率赔付，不抽水。', 'A = 本局开奖点倍数；X = 玩家在该开奖点下注；Y = 玩家本局总下注；玩家中奖所赢 = A × X − Y。'] },
      { t: '倍数', table: tbl(['下注点', '倍数'], BIRDS.map(b => [b[1], b[2]])) },
      { t: '限额', table: tbl(['下注点', '体验房', '初级房', '中级房', '高级房'], [['金鲨', '150', '250', '500', '1000'], ['银鲨', '300', '500', '1000', '2000'], ['老鹰/孔雀/鸽子/燕子/狮子/熊猫/猴子/兔子', '600', '1000', '2000', '4000'], ['飞禽 / 走兽', '900', '1500', '3000', '6000']]) },
    ],
    inputs: [
      { type: 'select', key: 'hit', label: '开奖结果', options: BIRDS.filter(b => b[0] !== 'bird' && b[0] !== 'beast').map(b => [b[0], b[1]]) },
      { type: 'bets', key: 'bets', label: '玩家下注', points: BIRDS.map(b => ({ k: b[0], l: b[1] })) },
      { type: 'slip', fields: SLIP_TOTAL },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const hit = BIRDS.find(b => b[0] === (v.hit || 'gold'));
      const wins = new Set([hit[0]]); if (hit[3]) wins.add(hit[3]);
      out.steps.push(`开奖：<b>${hit[1]}</b>${hit[3] ? `（同时中「${hit[3] === 'bird' ? '飞禽' : '走兽'}」2 倍）` : ''}`);
      const bets = v.bets || {}; let Y = 0, AX = 0;
      out.cols = [{ key: 'pt', label: '下注点' }, { key: 'bet', label: '下注 X', money: 1 }, { key: 'res', label: '结果' }, { key: 'odds', label: '倍数 A' }, { key: 'win', label: 'A × X', money: 1 }];
      out.rows = [];
      BIRDS.forEach(([k, l, o]) => {
        const bet = num(bets[k]) || 0; if (!bet) return;
        Y += bet; const w = wins.has(k) ? o * bet : 0; AX += w;
        out.rows.push({ cells: { pt: l, bet, res: w ? '中' : '不中', odds: o, win: w } });
        if (w) out.steps.push(`${l}：${o} × ${bet} = ${fx(w)}`);
      });
      out.totals = { stake: Y, payout: AX, rake: 0, pnl: AX - Y };
      out.steps.push(`所赢 = Σ(A × X) − Y = ${fx(AX)} − ${fx(Y)} = ${fmt(AX - Y)}`);
      return out;
    },
  });

  /* =========================================================
     通用：赢家通吃结算（通比牛牛 / 单挑牛牛）
     ========================================================= */
  function winnerTakes(v, cfg) {
    const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
    const A = num(v.base);
    const rows = (v.seats || []).filter(r => r.hand && String(r.hand).trim());
    if (rows.length < 2) { out.warns.push('至少输入两位玩家的牌'); return out; }
    if (isNaN(A)) { out.warns.push('请填写房间底注'); return out; }
    const all = [];
    for (const r of rows) {
      const e = niuEval(r.hand);
      if (e.error) { out.warns.push(`${r.id || '玩家'}：${e.error}`); return out; }
      e.mult = cfg.mf(e.lvl); r._e = e; all.push(...e.cards);
    }
    const d = B.dupCheck(all); if (d.length) out.warns.push(`出现重复的牌：${d.join('、')}（单副牌不应重复，请检查输入）`);
    out.steps.push('<b>① 牌型判定</b>');
    rows.forEach(r => out.steps.push(`${esc(r.id || '')}：${r._e.disp} → <b>${r._e.name}</b>（${r._e.mult} 倍）<span class="dim">　${r._e.how || ''}</span>`));
    let wi = 0; rows.forEach((r, i) => { if (cmpKey(r._e.key, rows[wi]._e.key) > 0) wi = i; });
    const w = rows[wi]; const M = w._e.mult; const X = cfg.useBet ? (num(w.bet) || 1) : 1;
    const wBal = num(w.bal);
    out.steps.push(`<b>② 赢家</b>：${esc(w.id || '')}（${w._e.name}，牌型最大）。${cfg.formula}`);
    let sum = 0;
    rows.forEach((r, i) => {
      if (i === wi) return;
      const Y = cfg.useBet ? (num(r.bet) || 1) : 1;
      const theo = A * M * X * Y;
      const lb = num(r.bal);
      const cands = [theo]; const notes = [];
      if (!isNaN(lb) && lb > 0) { cands.push(lb); notes.push(`输家带入 ${fx(lb)}`); }
      if (!isNaN(wBal) && wBal > 0) { cands.push(wBal); notes.push(`赢家带入 ${fx(wBal)}`); }
      const amt = Math.min(...cands);
      r._amt = -amt; r._capped = amt < theo; sum += amt;
      out.steps.push(`${esc(r.id || '')} 输：${cfg.useBet ? `${A} × ${M} × ${X} × ${Y}` : `${A} × ${M}`} = ${fx(theo)}${notes.length ? `；与 ${notes.join('、')} 取最小 → <b>${fx(amt)}</b>${r._capped ? '（以小博大）' : ''}` : ''}`);
    });
    w._amt = sum;
    const rk = sum * 0.05;
    out.steps.push(`<b>③ 赢家所赢</b> = 所有输家所输相加 ${fx(sum)} − 抽水 5% ${fx(rk)} = ${fmt(sum - rk)}；派彩 = ${fx(sum)} × 2 − 抽水 = ${fmt(sum * 2 - rk)}`);
    out.cols = [
      { key: 'who', label: '玩家' }, { key: 'type', label: '牌型', cmp: 's_type' }, { key: 'res', label: '胜负' },
      { key: 'stake', label: '投注', cmp: 's_stake', money: 1 }, { key: 'payout', label: '派彩', cmp: 's_payout', money: 1 },
      { key: 'rake', label: '抽水', cmp: 's_rake', money: 1 }, { key: 'pnl', label: '盈亏', cmp: 's_pnl', money: 1 }, { key: 'cap', label: '以小博大' },
    ];
    out.rows = rows.map((r, i) => {
      const a = r._amt; const k = a > 0 ? a * 0.05 : 0;
      return { src: r, cells: {
        who: esc(r.id || '玩家' + (i + 1)), type: `${r._e.name}·${r._e.mult}倍`, typeName: r._e.name,
        res: a > 0 ? '赢' : '输', stake: Math.abs(a), payout: a > 0 ? a * 2 - k : 0, rake: k, pnl: a > 0 ? a - k : a,
        cap: (i === wi ? rows.some(o => o._capped) : false) ? '√' : '--', // 注单把「以小博大」标在赢家那列
      } };
    });
    return out;
  }
  const NIU_RULES_TYPE = qz.rules.slice(1, 3);
  const pvpCols = (extra = []) => [{ key: 'id', label: '玩家ID', type: 'text', w: 90 }, { key: 'hand', label: '牌', type: 'cards' }, ...extra, { key: 'bal', label: '带入', type: 'num', hint: '游戏前余额，选填' }, ...SLIP_ROW];

  /* ---------- 通比牛牛 ---------- */
  G.push({
    id: 'tbnn', name: '通比牛牛', group: '对战',
    rules: [
      { t: '玩法', p: ['开局后所有玩家选择下注倍数，下注完成后每人发 5 张牌。', '所有玩家摊牌后，牌型最大的玩家为本局赢家，其他玩家为输家；输家按结算规则向赢家赔付。'] },
      ...NIU_RULES_TYPE,
      { t: '牌型倍数', table: tbl(['牌型', '倍数'], [['没牛 ~ 牛六', '1'], ['牛七 ~ 牛九', '2'], ['牛牛', '3'], ['四花牛 / 五花牛 / 四炸 / 五小牛', '4']]) },
      { t: '结算公式', p: ['A 房间底注、M 赢家牌型倍数、X 赢家下注倍数、Y 输家下注倍数。', '输家所输 = A × M × X × Y、输家本局携带、赢家本局携带 三者取最小值。', '例：A×M×X×Y = 100，输家携带 1000，赢家携带 50 → 输家所输 50。', '赢家所赢 = 所有输家所输相加 − 抽水。抽水：赢家所赢金额 5%。', '防以小博大：带入多少，从每个输家身上最多赢多少（带入 80、3 个输家 → 最多 3 × 80 = 240）。'] },
      { t: '托管', p: ['托管后系统依设定自动下注、摊牌、匹配；实际最大可下注倍数小于设定时，自动下最大可下注倍数。'] },
      { t: '注单栏位', p: ['牌型倍数：该玩家牌型对应的倍数；下注倍数：该玩家选的倍数。', '输家：投注 = 所输金额（已与双方携带取最小），派彩 0，盈亏 = −投注。', '赢家：投注 = 所有输家所输相加；抽水 = 投注 × 5%；盈亏 = 投注 − 抽水；派彩 = 投注 × 2 − 抽水。', '以小博大：有输家被携带上限截断时，标在赢家那列（√）。', '⚠ 赢家的「有效下注」：样本为 282.6 → 56.52（= 投注 ÷ 5，刚好也是输家人数），规则未写明，暂不比对。'] },
    ],
    inputs: [
      { type: 'num', key: 'base', label: '房间底注' },
      { type: 'seats', key: 'seats', rows: 6, cols: pvpCols([{ key: 'bet', label: '下注倍数', type: 'num', w: 60 }]), cardN: 5 },
    ],
    // 注单样本（初级房，底注 4；11000273 游戏前余额 26.6 → 只输 26.6）
    sample: {
      room: '初级房', base: '4',
      seats: [
        { id: '3290284', hand: '♥5 ♥A ♠4 ♥7 ♠J', bet: 2, s_type: '牛七', s_stake: 64, s_payout: 0, s_rake: 0, s_pnl: -64 },
        { id: '5099668', hand: '♦4 ♣10 ♦J ♦9 ♣9', bet: 4, s_type: '无牛', s_stake: 128, s_payout: 0, s_rake: 0, s_pnl: -128 },
        { id: '7765822', hand: '♦10 ♣K ♥K ♠6 ♣6', bet: 1, s_type: '牛二', s_stake: 32, s_payout: 0, s_rake: 0, s_pnl: -32 },
        { id: '8087484', hand: '♥Q ♥10 ♠10 ♠5 ♦7', bet: 1, s_type: '牛二', s_stake: 32, s_payout: 0, s_rake: 0, s_pnl: -32 },
        { id: '11000273', hand: '♠K ♣8 ♦2 ♣A ♥3', bet: 1, bal: 26.6, s_type: '牛四', s_stake: 26.6, s_payout: 0, s_rake: 0, s_pnl: -26.6 },
        { id: '8350501', hand: '♦Q ♠7 ♦3 ♦6 ♥2', bet: 4, s_type: '牛八', s_stake: 282.6, s_payout: 551.07, s_rake: 14.13, s_pnl: 268.47 },
      ],
    },
    compute: v => winnerTakes(v, { mf: B.NIU_MULT.qz.f, useBet: true, formula: '输家所输 = 底注 A × 赢家牌型倍数 M × 赢家下注倍数 X × 输家下注倍数 Y，再与双方携带取最小' }),
  });

  /* ---------- 单挑牛牛 ---------- */
  G.push({
    id: 'dtnn', name: '单挑牛牛', group: '对战',
    rules: [
      { t: '玩法', p: ['两位玩家对战，每人发 5 张牌；发牌完成后亮牌比牌，输家按结算规则向赢家赔付。'] },
      ...NIU_RULES_TYPE,
      { t: '牌型倍率', table: tbl(['牌型', '倍数'], [['五小牛 / 四炸 / 五花牛 / 四花牛', '15'], ['牛牛', '10'], ['牛九 ~ 牛一', '9 ~ 1'], ['没牛', '1']]) },
      { t: '结算公式', p: ['A 房间底注、M 赢家牌型倍数。', '输家所输 = A × M、输家本局携带、赢家本局携带 三者取最小值。', '例：A × M = 100，输家携带 1000，赢家携带 50 → 输家所输 50。赢家所赢 = 输家所输 − 抽水。', '抽水：赢家所赢金额 5%。', '防以小博大：带入 80 赢得本局，理论应得 300，实际盈利（扣抽水前）为 80。'] },
    ],
    inputs: [
      { type: 'num', key: 'base', label: '房间底注' },
      { type: 'seats', key: 'seats', rows: 2, cols: pvpCols(), cardN: 5 },
    ],
    compute: v => winnerTakes(v, { mf: B.NIU_MULT.dt.f, useBet: false, formula: '输家所输 = 底注 A × 赢家牌型倍数 M，再与双方携带取最小' }),
  });

  /* ---------- 牌九 ---------- */
  const pjEval = s => {
    const p = B.parsePJ(s);
    if (p.error) return { error: p.error };
    if (p.tiles.length !== 2) return { error: '应为 2 张牌' };
    const e = B.paijiu(p.tiles); e.disp = p.tiles.map(B.pjTxt).join(' '); return e;
  };
  G.push({
    id: 'pj', name: '牌九', group: '对战',
    rules: [
      { t: '玩法', p: ['共 32 张牌，每轮 2 局，必须玩满两局才可退出。第一局从 32 张中随机抽 8 张发给玩家（每人 2 张），第二局从余下 24 张中抽 8 张。', '定庄：抢庄倍数最高者坐庄（同倍数时携带越多机率越大，都不抢则随机）。下注：定庄后闲家选择下注倍数（携带越多可下倍数越大，超时默认最小倍数）。', '发牌：掷两颗骰子决定发牌顺序；闲家只与庄家比牌。'] },
      { t: '牌型比较', p: ['对牌 > 点数牌。先看有无对牌，对牌且牌型相同为和局。', '没有对牌：两张点数相加取个位比较（如 8 点 + 7 点 = 15 → 5 点）；点数相同比单牌最大的那张，再相同比单牌最小的那张，还相同为和局。'] },
      { t: '对牌大小', table: tbl(['排名', '对牌', '组成'], [['1', '至尊', '丁三 + 二四'], ['2~12', '双天 > 双地 > 双人 > 双鹅 > 双梅 > 双长三 > 双板凳 > 双斧头 > 双红头 > 双高脚 > 双零霖', '两张相同的牌'], ['13~16', '杂九 > 杂八 > 杂七 > 杂五', '两张同点数的杂牌'], ['17', '天王', '天 + 杂九（12+9=21）'], ['18', '地王', '地 + 杂九（2+9=11）'], ['19', '天杠', '天 + 人 或 天 + 杂八'], ['20', '地杠', '地 + 人 或 地 + 杂八'], ['21', '天高九', '天 + 杂七中的二五牌'], ['22', '地高九', '地 + 高脚七']]) },
      { t: '单牌大小与点数', table: tbl(['牌', '点子', '点数'], [['天', '6-6', '12'], ['地', '1-1', '2'], ['人', '4-4', '8'], ['鹅', '1-3', '4'], ['梅', '5-5', '10'], ['长三', '3-3', '6'], ['板凳', '2-2', '4'], ['斧头', '5-6', '11'], ['红头十', '4-6', '10'], ['高脚七', '1-6', '7'], ['零霖六', '1-5', '6'], ['杂九', '4-5 / 3-6', '9'], ['杂八', '3-5 / 2-6', '8'], ['杂七', '3-4 / 2-5', '7'], ['杂五', '1-4 / 2-3', '5'], ['二四', '2-4', '6'], ['丁三', '1-2', '3']]), note: '单牌大小依表由上到下递减；同名杂牌大小相同，二四 = 丁三。' },
      { t: '结算公式', p: ['A 房间底注、X 庄家抢庄倍数、Y 闲家下注倍数（牌九没有牌型倍数）。', '赢家所赢 = A × X × Y − 抽水；输家所输 = A × X × Y。抽水：赢家所赢 5%。', '防以小博大：带入多少最多输赢多少。庄家不够输时按各闲家理论盈利比例分配（例：庄有 100，A、B、C 理论 200 / 200 / 400 → 25 / 25 / 50）。'] },
    ],
    inputs: [
      { type: 'num', key: 'base', label: '房间底注', hint: '庄家输光时可不填' },
      { type: 'seats', key: 'seats', rows: 4, cols: [
        { key: 'id', label: '玩家ID', type: 'text', w: 90 },
        { key: 'hand', label: '牌（如 天 杂九 / 6-6 4-5）', type: 'tiles', tk: 'pj' },
        { key: 'role', label: '身份', type: 'select', options: ['闲', '庄'], w: 58 },
        { key: 'grab', label: '抢庄倍数', type: 'num', w: 60 }, { key: 'bet', label: '下注倍数', type: 'num', w: 60 },
        { key: 'bal', label: '带入', type: 'num', hint: '游戏前余额，选填' }, ...SLIP_ROW] },
    ],
    compute(v) {
      return duel(v, {
        oneDeck: false, useGrab: true, showMult: false, tie: true, evaluate: pjEval,
        compare: (a, b) => cmpKey(a.key, b.key),
        win: (A, p, b, Y, X) => A * X * Y, lose: (A, p, b, Y, X) => A * X * Y,
        winTxt: (p, b, Y, X, A) => `${A} × ${X} × ${Y}`, loseTxt: (p, b, Y, X, A) => `−${A} × ${X} × ${Y}`,
        formulaTxt: X => `输赢 = 底注 A × 庄抢庄倍数 X(${X}) × 闲下注倍数 Y（无牌型倍数，同牌为和局）`,
      });
    },
  });

  /* ---------- 百家乐 ---------- */
  const BAC = [['b', '庄', 0.95, '1 赔 1.95'], ['p', '闲', 1, '1 赔 2'], ['t', '和', 8, '1 赔 9'], ['bp', '庄对', 11, '1 赔 12'], ['pp', '闲对', 11, '1 赔 12']];
  G.push({
    id: 'bjl', name: '百家乐', group: '百人',
    rules: [
      { t: '玩法', p: ['8 副牌（不含大小王，每副 52 张）共 416 张。', '庄闲各先派两张牌，闲家先发；第一轮未分胜负再按牌例补牌，每方最多补 1 张。最接近 9 点者胜，同点为和局。', '点数：A = 1，2~9 按牌面，10 / J / Q / K = 0；合计取个位。'] },
      { t: '咪牌规则', p: ['押注庄、闲的玩家可参与咪牌；只押和、庄对、闲对不可咪牌。', '同时押注庄闲时，只能咪押注金额多的一方；金额相同只能咪庄家牌。咪牌与补牌期都是闲家先咪、庄家后咪，超时系统自动翻牌。'] },
      { t: '闲家补牌', table: tbl(['起手点数', '补牌规则'], [['0 ~ 5', '须补牌'], ['6 / 7', '不须补牌'], ['8 / 9', '天生赢家']]), note: '先判断闲家是否需要补牌。' },
      { t: '庄家补牌', table: tbl(['起手点数', '补牌规则'], [['0 ~ 2', '须补牌'], ['3', '闲家第三张是 8 不补，其余须补'], ['4', '闲家第三张是 0、1、8、9 不补，其余须补'], ['5', '闲家第三张是 0、1、2、3、8、9 不补，其余须补'], ['6', '闲家第三张是 0、1、2、3、4、5、8、9 不补，其余须补'], ['7', '不须补牌'], ['8 / 9', '天生赢家']]), note: '闲家起手 6 或 7 点不补牌时，庄家起手 5 点或以下必须补第三张。' },
      { t: '赔付', table: tbl(['投注点', '赔付', '获胜条件'], [['庄', '1 赔 1.95', '庄点数大于闲'], ['闲', '1 赔 2', '闲点数大于庄'], ['和', '1 赔 9', '庄闲点数相同'], ['庄对', '1 赔 12', '庄起手 2 张相同'], ['闲对', '1 赔 12', '闲起手 2 张相同']]), note: '「1 赔 N」为含本金的返还。和局时庄、闲下注退回，且不计有效投注；同时押注庄、闲时，有效打码只计算庄闲押注差；其他情况有效投注 = 实际下注。本游戏不抽水。' },
      { t: '限红', table: tbl(['投注点', '体验房', '初级房', '中级房', '高级房'], [['庄 / 闲', '4~250', '40~2500', '200~10000', '500~30000'], ['和', '4~250', '40~1500', '200~3000', '500~5000'], ['庄对 / 闲对', '4~250', '40~1000', '200~2500', '500~3500']]) },
    ],
    inputs: [
      { type: 'cardsField', key: 'player', label: '闲家牌（2~3 张，依发牌顺序）' },
      { type: 'cardsField', key: 'banker', label: '庄家牌（2~3 张，依发牌顺序）' },
      { type: 'bets', key: 'bets', label: '玩家下注', points: BAC.map(([k, l]) => ({ k, l })) },
      { type: 'slip', fields: [...SLIP_TOTAL, { key: 'valid', label: '有效投注' }] },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const P = B.parseCards(v.player || ''), K = B.parseCards(v.banker || '');
      if (P.error || K.error) { out.warns.push((P.error ? '闲家牌：' + P.error : '') + (K.error ? ' 庄家牌：' + K.error : '')); return out; }
      if (P.cards.length < 2 || K.cards.length < 2) { out.warns.push('庄、闲各至少 2 张牌'); return out; }
      if (P.cards.length > 3 || K.cards.length > 3) { out.warns.push('每方最多 3 张牌'); return out; }
      const r = B.baccarat(P.cards, K.cards);
      out.steps.push('<b>① 补牌检查</b>　' + r.why.join('；'));
      r.msgs.forEach(m => out.warns.push('补牌不符规则：' + m + '（请检查输入或该局是否异常）'));
      const ptxt = cs => cs.map(c => `${B.cardTxt(c)}(${B.bacV(c)})`).join(' + ');
      out.steps.push(`<b>② 点数</b>　闲：${ptxt(P.cards)} → <b>${r.p} 点</b>；庄：${ptxt(K.cards)} → <b>${r.b} 点</b>`);
      const win = r.p > r.b ? 'p' : r.b > r.p ? 'b' : 't';
      const pp = P.cards[0].r === P.cards[1].r, bp = K.cards[0].r === K.cards[1].r;
      out.steps.push(`<b>③ 结果</b>　${win === 'p' ? '闲赢' : win === 'b' ? '庄赢' : '和局'}${pp ? '，闲对' : ''}${bp ? '，庄对' : ''}`);
      const bets = v.bets || {}; const items = [];
      BAC.forEach(([k, l, o, ot]) => {
        const bet = num(bets[k]) || 0; if (!bet) return;
        let hit, refund = false;
        if (k === 'b' || k === 'p') { hit = win === k; refund = win === 't'; }
        else if (k === 't') hit = win === 't';
        else hit = k === 'pp' ? pp : bp;
        const profit = refund ? 0 : hit ? bet * o : -bet;
        items.push({ label: l, bet, res: refund ? '和局退回' : hit ? '中' : '不中', odds: ot, profit, rate: 0 });
        out.steps.push(`${l}：下注 ${bet} → ${refund ? '和局退回本金，输赢 0' : hit ? `赢 ${bet} × ${o} = ${fx(profit)}，返还 ${fx(bet + profit)}` : `输 ${bet}`}`);
      });
      betSettle(items, out);
      const bb = num(bets.b) || 0, pb = num(bets.p) || 0;
      let valid = out.totals.stake;
      if (win === 't') { valid -= bb + pb; out.steps.push(`有效投注：和局时庄、闲下注不计 → ${fx(out.totals.stake)} − ${fx(bb + pb)} = ${fx(valid)}`); }
      else if (bb && pb) { valid = valid - bb - pb + Math.abs(bb - pb); out.steps.push(`有效投注：同时押庄闲只计差额 |${bb} − ${pb}| = ${fx(Math.abs(bb - pb))} → ${fx(valid)}`); }
      out.totals.valid = valid;
      out.steps.push(`合计：投注 ${fx(out.totals.stake)}，派彩（含本金）${fmt(out.totals.payout)}，盈亏 ${fmt(out.totals.pnl)}；本游戏不抽水`);
      return out;
    },
  });

  /* ---------- 万人推筒子 ---------- */
  const TZ_DOORS = [['s', '上门'], ['t', '天门'], ['x', '下门']];
  const TZ_CORNERS = [['sj', '上角', ['s', 't']], ['xj', '下角', ['t', 'x']], ['q', '桥', ['s', 'x']]];
  const tzEval = s => {
    const p = B.parseTiles(s, 2);
    if (p.error) return { error: p.error };
    if (p.tiles.length !== 2) return { error: '应为 2 张牌' };
    const e = B.tuitong(p.tiles); e.disp = p.tiles.map(B.tileTxt).join(' '); e.tiles = p.tiles; return e;
  };
  G.push({
    id: 'wrtz', name: '万人推筒子', group: '百人',
    rules: [
      { t: '用牌', p: ['单一色筒子牌（一筒到九筒各 4 张，共 36 张）+ 白皮 4 张，共 40 张，每局重新洗牌。'] },
      { t: '投注', p: ['下注区域 6 个：上门、天门、下门、上角、下角、桥，可同时下多个区域。', '发牌：掷 2 颗骰子，从「上门」逆时针数到对应位置开始发牌；庄家、上门、天门、下门各 2 张。'] },
      { t: '庄闲输赢', p: ['庄家分别与上门、天门、下门比较：该门的牌大于庄家则该门赢。', '上角（上门 + 天门）、下角（天门 + 下门）、桥（上门 + 下门）：两个相邻位置都大于庄家为赢；只有一个大于庄家为和，退还下注；其他为输。'] },
      { t: '牌型大小', p: ['豹子（两张相同）> 二八杠（二筒 + 八筒）> 9 点 > 8 点 > … > 1 点 > 0 点。', '点数 = 两张相加取个位。白板算 10 点。', '牌型或点数相同时，比较两张中点数较大的牌；仍相同则庄家赢。'] },
      { t: '限红（每个下注区）', table: tbl(['房间', '限红'], [['体验房', '2 ~ 100'], ['初级房', '20 ~ 1000'], ['中级房', '200 ~ 10000'], ['高级房', '500 ~ 25000']]) },
      { t: '结算', p: ['抽水：赢家所赢金额 5%。有效投注 = 玩家总下注 − 和局区域退还的金额。', '⚠ 待注单验证：各区域 1 赔 1；白板在点数计算中算 10 点（个位 0）。'] },
    ],
    inputs: [
      { type: 'cardsField', key: 'banker', label: '庄家牌', tiles: true, tk: 'tz' },
      ...TZ_DOORS.map(([k, l]) => ({ type: 'cardsField', key: 'h_' + k, label: l + '的牌', tiles: true, tk: 'tz' })),
      { type: 'bets', key: 'bets', label: '玩家下注', points: [...TZ_DOORS, ...TZ_CORNERS].map(([k, l]) => ({ k, l })) },
      { type: 'slip', fields: [...SLIP_TOTAL, { key: 'valid', label: '有效投注' }] },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const bk = tzEval(v.banker || '');
      if (bk.error) { out.warns.push('庄家牌：' + bk.error); return out; }
      out.steps.push(`庄家：${bk.disp} → <b>${bk.name}</b>`);
      const res = {}; const all = [...bk.tiles];
      for (const [k, l] of TZ_DOORS) {
        const e = tzEval(v['h_' + k] || '');
        if (e.error) { out.warns.push(`${l}：${e.error}`); return out; }
        all.push(...e.tiles);
        res[k] = cmpKey(e.key, bk.key) > 0;
        out.steps.push(`${l}：${e.disp} → <b>${e.name}</b><span class="dim">　${e.how}</span> → ${res[k] ? '大于庄家，赢' : '不大于庄家，输'}`);
      }
      const cnt = {}; all.forEach(t => cnt[t] = (cnt[t] || 0) + 1);
      Object.keys(cnt).forEach(t => { if (cnt[t] > 4) out.warns.push(`${B.tileTxt(+t)} 出现 ${cnt[t]} 张（每种只有 4 张）`); });
      const bets = v.bets || {}; const items = []; let refund = 0;
      TZ_DOORS.forEach(([k, l]) => {
        const bet = num(bets[k]) || 0; if (!bet) return;
        items.push({ label: l, bet, res: res[k] ? '赢' : '输', odds: '1:1', profit: res[k] ? bet : -bet, rate: 0.05 });
      });
      TZ_CORNERS.forEach(([k, l, [a, b]]) => {
        const bet = num(bets[k]) || 0; if (!bet) return;
        const n = (res[a] ? 1 : 0) + (res[b] ? 1 : 0);
        if (n === 1) refund += bet;
        items.push({ label: l, bet, res: n === 2 ? '赢' : n === 1 ? '和（退还）' : '输', odds: '1:1', profit: n === 2 ? bet : n === 1 ? 0 : -bet, rate: 0.05 });
        out.steps.push(`${l}（${TZ_DOORS.find(x => x[0] === a)[1]} + ${TZ_DOORS.find(x => x[0] === b)[1]}）：${n} 门大于庄家 → ${n === 2 ? '赢' : n === 1 ? '和，退还下注' : '输'}`);
      });
      betSettle(items, out);
      out.totals.valid = out.totals.stake - refund;
      out.steps.push(`抽水 = 各赢区赢额 × 5%，共 ${fx(out.totals.rake)}；盈亏 ${fmt(out.totals.pnl)}；有效投注 = ${fx(out.totals.stake)} − 和局退还 ${fx(refund)} = ${fx(out.totals.valid)}`);
      return out;
    },
  });

  /* ---------- 奔驰宝马 ---------- */
  const CARS = [['ferrari', '法拉利', 40], ['lambo', '兰博基尼', 25], ['maserati', '玛莎拉蒂', 15], ['porsche', '保时捷', 10], ['lexus', '雷克萨斯', 5], ['vw', '大众', 5], ['benz', '奔驰', 5], ['bmw', '宝马', 5]];
  G.push({
    id: 'bcbm', name: '奔驰宝马', group: '转盘',
    rules: [
      { t: '玩法', p: ['每局 20 秒押注时间，可押任意下注点；押注结束后开奖，灯光转动圈数不定，最终停留位置即开奖结果。押中时下注分值乘以倍数返还。', '共 8 个下注点，可同时任意押注。按赔率赔付，不抽水。'] },
      { t: '结算公式', p: ['A = 本局开奖点倍数；X = 玩家在该开奖点下注；Y = 玩家本局总下注。', '玩家中奖所赢 = A × X − Y。'] },
      { t: '倍数', table: tbl(['下注点', '倍数'], CARS.map(c => [c[1], c[2]])) },
      { t: '下注点最高限额', table: tbl(['下注点', '体验房', '初级房', '中级房', '高级房'], [['法拉利', '150', '250', '500', '1000'], ['兰博基尼', '200', '350', '600', '1500'], ['玛莎拉蒂', '250', '450', '700', '2000'], ['保时捷', '300', '550', '800', '2500'], ['雷克萨斯 / 大众 / 奔驰 / 宝马', '900', '1500', '3000', '6000']]) },
    ],
    inputs: [
      { type: 'select', key: 'hit', label: '开奖结果', options: CARS.map(c => [c[0], c[1]]) },
      { type: 'bets', key: 'bets', label: '玩家下注', points: CARS.map(c => ({ k: c[0], l: c[1] })) },
      { type: 'slip', fields: SLIP_TOTAL },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const hit = CARS.find(c => c[0] === (v.hit || 'ferrari'));
      out.steps.push(`开奖：<b>${hit[1]}</b>（${hit[2]} 倍）`);
      const bets = v.bets || {}; let Y = 0, AX = 0;
      out.cols = [{ key: 'pt', label: '下注点' }, { key: 'bet', label: '下注 X', money: 1 }, { key: 'res', label: '结果' }, { key: 'odds', label: '倍数 A' }, { key: 'win', label: 'A × X', money: 1 }];
      CARS.forEach(([k, l, o]) => {
        const bet = num(bets[k]) || 0; if (!bet) return;
        Y += bet; const w = k === hit[0] ? o * bet : 0; AX += w;
        out.rows.push({ cells: { pt: l, bet, res: w ? '中' : '不中', odds: o, win: w } });
        if (w) out.steps.push(`${l}：${o} × ${bet} = ${fx(w)}`);
      });
      out.totals = { stake: Y, payout: AX, rake: 0, pnl: AX - Y };
      out.steps.push(`所赢 = A × X − Y = ${fx(AX)} − ${fx(Y)} = ${fmt(AX - Y)}`);
      return out;
    },
  });

  /* ---------- 多福多财（243 路老虎机） ---------- */
  // 赔付为「总投注的倍数」：帮助页以总投注 2.5 显示，换算成倍数
  const DF = [['boat', '宝船', [1.2, 2.4, 10]], ['phoenix', '凤凰', [0.6, 1.2, 6]], ['turtle', '金龟', [0.4, 1, 5]], ['ingot', '元宝', [0.3, 0.6, 3]], ['coin', '铜钱', [0.1, 0.2, 1.5]],
    ['A', 'A', [0.1, 0.2, 1]], ['K', 'K', [0.1, 0.2, 1]], ['Q', 'Q', [0.1, 0.2, 1]], ['J', 'J', [0.1, 0.2, 1]], ['10', '10', [0.1, 0.2, 1]], ['9', '9', [0.1, 0.2, 1]]];
  const DF_ALIAS = { 船: 'boat', 宝船: 'boat', 凤: 'phoenix', 凤凰: 'phoenix', 龟: 'turtle', 金龟: 'turtle', 乌龟: 'turtle', 元宝: 'ingot', 金元宝: 'ingot', 钱: 'coin', 铜钱: 'coin', 钱袋: 'coin', 福: 'W', 百搭: 'W', WILD: 'W', W: 'W', 聚宝盆: 'S', 金币: 'S', 散: 'S', SCATTER: 'S', S: 'S', A: 'A', K: 'K', Q: 'Q', J: 'J', 10: '10', 9: '9' };
  const dfName = k => k === 'W' ? '福(Wild)' : k === 'S' ? 'Scatter' : DF.find(d => d[0] === k)[1];
  G.push({
    id: 'dfdc', name: '多福多财', group: '电子',
    rules: [
      { t: 'Wild / Scatter', p: ['Wild「福」：可替代除 Scatter 以外的所有图标达成连线，仅出现在第 2、3、4、5 轮。画面出现福时会收集福蝠入奖池，有机会触发红利游戏。', 'Scatter：画面出现 3 / 4 / 5 个，获得 10 / 15 / 20 次免费旋转。'] },
      { t: '赔付表（总投注 ¥2.5 时）', table: tbl(['图标', '5 连', '4 连', '3 连', '= 总投注 ×'], DF.filter((d, i) => i < 6).map(d => [d[0] === 'A' ? 'A / K / Q / J / 10 / 9' : d[1], ...[2, 1, 0].map(i => '¥' + +(d[2][i] * 2.5).toFixed(2)), d[2].slice().reverse().join(' / ')])) },
      { t: '免费游戏', p: ['出现 3 / 4 / 5 个 Scatter → 10 / 15 / 20 次免费旋转。免费游戏内没有 A、K、Q、J、10、9 图标。', '免费游戏中可再触发，每次再触发增加 10 次，最多 60 次。'] },
      { t: '奖励游戏', p: ['盘面出现「福」即有机会获得红利游戏：点击金币翻牌收集，相同奖项图标收集到 3 个即获得对应奖项；30 秒未完成由系统自动翻牌。'] },
      { t: '243 路', p: ['转轮从左至右连续出现 3 个以上相同图标（每轮任一位置皆可）即依赔率得分。', '得分 = 该图标赔率 × 路数；路数 = 每一轮中该图标（含 Wild）出现个数相乘。', '游戏出现故障时，所有赔分和游戏都视为无效。', '⚠ 待注单验证：多个图标同时中奖时得分相加；赔付金额随总投注等比例换算。'] },
    ],
    inputs: [
      { type: 'num', key: 'bet', label: '总投注' },
      { type: 'select', key: 'free', label: '本局类型', options: [['0', '一般旋转'], ['1', '免费旋转（不扣投注）']] },
      ...[1, 2, 3, 4, 5].map(i => ({ type: 'text', key: 'r' + i, label: `第 ${i} 轮（上→下）`, hint: '如 宝船 A 福' })),
      { type: 'slip', fields: [{ key: 'stake', label: '投注' }, { key: 'payout', label: '赢分 / 派彩' }, { key: 'pnl', label: '盈亏' }] },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const bet = num(v.bet); if (isNaN(bet)) { out.warns.push('请填写总投注'); return out; }
      const reels = [];
      for (let i = 1; i <= 5; i++) {
        const toks = String(v['r' + i] || '').toUpperCase().replace(/[，,、;；|/]/g, ' ').trim().split(/\s+/).filter(Boolean);
        if (!toks.length) { out.warns.push(`请输入第 ${i} 轮的图标`); return out; }
        const ks = [];
        for (const t of toks) { const k = DF_ALIAS[t]; if (!k) { out.warns.push(`第 ${i} 轮：看不懂「${t}」（可用：宝船 凤凰 金龟 元宝 铜钱 A K Q J 10 9 福 聚宝盆）`); return out; } ks.push(k); }
        if (i === 1 && ks.includes('W')) out.warns.push('第 1 轮出现「福」：规则写明 Wild 只出现在第 2~5 轮，请检查输入');
        reels.push(ks);
      }
      out.steps.push('盘面：' + reels.map((r, i) => `第${i + 1}轮［${r.map(dfName).join('、')}］`).join(' '));
      const unit = bet;
      out.cols = [{ key: 'pt', label: '图标' }, { key: 'n', label: '连线轮数' }, { key: 'ways', label: '路数' }, { key: 'odds', label: '赔率(×总投注)' }, { key: 'win', label: '得分', money: 1 }];
      let total = 0;
      DF.forEach(([k, l, pay]) => {
        let n = 0, ways = 1; const per = [];
        for (let i = 0; i < 5; i++) {
          const c = reels[i].filter(x => x === k || (i > 0 && x === 'W')).length;
          if (!c) break; ways *= c; n++; per.push(c);
        }
        if (n < 3) return;
        const o = pay[n - 3]; const w = o * unit * ways; total += w;
        out.rows.push({ cells: { pt: l, n: n + ' 连', ways, odds: o, win: w } });
        out.steps.push(`${l}：前 ${n} 轮每轮个数（含福）${per.join(' × ')} = ${ways} 路 → ${o} × 总投注 ${bet} × ${ways} = ${fx(w)}`);
      });
      const sc = reels.flat().filter(x => x === 'S').length;
      if (sc >= 3) out.steps.push(`Scatter ${sc} 个 → 触发 ${({ 3: 10, 4: 15 })[sc] || 20} 次免费旋转`);
      if (!out.rows.length) out.steps.push('没有 3 连以上的图标，本局不得分');
      const stake = v.free === '1' ? 0 : bet;
      out.totals = { stake, payout: total, pnl: total - stake };
      out.steps.push(`盈亏 = 得分 ${fx(total)} − 投注 ${fx(stake)}${v.free === '1' ? '（免费旋转不扣投注）' : ''} = ${fmt(total - stake)}`);
      out.warns.push('⚠ 待注单验证：多个图标同时中奖时得分相加；赔付随总投注等比例换算。');
      return out;
    },
  });

  /* ---------- 捕鱼大亨 ---------- */
  const FISH = [[2, '2X 鱼'], [3, '3X 鱼'], [4, '4X 鱼'], [5, '5X 鱼'], [6, '6X 鱼'], [7, '7X 鱼'], [8, '8X 鱼'], [9, '9X 海星'], [10, '10X 鱼'], [12, '12X 鱼'], [15, '15X 鱼'], [18, '18X 魟鱼'], [20, '20X 河豚'], [25, '25X 水母'], [30, '30X 海龟'], [40, '40X 剑鱼'], [50, '50X 狮子鱼'], [80, '80X 银锤头鲨'], [100, '100X 金锤头鲨']];
  const SPECIAL = [['lantern', '鱼王·灯笼鱼 50~150X', 50, 150], ['whale', '蓝鲸 100~300X', 100, 300], ['pearl', '珍珠抽抽乐 2~1000X', 2, 1000], ['chest', '藏宝箱 40~200X', 40, 200], ['crab', '螃蟹机关炮 10X + 免费子弹', 10, 10]];
  G.push({
    id: 'byd', name: '捕鱼大亨', group: '电子',
    rules: [
      { t: '玩法规则', p: ['多人捕鱼游戏，子弹路径取决于大炮方向；点击屏幕开炮，长按连续发炮。', '击杀成功后获得奖励 = 大炮底分 × 鱼种赔率倍数。本游戏不抽水。', '点击炮台左右的加减按钮可切换子弹底分；每位玩家场上子弹最多 10 颗，每颗可有不同押分；调整押分不会改变已发射子弹的押分。', '子弹碰到画面边界会反弹，直到碰撞到任何鱼种才产生结果。如遇断线，系统返还玩家场上子弹与押分。'] },
      { t: '鱼种倍率', table: tbl(['倍率', '鱼种'], FISH.map(f => [f[0] + 'X', f[1].replace(/^\d+X\s*/, '')])) },
      { t: '特殊鱼种', table: tbl(['名称', '奖励', '断线处理'], [['鱼王 - 灯笼鱼', '随机 50 ~ 150 倍', '—'], ['海洋霸主 - 蓝鲸', '玩家合作攻击，有机会取得 100 ~ 300 倍，直到蓝鲸离开', '—'], ['深海秘宝 - 珍珠抽抽乐', '捕获珍珠或每发子弹击中任何鱼种都有机会触发，2 ~ 1000 倍', '系统协助选择最左边的珍珠'], ['深海夺宝 - 藏宝箱', '触发转轮，选择幸运位置，40 ~ 200 倍', '系统协助选择转轮中间位置'], ['特殊武器 - 螃蟹机关炮', '10 倍基本奖励 + 随机 20 ~ 100 发免费子弹；用免费子弹再次击中可累积子弹，无上限', '返还得分（免费子弹数量 × 押分）']]) },
      { t: '介面', p: ['炮分调整：加减炮座押分（拥有机关炮时无法使用）。自动射击：连续发炮。瞄准锁定：无视其他鱼的阻挡，攻击选定目标。'] },
    ],
    inputs: [
      { type: 'seats', key: 'shots', rows: 3, cols: [
        { key: 'id', label: '备注', type: 'text', w: 80, hint: '如 第1发' },
        { key: 'shot', label: '炮分（押分）', type: 'num', w: 70 },
        { key: 'fish', label: '击中鱼种', type: 'select', w: 190, options: [['miss', '未击杀'], ...FISH.map(f => ['f' + f[0], f[1]]), ...SPECIAL.map(s => [s[0], s[1]])] },
        { key: 'mult', label: '实得倍数', type: 'num', w: 70, hint: '特殊鱼种的随机倍数' },
        { key: 'free', label: '免费子弹', type: 'select', options: ['否', '是'], w: 58 },
        { key: 's_payout', label: '派彩', type: 'num', slip: true },
      ] },
      { type: 'slip', fields: [{ key: 'stake', label: '总押分' }, { key: 'payout', label: '总派彩' }, { key: 'pnl', label: '盈亏' }] },
    ],
    compute(v) {
      const out = { cols: [], rows: [], steps: [], warns: [], totals: null };
      const rows = (v.shots || []).filter(r => String(r.shot ?? '').trim());
      if (!rows.length) { out.warns.push('请输入至少一发子弹的炮分'); return out; }
      out.cols = [{ key: 'who', label: '子弹' }, { key: 'bet', label: '炮分', money: 1 }, { key: 'fish', label: '鱼种' }, { key: 'odds', label: '倍数' }, { key: 'payout', label: '派彩', cmp: 's_payout', money: 1 }];
      let stake = 0, pay = 0;
      out.steps.push('奖励 = 大炮底分（押分）× 鱼种倍率；不抽水。免费子弹不扣押分。');
      rows.forEach((r, i) => {
        const shot = num(r.shot) || 0; const f = r.fish || 'miss';
        let m = 0, name = '未击杀';
        if (f[0] === 'f' && f !== 'free') { m = +f.slice(1); name = FISH.find(x => x[0] === m)[1]; }
        const sp = SPECIAL.find(s => s[0] === f);
        if (sp) {
          name = sp[1]; const um = num(r.mult);
          if (sp[0] === 'crab') m = 10;
          else if (isNaN(um)) { out.warns.push(`第 ${i + 1} 行：${sp[1]} 的倍数是随机的，请填「实得倍数」`); m = 0; }
          else { m = um; if (um < sp[2] || um > sp[3]) out.warns.push(`第 ${i + 1} 行：${sp[1]} 倍数 ${um} 超出规则范围 ${sp[2]}~${sp[3]}`); }
        }
        const cost = r.free === '是' ? 0 : shot; stake += cost;
        const w = shot * m; pay += w;
        const who = esc(r.id || `第 ${i + 1} 发`);
        out.rows.push({ src: r, cells: { who, bet: shot, fish: name, odds: m ? m + 'X' : '—', payout: w } });
        out.steps.push(`${who}：押分 ${shot}${r.free === '是' ? '（免费子弹）' : ''} → ${m ? `${name}，${shot} × ${m} = ${fx(w)}` : '未击杀，0'}`);
      });
      out.totals = { stake, payout: pay, pnl: pay - stake };
      out.steps.push(`合计：总押分 ${fx(stake)}，总派彩 ${fx(pay)}，盈亏 ${fmt(pay - stake)}`);
      return out;
    },
  });


  /* =========================================================
     房间（大厅入口截图）：[房间, 底注, 准入]；底注为 null 者只显示资讯
     ========================================================= */
  const R6 = (b, e) => ['体验房', '初级房', '中级房', '高级房', '至尊房', '王者房'].map((n, i) => [n, b[i], e[i]]);
  const LOBBY = {
    qznn: R6([1, 4, 10, 30, 100, 300], [6, 24, 60, 180, 600, 1800]),
    tbnn: R6([1, 4, 10, 30, 100, 300], [6, 24, 60, 180, 600, 1800]),
    kszqznn: R6([2, 5, 15, 50, 200, 500], [12, 30, 90, 300, 1200, 3000]),
    ksizqznn: R6([2, 5, 15, 50, 200, 500], [12, 30, 90, 300, 1200, 3000]),
    lznn: R6([0.2, 0.6, 1, 2, 5, 10], [40, 120, 500, 1000, 3000, 6000]),
    sg: R6([1, 4, 10, 30, 100, 300], [8, 32, 80, 240, 800, 2400]),
    ebg: R6([1, 5, 20, 50, 200, 500], [3, 15, 60, 150, 600, 1500]),
    dtnn: R6([5, 20, 100, 200, 500, 1000], [30, 120, 600, 1200, 3000, 6000]),
    pj: R6([1, 4, 10, 30, 100, 300], [4, 16, 40, 120, 400, 1200]),
  };
  const LOBBY_INFO = { // 没有底注的游戏：大厅显示的资讯
    bj: tbl(['房间', '底注', '准入'], [['体验房', '3', '6'], ['初级房', '10', '20'], ['中级房', '30', '60'], ['高级房', '100', '200']]),
    wrtz: tbl(['房间', '准入'], [['体验房', '2'], ['初级房', '20'], ['中级房', '200'], ['高级房', '500']]),
    wrjh: tbl(['房间', '限红'], [['体验房', '5 ~ 250'], ['初级房', '50 ~ 2500'], ['中级房', '200 ~ 12000'], ['高级房', '500 ~ 30000']]),
    sicbo: tbl(['房间', '限红'], [['体验房', '5 ~ 800'], ['初级房', '50 ~ 3000'], ['中级房', '100 ~ 10000'], ['高级房', '200 ~ 40000']]),
    lhd: tbl(['房间', '限红'], [['体验房', '4 ~ 250'], ['初级房 / 中级房 / 高级房', '（大厅截图未显示）']]),
    bjl: tbl(['房间', '限红'], [['体验房', '4 ~ 250'], ['初级房 / 中级房 / 高级房', '见「限红」表']]),
    bcbm: tbl(['房间', '准入', '限额'], [['体验房', '2', '2 ~ 900'], ['初级房', '10', '10 ~ 1000'], ['中级房', '50', '50 ~ 3000'], ['高级房', '200', '200 ~ 6000']]),
    byd: tbl(['渔场', '场次'], [['近海渔场', '0.1 元场'], ['远洋渔场', '1 元场'], ['皇家渔场', '10 元场']]),
  };
  G.forEach(g => {
    const rooms = LOBBY[g.id];
    if (rooms) {
      g.rooms = rooms;
      g.rules = [...g.rules, { t: '房间底注（大厅入口）', table: tbl(['房间', '底注', '准入'], rooms.map(r => [r[0], String(r[1]), String(r[2])])), note: '核算页选房间会自动带入底注；截图辨识到房间名称时也会自动选择。' }];
      const i = g.inputs.findIndex(f => f.key === 'base');
      g.inputs = [...g.inputs.slice(0, i), { type: 'room', key: 'room', label: '房间' }, ...g.inputs.slice(i)];
    } else if (LOBBY_INFO[g.id]) g.rules = [...g.rules, { t: '房间（大厅入口）', table: LOBBY_INFO[g.id] }];
  });
  // 注单样本：游戏代码 kcqiangzhuangniuniu4 = 看四张抢庄牛牛（体验房底注 2 与注单金额吻合）
  const q4 = G.find(g => g.id === 'ksizqznn'), q1 = G.find(g => g.id === 'qznn');
  q4.code = 'kcqiangzhuangniuniu4';
  q4.sample = { ...JSON.parse(JSON.stringify(q1.sample)), room: '体验房', base: '2' };
  // 抢庄牛牛自己的注单样本（初级房，底注 4）
  q1.sample = {
    room: '初级房', base: '4', mult: 'qz',
    seats: [
      { id: '6136598', hand: '♠10 ♥Q ♠9 ♦A ♦5', role: '闲', grab: 1, bet: 1, s_type: '牛五', s_stake: 36, s_payout: 0, s_rake: 0, s_pnl: -36 },
      { id: '10154273', hand: '♣7 ♣Q ♦J ♥A ♠A', role: '闲', grab: 0, bet: 1, s_type: '无牛', s_stake: 36, s_payout: 0, s_rake: 0, s_pnl: -36 },
      { id: '8933659', hand: '♣9 ♣A ♦3 ♦7 ♦Q', role: '庄', grab: 3, bet: 0, s_type: '牛牛', s_stake: 612, s_payout: 1193.4, s_rake: 30.6, s_pnl: 581.4 },
      { id: '3096425', hand: '♠4 ♥8 ♣8 ♦4 ♠J', role: '闲', grab: 2, bet: 15, s_type: '牛四', s_stake: 540, s_payout: 0, s_rake: 0, s_pnl: -540 },
    ],
  };

  global.BC_GAMES = G;
  global.BC_ROOMS = ROOMS;
})(window);
