// CLI 端到端：每个子命令一条 spawnSync，断言到输出的那一行与退出码。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BIN = join(ROOT, 'bin', 'depsat.mjs');
const FX = (name) => join(ROOT, 'examples', 'fixtures', name);

function run(args, opts = {}) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env,
    input: opts.input,
    maxBuffer: 32 * 1024 * 1024,
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const lastLine = (s) => s.replace(/\n+$/, '').split('\n').pop();
const assertExitLine = (r, expected) => {
  const last = lastLine(r.stdout);
  assert.match(last, /^退出码 \d+$/, `最后一行不是退出码行：${JSON.stringify(last)}`);
  assert.equal(Number(last.slice(4)), expected);
  assert.equal(r.code, expected);
};

test('cli：--version 打印版本号并退出 0', () => {
  const r = run(['--version']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'depsat 0.1.0\n');
});

test('cli：version 子命令与 --version 等价', () => {
  const r = run(['version']);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'depsat 0.1.0\n');
});

test('cli：--help 打印用法并退出 0（描述型调用不是错误）', () => {
  const r = run(['--help']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^用法：$/m);
  assert.match(r.stdout, /depsat audit <system\.json\|-> \[--json\] \[--quiet\] \[--budget N\] \[--max-solutions N\]/);
  assert.match(r.stdout, /depsat core <system\.json\|->/);
});

test('cli：help 子命令退出 0；一个参数都不给退出 2（两者不能混成一个分支）', () => {
  assert.equal(run(['help']).code, 0);
  const bare = run([]);
  assert.equal(bare.code, 2);
  assert.match(bare.stdout, /^用法：$/m);
});

test('cli：未知子命令 → 退出 2，stderr 写明未知子命令', () => {
  const r = run(['nope']);
  assert.equal(r.code, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^用法错误：未知子命令：nope$/m);
});

test('cli：未知标志 → 退出 2，stderr 列出该子命令可用的标志', () => {
  const r = run(['audit', FX('pinned.json'), '--wat']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /^用法错误：子命令 audit 不认识标志 --wat（可用：--json --quiet --budget --max-solutions）$/m);
});

test('cli：audit pinned —— 最后一行是退出码 0，屏幕结论与退出码同源', () => {
  const r = run(['audit', FX('pinned.json')]);
  assertExitLine(r, 0);
  assert.match(r.stdout, /^结论 pinned —— /m);
  assert.match(r.stdout, /^  \[ok\]\s+DS101\s+有解且唯一：唯一解 a@1\.0\.0,b@2\.0\.0$/m);
  assert.match(r.stdout, /^搜索 4 节点（已穷举） · 解的数量 精确 1 · 双实现互证 一致（DFS 1 = 穷举 1，24 种赋值全查）$/m);
});

test('cli：audit underdetermined —— 退出码 1，屏幕列出示例解', () => {
  const r = run(['audit', FX('underdetermined.json')]);
  assertExitLine(r, 1);
  assert.match(r.stdout, /^结论 underdetermined —— /m);
  assert.match(r.stdout, /^示例解（前 2 个 \/ 共 2 个）：$/m);
});

test('cli：audit unsat —— 退出码 1，屏幕上有 MUS / MCS', () => {
  const r = run(['audit', FX('unsat.json')]);
  assertExitLine(r, 1);
  assert.match(r.stdout, /^结论 unsat —— 无解：不存在满足全部约束的版本指派$/m);
  assert.match(r.stdout, /^  \[finding\]\s+DS301\s+MUS 最小不可满足核心（3 条约束）/m);
  assert.match(r.stdout, /^包状态：无解，没有包状态可谈/m);
});

test('cli：audit unknown 夹具 —— 退出码 3（不折叠进有解也不折叠进无解）', () => {
  for (const [fx, code] of [
    ['unknown-empty.json', 'DS502'],
    ['unknown-range.json', 'DS401'],
    ['unknown-version.json', 'DS402'],
    ['unknown-dup.json', 'DS504'],
  ]) {
    const r = run(['audit', FX(fx)]);
    assertExitLine(r, 3);
    assert.match(r.stdout, /^结论 unknown —— 无法判定（见事实）$/m);
    assert.match(r.stdout, new RegExp(`^  \\[unknown\\]\\s+${code}\\s`, 'm'));
  }
});

test('cli：audit --quiet 只打印结论词 + 退出码行', () => {
  const r = run(['audit', FX('underdetermined.json'), '--quiet']);
  assert.equal(r.stdout, 'underdetermined\n退出码 1\n');
  assert.equal(r.code, 1);
});

test('cli：audit --json 是纯 JSON（没有退出码行），exitCode 字段与进程退出码一致', () => {
  const r = run(['audit', FX('unsat.json'), '--json']);
  assert.equal(r.code, 1);
  assert.equal(r.stdout.includes('退出码'), false);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.version, '0.1.0');
  assert.equal(parsed.verdict, 'unsat');
  assert.equal(parsed.exitCode, 1);
  assert.equal(parsed.core.mus.size, 3);
});

test('cli：audit --budget 1 → 搜索预算耗尽，DS501，退出码 3', () => {
  const r = run(['audit', FX('pinned.json'), '--budget', '1']);
  assertExitLine(r, 3);
  assert.match(r.stdout, /^结论 unknown —— 无法判定（见事实）$/m);
  assert.match(r.stdout, /^  \[unknown\]\s+DS501\s+搜索在 1 个节点内没有走完/m);
});

test('cli：audit --max-solutions 2 在 underdetermined 上仍是退出码 1，解数改为「至少」', () => {
  const r = run(['audit', FX('underdetermined.json'), '--max-solutions', '2']);
  assertExitLine(r, 1);
  assert.match(r.stdout, /^搜索 5 节点（达到上限 2（未穷举）） · 解的数量 至少 2 · /m);
  assert.match(r.stdout, /^  \[info\]\s+DS205\s+解的数量：至少 2（达到上限 2，未穷举）$/m);
  assert.match(r.stdout, /^结论 underdetermined —— /m);
});

test('cli：--flag=value 形式与分开写等价', () => {
  const a = run(['audit', FX('pinned.json'), '--budget=1']);
  const b = run(['audit', FX('pinned.json'), '--budget', '1']);
  assert.equal(a.stdout, b.stdout);
  assert.equal(a.code, b.code);
  assertExitLine(a, 3);
});

test('cli：check 只输出结论词 + 退出码行（脚本可消费）', () => {
  const r = run(['check', FX('pinned.json')]);
  assert.equal(r.stdout, 'pinned\n退出码 0\n');
  assert.equal(r.code, 0);
  const u = run(['check', FX('underdetermined.json')]);
  assert.equal(u.stdout, 'underdetermined\n退出码 1\n');
  assert.equal(u.code, 1);
});

test('cli：check --json 输出完整审计结果', () => {
  const r = run(['check', FX('prerelease.json'), '--json']);
  assert.equal(r.code, 0);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.verdict, 'pinned');
  assert.equal(parsed.facts.some((f) => f.code === 'DS403'), true);
});

test('cli：explain 打印包状态解释并以该系统的退出码退出', () => {
  const r = run(['explain', FX('underdetermined.json'), 'a']);
  assertExitLine(r, 1);
  assert.match(r.stdout, /^包 a · 状态 free —— 在全部解里都出现，但版本可变$/m);
  assert.match(r.stdout, /^  1\.0\.0  可出现$/m);
  assert.match(r.stdout, /^  \[root\]\s+root#1\s+a \^1\.0\.0$/m);
  assert.match(r.stdout, /^结论 a = free —— 在全部解里都出现，但版本可变$/m);
  const ok = run(['explain', FX('pinned.json'), 'c']);
  assertExitLine(ok, 0);
  assert.match(ok.stdout, /^包 c · 状态 absent —— 任何解里都不会安装$/m);
  assert.match(ok.stdout, /^  3\.0\.0  不可出现$/m);
  assert.match(ok.stdout, /^  \[dep\]\s+b@2\.1\.0 → c\s+b@2\.1\.0 → c \^3\.0\.0$/m);
});

test('cli：explain 不存在的包 / 缺包名 → 用法错误退出 2', () => {
  const missing = run(['explain', FX('pinned.json'), 'zzz']);
  assert.equal(missing.code, 2);
  assert.equal(missing.stdout, '');
  assert.match(missing.stderr, /^用法错误：约束系统里没有提到包 "zzz"/m);
  const noArg = run(['explain', FX('pinned.json')]);
  assert.equal(noArg.code, 2);
  assert.match(noArg.stderr, /^用法错误：explain 需要第二个参数：包名$/m);
});

test('cli：explain --json 输出机器可读解释', () => {
  const r = run(['explain', FX('underdetermined.json'), 'b', '--json']);
  assert.equal(r.code, 1);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.package, 'b');
  assert.equal(parsed.state, 'optional');
  assert.deepEqual(parsed.versions, [{ version: '1.0.0', possible: true }]);
  assert.equal(parsed.exitCode, 1);
});

test('cli：core —— unsat 退出码 1（has-core）、pinned 退出码 0（no-core）、unknown 退出码 3', () => {
  const unsat = run(['core', FX('unsat.json')]);
  assertExitLine(unsat, 1);
  assert.match(unsat.stdout, /^MUS 最小不可满足核心（3 条约束，已证明极小）：$/m);
  assert.match(unsat.stdout, /^结论 has-core —— /m);
  const pinned = run(['core', FX('pinned.json')]);
  assertExitLine(pinned, 0);
  assert.match(pinned.stdout, /^没有 MUS \/ MCS：只有无解的系统才有不可满足核心与修正集。$/m);
  assert.match(pinned.stdout, /^结论 no-core —— 系统有解（pinned），不存在不可满足核心$/m);
  const unknown = run(['core', FX('unknown-empty.json')]);
  assertExitLine(unknown, 3);
  assert.match(unknown.stdout, /^结论 unknown —— 无法判定：不计算 MUS \/ MCS$/m);
  // underdetermined：审计退出码是 1，但 core 的结论是「有解 → 没有核心」→ 退出码 0（描述型命令不继承审计退出码）
  const under = run(['core', FX('underdetermined.json')]);
  assertExitLine(under, 0);
  assert.match(under.stdout, /^结论 no-core —— 系统有解（underdetermined），不存在不可满足核心$/m);
});

test('cli：core --json 带 coreVerdict 字段，退出码与 coreVerdict.exitCode 一致', () => {
  const r = run(['core', FX('unsat-two.json'), '--json']);
  assert.equal(r.code, 1);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.verdict, 'unsat');
  assert.equal(parsed.coreVerdict.verdict, 'has-core');
  assert.equal(parsed.coreVerdict.exitCode, 1);
  assert.deepEqual(parsed.core.mcs.ids, ['root#2', 'root#4']);
});

test('cli：rules 打印 23 条规则 + 退出码行；rules --json 是纯 JSON', () => {
  const r = run(['rules']);
  assertExitLine(r, 0);
  const lines = r.stdout.split('\n').filter((l) => /^\s+DS\d{3}\s/.test(l));
  assert.equal(lines.length, 23);
  assert.match(r.stdout, /^depsat 0\.1\.0 · 规则表（23 条 \/ 5 层）$/m);
  const j = run(['rules', '--json']);
  assert.equal(j.code, 0);
  const parsed = JSON.parse(j.stdout);
  assert.equal(parsed.version, '0.1.0');
  assert.equal(parsed.rules.length, 23);
  assert.equal(parsed.rules[0].code, 'DS101');
});

test('cli：从 stdin 读输入 —— 显式 - 与缺省文件参数都行', () => {
  const input = JSON.stringify({
    registry: { a: ['1.0.0'] },
    roots: [{ name: 'a', range: '^1.0.0' }],
    deps: {},
  });
  const dash = run(['check', '-'], { input });
  assert.equal(dash.stdout, 'pinned\n退出码 0\n');
  assert.equal(dash.code, 0);
  const bare = run(['check'], { input });
  assert.equal(bare.stdout, 'pinned\n退出码 0\n');
  assert.equal(bare.code, 0);
});

test('cli：读不到文件 / 非法 JSON → 用法错误退出 2', () => {
  const missing = run(['audit', '/no/such/file.json']);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /^用法错误：读不到输入文件：\/no\/such\/file\.json（ENOENT）$/m);
  const bad = run(['audit', '-'], { input: '{' });
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /^用法错误：输入不是合法 JSON：/m);
});

test('cli：--budget / --max-solutions 的参数校验 → 用法错误退出 2', () => {
  for (const [args, msg] of [
    [['audit', FX('pinned.json'), '--budget', '0'], /^用法错误：--budget 必须不小于 1，收到：0$/m],
    [['audit', FX('pinned.json'), '--budget', 'abc'], /^用法错误：--budget 必须是不小于 1 的整数，收到："abc"$/m],
    [['audit', FX('pinned.json'), '--budget'], /^用法错误：--budget 需要一个不小于 1 的整数$/m],
    [['audit', FX('pinned.json'), '--max-solutions', '1'], /^用法错误：--max-solutions 必须不小于 2，收到：1$/m],
  ]) {
    const r = run(args);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.stderr, msg);
  }
});

test('cli：子命令不接受不属于它的标志（check 不认识 --quiet）', () => {
  const r = run(['check', FX('pinned.json'), '--quiet']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /^用法错误：子命令 check 不认识标志 --quiet（可用：--json --budget --max-solutions）$/m);
});
