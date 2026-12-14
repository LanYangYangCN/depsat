// 输入模型：规范化、排序、id 稳定、前提问题（DS401 / DS402 / DS504）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSystem, systemSummary, solutionKey } from '../src/index.mjs';

const codesOf = (problems) => problems.map((p) => p.code).sort();

test('model：规范化后 roots / edges / constraints / names 排序与 id 稳定', () => {
  const { system, problems } = normalizeSystem({
    registry: { b: ['2.0.0', '1.0.0'], a: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }, { name: 'b', range: '^2.0.0' }],
    deps: { 'b@2.0.0': { a: '^1.0.0' }, 'a@1.0.0': { b: '~1.0.0' } },
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(system.roots.map((r) => r.id), ['root#1', 'root#2']);
  assert.deepEqual(system.roots.map((r) => r.text), ['a ^1.0.0', 'b ^2.0.0']);
  assert.deepEqual(system.edges.map((e) => e.id), ['a@1.0.0 → b', 'b@2.0.0 → a']);
  assert.deepEqual(system.edges.map((e) => e.text), ['a@1.0.0 → b ~1.0.0', 'b@2.0.0 → a ^1.0.0']);
  assert.deepEqual(system.constraints.map((c) => c.id), ['root#1', 'root#2', 'a@1.0.0 → b', 'b@2.0.0 → a']);
  assert.deepEqual(system.names, ['a', 'b']);
});

test('model：registry 版本按 semver 升序排列而不是字典序', () => {
  const { system } = normalizeSystem({
    registry: { a: ['1.10.0', '1.2.0', '1.9.0', '1.2.0-beta.1'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
  });
  assert.deepEqual(system.registry.get('a').map((v) => v.text), ['1.2.0-beta.1', '1.2.0', '1.9.0', '1.10.0']);
});

test('model：scoped 包名 @scope/name@1.0.0 的 deps 键能正确拆出包名与版本', () => {
  const { system, problems } = normalizeSystem({
    registry: { '@scope/pkg': ['1.0.0'] },
    roots: [{ name: '@scope/pkg', range: '^1.0.0' }],
    deps: { '@scope/pkg@1.0.0': { '@scope/dep': '^1.0.0' } },
  });
  assert.deepEqual(problems, []);
  assert.equal(system.edges[0].sourceName, '@scope/pkg');
  assert.equal(system.edges[0].sourceText, '1.0.0');
  assert.equal(system.edges[0].dep, '@scope/dep');
});

test('model：非法区间 → DS401，且 system 里不保留这条根约束', () => {
  const { system, problems } = normalizeSystem({
    registry: { a: ['1.0.0'] },
    roots: [{ name: 'a', range: '1.2.3.4' }],
  });
  assert.deepEqual(codesOf(problems), ['DS401']);
  assert.equal(system.roots.length, 0);
  assert.equal(system.constraints.length, 0);
});

test('model：非法版本 → DS402（registry 与 deps 键都查）', () => {
  const a = normalizeSystem({ registry: { a: ['1.0.0', 'latest'] }, roots: [{ name: 'a', range: '^1.0.0' }] });
  assert.deepEqual(codesOf(a.problems), ['DS402']);
  const b = normalizeSystem({
    registry: { a: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@latest': { b: '^1.0.0' } },
  });
  assert.deepEqual(codesOf(b.problems), ['DS402']);
});

test('model：重复 registry 版本（规范化后相同）→ DS504，只保留第一条', () => {
  const { system, problems } = normalizeSystem({
    registry: { a: ['1.0.0', 'v1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
  });
  assert.deepEqual(codesOf(problems), ['DS504']);
  assert.equal(system.registry.get('a').length, 1);
});

test('model：输入不是对象 / 缺 roots 数组 → DS401', () => {
  assert.deepEqual(codesOf(normalizeSystem(null).problems), ['DS401']);
  assert.deepEqual(codesOf(normalizeSystem([]).problems), ['DS401']);
  assert.deepEqual(codesOf(normalizeSystem({ registry: {}, deps: {} }).problems), ['DS401']);
  assert.deepEqual(codesOf(normalizeSystem({ registry: {}, roots: 'x' }).problems), ['DS401']);
});

test('model：deps 键缺少 @ 或 @ 在开头 → DS402', () => {
  const a = normalizeSystem({ registry: { a: ['1.0.0'] }, roots: [{ name: 'a', range: '^1.0.0' }], deps: { a: {} } });
  assert.deepEqual(codesOf(a.problems), ['DS402']);
  const b = normalizeSystem({ registry: { a: ['1.0.0'] }, roots: [{ name: 'a', range: '^1.0.0' }], deps: { '@scope/pkg': {} } });
  assert.deepEqual(codesOf(b.problems), ['DS402']);
});

test('model：deps 值不是对象 → DS401；依赖区间不可解析 → DS401', () => {
  const a = normalizeSystem({ registry: { a: ['1.0.0'] }, roots: [{ name: 'a', range: '^1.0.0' }], deps: { 'a@1.0.0': 'b' } });
  assert.deepEqual(codesOf(a.problems), ['DS401']);
  const b = normalizeSystem({
    registry: { a: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { b: 'git+https://example.com/b.git' } },
  });
  assert.deepEqual(codesOf(b.problems), ['DS401']);
  assert.equal(b.system.edges.length, 0);
});

test('model：空 deps 可以省略', () => {
  const { system, problems } = normalizeSystem({ registry: { a: ['1.0.0'] }, roots: [{ name: 'a', range: '^1.0.0' }] });
  assert.deepEqual(problems, []);
  assert.equal(system.edges.length, 0);
});

test('model：systemSummary 统计根 / 边 / 约束 / 包 / 版本', () => {
  const { system } = normalizeSystem({
    registry: { a: ['1.0.0', '1.1.0'], b: ['2.0.0'], c: ['3.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.1.0': { b: '^2.0.0', c: '^3.0.0' } },
  });
  assert.deepEqual(systemSummary(system), { roots: 1, edges: 2, constraints: 3, packages: 3, versions: 4 });
});

test('model：solutionKey 按键排序拼成 name@version', () => {
  assert.equal(solutionKey({ b: '2.0.0', a: '1.0.0' }), 'a@1.0.0,b@2.0.0');
  assert.equal(solutionKey({}), '');
});
