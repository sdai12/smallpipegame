// 关卡校验脚本：node tools/check-levels.js
// 从 index.html 中读取关卡数据，穷举所有可行解，确认：
//  1) 每关用托盘里有的水管（不限量）一定能接通；
//  2) 关卡里写好的“参考答案”（提示按钮用）确实能接通；
//  3) 统计有多少种解法、其中有几种会用到 / 绕开固定弯管（只是参考信息，不算错误）。
//     大棋盘（如 6×6）的接法多到数不完，所以最多只搜 STEP_BUDGET 步，数到多少算多少。
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\*LEVELS\*\/([\s\S]*?)\/\*END_LEVELS\*\//);
if (!m) { console.error('index.html 中找不到 /*LEVELS*/ 标记'); process.exit(1); }
const LEVELS = eval(m[1]);

const DR = [-1, 0, 1, 0], DC = [0, 1, 0, -1];
const BASE = { I: [0, 2], L: [0, 1], T: [1, 2, 3] };
const ROTS = { I: [0, 1], L: [0, 1, 2, 3], T: [0, 1, 2, 3] };
const open = (t, r) => BASE[t].map(s => (s + r) % 4);
const key = (r, c) => r + ',' + c;

const STEP_BUDGET = 3e6;
function solve(L, limit = 5000) {
  let steps = 0;
  const rocks = new Set((L.rocks || []).map(([r, c]) => key(r, c)));
  const fixed = new Map((L.fixed || []).map(f => [key(f.r, f.c), f]));
  const sinks = L.sinks.map(s => ({ ...s, k: key(s.r + DR[s.side], s.c + DC[s.side]) }));
  const inv = {};
  for (const t of L.pieces) inv[t] = Infinity; // 水管不限量
  const sols = [];
  const assign = new Map(); // key -> {t, rot, fixed}

  function rec(ends, reached) {
    if (sols.length >= limit || ++steps > STEP_BUDGET) return;
    if (!ends.length) {
      if (reached.size === sinks.length) sols.push(new Map(assign));
      return;
    }
    const [r, c, from] = ends[0];
    const rest = ends.slice(1);
    const k = key(r, c);
    if (r < 0 || c < 0 || r >= L.rows || c >= L.cols) {
      const s = sinks.find(s => s.k === k && (s.side + 2) % 4 === from);
      if (!s) return; // 漏到边框外
      const nr = new Set(reached); nr.add(s.k);
      return rec(rest, nr);
    }
    if (rocks.has(k)) return;
    const have = assign.get(k);
    if (have) {
      if (!open(have.t, have.rot).includes(from)) return;
      return rec(rest, reached);
    }
    const f = fixed.get(k);
    const options = [];
    if (f) for (const rot of ROTS[f.type]) options.push({ t: f.type, rot, fixed: true });
    else for (const t of Object.keys(inv)) if (inv[t] > 0) for (const rot of ROTS[t]) options.push({ t, rot, fixed: false });
    for (const o of options) {
      const os = open(o.t, o.rot);
      if (!os.includes(from)) continue;
      if (!o.fixed) inv[o.t]--;
      assign.set(k, o);
      const next = os.filter(s => s !== from).map(s => [r + DR[s], c + DC[s], (s + 2) % 4]);
      rec(rest.concat(next), reached);
      assign.delete(k);
      if (!o.fixed) inv[o.t]++;
    }
  }
  const s = L.source;
  rec([[s.r, s.c, s.side]], new Set());
  sols.partial = steps > STEP_BUDGET || sols.length >= limit;
  return sols;
}

// 用与游戏相同的规则检查一个具体摆法（参考答案）
function flowOK(L, cells) {
  const rocks = new Set((L.rocks || []).map(([r, c]) => key(r, c)));
  const sinks = L.sinks.map(s => key(s.r + DR[s.side], s.c + DC[s.side]));
  const got = new Set();
  const seen = new Set();
  const q = [[L.source.r, L.source.c, L.source.side]];
  while (q.length) {
    const [r, c, from] = q.shift();
    const k = key(r, c);
    if (r < 0 || c < 0 || r >= L.rows || c >= L.cols) {
      if (!sinks.includes(k)) return 'leak-edge ' + k;
      got.add(k); continue;
    }
    if (rocks.has(k)) return 'leak-rock ' + k;
    const p = cells.get(k);
    if (!p || !open(p.t, p.rot).includes(from)) return 'leak ' + k;
    if (seen.has(k)) continue;
    seen.add(k);
    for (const s of open(p.t, p.rot)) if (s !== from) q.push([r + DR[s], c + DC[s], (s + 2) % 4]);
  }
  return got.size === sinks.length ? 'ok' : 'not all sinks';
}

let bad = false;
LEVELS.forEach((L, i) => {
  const sols = solve(L);
  const fixedKeys = (L.fixed || []).map(f => key(f.r, f.c));
  const useAllFixed = sols.filter(s => fixedKeys.every(k => s.has(k))).length;
  const useNoFixed = sols.filter(s => fixedKeys.every(k => !s.has(k))).length;
  const cells = new Map();
  for (const f of L.fixed || []) cells.set(key(f.r, f.c), { t: f.type, rot: f.rot });
  for (const p of L.solution) cells.set(key(p.r, p.c), { t: p.type, rot: p.rot });
  const ref = flowOK(L, cells);
  // 参考答案只能用托盘里有的水管种类
  const trayOK = L.solution.filter(p => !(L.fixed || []).some(f => f.r === p.r && f.c === p.c))
    .every(p => L.pieces.includes(p.type));
  const fixedNeedTurn = (L.fixed || []).map(f => {
    const want = L.solution.find(p => p.r === f.r && p.c === f.c);
    return want ? (want.rot === f.rot ? '已对齐' : '需旋转') : '不在参考路线上';
  });
  console.log(`第${i + 1}关 ${L.cols}x${L.rows}: 解法数=${sols.length}${sols.partial ? '+（太多，只数了一部分）' : ''}  用到全部固定管=${useAllFixed}  完全绕开固定管=${useNoFixed}  参考答案=${ref}  托盘有这种管=${trayOK}  固定管: ${fixedNeedTurn.join(' / ')}`);
  if (ref !== 'ok' || !trayOK) bad = true; // 参考答案能接通，就说明这关一定有解
});
process.exit(bad ? 1 : 0);
