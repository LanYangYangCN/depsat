// L3：穷举基准 —— 与 DFS 求解器完全独立的第二条实现路径。
//
// DFS 做的是「需求传播 + 回溯」；这里做的是最笨的事：把 registry 里每个包名
// 依次指派为「不选」或「某个版本」，枚举全部 (版本数+1) 的笛卡尔积，逐个全量检查约束。
// 两条路径共享的只有 semver 判定（testVersion）—— 它由 crosscheck 门禁拿 npm 的 semver 当外部基准。
//
// 只对小系统启用：赋值总数超过 limit 就返回 skipped（不是「一致」，是「没查」）。
import { testVersion } from './semver.mjs';
import { solutionKey } from './model.mjs';

export const DEFAULT_BRUTE_LIMIT = 50000;

export function bruteCheck(system, { limit = DEFAULT_BRUTE_LIMIT } = {}) {
  const names = [...system.registry.keys()].sort();
  let product = 1;
  let over = false;
  for (const n of names) {
    product *= system.registry.get(n).length + 1;
    if (product > limit) { over = true; break; }
  }
  if (over) {
    return {
      status: 'skipped',
      reason: `赋值总数超过穷举上限 ${limit}（包 ${names.length} 个）`,
      assignments: null,
      count: null,
      solutions: [],
    };
  }

  // 预计算每条约束对每个版本的判定（与 testVersion 同语义：含预发布排除规则）
  const rootAllowed = system.roots.map((r) => {
    const reg = system.registry.get(r.name) ?? [];
    return { name: r.name, allowed: new Set(reg.filter((v) => testVersion(v.version, r.range).matched).map((v) => v.text)) };
  });
  const edgeAllowed = system.edges.map((e) => {
    const reg = system.registry.get(e.dep) ?? [];
    return {
      sourceName: e.sourceName,
      sourceText: e.sourceText,
      dep: e.dep,
      allowed: new Set(reg.filter((v) => testVersion(v.version, e.range).matched).map((v) => v.text)),
    };
  });

  const assign = new Map(); // 包名 → 版本条目（null = 不选）
  const solutions = [];

  // 解是闭包：选中的包必须都能从根经依赖边到达（不允许「多装」一个没人要的包）。
  const edgesBySource = new Map();
  for (const e of system.edges) {
    if (!edgesBySource.has(e.sourceKey)) edgesBySource.set(e.sourceKey, []);
    edgesBySource.get(e.sourceKey).push(e);
  }

  const check = () => {
    for (const r of rootAllowed) {
      const a = assign.get(r.name);
      if (!a || !r.allowed.has(a.text)) return false;
    }
    for (const e of edgeAllowed) {
      const a = assign.get(e.sourceName);
      if (!a || a.text !== e.sourceText) continue; // 来源版本没被选中 → 这条边不生效
      const d = assign.get(e.dep);
      if (!d || !e.allowed.has(d.text)) return false;
    }
    const reachable = new Set();
    const queue = [];
    for (const r of system.roots) {
      if (!reachable.has(r.name)) { reachable.add(r.name); queue.push(r.name); }
    }
    while (queue.length > 0) {
      const n = queue.pop();
      const a = assign.get(n);
      if (!a) continue;
      for (const e of edgesBySource.get(`${n}@${a.text}`) ?? []) {
        if (!reachable.has(e.dep)) { reachable.add(e.dep); queue.push(e.dep); }
      }
    }
    for (const [n, a] of assign) {
      if (a && !reachable.has(n)) return false;
    }
    return true;
  };

  const snapshot = () => {
    const out = {};
    for (const n of names) {
      const a = assign.get(n);
      if (a) out[n] = a.text;
    }
    return out;
  };

  const rec = (i) => {
    if (i === names.length) {
      if (check()) solutions.push(snapshot());
      return;
    }
    const name = names[i];
    assign.set(name, null);
    rec(i + 1);
    for (const v of system.registry.get(name)) {
      assign.set(name, v);
      rec(i + 1);
    }
    assign.delete(name);
  };
  rec(0);

  solutions.sort((a, b) => {
    const ka = solutionKey(a);
    const kb = solutionKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  return { status: 'done', assignments: product, count: solutions.length, solutions };
}
