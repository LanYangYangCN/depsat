// DFS 回溯求解器：解集 / 闭包 / 回溯 / 预算 / 受控查询 / 死路归因 / 预发布归因。
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSystem, search, solutionKey } from '../src/index.mjs';

const sys = (raw) => {
  const { system, problems } = normalizeSystem(raw);
  assert.deepEqual(problems, []);
  return system;
};
const keys = (r) => r.solutions.map(solutionKey);

test('solver：唯一解 —— 只找到 1 个解且 status=exhausted', () => {
  const s = sys({
    registry: { a: ['1.0.0', '2.0.0'], b: ['1.0.0', '2.0.0', '2.1.0'], c: ['3.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }, { name: 'b', range: '^2.0.0' }],
    deps: { 'a@1.0.0': { b: '~2.0.0' }, 'a@2.0.0': { b: '^1.0.0' }, 'b@2.1.0': { c: '^3.0.0' } },
  });
  const r = search(s, { maxSolutions: 100, maxNodes: 10000 });
  assert.equal(r.status, 'exhausted');
  assert.deepEqual(keys(r), ['a@1.0.0,b@2.0.0']);
  assert.equal(r.nodes, 4);
});

test('solver：多解按规范序升序返回', () => {
  const s = sys({
    registry: { a: ['1.0.0', '1.1.0'], b: ['1.0.0'], c: ['2.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.1.0': { b: '^1.0.0', c: '^2.0.0' } },
  });
  const r = search(s, { maxSolutions: 100, maxNodes: 10000 });
  assert.equal(r.status, 'exhausted');
  assert.deepEqual(keys(r), ['a@1.0.0', 'a@1.1.0,b@1.0.0,c@2.0.0']);
});

test('solver：可选包只在部分解里出现，没人要的包不会「顺便」进解（闭包）', () => {
  const s = sys({
    registry: { a: ['1.0.0', '1.1.0'], b: ['1.0.0'], unused: ['9.9.9'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.1.0': { b: '^1.0.0' } },
  });
  const r = search(s, { maxSolutions: 100, maxNodes: 10000 });
  assert.deepEqual(keys(r), ['a@1.0.0', 'a@1.1.0,b@1.0.0']);
  assert.equal(r.solutions.some((sol) => 'unused' in sol), false);
});

test('solver：回溯 —— 先试的低版本撞死路后回退到高版本', () => {
  const s = sys({
    registry: { a: ['1.0.0', '1.1.0'], b: ['1.0.0', '2.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }, { name: 'b', range: '^2.0.0' }],
    deps: { 'a@1.0.0': { b: '^1.0.0' }, 'a@1.1.0': { b: '^2.0.0' } },
  });
  const r = search(s, { maxSolutions: 100, maxNodes: 10000 });
  assert.equal(r.status, 'exhausted');
  assert.deepEqual(keys(r), ['a@1.1.0,b@2.0.0']);
});

test('solver：forbidden 让某个包名不能被选中 → 依赖它的分支无解', () => {
  const s = sys({
    registry: { a: ['1.0.0'], b: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { b: '^1.0.0' } },
  });
  assert.equal(search(s, { forbidden: ['b'] }).solutions.length, 0);
  assert.equal(search(s, { forbidden: ['a'] }).solutions.length, 0);
  assert.equal(search(s, { forbidden: ['zzz'], maxSolutions: 10 }).solutions.length, 1);
});

test('solver：match 谓词只接受匹配的解（包能不能是某个版本）', () => {
  const s = sys({
    registry: { a: ['1.0.0', '1.1.0'], b: ['1.0.0', '2.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { b: '^1.0.0' }, 'a@1.1.0': { b: '^1.0.0' } },
  });
  assert.equal(search(s, { match: (sol) => sol.b === '2.0.0' }).solutions.length, 0);
  const hit = search(s, { match: (sol) => sol.a === '1.1.0' });
  assert.deepEqual(keys(hit), ['a@1.1.0,b@1.0.0']);
  // 默认 maxSolutions=1：找到第一个匹配就停 → capped（「至少 1 个」不是「恰好 1 个」）
  assert.equal(hit.status, 'capped');
  const all = search(s, { match: (sol) => sol.a === '1.1.0', maxSolutions: 10 });
  assert.equal(all.status, 'exhausted');
  assert.deepEqual(keys(all), ['a@1.1.0,b@1.0.0']);
});

test('solver：maxSolutions 达到上限 → status=capped，解「至少 N 个」', () => {
  const s = sys({
    registry: { a: ['1.0.0', '1.1.0', '1.2.0', '1.3.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
  });
  const r = search(s, { maxSolutions: 2, maxNodes: 10000 });
  assert.equal(r.status, 'capped');
  assert.deepEqual(keys(r), ['a@1.0.0', 'a@1.1.0']);
});

test('solver：maxNodes 耗尽 → status=budget（不谎称 exhausted）', () => {
  const s = sys({
    registry: { a: ['1.0.0', '1.1.0', '1.2.0', '1.3.0', '1.4.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
  });
  const r = search(s, { maxSolutions: 100, maxNodes: 3 });
  assert.equal(r.status, 'budget');
  assert.equal(r.nodes, 3);
  assert.equal(r.solutions.length, 2);
});

test('solver：空 roots → 空指派是唯一解（1 个空解）', () => {
  const s = sys({ registry: { a: ['1.0.0'] }, roots: [] });
  const r = search(s, { maxSolutions: 100, maxNodes: 100 });
  assert.equal(r.status, 'exhausted');
  assert.deepEqual(r.solutions, [{}]);
});

test('solver：DS104 死路归因 —— 根约束没有任何可满足版本', () => {
  const s = sys({ registry: { a: ['1.0.0'] }, roots: [{ name: 'a', range: '^2.0.0' }] });
  const r = search(s, {});
  assert.equal(r.solutions.length, 0);
  assert.deepEqual(r.deadEnds.map((d) => [d.constraintId, d.code]), [['root#1', 'DS104']]);
  assert.match(r.deadEnds[0].detail, /没有一个落在区间内/);
});

test('solver：DS105 死路归因 —— 依赖边指向 registry 里不存在的包', () => {
  const s = sys({
    registry: { a: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { ghost: '^1.0.0' } },
  });
  const r = search(s, {});
  assert.equal(r.solutions.length, 0);
  assert.deepEqual(r.deadEnds.map((d) => [d.constraintId, d.code]), [['a@1.0.0 → ghost', 'DS105']]);
  assert.match(r.deadEnds[0].detail, /不存在的包 ghost/);
});

test('solver：DS106 死路归因 —— 依赖包存在但没有版本落在区间内', () => {
  const s = sys({
    registry: { a: ['1.0.0'], b: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { b: '^3.0.0' } },
  });
  const r = search(s, {});
  assert.equal(r.solutions.length, 0);
  assert.deepEqual(r.deadEnds.map((d) => [d.constraintId, d.code]), [['a@1.0.0 → b', 'DS106']]);
  assert.match(r.deadEnds[0].detail, /没有一个落在 \^3\.0\.0 内/);
});

test('solver：DS403 归因 —— 预发布版本数值在区间内但被 npm 规则排除', () => {
  const s = sys({
    registry: { a: ['1.0.0', '1.2.0-beta.1'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
  });
  const r = search(s, { maxSolutions: 10 });
  assert.deepEqual(r.prerelease, [{ constraintId: 'root#1', name: 'a', version: '1.2.0-beta.1', rangeText: '^1.0.0' }]);
  assert.deepEqual(keys(r), ['a@1.0.0']);
});

test('solver：不可达版本的死边不会发射死路归因', () => {
  const s = sys({
    registry: { a: ['1.0.0', '2.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@2.0.0': { ghost: '^1.0.0' } },
  });
  const r = search(s, { maxSolutions: 10 });
  assert.deepEqual(keys(r), ['a@1.0.0']);
  assert.deepEqual(r.deadEnds, []);
});

test('solver：依赖边是条件式的 —— 来源版本未被选中时不生效', () => {
  const s = sys({
    registry: { a: ['1.0.0', '1.1.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { ghost: '^1.0.0' } },
  });
  const r = search(s, { maxSolutions: 10 });
  assert.deepEqual(keys(r), ['a@1.1.0']);
  assert.deepEqual(r.deadEnds.map((d) => d.code), ['DS105']);
});

test('solver：同名包只能选一个版本（单版本模型）', () => {
  const s = sys({
    registry: { a: ['1.0.0'], b: ['1.0.0', '2.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }, { name: 'b', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { b: '^2.0.0' } },
  });
  const r = search(s, { maxSolutions: 10 });
  assert.equal(r.solutions.length, 0);
});

test('solver：自依赖（a@1.0.0 → a ^1.0.0）能收敛不死循环', () => {
  const s = sys({
    registry: { a: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { a: '^1.0.0' } },
  });
  const r = search(s, { maxSolutions: 10, maxNodes: 1000 });
  assert.equal(r.status, 'exhausted');
  assert.deepEqual(keys(r), ['a@1.0.0']);
});
