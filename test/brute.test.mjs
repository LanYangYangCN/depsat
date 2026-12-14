// 穷举基准：与 DFS 独立的第二条路径（含闭包检查与跳过语义）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSystem, search, bruteCheck, solutionKey } from '../src/index.mjs';

const sys = (raw) => {
  const { system, problems } = normalizeSystem(raw);
  assert.deepEqual(problems, []);
  return system;
};
const keysOf = (sols) => sols.map(solutionKey);

const PINNED = {
  registry: { a: ['1.0.0', '2.0.0'], b: ['1.0.0', '2.0.0', '2.1.0'], c: ['3.0.0'] },
  roots: [{ name: 'a', range: '^1.0.0' }, { name: 'b', range: '^2.0.0' }],
  deps: { 'a@1.0.0': { b: '~2.0.0' }, 'a@2.0.0': { b: '^1.0.0' }, 'b@2.1.0': { c: '^3.0.0' } },
};

test('brute：与 DFS 在 pinned 系统上给出一致的解集', () => {
  const s = sys(PINNED);
  const dfs = search(s, { maxSolutions: 100 });
  const brute = bruteCheck(s);
  assert.equal(brute.status, 'done');
  assert.deepEqual(keysOf(brute.solutions), keysOf(dfs.solutions));
  assert.deepEqual(keysOf(brute.solutions), ['a@1.0.0,b@2.0.0']);
});

test('brute：闭包检查 —— 没人要的包不会「顺便」出现在解里', () => {
  const s = sys({ ...PINNED, registry: { ...PINNED.registry, unused: ['9.9.9'] } });
  const brute = bruteCheck(s);
  assert.equal(brute.count, 1);
  assert.equal(brute.solutions.some((sol) => 'unused' in sol), false);
});

test('brute：赋值总数超过 limit → skipped（不是一致，是没查）', () => {
  const s = sys(PINNED);
  const brute = bruteCheck(s, { limit: 5 });
  assert.equal(brute.status, 'skipped');
  assert.equal(brute.count, null);
  assert.match(brute.reason, /穷举上限 5/);
});

test('brute：无解系统给出 count 0', () => {
  const s = sys({ registry: { a: ['1.0.0'] }, roots: [{ name: 'a', range: '^2.0.0' }] });
  const brute = bruteCheck(s);
  assert.equal(brute.status, 'done');
  assert.equal(brute.count, 0);
  assert.deepEqual(brute.solutions, []);
});

test('brute：条件式依赖边只在该来源版本被选中时检查', () => {
  const s = sys({
    registry: { a: ['1.0.0', '1.1.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { ghost: '^1.0.0' } },
  });
  const brute = bruteCheck(s);
  assert.deepEqual(keysOf(brute.solutions), ['a@1.1.0']);
});

test('brute：root 指向 registry 里不存在的包 → 0 个解', () => {
  const s = sys({ registry: { a: ['1.0.0'] }, roots: [{ name: 'z', range: '^1.0.0' }] });
  const brute = bruteCheck(s);
  assert.equal(brute.status, 'done');
  assert.equal(brute.count, 0);
});

test('brute：assignments 等于 ∏(版本数+1)', () => {
  const s = sys(PINNED);
  const brute = bruteCheck(s);
  assert.equal(brute.assignments, 3 * 4 * 2);
  assert.equal(brute.count, 1);
});
