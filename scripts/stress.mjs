// 门禁：确定性压测。同一条命令跑 3 轮，stdout + stderr + 退出码必须逐字节相同。
//
// 为什么这条门禁值得存在：
//   本工具的输出里没有时间戳、没有临时路径、没有哈希顺序 —— 这是设计出来的，不是碰巧的。
//   一旦有人在报告里加一个 `new Date()`、或者把 Map 的迭代顺序当排序用，
//   逐字节比对会立刻红，而不是等到某天 CI 里「偶发不一致」。
//
// 同时压库级 API：audit() / explainPackage() / analyzeCore() / render* 各跑两遍，
// 投影必须相同。CLI 只是外壳，真正的确定性在库里；只测外壳会漏掉 Map 顺序这类问题。

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const BIN = join(ROOT, 'bin', 'depsat.mjs');
const ROUNDS = 3;

const EX = (p) => join(ROOT, 'examples', 'fixtures', p);

// 每条命令都是一次真实调用；参数里不带任何随机/时间量。
const COMMANDS = [
  { args: ['version'] },
  { args: ['help'] },
  { args: ['rules'] },
  { args: ['rules', '--json'] },
  { args: ['audit', EX('pinned.json')] },
  { args: ['audit', EX('pinned.json'), '--json'] },
  { args: ['audit', EX('pinned.json'), '--quiet'] },
  { args: ['audit', EX('underdetermined.json')] },
  { args: ['audit', EX('underdetermined.json'), '--max-solutions', '2'] },
  { args: ['audit', EX('underdetermined.json'), '--json'] },
  { args: ['audit', EX('unsat.json')] },
  { args: ['audit', EX('unsat.json'), '--json'] },
  { args: ['audit', EX('unsat-two.json')] },
  { args: ['audit', EX('prerelease.json')] },
  { args: ['audit', EX('unknown-empty.json')] },
  { args: ['audit', EX('unknown-range.json')] },
  { args: ['audit', EX('unknown-version.json')] },
  { args: ['audit', EX('unknown-dup.json')] },
  { args: ['audit', EX('pinned.json'), '--budget', '1'] },
  { args: ['audit', EX('pinned.json'), '--budget', '2'] },
  { args: ['check', EX('pinned.json')] },
  { args: ['check', EX('underdetermined.json')] },
  { args: ['check', EX('unsat-two.json'), '--json'] },
  { args: ['explain', EX('underdetermined.json'), 'a'] },
  { args: ['explain', EX('underdetermined.json'), 'b'] },
  { args: ['explain', EX('pinned.json'), 'c'] },
  { args: ['explain', EX('unsat.json'), 'c', '--json'] },
  { args: ['core', EX('unsat.json')] },
  { args: ['core', EX('unsat.json'), '--json'] },
  { args: ['core', EX('pinned.json')] },
  { args: ['core', EX('underdetermined.json')] },
  { args: ['core', EX('unknown-empty.json')] },
  // 失败路径也要稳定：未知子命令、读不到文件、未知标志、不存在的包、参数越界
  { args: ['frobnicate'] },
  { args: ['audit', EX('no-such-file.json')] },
  { args: ['audit', EX('pinned.json'), '--bogus'] },
  { args: ['explain', EX('pinned.json'), 'zzz'] },
  { args: ['audit', EX('pinned.json'), '--budget', '0'] },
  { args: ['check', EX('pinned.json'), '--quiet'] },
];

function once(args, opts = {}) {
  const env = { ...process.env, ...(opts.env || {}) };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: opts.cwd || ROOT,
    encoding: 'utf8',
    env,
    maxBuffer: 32 * 1024 * 1024,
  });
  // 退出码单独编码，避免「输出相同但退出码不同」被判成一致
  return `exit=${r.status}\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`;
}

function firstDiff(a, b) {
  const la = a.split('\n');
  const lb = b.split('\n');
  for (let i = 0; i < Math.max(la.length, lb.length); i += 1) {
    if (la[i] !== lb[i]) {
      return { line: i + 1, a: la[i] ?? '(缺行)', b: lb[i] ?? '(缺行)' };
    }
  }
  return null;
}

function main() {
  const problems = [];
  let compared = 0;

  for (const { args } of COMMANDS) {
    const label = `depsat ${args.join(' ')}`;
    const runs = [];
    for (let i = 0; i < ROUNDS; i += 1) runs.push(once(args));
    for (let i = 1; i < ROUNDS; i += 1) {
      compared += 1;
      if (runs[i] !== runs[0]) {
        const d = firstDiff(runs[0], runs[i]);
        problems.push(
          `${label}\n    第 1 轮与第 ${i + 1} 轮不同（第 ${d ? d.line : '?'} 行）\n    第 1 轮：${JSON.stringify(d ? d.a : '')}\n    第 ${i + 1} 轮：${JSON.stringify(d ? d.b : '')}`,
        );
      }
    }
    if (runs[0].startsWith('exit=null')) problems.push(`${label} 没有正常退出（进程被信号终止）`);
  }

  return { problems, compared, commands: COMMANDS.length };
}

async function libraryChecks() {
  const problems = [];
  const {
    audit, explainPackage, analyzeCore, coreVerdict, crosscheckVerdict,
    renderAudit, renderExplain, renderCore, renderRules, toJson, withExit,
    normalizeSystem,
  } = await import(join(ROOT, 'src', 'index.mjs'));

  const load = (name) => JSON.parse(readFileSync(join(ROOT, 'examples', 'fixtures', name), 'utf8'));
  const NAMES = ['pinned.json', 'underdetermined.json', 'unsat.json', 'unsat-two.json', 'prerelease.json',
    'unknown-empty.json', 'unknown-range.json', 'unknown-version.json', 'unknown-dup.json'];

  const projectAudit = (r) => JSON.stringify({
    verdict: r.verdict,
    exitCode: r.exitCode,
    summary: r.summary,
    solutionCount: r.solutionCount,
    packages: r.packages,
    facts: r.facts.map((f) => [f.code, f.cls, f.layer, f.detail]),
    solutions: r.solutions,
    search: r.search,
    crosscheck: r.crosscheck,
    core: r.core,
    text: withExit(renderAudit(r), r.exitCode),
    json: toJson(r),
  });
  for (const name of NAMES) {
    const raw = load(name);
    const a = projectAudit(audit(raw));
    const b = projectAudit(audit(raw));
    if (a !== b) problems.push(`audit(${name}) 两次调用给出不同的投影`);
  }

  const projectExplain = (info) => JSON.stringify({
    package: info.package, state: info.state, versions: info.versions, roles: info.roles,
    verdict: info.verdict, exitCode: info.exitCode, text: withExit(renderExplain(info), info.exitCode),
  });
  for (const [fx, pkg] of [['underdetermined.json', 'a'], ['underdetermined.json', 'b'], ['pinned.json', 'c']]) {
    const raw = load(fx);
    if (projectExplain(explainPackage(raw, pkg)) !== projectExplain(explainPackage(raw, pkg))) {
      problems.push(`explainPackage(${fx}, ${pkg}) 两次调用给出不同的投影`);
    }
  }

  const unsat = load('unsat.json');
  const { system } = normalizeSystem(unsat);
  const c1 = JSON.stringify(analyzeCore(system));
  const c2 = JSON.stringify(analyzeCore(system));
  if (c1 !== c2) problems.push('analyzeCore() 两次调用给出不同的投影');

  if (renderRules() !== renderRules()) problems.push('renderRules() 两次调用给出不同的文本');
  const r = audit(load('unsat.json'));
  if (renderCore(r) !== renderCore(r)) problems.push('renderCore() 两次调用给出不同的文本');
  if (toJson(r) !== toJson(r)) problems.push('toJson() 两次调用给出不同的文本');
  const cv1 = JSON.stringify(coreVerdict(r));
  const cv2 = JSON.stringify(coreVerdict(r));
  if (cv1 !== cv2) problems.push('coreVerdict() 两次调用给出不同的投影');
  const cc1 = JSON.stringify(crosscheckVerdict(
    { status: 'exhausted', solutions: [] },
    { status: 'done', count: 0, solutions: [], assignments: 9 },
  ));
  const cc2 = JSON.stringify(crosscheckVerdict(
    { status: 'exhausted', solutions: [] },
    { status: 'done', count: 0, solutions: [], assignments: 9 },
  ));
  if (cc1 !== cc2) problems.push('crosscheckVerdict() 两次调用给出不同的投影');

  return { problems, checks: 7 };
}

// 受控实验：证明这道门禁不是「只会亮绿灯的机器」。
//   1) 比对器自测 —— 只差 stdout 一行 / 只差退出码 / 完全相同，三种合成对必须给出正确判决；
//   2) 环境扰动 —— 同一条命令换 cwd 与 TMPDIR，输出必须一字不差
//      （否则说明报告里混进了临时路径，而那正是「换台机器就不一样」的根源）。
function controlledExperiment() {
  const problems = [];
  const base = 'exit=0\n--- stdout ---\nA\n--- stderr ---\n';
  const synthetic = [
    { name: '只差 stdout 一行', text: 'exit=0\n--- stdout ---\nB\n--- stderr ---\n', differ: true },
    { name: '只差退出码', text: 'exit=1\n--- stdout ---\nA\n--- stderr ---\n', differ: true },
    { name: '完全相同', text: base, differ: false },
  ];
  for (const c of synthetic) {
    const differ = c.text !== base;
    if (differ !== c.differ) problems.push(`比对器自测失败（${c.name}）：期望判为不同=${c.differ}，实得 ${differ}`);
    if (differ && firstDiff(base, c.text) === null) problems.push(`比对器自测失败（${c.name}）：判为不同却说不出第一个不同行`);
  }

  const args = ['audit', EX('unsat.json')];
  const tmp = mkdtempSync(join(tmpdir(), 'depsat-stress-'));
  try {
    const here = once(args);
    const elsewhere = once(args, { cwd: tmp, env: { TMPDIR: tmp } });
    if (here !== elsewhere) {
      const d = firstDiff(here, elsewhere);
      problems.push(`换 cwd/TMPDIR 后输出变了（第 ${d ? d.line : '?'} 行）：${JSON.stringify(d ? d.a : '')} → ${JSON.stringify(d ? d.b : '')}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return { problems, checks: synthetic.length + 1 };
}

const cli = main();
const lib = await libraryChecks();
const ctrl = controlledExperiment();
const problems = [...cli.problems, ...lib.problems, ...ctrl.problems];

if (problems.length === 0) {
  console.log(
    `${cli.commands} 条命令 × ${ROUNDS} 轮逐字节相同（比对 ${cli.compared} 次）· 库级重跑 ${lib.checks} 项一致 · 受控实验 ${ctrl.checks} 项通过（比对器会红，换 cwd/TMPDIR 不变）`,
  );
  console.log('退出码 0');
  process.exitCode = 0;
} else {
  for (const p of problems) console.log(`问题 ${p}`);
  console.log(`问题 ${problems.length} 条`);
  console.log('退出码 1');
  process.exitCode = 1;
}
