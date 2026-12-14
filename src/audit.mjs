// L5：审计编排 —— 把规范化、求解、双实现互证、确定性判定、MUS/MCS 归因合成一份结果。
//
// 判定顺序即因果顺序：
//   前提（DS401/402/504、DS502）→ 求解（DS104/105/106 死路、DS501 预算）
//   → 双实现互证（DS503）→ 可满足性（DS101/102/103）→ 解的数量（DS205）
//   → 包状态（DS201–204）→ 预发布提示（DS403）→ 无解归因（DS301–305）
//
// 结论合成只有一条规则：**只要有一条 unknown 类事实，结论就是 unknown**（退出码 3）。
// 包状态是「全称断言」：无解（0 个解）时「每个解里都是同一版本」会真空成立，
// 所以无解时一律不报包状态（packages = []），不让真空真话混进屏幕。
import { normalizeSystem, systemSummary, solutionKey } from './model.mjs';
import { parseVersion, compareVersions } from './semver.mjs';
import { search } from './solver.mjs';
import { bruteCheck } from './brute.mjs';
import { analyzeCore } from './core.mjs';
import { VERDICTS, PACKAGE_STATES, STATE_LABEL, VERDICT_LABEL, verdictExit } from './verdict.mjs';
import { ruleOf } from './rules.mjs';

export const DEFAULTS = Object.freeze({
  maxSolutions: 1000,
  maxNodes: 200000,
  bruteLimit: 50000,
  witnesses: 3,
});

const FACT_RANK = {
  DS502: 1, DS401: 2, DS402: 3, DS504: 4, DS503: 5, DS501: 6,
  DS104: 8, DS105: 9, DS106: 10,
  DS101: 11, DS102: 12, DS103: 13,
  DS205: 20, DS201: 21, DS202: 22, DS203: 23, DS204: 24,
  DS403: 30,
  DS301: 40, DS304: 41, DS302: 42, DS303: 43, DS305: 44,
};

function fact(code, detail, data) {
  const r = ruleOf(code);
  return { code, cls: r.cls, layer: r.layer, detail, ...(data ? { data } : {}) };
}

function compareVersionTexts(a, b) {
  return compareVersions(parseVersion(a).version, parseVersion(b).version);
}

function countStates(packages) {
  const out = { forced: 0, free: 0, optional: 0, absent: 0, unknown: 0 };
  for (const p of packages) out[p.state] += 1;
  return out;
}

// 精确枚举得到的包状态：直接数解。
function statesFromSolutions(system, solutions) {
  const out = [];
  const total = solutions.length;
  for (const name of system.names) {
    let present = 0;
    const seen = new Set();
    for (const sol of solutions) {
      if (Object.prototype.hasOwnProperty.call(sol, name)) {
        present += 1;
        seen.add(sol[name]);
      }
    }
    const versions = [...seen].sort(compareVersionTexts);
    let state;
    if (present === 0) state = PACKAGE_STATES.ABSENT;
    else if (present < total) state = PACKAGE_STATES.OPTIONAL;
    else if (versions.length === 1) state = PACKAGE_STATES.FORCED;
    else state = PACKAGE_STATES.FREE;
    out.push({ name, state, versions: state === PACKAGE_STATES.ABSENT ? [] : versions });
  }
  return out;
}

// 解的数量达到上限、没有穷举时：逐个包做受控查询（能不能不被选中 / 能不能是某个版本）。
function statesByQuery(system, opts) {
  const out = [];
  const inconclusive = [];
  for (const name of system.names) {
    const reg = system.registry.get(name) ?? [];
    const absentRun = search(system, { maxSolutions: 1, maxNodes: opts.maxNodes, forbidden: [name] });
    const canBeAbsent = absentRun.solutions.length > 0;
    let bad = absentRun.status === 'budget' && absentRun.solutions.length === 0;
    const possible = [];
    for (const v of reg) {
      const run = search(system, { maxSolutions: 1, maxNodes: opts.maxNodes, match: (sol) => sol[name] === v.text });
      if (run.solutions.length > 0) possible.push(v.text);
      else if (run.status === 'budget') bad = true;
    }
    let state;
    if (bad) {
      state = PACKAGE_STATES.UNKNOWN;
    } else if (possible.length === 0) {
      state = canBeAbsent ? PACKAGE_STATES.ABSENT : PACKAGE_STATES.UNKNOWN;
    } else if (canBeAbsent) {
      state = PACKAGE_STATES.OPTIONAL;
    } else if (possible.length === 1) {
      state = PACKAGE_STATES.FORCED;
    } else {
      state = PACKAGE_STATES.FREE;
    }
    if (state === PACKAGE_STATES.UNKNOWN) inconclusive.push(name);
    out.push({ name, state, versions: state === PACKAGE_STATES.ABSENT || state === PACKAGE_STATES.UNKNOWN ? [] : possible });
  }
  return { packages: out, inconclusive };
}

// 双实现互证：DFS 与穷举基准的判决是否一致。不一致 → DS503（unknown）。
export function crosscheckVerdict(dfs, brute) {
  const dfsExact = dfs.status === 'exhausted';
  const dfsCount = dfs.solutions.length;
  const dfsView = { count: dfsCount, exact: dfsExact };
  if (!brute || brute.status === 'skipped') {
    return { status: 'skipped', dfs: dfsView, brute: null, fact: null };
  }
  const bruteView = { count: brute.count };
  const dfsKeys = dfs.solutions.map(solutionKey);
  const bruteSet = new Set(brute.solutions.map(solutionKey));
  const agree = dfsExact
    ? dfsCount === brute.count && dfsKeys.every((k) => bruteSet.has(k))
    : brute.count >= dfsCount && dfsKeys.every((k) => bruteSet.has(k));
  if (agree) return { status: 'agree', dfs: dfsView, brute: bruteView, fact: null };
  const f = fact(
    'DS503',
    `双实现结论不一致：DFS 给出 ${dfsCount} 个解（${dfsExact ? '已穷举' : '达到上限未穷举'}），`
    + `穷举基准给出 ${brute.count} 个解（${brute.assignments} 种赋值全查）`,
    { dfs: dfsView, brute: bruteView },
  );
  return { status: 'disagree', dfs: dfsView, brute: bruteView, fact: f };
}

// core 子命令的结论与退出码：描述型命令用自己的三值，不直接继承审计退出码（铁律 12）。
export function coreVerdict(result) {
  if (result.verdict === VERDICTS.UNSAT) {
    return { verdict: 'has-core', exitCode: 1, label: '无解：存在不可满足核心（MUS / MCS 见下）' };
  }
  if (result.verdict === VERDICTS.UNKNOWN) {
    return { verdict: 'unknown', exitCode: 3, label: '无法判定：不计算 MUS / MCS' };
  }
  return { verdict: 'no-core', exitCode: 0, label: `系统有解（${result.verdict}），不存在不可满足核心` };
}

export function audit(raw, options = {}) {
  const opts = {
    maxSolutions: Math.max(2, options.maxSolutions ?? DEFAULTS.maxSolutions),
    maxNodes: options.maxNodes ?? DEFAULTS.maxNodes,
    bruteLimit: options.bruteLimit ?? DEFAULTS.bruteLimit,
    witnesses: options.witnesses ?? DEFAULTS.witnesses,
  };
  const { system, problems } = normalizeSystem(raw);
  const facts = [];
  const constraints = system.constraints.map((c) => ({ id: c.id, kind: c.kind, text: c.text }));

  const make = (verdict, extra = {}, solutionCount = { exact: false, value: 0 }) => {
    const packages = extra.packages ?? [];
    const sorted = facts
      .map((f, i) => ({ f, i }))
      .sort((a, b) => (FACT_RANK[a.f.code] - FACT_RANK[b.f.code]) || (a.i - b.i))
      .map((x) => x.f);
    return {
      verdict,
      label: VERDICT_LABEL[verdict],
      exitCode: verdictExit(verdict),
      summary: { ...systemSummary(system), solutionCount, states: countStates(packages) },
      solutionCount,
      solutions: [],
      packages: [],
      constraints,
      core: null,
      crosscheck: { status: 'skipped', dfs: null, brute: null, assignments: null },
      search: { status: 'skipped', nodes: 0 },
      ...extra,
      facts: sorted,
    };
  };

  // ── 前提 ───────────────────────────────────────────────────────
  if (problems.length > 0) {
    for (const p of problems) facts.push(fact(p.code, p.detail));
    return make(VERDICTS.UNKNOWN);
  }
  if (system.roots.length === 0) {
    facts.push(fact('DS502', 'roots 为空：没有任何根约束，空指派真空满足 —— 真空可满足不算可满足'));
    return make(VERDICTS.UNKNOWN);
  }

  // ── 求解 ───────────────────────────────────────────────────────
  const dfs = search(system, { maxSolutions: opts.maxSolutions, maxNodes: opts.maxNodes });
  const searchInfo = { status: dfs.status, nodes: dfs.nodes };
  for (const d of dfs.deadEnds) facts.push(fact(d.code, d.detail, { constraintId: d.constraintId }));

  if (dfs.status === 'budget') {
    facts.push(fact(
      'DS501',
      `搜索在 ${dfs.nodes} 个节点内没有走完（预算 ${opts.maxNodes}），已找到 ${dfs.solutions.length} 个解：既不能判定无解，也不能判定解已穷举`,
      { nodes: dfs.nodes, budget: opts.maxNodes },
    ));
    return make(VERDICTS.UNKNOWN, {
      search: searchInfo,
      solutions: dfs.solutions.slice(0, opts.witnesses),
    }, { exact: false, value: dfs.solutions.length });
  }

  // ── 双实现互证 ─────────────────────────────────────────────────
  const brute = opts.bruteLimit > 0
    ? bruteCheck(system, { limit: opts.bruteLimit })
    : { status: 'skipped', reason: '已关闭（bruteLimit=0）', assignments: null, count: null, solutions: [] };
  const cc = crosscheckVerdict(dfs, brute);
  const crosscheck = {
    status: cc.status,
    dfs: cc.dfs,
    brute: cc.brute,
    assignments: brute.assignments ?? null,
    ...(brute.status === 'skipped' && brute.reason ? { reason: brute.reason } : {}),
  };
  if (cc.fact) facts.push(cc.fact);
  const exact = dfs.status === 'exhausted';
  const n = dfs.solutions.length;
  const solutionCount = { exact, value: n };
  const witnesses = dfs.solutions.slice(0, opts.witnesses);

  if (cc.status === 'disagree') {
    return make(VERDICTS.UNKNOWN, { search: searchInfo, crosscheck, solutions: witnesses }, solutionCount);
  }

  // ── 无解 ───────────────────────────────────────────────────────
  if (n === 0) {
    facts.push(fact('DS103', `无解：穷举 ${dfs.nodes} 个搜索节点，没有任何赋值满足全部约束`, { nodes: dfs.nodes }));
    const core = analyzeCore(system, { maxNodes: opts.maxNodes });
    const textOf = (id) => constraints.find((c) => c.id === id)?.text ?? id;
    if (core.mus) {
      const texts = core.mus.ids.map(textOf);
      if (core.mus.proven) {
        facts.push(fact('DS301', `MUS 最小不可满足核心（${core.mus.size} 条约束）：${texts.join(' · ')}`, { ids: core.mus.ids, size: core.mus.size }));
        if (core.mus.size === 1) facts.push(fact('DS304', `单条约束自身不可满足：${texts[0]}`, { ids: core.mus.ids }));
      } else {
        facts.push(fact('DS302', `MUS 未证明极小（预算耗尽）：给出一个不可满足子集（${core.mus.size} 条约束）：${texts.join(' · ')}`, { ids: core.mus.ids, size: core.mus.size }));
      }
    }
    if (core.mcs) {
      const texts = core.mcs.ids.map(textOf);
      if (core.mcs.proven) {
        const detail = core.mcs.size === 1
          ? `MCS 最小修正集（1 条约束）：${texts[0]} —— 移除它后系统有解，不存在更小的修正集`
          : `MCS 最小修正集（${core.mcs.size} 条约束）：${texts.join(' · ')} —— 移除它们后系统有解，且少移除其中任何一条都仍无解`;
        facts.push(fact('DS303', detail, { ids: core.mcs.ids, size: core.mcs.size }));
        if (core.mcs.size >= 2) facts.push(fact('DS305', `不存在只删一条的修法：MCS 大小为 ${core.mcs.size}`, { ids: core.mcs.ids, size: core.mcs.size }));
      } else {
        facts.push(fact('DS302', `MCS 未证明极小（预算耗尽）：给出一个修正集（${core.mcs.size} 条约束）：${texts.join(' · ')}`, { ids: core.mcs.ids, size: core.mcs.size }));
      }
    }
    return make(VERDICTS.UNSAT, { search: searchInfo, crosscheck, core }, { exact: true, value: 0 });
  }

  // ── 有解：解的数量 + 包状态 ────────────────────────────────────
  facts.push(fact('DS205', exact ? `解的数量：精确 ${n}` : `解的数量：至少 ${n}（达到上限 ${n}，未穷举）`, { exact, value: n }));

  let packages;
  let inconclusive = [];
  if (exact) {
    packages = statesFromSolutions(system, dfs.solutions);
  } else {
    const q = statesByQuery(system, opts);
    packages = q.packages;
    inconclusive = q.inconclusive;
    if (inconclusive.length > 0) {
      facts.push(fact(
        'DS501',
        `确定性判定查询在包 ${inconclusive.join(' / ')} 上耗尽预算（预算 ${opts.maxNodes}）：解的数量已超过上限（至少 ${n} 个），但包状态无法判定`,
        { packages: inconclusive },
      ));
    }
  }

  for (const p of packages) {
    if (p.state === PACKAGE_STATES.FORCED) {
      facts.push(fact('DS201', `${p.name} 被钉死在 ${p.versions[0]}：全部解里都是这个版本`, { package: p.name, versions: p.versions }));
    } else if (p.state === PACKAGE_STATES.FREE) {
      facts.push(fact('DS202', `${p.name} 在全部解里出现，但版本不唯一：${p.versions.join(' / ')}`, { package: p.name, versions: p.versions }));
    } else if (p.state === PACKAGE_STATES.OPTIONAL) {
      facts.push(fact('DS203', `${p.name} 只在部分解里出现（装不装取决于解析器选了什么）：${p.versions.join(' / ')}`, { package: p.name, versions: p.versions }));
    } else if (p.state === PACKAGE_STATES.ABSENT) {
      facts.push(fact('DS204', `${p.name} 不出现在任何解里`, { package: p.name, versions: [] }));
    }
  }

  const pre = [...dfs.prerelease].sort((a, b) => {
    if (a.constraintId !== b.constraintId) return a.constraintId < b.constraintId ? -1 : 1;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return compareVersionTexts(a.version, b.version);
  });
  for (const p of pre) {
    facts.push(fact(
      'DS403',
      `预发布 ${p.name}@${p.version} 数值上落在 ${p.rangeText} 内，但被 npm 预发布规则排除（区间里没有与它同 [major,minor,patch] 的预发布比较器）`,
      { constraintId: p.constraintId, package: p.name, version: p.version, range: p.rangeText },
    ));
  }

  if (inconclusive.length > 0) {
    return make(VERDICTS.UNKNOWN, { search: searchInfo, crosscheck, packages, solutions: witnesses }, solutionCount);
  }

  if (n === 1) {
    facts.push(fact('DS101', `有解且唯一：唯一解 ${solutionKey(dfs.solutions[0])}`, { solution: dfs.solutions[0] }));
    return make(VERDICTS.PINNED, { search: searchInfo, crosscheck, packages, solutions: witnesses }, solutionCount);
  }
  facts.push(fact('DS102', exact ? `有解但不唯一：${n} 个解` : `有解但不唯一：至少 ${n} 个解（达到上限，未穷举）`, { exact, value: n }));
  return make(VERDICTS.UNDERDETERMINED, { search: searchInfo, crosscheck, packages, solutions: witnesses }, solutionCount);
}

// 解释一个包：状态、registry 里每个版本是否可能出现、涉及它的约束。
export function explainPackage(raw, name, options = {}) {
  const { system } = normalizeSystem(raw);
  if (!system.names.includes(name)) return null;
  const r = audit(raw, options);
  const pkg = r.packages.find((p) => p.name === name) ?? null;
  const reg = system.registry.get(name) ?? [];
  // 没有包状态时「可出现性」分两种：unsat 下确实任何版本都不可能出现（0 个解）；
  // unknown 下是算不出来 —— 折叠成「不可出现」就是把三态压成两态（铁律 108）。
  const fallbackPossible = r.verdict === VERDICTS.UNSAT ? false : null;
  const versions = reg.map((v) => ({ version: v.text, possible: pkg ? pkg.versions.includes(v.text) : fallbackPossible }));

  const roles = [];
  const rootIds = new Set(system.roots.filter((x) => x.name === name).map((x) => x.id));
  for (const c of r.constraints) {
    if (c.kind === 'root' && rootIds.has(c.id)) roles.push({ id: c.id, role: 'root', text: c.text });
  }
  for (const e of system.edges) {
    if (e.dep === name && e.sourceName === name) roles.push({ id: e.id, role: 'self', text: e.text });
    else if (e.dep === name) roles.push({ id: e.id, role: 'dep', text: e.text });
    else if (e.sourceName === name) roles.push({ id: e.id, role: 'source', text: e.text });
  }

  const stateLabel = pkg
    ? STATE_LABEL[pkg.state]
    : (r.verdict === VERDICTS.UNSAT ? '系统无解：没有包状态可谈' : '无法判定：没有包状态可谈');

  return {
    package: name,
    state: pkg ? pkg.state : null,
    stateLabel,
    versions,
    roles,
    verdict: r.verdict,
    label: r.label,
    exitCode: r.exitCode,
    solutionCount: r.solutionCount,
  };
}
