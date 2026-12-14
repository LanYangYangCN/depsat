// 无解归因（MUS / MCS）：极小性、删除法方向、预算耗尽不声称极小。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeSystem, search, analyzeCore, solutionKey } from '../src/index.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const load = (name) => JSON.parse(readFileSync(join(ROOT, 'examples', 'fixtures', name), 'utf8'));
const sysOf = (raw) => {
  const { system, problems } = normalizeSystem(raw);
  assert.deepEqual(problems, []);
  return system;
};
const subset = (system, ids) => {
  const keep = new Set(ids);
  return {
    registry: system.registry,
    roots: system.roots.filter((r) => keep.has(r.id)),
    edges: system.edges.filter((e) => keep.has(e.id)),
    constraints: system.constraints.filter((c) => keep.has(c.id)),
  };
};
const solvable = (system, ids) => search(subset(system, ids), { maxSolutions: 10, maxNodes: 10000 }).solutions;
const allIds = (system) => system.constraints.map((c) => c.id);
const minus = (ids, drop) => ids.filter((id) => !drop.includes(id));

test('core：unsat.json 的约束表 —— 根按声明顺序、边按来源包名与版本排序', () => {
  const s = sysOf(load('unsat.json'));
  assert.deepEqual(allIds(s), ['root#1', 'root#2', 'root#3', 'a@1.0.0 → b', 'a@1.0.0 → c']);
  assert.deepEqual(s.constraints.map((c) => c.text), [
    'a ^1.0.0',
    'b ^1.0.0',
    'd ^1.0.0',
    'a@1.0.0 → b ^2.0.0',
    'a@1.0.0 → c ^1.0.0',
  ]);
});

test('core：unsat.json 的 MUS 是 3 条且已证明极小', () => {
  const s = sysOf(load('unsat.json'));
  const c = analyzeCore(s);
  assert.deepEqual(c.mus.ids, ['root#1', 'root#2', 'a@1.0.0 → b']);
  assert.equal(c.mus.size, 3);
  assert.equal(c.mus.proven, true);
  assert.equal(c.mus.nodes, 16);
  // 核心自身不可满足；删掉其中任一条就变可满足（极小性）
  assert.equal(solvable(s, c.mus.ids).length, 0);
  for (const id of c.mus.ids) {
    assert.ok(solvable(s, minus(c.mus.ids, [id])).length > 0, `删掉 ${id} 后应可满足`);
  }
});

test('core：unsat.json 的 MCS 是 1 条 —— 移除那条依赖边系统就有解', () => {
  const s = sysOf(load('unsat.json'));
  const c = analyzeCore(s);
  assert.deepEqual(c.mcs.ids, ['a@1.0.0 → b']);
  assert.equal(c.mcs.size, 1);
  assert.equal(c.mcs.proven, true);
  assert.equal(c.mcs.nodes, 16);
  const all = allIds(s);
  const fixed = solvable(s, minus(all, c.mcs.ids));
  assert.deepEqual(fixed.map(solutionKey), ['a@1.0.0,b@1.0.0,c@1.0.0,d@1.0.0']);
  // 最小修正集不唯一：单独移除 root#1（a 不再被选中，边真空失效）或 root#2（b 的根约束）也能修好；
  // 而移除 root#3 或 a@1.0.0 → c 不行。MCS 返回的是「其中一个」极小修正集。
  assert.equal(solvable(s, minus(all, ['root#1'])).length, 1);
  assert.equal(solvable(s, minus(all, ['root#2'])).length, 1);
  assert.equal(solvable(s, minus(all, ['root#3'])).length, 0);
  assert.equal(solvable(s, minus(all, ['a@1.0.0 → c'])).length, 0);
});

test('core：unsat-two.json —— MUS 2 条、MCS 2 条，不存在只删一条的修法', () => {
  const s = sysOf(load('unsat-two.json'));
  const all = allIds(s);
  const c = analyzeCore(s);
  assert.deepEqual(c.mus.ids, ['root#3', 'root#4']);
  assert.equal(c.mus.size, 2);
  assert.equal(c.mus.nodes, 7);
  assert.deepEqual(c.mcs.ids, ['root#2', 'root#4']);
  assert.equal(c.mcs.size, 2);
  assert.equal(c.mcs.nodes, 8);
  // 任何一条单独移除都仍无解
  for (const id of all) {
    assert.equal(solvable(s, minus(all, [id])).length, 0, `只删 ${id} 应仍无解`);
  }
  // 两条一起移除才有解
  assert.deepEqual(solvable(s, minus(all, c.mcs.ids)).map(solutionKey), ['a@1.0.0,b@1.0.0']);
  // 少移除 MCS 里任何一条都仍无解
  for (const id of c.mcs.ids) {
    assert.equal(solvable(s, minus(all, minus(c.mcs.ids, [id]))).length, 0);
  }
});

test('core：空约束系统 —— 没有 MUS / MCS（不是「空核心」）', () => {
  const s = sysOf({ registry: {}, roots: [], deps: {} });
  assert.deepEqual(analyzeCore(s), { mus: null, mcs: null, nodes: 0 });
});

test('core：预算耗尽 —— proven=false，只给出一个子集，不声称极小', () => {
  const s = sysOf(load('unsat.json'));
  const all = allIds(s);
  const one = analyzeCore(s, { maxNodes: 1 });
  assert.equal(one.mus.proven, false);
  assert.equal(one.mcs.proven, false);
  assert.deepEqual(one.mus.ids, all);
  assert.deepEqual(one.mcs.ids, all);
  const four = analyzeCore(s, { maxNodes: 4 });
  assert.equal(four.mus.proven, false);
  assert.equal(four.mcs.proven, false);
  assert.ok(four.mus.size <= all.length);
  assert.ok(four.mcs.size <= all.length);
});

test('core：极小性自检 —— MUS 每条都必需，MCS 补回任一条仍无解', () => {
  const s = sysOf(load('unsat.json'));
  const all = allIds(s);
  const c = analyzeCore(s);
  assert.equal(solvable(s, c.mus.ids).length, 0);
  for (const id of c.mus.ids) {
    assert.ok(solvable(s, minus(c.mus.ids, [id])).length > 0);
  }
  const base = minus(all, c.mcs.ids);
  assert.ok(solvable(s, base).length > 0);
  assert.ok(c.mcs.size >= 1);
  for (const id of c.mcs.ids) {
    assert.equal(solvable(s, [...base, id]).length, 0, `把 ${id} 加回去应仍无解`);
  }
});
