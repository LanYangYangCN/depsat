// L4：无解归因 —— MUS（最小不可满足核心）与 MCS（最小修正集）。
//
// 两条删除法，方向相反，正确性都来自单调性：
//   MUS：从全量约束出发，逐条试删；**删掉后仍不可满足才删**。
//        不可满足对「加约束」向上封闭 → 结束时任何一条都删不掉 = 极小。
//   MCS：从空集出发，逐条试加；**加入后仍可满足才加**，得到极大可满足子集 R；
//        C = 全量 \ R。可满足对「减约束」向下封闭 → 结束时任何一条不在 R 里的约束
//        加回去都会破坏可满足性 → C 极小（少移除任何一条都仍无解）。
//
// 注意 MCS 不是「逐个试删、删完还可满足就删」—— 那个贪心在两条根约束直接冲突时
// 会给出 {r1, r2}（不是极小：删任意一条就够）。必须从空集往上长。
//
// 预算：每一次子集判定都是一次 search(maxSolutions=1, maxNodes)。某次判定耗尽预算 →
// 该侧标记 proven=false，只给出「一个不可满足子集 / 一个修正集」，不声称极小（DS302）。
import { search } from './solver.mjs';

export function analyzeCore(system, { maxNodes = 200000 } = {}) {
  const constraints = system.constraints;
  if (constraints.length === 0) {
    return { mus: null, mcs: null, nodes: 0 };
  }

  const subset = (keep) => ({
    registry: system.registry,
    roots: system.roots.filter((r) => keep.has(r.id)),
    edges: system.edges.filter((e) => keep.has(e.id)),
    constraints: constraints.filter((c) => keep.has(c.id)),
  });
  const sat = (keep) => search(subset(keep), { maxSolutions: 1, maxNodes });

  // ── MUS ────────────────────────────────────────────────────────
  let keep = new Set(constraints.map((c) => c.id));
  let musProven = true;
  let musNodes = 0;
  for (const c of constraints) {
    if (!keep.has(c.id)) continue;
    if (keep.size <= 1) break; // 只剩一条：删掉后是空系统（可满足），不可能再删
    const trial = new Set(keep);
    trial.delete(c.id);
    const r = sat(trial);
    musNodes += r.nodes;
    if (r.status === 'budget') { musProven = false; break; }
    if (r.solutions.length === 0) keep = trial;
  }
  const musIds = constraints.filter((c) => keep.has(c.id)).map((c) => c.id);

  // ── MCS（极大可满足子集 R 的补集）──────────────────────────────
  let R = new Set();
  let mcsProven = true;
  let mcsNodes = 0;
  for (const c of constraints) {
    const trial = new Set(R);
    trial.add(c.id);
    const r = sat(trial);
    mcsNodes += r.nodes;
    if (r.status === 'budget') { mcsProven = false; break; }
    if (r.solutions.length > 0) R = trial;
  }
  const mcsIds = constraints.filter((c) => !R.has(c.id)).map((c) => c.id);
  if (mcsProven && mcsIds.length === 0) mcsProven = false; // 全量可满足就不是「修正集」——不该发生

  return {
    mus: { ids: musIds, size: musIds.length, proven: musProven, nodes: musNodes },
    mcs: { ids: mcsIds, size: mcsIds.length, proven: mcsProven, nodes: mcsNodes },
    nodes: musNodes + mcsNodes,
  };
}
