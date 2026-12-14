// 门禁 5：外部基准交叉验证。
//
// 判据不能由「自己写的 semver 规则」当基准（铁律 7）—— 两个实现一起错就永远发现不了。
// 这里的外部事实是 npm 自带的 semver 包（node-semver），它不认识 depsat 任何一行代码：
//   A  版本解析：valid 判定 + 规范化文本逐条一致
//   B  区间脱糖：比较器集合结构逐条一致（`=*` 与 `>=0.0.0` 这两条恒真比较器归一后比较）
//   C  区间匹配：版本 × 区间的布尔矩阵逐格一致（含预发布排除规则）
//   D  版本比较：两两比较的符号（-1 / 0 / 1）逐对一致
//   E  畸形区间：两边都拒绝（不能一边收一边拒）
//
// 再叠两条内部互证（不依赖 npm，但互相独立）：
//   F  DFS 求解器 vs 穷举基准：一批确定性生成的约束系统上解集逐项相同
//   G  MUS / MCS 证书：用穷举基准复核「核心不可满足、删任一可满足 / 修正集移除后有解、补回任一无解」
//
// 退出码：0 全一致 / 1 有不一致 / 2 外部基准不可用
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseVersion, formatVersion, compareVersions, parseRange, satisfies,
  normalizeSystem, search, bruteCheck, analyzeCore, solutionKey,
} from '../src/index.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

function findSemver() {
  const candidates = [
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'node_modules', 'semver'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'semver'),
  ];
  for (const c of candidates) {
    if (existsSync(join(c, 'package.json')) && existsSync(join(c, 'index.js'))) return c;
  }
  return null;
}

const SEMVER_DIR = findSemver();
if (!SEMVER_DIR) {
  process.stderr.write('外部基准不可用：找不到 npm 自带的 semver 包（node-semver）\n');
  process.exit(2);
}
const semver = require(SEMVER_DIR);
const SEMVER_VERSION = JSON.parse(readFileSync(join(SEMVER_DIR, 'package.json'), 'utf8')).version;

// ── 语料 ─────────────────────────────────────────────────────────
const VERSIONS = [
  '0.0.0', '0.0.1', '0.1.0', '0.2.3', '0.3.0', '1.0.0', '1.2.3', '1.2.4', '1.3.0', '2.0.0',
  '2.0.0-0', '2.0.0-alpha', '1.0.0-0', '1.2.0-beta.1', '1.2.3-alpha', '1.2.3-alpha.1', '1.2.3-beta.1',
  '1.2.3-beta.2', '1.2.3-beta.11', '1.2.3-rc.1', '1.2.3-0', '1.2.3-1', '10.20.30',
  'v1.2.3', '1.2.3+build.1', '1.2.3-beta.1+exp.sha.5114f85', '0.0.3-beta', '1.2.3-alpha.0valid',
  // 非法
  'latest', 'next', '1.2', '1', '', 'v', '1.2.3.4', '1.2.3-', '01.2.3', '1.02.3', '1.2.03',
  '1.2.3-01', 'a.b.c', '1.2.3+', '=1.2.3', '1.2.3-beta..1', '1.2.3-β', '1.2.3-', '1..2.3',
];

const SUPPORTED_RANGES = [
  '^1.2.3', '^0.2.3', '^0.0.3', '^0.0.0', '^1.2.3-beta.2', '^0.0.3-beta', '^1.2', '^0.2', '^0', '^1',
  '^0.0.0-0', '^1.2.3-0', '^1.2.3+build',
  '~1.2.3', '~1.2', '~1', '~0.2.3', '~0.0.3', '~>1.2.3',
  '1.2.3', '1.2', '1', '1.x', '1.2.x', '1.X', '1.*', 'x', 'X', '*', '', ' ', '*.*.*', 'x.x.x',
  '>=1.2.3', '>1.2.3', '<=1.2.3', '<1.2.3', '=1.2.3', 'v1.2.3',
  '>=1.2', '>1.2', '<=1.2', '<1.2', '>=1', '>1', '<=1', '<1',
  '>=1.2.3 <2.0.0', '>=1.2.3 <2.0.0-0', '>= 1.2.3 < 2.0.0', '>=1.2.3 <=2.0.0', '>1.2.3 <1.2.5',
  '^1.2.3 || 2.x', '~1.2.3 || ^2.0.0', '^1.2.3 || ~2.0.0 || 3.x', '1.2.3 || 1.2.4 || 1.2.5',
  '>=1.0.0 <2.0.0 || >=3.0.0', '>=1.2.3 <2.0.0-0 || >=3.0.0-0', '^1.2.3 ||', '1.2.3 || x',
  '1.2.3 - 2.3.4', '1.2 - 2.3', '1.2.3 - 2', '1.2.3 - 1.2.3', '1.2.3-beta.1 - 1.2.3',
  '1.2.3 - 2.0.0-beta', '1.2.3 - v2.3.4', '1.2.x - 2.3.x', 'x - 2.0.0', '1.2.3 - x',
  '1.2.3-beta.1', '>=1.2.3-beta.1 <1.2.3', '1.2.3-alpha.1+build.5', '>=1.2.3+build',
  '0.x', '0.0.x', '>=0.0.0', '<=2.0.0', '~x', '^x', '~*', '^*', '>=*', '<=*', '>*', '<*',
  '1.2.3 2.0.0', '^1.2.3 x', '= 1.2.3', '>=v1.2.3', '1.2.3-rc.1 - 1.2.4-rc.1',
  '1.2.3 || || 2.0.0', '>=1.2.3 || ||',
];

const MALFORMED_RANGES = [
  '1.2.3.4', 'latest', 'next', 'workspace:*', 'workspace:^1.0.0', 'file:../foo',
  'git+https://github.com/a/b.git', 'npm:foo@^1.0.0', 'link:../x', 'portal:../x', 'catalog:',
  '> = 1.2.3', '1.2.3 - ', ' - 2.0.0', '1.2.3 - 2.0.0 - 3.0.0',
  '>=1.2.3, <2.0.0', '>=1.2.3;<2.0.0', '>=', '<', '^', '~', '=',
  '1.2.3-alpha..1', '1.2.3-beta..1', 'not a range', '1.2.3 || ?', '1.2.3 && 2.0.0',
];

// node-semver 接受、但本实现显式拒绝的写法（不是「错」，是「不在支持子集内」→ DS401 → unknown）。
// 这些不是静默通过：每一条都断言「node 接受 且 我们拒绝」，缺口变了会红。
const DISCLOSED_GAPS = ['> =1.2.3'];

// ── 归一化（只抹掉恒真比较器，不抹语义差异）──────────────────────
const isTrivial = (op, versionText) => op === '>=' && versionText === '0.0.0';

function nodeSetOf(rangeText) {
  const sets = new semver.Range(rangeText).set.map((set) => set
    .filter((c) => c.semver !== semver.Comparator.ANY)
    .map((c) => ({ op: c.operator === '' ? '=' : c.operator, v: c.semver.version }))
    .filter((c) => !isTrivial(c.op, c.v))
    .map((c) => `${c.op}${c.v}`));
  // 并集里只要有一个空集（通配 *），整个并集就是通配 —— node 也会把它化简成 [[]]
  return sets.some((s) => s.length === 0) ? [[]] : sets;
}

function ourSetOf(rangeText) {
  const parsed = parseRange(rangeText);
  if (!parsed.ok) return null;
  const sets = parsed.sets.map((set) => set
    .map((c) => ({ op: c.op, v: formatVersion(c.version) }))
    .filter((c) => !isTrivial(c.op, c.v))
    .map((c) => `${c.op}${c.v}`));
  return sets.some((s) => s.length === 0) ? [[]] : sets;
}

const failures = [];
const fail = (m) => failures.push(m);

// ── A 版本解析 ───────────────────────────────────────────────────
let aChecked = 0;
let validCount = 0;
const validVersions = [];
for (const v of VERSIONS) {
  const nv = semver.valid(v);
  const ours = parseVersion(v);
  aChecked += 1;
  if ((nv !== null) !== ours.ok) {
    fail(`A 版本解析判定不一致：${JSON.stringify(v)} node=${nv === null ? 'invalid' : JSON.stringify(nv)} 我们=${ours.ok ? 'valid' : 'invalid'}`);
    continue;
  }
  if (nv !== null) {
    validCount += 1;
    validVersions.push(v);
    const text = formatVersion(ours.version);
    if (nv !== text) fail(`A 规范化文本不一致：${JSON.stringify(v)} node=${JSON.stringify(nv)} 我们=${JSON.stringify(text)}`);
  }
}

// ── B 区间脱糖（比较器集合结构）──────────────────────────────────
let bChecked = 0;
for (const r of SUPPORTED_RANGES) {
  bChecked += 1;
  let nodeValid;
  try { nodeValid = semver.validRange(r); } catch { nodeValid = null; }
  if (nodeValid === null) {
    fail(`B 外部基准认为支持区间 ${JSON.stringify(r)} 非法（语料本身错了）`);
    continue;
  }
  const ours = ourSetOf(r);
  if (ours === null) {
    fail(`B 我们的解析器拒绝了支持区间 ${JSON.stringify(r)}：${parseRange(r).reason}`);
    continue;
  }
  const node = nodeSetOf(r);
  if (JSON.stringify(node) !== JSON.stringify(ours)) {
    fail(`B 比较器集合不一致：${JSON.stringify(r)} node=${JSON.stringify(node)} 我们=${JSON.stringify(ours)}`);
  }
}

// ── C 区间匹配矩阵 ───────────────────────────────────────────────
let cChecked = 0;
let cMatched = 0;
for (const r of SUPPORTED_RANGES) {
  for (const v of validVersions) {
    const n = semver.satisfies(v, r);
    const o = satisfies(v, r);
    cChecked += 1;
    if (n === o) cMatched += 1;
    else fail(`C 匹配不一致：satisfies(${JSON.stringify(v)}, ${JSON.stringify(r)}) node=${n} 我们=${o}`);
  }
}

// ── D 版本比较符号 ───────────────────────────────────────────────
let dChecked = 0;
let dMatched = 0;
for (let i = 0; i < validVersions.length; i += 1) {
  for (let j = i + 1; j < validVersions.length; j += 1) {
    const a = validVersions[i];
    const b = validVersions[j];
    const n = Math.sign(semver.compare(a, b));
    const o = Math.sign(compareVersions(parseVersion(a).version, parseVersion(b).version));
    dChecked += 1;
    if (n === o) dMatched += 1;
    else fail(`D 比较符号不一致：compare(${JSON.stringify(a)}, ${JSON.stringify(b)}) node=${n} 我们=${o}`);
  }
}

// ── E 畸形区间两边都拒绝 ─────────────────────────────────────────
let eChecked = 0;
for (const r of MALFORMED_RANGES) {
  eChecked += 1;
  let nv;
  try { nv = semver.validRange(r); } catch { nv = null; }
  const ours = parseRange(r);
  if (nv !== null) fail(`E 外部基准认为畸形区间 ${JSON.stringify(r)} 合法（语料本身错了）：${JSON.stringify(nv)}`);
  if (ours.ok) fail(`E 我们接受了畸形区间 ${JSON.stringify(r)} → ${JSON.stringify(ours.sets)}`);
}

// ── H 已披露的子集缺口（node 接受、我们显式拒绝 → DS401 unknown）──
const gaps = [];
for (const r of DISCLOSED_GAPS) {
  let nv;
  try { nv = semver.validRange(r); } catch { nv = null; }
  const ours = parseRange(r);
  if (nv === null) fail(`H 缺口语料 ${JSON.stringify(r)} 现在连 node 都不接受了（语料已过时）`);
  else if (ours.ok) fail(`H 缺口语料 ${JSON.stringify(r)} 现在被本实现接受了（缺口已消失，请移出披露表）`);
  else gaps.push({ range: r, node: nv, reason: ours.reason });
}

// ── F 双实现（DFS vs 穷举）───────────────────────────────────────
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const POOL_VERSIONS = ['1.0.0', '1.1.0', '2.0.0', '2.1.0', '3.0.0'];
const POOL_RANGES = ['^1.0.0', '^2.0.0', '~1.0.0', '>=1.0.0', '*', '^1.0.0 || ^2.0.0', '1.x', '>=1.1.0 <2.0.0', '^3.0.0'];
const POOL_NAMES = ['a', 'b', 'c', 'd'];

function randomSystem(rnd) {
  const nNames = 2 + Math.floor(rnd() * 3); // 2..4 个包
  const names = POOL_NAMES.slice(0, nNames);
  const registry = {};
  const deps = {};
  for (const n of names) {
    const count = 1 + Math.floor(rnd() * 3); // 1..3 个版本
    const picked = [];
    const start = Math.floor(rnd() * 3);
    for (let k = 0; k < count; k += 1) picked.push(POOL_VERSIONS[Math.min(POOL_VERSIONS.length - 1, start + k)]);
    registry[n] = [...new Set(picked)];
    for (const v of registry[n]) {
      const map = {};
      for (const d of names) {
        if (d === n) continue;
        if (rnd() < 0.45) map[d] = POOL_RANGES[Math.floor(rnd() * POOL_RANGES.length)];
      }
      if (Object.keys(map).length > 0) deps[`${n}@${v}`] = map;
    }
  }
  const roots = [];
  const nRoots = 1 + Math.floor(rnd() * 2); // 1..2 条根约束
  for (let k = 0; k < nRoots; k += 1) {
    roots.push({ name: names[Math.floor(rnd() * names.length)], range: POOL_RANGES[Math.floor(rnd() * POOL_RANGES.length)] });
  }
  return { registry, roots, deps };
}

function loadFixture(name) {
  return JSON.parse(readFileSync(join(ROOT, 'examples', 'fixtures', name), 'utf8'));
}

const systems = [];
for (const name of ['pinned.json', 'underdetermined.json', 'unsat.json', 'unsat-two.json', 'prerelease.json']) {
  const raw = loadFixture(name);
  const { system, problems } = normalizeSystem(raw);
  if (problems.length === 0) systems.push({ label: name, system });
}
{
  const rnd = lcg(20261214);
  let k = 0;
  while (k < 24) {
    const raw = randomSystem(rnd);
    const { system, problems } = normalizeSystem(raw);
    if (problems.length > 0) continue;
    systems.push({ label: `gen#${k + 1}`, system });
    k += 1;
  }
}

let fChecked = 0;
let fAssignments = 0;
const unsatSystems = [];
for (const { label, system } of systems) {
  const dfs = search(system, { maxSolutions: 100000, maxNodes: 100000 });
  const brute = bruteCheck(system, { limit: 200000 });
  if (brute.status !== 'done') { fail(`F ${label}：赋值总数超过穷举上限，语料太大`); continue; }
  fChecked += 1;
  fAssignments += brute.assignments;
  if (dfs.status !== 'exhausted') { fail(`F ${label}：DFS 未穷举（status=${dfs.status}）`); continue; }
  const a = dfs.solutions.map(solutionKey);
  const b = brute.solutions.map(solutionKey);
  if (a.length !== brute.count || JSON.stringify(a) !== JSON.stringify(b)) {
    fail(`F ${label}：DFS ${a.length} 个解 vs 穷举 ${brute.count} 个解不一致`);
  }
  if (dfs.solutions.length === 0) unsatSystems.push({ label, system });
}

// ── G MUS / MCS 证书用穷举基准复核 ──────────────────────────────
const subsetOf = (system, keep) => ({
  registry: system.registry,
  roots: system.roots.filter((r) => keep.has(r.id)),
  edges: system.edges.filter((e) => keep.has(e.id)),
  constraints: system.constraints.filter((c) => keep.has(c.id)),
});
const bruteCount = (system, keep) => {
  const r = bruteCheck(subsetOf(system, keep), { limit: 200000 });
  if (r.status !== 'done') return null;
  return r.count;
};

let gSystems = 0;
let gChecks = 0;
for (const { label, system } of unsatSystems) {
  const core = analyzeCore(system, { maxNodes: 100000 });
  if (!core.mus || !core.mus.proven || !core.mcs || !core.mcs.proven) {
    fail(`G ${label}：核心未证明极小（不该发生在这些系统上）`);
    continue;
  }
  gSystems += 1;
  const all = system.constraints.map((c) => c.id);
  const mus = new Set(core.mus.ids);
  const mcs = new Set(core.mcs.ids);
  gChecks += 1;
  if (bruteCount(system, mus) !== 0) fail(`G ${label}：MUS 子集用穷举基准复核不是无解`);
  for (const id of mus) {
    gChecks += 1;
    const t = new Set(mus);
    t.delete(id);
    const n = bruteCount(system, t);
    if (n === null || n === 0) fail(`G ${label}：MUS 删掉 ${id} 后穷举基准仍无解（不极小）`);
  }
  gChecks += 1;
  const base = new Set(all.filter((id) => !mcs.has(id)));
  const fixed = bruteCount(system, base);
  if (fixed === null || fixed === 0) fail(`G ${label}：移除 MCS 后穷举基准仍无解`);
  for (const id of mcs) {
    gChecks += 1;
    const t = new Set(base);
    t.add(id);
    if (bruteCount(system, t) !== 0) fail(`G ${label}：把 ${id} 加回修正集后穷举基准有解（MCS 不极小）`);
  }
}

// ── 输出 ─────────────────────────────────────────────────────────
const out = [];
out.push('depsat · 外部基准交叉验证');
out.push('');
out.push(`外部基准：npm 自带 semver ${SEMVER_VERSION}（node-semver，${SEMVER_DIR}）`);
out.push(`语料：版本 ${VERSIONS.length} 条（合法 ${validCount} 条 · 非法 ${VERSIONS.length - validCount} 条） · 支持区间 ${SUPPORTED_RANGES.length} 条 · 畸形区间 ${MALFORMED_RANGES.length} 条`);
out.push('');
out.push(`A  版本解析（valid 判定 + 规范化文本）一致：${aChecked - failures.filter((f) => f.startsWith('A ')).length} / ${aChecked}`);
out.push(`B  区间脱糖（比较器集合结构）一致：${bChecked - failures.filter((f) => f.startsWith('B ')).length} / ${bChecked}`);
out.push(`C  区间匹配矩阵（${validCount} 版本 × ${SUPPORTED_RANGES.length} 区间）一致：${cMatched} / ${cChecked}`);
out.push(`D  版本比较符号（合法版本两两比较）一致：${dMatched} / ${dChecked}`);
out.push(`E  畸形区间两边都拒绝：${eChecked - failures.filter((f) => f.startsWith('E ')).length} / ${eChecked}`);
out.push(`H  已披露的子集缺口（node 接受、本实现显式拒绝 → DS401 unknown）：${gaps.length} 条`);
for (const g of gaps) out.push(`      · ${JSON.stringify(g.range)}：node 脱糖为 ${JSON.stringify(g.node)}；我们拒绝（${g.reason}）`);
out.push(`F  求解器双实现（DFS vs 穷举）一致：${fChecked - failures.filter((f) => f.startsWith('F ')).length} / ${fChecked}（${fAssignments} 种赋值全查）`);
out.push(`G  MUS / MCS 证书用穷举基准复核：${gChecks - failures.filter((f) => f.startsWith('G ')).length} / ${gChecks}（${gSystems} 个无解系统）`);
out.push('');
if (failures.length === 0) {
  out.push('结论 外部基准与内置结论完全一致');
} else {
  out.push(`不一致 ${failures.length} 项：`);
  for (const f of failures.slice(0, 20)) out.push(`  - ${f}`);
  if (failures.length > 20) out.push(`  ...（还有 ${failures.length - 20} 项）`);
  out.push('');
  out.push('结论 外部基准发现不一致');
}
out.push(`退出码 ${failures.length === 0 ? 0 : 1}`);
process.stdout.write(`${out.join('\n')}\n`);
process.exitCode = failures.length === 0 ? 0 : 1;
