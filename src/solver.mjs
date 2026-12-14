// L3：DFS 回溯求解器（带前向检查）。
//
// 状态 = 已选中的包名 → 版本；待处理的需求队列 = 根约束 + 已选中版本的依赖边。
// 每一步取队首需求：
//   · 包已选中 → 检查版本是否落在区间内（不在 → 冲突回溯）
//   · 包未选中 → 候选 = registry 里满足**本条区间且满足其余所有同名待处理需求**的版本（升序），逐个尝试
//   · 候选为空 → 记录死路归因（DS104 根无版本 / DS105 缺包 / DS106 依赖区间无版本）
// 队首为空 = 找到一个解。
//
// 两个预算（都计入 nodes）：
//   maxNodes      搜索节点上限 → 达到即停，status='budget'（上层据此弃权，不折叠进「无解」）
//   maxSolutions  解的数量上限 → 达到即停，status='capped'（解「至少这么多个」，未穷举）
// status='exhausted' 才表示搜索空间真的走完了（解的数量精确、无解已穷举）。
//
// 两个受控查询入口（确定性判定用）：
//   match:     (sol) => boolean   —— 只接受满足谓词的解（继续搜到匹配为止；「这个包能不能是某版本」靠它）
//   forbidden: [name, ...]        —— 这些包名不允许被选中
//
// 「解」是闭包：只包含从根经依赖边可达的包。DFS 只给被需求触发的包名赋值，天然满足闭包。
import { testVersion } from './semver.mjs';
import { solutionKey } from './model.mjs';

export function search(system, opts = {}) {
  const maxSolutions = opts.maxSolutions ?? 1;
  const maxNodes = opts.maxNodes ?? 200000;
  const forbidden = opts.forbidden ? new Set(opts.forbidden) : null;
  const match = opts.match ?? null;

  const registry = system.registry;
  const bySource = new Map();
  for (const e of system.edges) {
    if (!bySource.has(e.sourceKey)) bySource.set(e.sourceKey, []);
    bySource.get(e.sourceKey).push(e);
  }

  const solutions = [];
  const deadEnds = [];
  const prerelease = [];
  const deadSeen = new Set();
  const preSeen = new Set();
  const assign = new Map(); // 包名 → { version, text }
  let nodes = 0;
  let status = 'exhausted';

  const addDead = (constraintId, code, detail) => {
    const key = `${constraintId}|${code}`;
    if (deadSeen.has(key)) return;
    deadSeen.add(key);
    deadEnds.push({ constraintId, code, detail });
  };

  const addPrerelease = (constraintId, name, versionText, rangeText) => {
    const key = `${constraintId}|${name}@${versionText}`;
    if (preSeen.has(key)) return;
    preSeen.add(key);
    prerelease.push({ constraintId, name, version: versionText, rangeText });
  };

  const snapshot = () => {
    const out = {};
    for (const name of [...assign.keys()].sort()) out[name] = assign.get(name).text;
    return out;
  };

  const depsOf = (name, text) => {
    const list = bySource.get(`${name}@${text}`) ?? [];
    return list.map((e) => ({
      name: e.dep, range: e.range, rangeText: e.rangeText, constraintId: e.id, kind: 'edge',
    }));
  };

  function dfs(pending) {
    if (status !== 'exhausted') return;
    if (nodes >= maxNodes) { status = 'budget'; return; }
    nodes += 1;

    if (pending.length === 0) {
      const sol = snapshot();
      if (!match || match(sol)) {
        solutions.push(sol);
        if (solutions.length >= maxSolutions) status = 'capped';
      }
      return;
    }

    const req = pending[0];
    const rest = pending.slice(1);
    const reg = registry.get(req.name) ?? [];

    // 预发布排除归因（每条需求只扫一遍该包的 registry；已去重）
    for (const v of reg) {
      if (v.version.prerelease.length === 0) continue;
      if (testVersion(v.version, req.range).reason === 'prerelease-excluded') {
        addPrerelease(req.constraintId, req.name, v.text, req.rangeText);
      }
    }

    if (forbidden && forbidden.has(req.name)) return; // 冲突：该包名被禁止选中

    if (assign.has(req.name)) {
      const cur = assign.get(req.name);
      if (testVersion(cur.version, req.range).matched) dfs(rest);
      return;
    }

    const matchingThis = reg.filter((v) => testVersion(v.version, req.range).matched);
    const others = rest.filter((r) => r.name === req.name);
    const candidates = matchingThis.filter((v) => others.every((r) => testVersion(v.version, r.range).matched));

    if (matchingThis.length === 0) {
      if (req.kind === 'root') {
        if (reg.length === 0) {
          addDead(req.constraintId, 'DS104', `根约束 ${req.name} ${req.rangeText}：registry 里没有包 ${req.name}`);
        } else {
          addDead(req.constraintId, 'DS104', `根约束 ${req.name} ${req.rangeText}：registry 里 ${req.name} 的 ${reg.length} 个版本没有一个落在区间内`);
        }
      } else if (req.kind === 'edge') {
        if (reg.length === 0) {
          addDead(req.constraintId, 'DS105', `依赖边 ${req.constraintId} 指向 registry 里不存在的包 ${req.name}`);
        } else {
          addDead(req.constraintId, 'DS106', `依赖边 ${req.constraintId}：${req.name} 的 ${reg.length} 个版本没有一个落在 ${req.rangeText} 内`);
        }
      }
    }

    for (const cand of candidates) {
      if (status !== 'exhausted') break;
      assign.set(req.name, cand);
      dfs([...rest, ...depsOf(req.name, cand.text)]);
      assign.delete(req.name);
    }
  }

  const rootReqs = system.roots.map((r) => ({
    name: r.name, range: r.range, rangeText: r.rangeText, constraintId: r.id, kind: 'root',
  }));
  dfs(rootReqs);

  solutions.sort((a, b) => {
    const ka = solutionKey(a);
    const kb = solutionKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

  return { status, solutions, nodes, deadEnds, prerelease };
}
