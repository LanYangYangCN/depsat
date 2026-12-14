// 夹具生成器：确定性输出 examples/fixtures/*.json（同一份代码跑两次逐字节相同）。
//   node examples/make-fixtures.mjs
// 每个夹具对应一个判定分支；测试与 README 都直接读这些文件。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, 'fixtures');

// 字符串数组保持单行（夹具要人读），对象与对象数组逐行缩进。
function fmt(v, ind = '') {
  if (Array.isArray(v)) {
    if (v.every((x) => x === null || typeof x !== 'object')) return `[${v.map((x) => JSON.stringify(x)).join(', ')}]`;
    const inner = `${ind}  `;
    return `[\n${v.map((x) => `${inner}${fmt(x, inner)}`).join(',\n')}\n${ind}]`;
  }
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (keys.length === 0) return '{}';
    const inner = `${ind}  `;
    return `{\n${keys.map((k) => `${inner}${JSON.stringify(k)}: ${fmt(v[k], inner)}`).join(',\n')}\n${ind}}`;
  }
  return JSON.stringify(v);
}

export const FIXTURES = {
  // 唯一解：a ^1.0.0 只能选 a@1.0.0（a@2.0.0 被根约束排除），a@1.0.0 把 b 钉在 ~2.0.0 → b@2.0.0；
  // b@2.1.0 的 c 边不生效 → c absent。穷举 24 种赋值全查。
  'pinned.json': {
    registry: { a: ['1.0.0', '2.0.0'], b: ['1.0.0', '2.0.0', '2.1.0'], c: ['3.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }, { name: 'b', range: '^2.0.0' }],
    deps: {
      'a@1.0.0': { b: '~2.0.0' },
      'a@2.0.0': { b: '^1.0.0' },
      'b@2.1.0': { c: '^3.0.0' },
    },
  },
  // 两个解：a@1.0.0（没有依赖边）或 a@1.1.0（带来 b、c）。a 是 free，b / c 是 optional。
  'underdetermined.json': {
    registry: { a: ['1.0.0', '1.1.0'], b: ['1.0.0'], c: ['2.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: { 'a@1.1.0': { b: '^1.0.0', c: '^2.0.0' } },
  },
  // 无解：根要 a ^1.0.0 与 b ^1.0.0，而 a@1.0.0 要求 b ^2.0.0。
  // MUS 3 条（a ^1.0.0 · b ^1.0.0 · a@1.0.0 → b ^2.0.0），MCS 1 条（删掉那条边即可）。
  'unsat.json': {
    registry: { a: ['1.0.0'], b: ['1.0.0', '2.0.0'], c: ['1.0.0'], d: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }, { name: 'b', range: '^1.0.0' }, { name: 'd', range: '^1.0.0' }],
    deps: { 'a@1.0.0': { b: '^2.0.0', c: '^1.0.0' } },
  },
  // 无解且不存在只删一条的修法：a 与 b 各有两条互相冲突的根约束 → MUS 2 条、MCS 2 条（DS305）。
  'unsat-two.json': {
    registry: { a: ['1.0.0', '2.0.0'], b: ['1.0.0', '2.0.0'] },
    roots: [
      { name: 'a', range: '^1.0.0' },
      { name: 'a', range: '^2.0.0' },
      { name: 'b', range: '^1.0.0' },
      { name: 'b', range: '^2.0.0' },
    ],
    deps: {},
  },
  // 预发布：1.2.0-beta.1 数值上落在 ^1.0.0 内，但没有同 [1,2,0] 的预发布比较器 → 被排除（DS403）。
  'prerelease.json': {
    registry: { a: ['1.0.0', '1.2.0-beta.1'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: {},
  },
  // 空输入：roots 为空 → 空指派真空满足，但真空可满足不算可满足（DS502）。
  'unknown-empty.json': { registry: {}, roots: [], deps: {} },
  // 区间语法不在支持子集内 → DS401。
  'unknown-range.json': {
    registry: { a: ['1.0.0'] },
    roots: [{ name: 'a', range: '1.2.3.4' }],
    deps: {},
  },
  // registry 里有不是 semver 的版本号 → DS402。
  'unknown-version.json': {
    registry: { a: ['1.0.0', 'latest'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: {},
  },
  // 同一个版本写了两遍（v 前缀规范化后相同）→ DS504。
  'unknown-dup.json': {
    registry: { a: ['1.0.0', 'v1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: {},
  },
};

export function main() {
  mkdirSync(DIR, { recursive: true });
  for (const name of Object.keys(FIXTURES)) {
    writeFileSync(join(DIR, name), `${fmt(FIXTURES[name])}\n`);
  }
  console.log(`已写出 ${Object.keys(FIXTURES).length} 个夹具到 examples/fixtures/`);
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith('make-fixtures.mjs')) {
  process.exitCode = main();
}
