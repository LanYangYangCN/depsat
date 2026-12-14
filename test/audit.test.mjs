// 审计编排：四值结论与退出码、事实集合、包状态、双实现互证、core 三值结论、explain。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  audit, explainPackage, coreVerdict, crosscheckVerdict, DEFAULTS,
} from '../src/index.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const load = (name) => JSON.parse(readFileSync(join(ROOT, 'examples', 'fixtures', name), 'utf8'));
const codes = (r) => r.facts.map((f) => f.code);
const byCode = (r, code) => r.facts.find((f) => f.code === code);

test('audit：pinned —— 唯一解、退出码 0、包被钉死或缺席', () => {
  const r = audit(load('pinned.json'));
  assert.equal(r.verdict, 'pinned');
  assert.equal(r.exitCode, 0);
  assert.deepEqual(r.solutionCount, { exact: true, value: 1 });
  assert.deepEqual(r.solutions, [{ a: '1.0.0', b: '2.0.0' }]);
  assert.deepEqual(r.packages, [
    { name: 'a', state: 'forced', versions: ['1.0.0'] },
    { name: 'b', state: 'forced', versions: ['2.0.0'] },
    { name: 'c', state: 'absent', versions: [] },
  ]);
  assert.deepEqual(codes(r), ['DS101', 'DS205', 'DS201', 'DS201', 'DS204']);
  assert.equal(r.summary.states.forced, 2);
  assert.equal(r.summary.states.absent, 1);
  assert.equal(r.summary.constraints, 5);
  assert.deepEqual(r.search, { status: 'exhausted', nodes: 4 });
  assert.equal(r.crosscheck.status, 'agree');
  assert.deepEqual(r.crosscheck.dfs, { count: 1, exact: true });
  assert.deepEqual(r.crosscheck.brute, { count: 1 });
  assert.equal(r.crosscheck.assignments, 24);
});

test('audit：underdetermined —— 两解、退出码 1、free 与 optional', () => {
  const r = audit(load('underdetermined.json'));
  assert.equal(r.verdict, 'underdetermined');
  assert.equal(r.exitCode, 1);
  assert.deepEqual(r.solutionCount, { exact: true, value: 2 });
  assert.deepEqual(r.solutions, [{ a: '1.0.0' }, { a: '1.1.0', b: '1.0.0', c: '2.0.0' }]);
  assert.deepEqual(r.packages, [
    { name: 'a', state: 'free', versions: ['1.0.0', '1.1.0'] },
    { name: 'b', state: 'optional', versions: ['1.0.0'] },
    { name: 'c', state: 'optional', versions: ['2.0.0'] },
  ]);
  assert.deepEqual(codes(r), ['DS102', 'DS205', 'DS202', 'DS203', 'DS203']);
  assert.equal(r.summary.states.free, 1);
  assert.equal(r.summary.states.optional, 2);
  assert.equal(r.crosscheck.status, 'agree');
  assert.equal(r.crosscheck.assignments, 12);
});

test('audit：unsat —— 退出码 1、不报包状态（0 个解上的全称断言真空成立）', () => {
  const r = audit(load('unsat.json'));
  assert.equal(r.verdict, 'unsat');
  assert.equal(r.exitCode, 1);
  assert.deepEqual(r.solutionCount, { exact: true, value: 0 });
  assert.deepEqual(r.solutions, []);
  assert.deepEqual(r.packages, []);
  assert.deepEqual(r.summary.states, { forced: 0, free: 0, optional: 0, absent: 0, unknown: 0 });
  assert.deepEqual(codes(r), ['DS103', 'DS301', 'DS303']);
  assert.match(byCode(r, 'DS301').detail, /^MUS 最小不可满足核心（3 条约束）：a \^1\.0\.0 · b \^1\.0\.0 · a@1\.0\.0 → b \^2\.0\.0$/);
  assert.match(byCode(r, 'DS303').detail, /^MCS 最小修正集（1 条约束）：a@1\.0\.0 → b \^2\.0\.0 —— 移除它后系统有解，不存在更小的修正集$/);
  assert.deepEqual(r.core.mus.ids, ['root#1', 'root#2', 'a@1.0.0 → b']);
  assert.deepEqual(r.core.mcs.ids, ['a@1.0.0 → b']);
  assert.equal(r.core.mus.proven, true);
  assert.equal(r.core.mcs.proven, true);
});

test('audit：unsat-two —— DS305 只在 MCS 大小 ≥ 2 时出现', () => {
  const r = audit(load('unsat-two.json'));
  assert.equal(r.verdict, 'unsat');
  assert.deepEqual(codes(r), ['DS103', 'DS301', 'DS303', 'DS305']);
  assert.match(byCode(r, 'DS303').detail, /少移除其中任何一条都仍无解/);
  assert.equal(byCode(r, 'DS305').detail, '不存在只删一条的修法：MCS 大小为 2');
  assert.equal(r.core.mus.size, 2);
  assert.equal(r.core.mcs.size, 2);
});

test('audit：单条约束自身不可满足 → DS304（MUS 大小为 1）', () => {
  const r = audit({ registry: { a: ['1.0.0'] }, roots: [{ name: 'a', range: '^2.0.0' }], deps: {} });
  assert.equal(r.verdict, 'unsat');
  assert.deepEqual(codes(r), ['DS104', 'DS103', 'DS301', 'DS304', 'DS303']);
  assert.equal(byCode(r, 'DS301').detail, 'MUS 最小不可满足核心（1 条约束）：a ^2.0.0');
  assert.equal(byCode(r, 'DS304').detail, '单条约束自身不可满足：a ^2.0.0');
  assert.deepEqual(r.core.mus.ids, ['root#1']);
  assert.equal(r.core.mus.proven, true);
});

test('audit：prerelease —— 预发布数值在区间内但被排除 → DS403，结论仍是 pinned', () => {
  const r = audit(load('prerelease.json'));
  assert.equal(r.verdict, 'pinned');
  assert.deepEqual(codes(r), ['DS101', 'DS205', 'DS201', 'DS403']);
  assert.match(byCode(r, 'DS403').detail, /^预发布 a@1\.2\.0-beta\.1 数值上落在 \^1\.0\.0 内，但被 npm 预发布规则排除/);
  assert.deepEqual(r.packages, [{ name: 'a', state: 'forced', versions: ['1.0.0'] }]);
});

test('audit：unknown-empty —— roots 为空 → DS502，真空可满足不算可满足', () => {
  const r = audit(load('unknown-empty.json'));
  assert.equal(r.verdict, 'unknown');
  assert.equal(r.exitCode, 3);
  assert.deepEqual(codes(r), ['DS502']);
  assert.deepEqual(r.packages, []);
  assert.equal(r.search.status, 'skipped');
  assert.equal(r.crosscheck.status, 'skipped');
});

test('audit：unknown-range —— 区间无法解析 → DS401（前提问题优先，不进入求解）', () => {
  const r = audit(load('unknown-range.json'));
  assert.equal(r.verdict, 'unknown');
  assert.equal(r.exitCode, 3);
  assert.deepEqual(codes(r), ['DS401']);
  assert.match(byCode(r, 'DS401').detail, /根约束 a 的区间无法解析："1\.2\.3\.4"/);
  assert.equal(r.summary.constraints, 0);
  assert.equal(r.search.status, 'skipped');
});

test('audit：unknown-version —— registry 版本非法 → DS402', () => {
  const r = audit(load('unknown-version.json'));
  assert.equal(r.verdict, 'unknown');
  assert.deepEqual(codes(r), ['DS402']);
  assert.equal(byCode(r, 'DS402').detail, 'registry.a[1] 不是合法 semver："latest"');
});

test('audit：unknown-dup —— 规范化后重复版本 → DS504', () => {
  const r = audit(load('unknown-dup.json'));
  assert.equal(r.verdict, 'unknown');
  assert.deepEqual(codes(r), ['DS504']);
  assert.equal(byCode(r, 'DS504').detail, 'registry.a 里 1.0.0 出现了两次（第 0 项与第 1 项规范化后相同）');
});

test('audit：预算耗尽 → DS501 + unknown，不谎称无解', () => {
  const r = audit(load('pinned.json'), { maxNodes: 2 });
  assert.equal(r.verdict, 'unknown');
  assert.equal(r.exitCode, 3);
  assert.deepEqual(codes(r), ['DS501']);
  assert.deepEqual(r.search, { status: 'budget', nodes: 2 });
  assert.deepEqual(r.solutionCount, { exact: false, value: 0 });
  assert.deepEqual(r.solutions, []);
  assert.deepEqual(r.packages, []);
  assert.match(byCode(r, 'DS501').detail, /^搜索在 2 个节点内没有走完（预算 2），已找到 0 个解/);
});

test('audit：解数达到上限 → DS205「至少 N」+ 受控查询给出包状态', () => {
  const exact = audit(load('underdetermined.json'));
  const r = audit(load('underdetermined.json'), { maxSolutions: 2 });
  assert.equal(r.verdict, 'underdetermined');
  assert.equal(r.exitCode, 1);
  assert.equal(r.search.status, 'capped');
  assert.deepEqual(r.solutionCount, { exact: false, value: 2 });
  assert.deepEqual(codes(r), ['DS102', 'DS205', 'DS202', 'DS203', 'DS203']);
  assert.equal(byCode(r, 'DS205').detail, '解的数量：至少 2（达到上限 2，未穷举）');
  // 受控查询（forbidden / match）得到的包状态与精确枚举一致
  assert.deepEqual(r.packages, exact.packages);
});

test('audit：受控查询预算耗尽 → 包状态 unknown、DS501、结论 unknown（退出码 3）', () => {
  const versions = Array.from({ length: 10 }, (_, i) => `1.0.${i}`);
  const raw = { registry: { a: versions }, roots: [{ name: 'a', range: '^1.0.0' }], deps: {} };
  const r = audit(raw, { maxSolutions: 2, maxNodes: 4 });
  assert.equal(r.verdict, 'unknown');
  assert.equal(r.exitCode, 3);
  assert.deepEqual(r.search, { status: 'capped', nodes: 3 });
  assert.deepEqual(r.packages, [{ name: 'a', state: 'unknown', versions: [] }]);
  assert.deepEqual(codes(r), ['DS501', 'DS205']);
  assert.match(byCode(r, 'DS501').detail, /^确定性判定查询在包 a 上耗尽预算（预算 4）/);
  assert.equal(r.summary.states.unknown, 1);
});

test('audit：双实现互证关闭（bruteLimit=0）→ crosscheck skipped 带原因，结论照常', () => {
  const r = audit(load('pinned.json'), { bruteLimit: 0 });
  assert.equal(r.verdict, 'pinned');
  assert.equal(r.crosscheck.status, 'skipped');
  assert.equal(r.crosscheck.reason, '已关闭（bruteLimit=0）');
  assert.equal(r.crosscheck.assignments, null);
  assert.deepEqual(codes(r), ['DS101', 'DS205', 'DS201', 'DS201', 'DS204']);
});

test('audit：crosscheckVerdict —— 一致 / 不一致（DS503）/ 跳过 三分', () => {
  const agree = crosscheckVerdict(
    { status: 'exhausted', solutions: [{ a: '1.0.0' }] },
    { status: 'done', count: 1, solutions: [{ a: '1.0.0' }], assignments: 6 },
  );
  assert.equal(agree.status, 'agree');
  assert.equal(agree.fact, null);
  const disagree = crosscheckVerdict(
    { status: 'exhausted', solutions: [{ a: '1.0.0' }] },
    { status: 'done', count: 2, solutions: [{ a: '1.0.0' }, { a: '1.1.0' }], assignments: 6 },
  );
  assert.equal(disagree.status, 'disagree');
  assert.equal(disagree.fact.code, 'DS503');
  assert.equal(disagree.fact.cls, 'unknown');
  assert.match(disagree.fact.detail, /^双实现结论不一致：DFS 给出 1 个解（已穷举），穷举基准给出 2 个解（6 种赋值全查）$/);
  // DFS 达到上限（capped）时：只要 DFS 的每个解都在穷举解集里、且穷举数不少于 DFS 数，算一致
  const cappedOk = crosscheckVerdict(
    { status: 'capped', solutions: [{ a: '1.0.0' }] },
    { status: 'done', count: 2, solutions: [{ a: '1.0.0' }, { a: '1.1.0' }], assignments: 6 },
  );
  assert.equal(cappedOk.status, 'agree');
  assert.equal(cappedOk.dfs.exact, false);
  const cappedBad = crosscheckVerdict(
    { status: 'capped', solutions: [{ a: '1.0.0' }] },
    { status: 'done', count: 0, solutions: [], assignments: 6 },
  );
  assert.equal(cappedBad.status, 'disagree');
  assert.match(cappedBad.fact.detail, /达到上限未穷举/);
  const skipped = crosscheckVerdict({ status: 'exhausted', solutions: [] }, null);
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.fact, null);
});

test('audit：coreVerdict —— has-core 1 / no-core 0 / unknown 3（描述型命令不继承审计退出码）', () => {
  const unsat = coreVerdict(audit(load('unsat.json')));
  assert.equal(unsat.verdict, 'has-core');
  assert.equal(unsat.exitCode, 1);
  assert.match(unsat.label, /^无解：存在不可满足核心/);
  const pinned = coreVerdict(audit(load('pinned.json')));
  assert.equal(pinned.verdict, 'no-core');
  assert.equal(pinned.exitCode, 0);
  assert.equal(pinned.label, '系统有解（pinned），不存在不可满足核心');
  const unknown = coreVerdict(audit(load('unknown-empty.json')));
  assert.equal(unknown.verdict, 'unknown');
  assert.equal(unknown.exitCode, 3);
});

test('audit：explainPackage —— 包状态、版本可出现性、涉及约束的角色', () => {
  const und = load('underdetermined.json');
  const a = explainPackage(und, 'a');
  assert.equal(a.package, 'a');
  assert.equal(a.state, 'free');
  assert.equal(a.stateLabel, '在全部解里都出现，但版本可变');
  assert.deepEqual(a.versions, [
    { version: '1.0.0', possible: true },
    { version: '1.1.0', possible: true },
  ]);
  assert.deepEqual(a.roles.map((x) => [x.role, x.id]), [
    ['root', 'root#1'],
    ['source', 'a@1.1.0 → b'],
    ['source', 'a@1.1.0 → c'],
  ]);
  const b = explainPackage(und, 'b');
  assert.equal(b.state, 'optional');
  assert.deepEqual(b.roles, [{ id: 'a@1.1.0 → b', role: 'dep', text: 'a@1.1.0 → b ^1.0.0' }]);
  // 无解系统：没有包状态可谈（全称断言在 0 个解上真空成立）
  const c = explainPackage(load('unsat.json'), 'c');
  assert.equal(c.state, null);
  assert.equal(c.stateLabel, '系统无解：没有包状态可谈');
  assert.deepEqual(c.versions, [{ version: '1.0.0', possible: false }]);
  assert.equal(c.verdict, 'unsat');
  assert.equal(c.exitCode, 1);
  // 约束系统里没提到的包返回 null（CLI 把它翻成用法错误）
  assert.equal(explainPackage(und, 'zzz'), null);
});

test('audit：DS105 / DS106 死路归因进入 facts，且归因到那一条边', () => {
  const missing = audit({
    registry: { a: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { ghost: '^1.0.0' } },
  });
  assert.equal(missing.verdict, 'unsat');
  assert.deepEqual(codes(missing), ['DS105', 'DS103', 'DS301', 'DS303']);
  assert.equal(byCode(missing, 'DS105').detail, '依赖边 a@1.0.0 → ghost 指向 registry 里不存在的包 ghost');
  assert.deepEqual(missing.core.mus.ids, ['root#1', 'a@1.0.0 → ghost']);
  assert.deepEqual(missing.core.mcs.ids, ['a@1.0.0 → ghost']);
  const outOfRange = audit({
    registry: { a: ['1.0.0'], b: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { b: '^3.0.0' } },
  });
  assert.equal(outOfRange.verdict, 'unsat');
  assert.deepEqual(codes(outOfRange), ['DS106', 'DS103', 'DS301', 'DS303']);
  assert.equal(byCode(outOfRange, 'DS106').detail, '依赖边 a@1.0.0 → b：b 的 1 个版本没有一个落在 ^3.0.0 内');
});

test('audit：DEFAULTS 与 maxSolutions 的下限夹取（至少 2）', () => {
  assert.deepEqual(DEFAULTS, { maxSolutions: 1000, maxNodes: 200000, bruteLimit: 50000, witnesses: 3 });
  const clamped = audit(load('underdetermined.json'), { maxSolutions: 1 });
  assert.equal(clamped.search.status, 'capped');
  assert.deepEqual(clamped.solutionCount, { exact: false, value: 2 });
  assert.deepEqual(codes(clamped), ['DS102', 'DS205', 'DS202', 'DS203', 'DS203']);
});

test('audit：explainPackage 在 unknown 系统上不把「算不出来」说成「不可出现」', () => {
  const unknown = explainPackage(load('unknown-range.json'), 'a');
  assert.equal(unknown.state, null);
  assert.equal(unknown.verdict, 'unknown');
  assert.equal(unknown.exitCode, 3);
  // possible 是三态：true / false / null（unknown）。折叠成 false 就是撒谎。
  assert.deepEqual(unknown.versions, [{ version: '1.0.0', possible: null }]);
  // unsat 下 possible 仍是 false（0 个解上「任何版本都不可能出现」是真的）
  const unsat = explainPackage(load('unsat.json'), 'a');
  assert.equal(unsat.verdict, 'unsat');
  assert.deepEqual(unsat.versions, [{ version: '1.0.0', possible: false }]);
});
