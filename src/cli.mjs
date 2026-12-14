// L7：CLI 层 —— 只做参数解析与输出，不做判定。
// 铁律：不用 process.exit()（管道场景会丢 stdout），一律 process.exitCode + 自然退出；
// 人类可读输出一律经 withExit() 把「退出码 N」追加到最后一行，退出码与屏幕同源；
// --json 输出是纯 JSON（退出码在 JSON 的 exitCode 字段里），不追加文本行。
import { readFileSync } from 'node:fs';
import { audit, explainPackage, coreVerdict } from './audit.mjs';
import { RULES } from './rules.mjs';
import { renderAudit, renderExplain, renderCore, renderRules, withExit, toJson } from './report.mjs';
import { VERSION } from './version.mjs';
import { UsageError, DepsatError } from './errors.mjs';

const USAGE = `depsat ${VERSION} —— 审一组依赖约束：可满足吗？解唯一吗？哪些版本被钉死？无解时最小冲突核心是什么？

用法：
  depsat audit <system.json|-> [--json] [--quiet] [--budget N] [--max-solutions N]
  depsat check <system.json|-> [--json] [--budget N] [--max-solutions N]
  depsat explain <system.json|-> <package> [--json] [--budget N] [--max-solutions N]
  depsat core <system.json|-> [--json] [--budget N] [--max-solutions N]
  depsat rules [--json]
  depsat --help | --version

输入形状：
  { "registry": { "包名": ["1.0.0", ...] },
    "roots":    [ { "name": "包名", "range": "^1.0.0" } ],
    "deps":     { "包名@版本": { "依赖包名": "区间" } } }

退出码：
  0  pinned           有解且唯一（锁文件可由约束复现）
  1  underdetermined  有解但不唯一（锁文件不可由约束复现）
  1  unsat            无解
  3  unknown          无法判定（前提不成立 / 预算耗尽 / 双实现不一致）—— 不折叠进「有解」也不折叠进「无解」
  2  用法错误

core 子命令的退出码：0 有解（没有核心）/ 1 无解（给出 MUS 与 MCS）/ 3 无法判定（不计算核心）
`;

const FLAGS = {
  audit: new Set(['json', 'quiet', 'budget', 'max-solutions']),
  check: new Set(['json', 'budget', 'max-solutions']),
  explain: new Set(['json', 'budget', 'max-solutions']),
  core: new Set(['json', 'budget', 'max-solutions']),
  rules: new Set(['json']),
};

const BOOL_FLAGS = new Set(['json', 'quiet', 'help', 'version']);

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '-h') { out.help = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) {
        out[a.slice(2, eq)] = a.slice(eq + 1);
        continue;
      }
      const key = a.slice(2);
      if (BOOL_FLAGS.has(key)) { out[key] = true; continue; }
      const nxt = argv[i + 1];
      if (nxt !== undefined && !nxt.startsWith('--')) { out[key] = nxt; i += 1; } else out[key] = true;
      continue;
    }
    if (a.startsWith('-') && a !== '-') throw new UsageError(`不认识标志 ${a}`);
    out._.push(a);
  }
  return out;
}

function assertKnownFlags(cmd, args) {
  const allowed = FLAGS[cmd];
  if (!allowed) return;
  for (const k of Object.keys(args)) {
    if (k === '_' || k === 'help' || k === 'version') continue;
    if (!allowed.has(k)) {
      throw new UsageError(`子命令 ${cmd} 不认识标志 --${k}（可用：${[...allowed].map((x) => `--${x}`).join(' ') || '无'}）`);
    }
  }
}

function readInput(p) {
  if (p === undefined || p === '-') return readFileSync(0, 'utf8');
  try {
    return readFileSync(p, 'utf8');
  } catch (e) {
    throw new UsageError(`读不到输入文件：${p}（${e.code ?? e.message}）`);
  }
}

function readJson(p) {
  const text = readInput(p);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new UsageError(`输入不是合法 JSON：${e.message}`);
  }
}

function intFlag(args, name, min) {
  const v = args[name];
  if (v === undefined) return undefined;
  if (v === true) throw new UsageError(`--${name} 需要一个不小于 ${min} 的整数`);
  if (!/^\d+$/.test(String(v))) throw new UsageError(`--${name} 必须是不小于 ${min} 的整数，收到：${JSON.stringify(v)}`);
  const n = Number(v);
  if (n < min) throw new UsageError(`--${name} 必须不小于 ${min}，收到：${n}`);
  return n;
}

function auditOptions(args) {
  const budget = intFlag(args, 'budget', 1);
  const maxSolutions = intFlag(args, 'max-solutions', 2);
  const o = {};
  if (budget !== undefined) o.maxNodes = budget;
  if (maxSolutions !== undefined) o.maxSolutions = maxSolutions;
  return o;
}

export function main(argv) {
  try {
    const args = parseArgs(argv);
    const cmd = args._[0];

    if (args.version || cmd === 'version') {
      process.stdout.write(`depsat ${VERSION}\n`);
      process.exitCode = 0;
      return;
    }
    if (args.help || cmd === undefined || cmd === 'help') {
      process.stdout.write(USAGE);
      process.exitCode = (args.help || cmd === 'help') ? 0 : 2;
      return;
    }

    if (!FLAGS[cmd]) throw new UsageError(`未知子命令：${cmd}`);
    assertKnownFlags(cmd, args);

    if (cmd === 'rules') {
      process.stdout.write(args.json ? toJson({ rules: RULES }) : withExit(renderRules(), 0));
      process.exitCode = 0;
      return;
    }

    const raw = readJson(args._[1]);
    const opts = auditOptions(args);

    if (cmd === 'audit' || cmd === 'check') {
      const r = audit(raw, opts);
      if (cmd === 'check') {
        process.stdout.write(args.json ? toJson(r) : withExit(`${r.verdict}\n`, r.exitCode));
      } else {
        process.stdout.write(args.json ? toJson(r) : withExit(renderAudit(r, { quiet: args.quiet === true }), r.exitCode));
      }
      process.exitCode = r.exitCode;
      return;
    }

    if (cmd === 'explain') {
      const name = args._[2];
      if (name === undefined) throw new UsageError('explain 需要第二个参数：包名');
      const info = explainPackage(raw, name, opts);
      if (info === null) throw new UsageError(`约束系统里没有提到包 ${JSON.stringify(name)}（registry、根约束、依赖边都没有它）`);
      process.stdout.write(args.json ? toJson(info) : withExit(renderExplain(info), info.exitCode));
      process.exitCode = info.exitCode;
      return;
    }

    if (cmd === 'core') {
      const r = audit(raw, opts);
      const cv = coreVerdict(r);
      process.stdout.write(args.json ? toJson({ ...r, coreVerdict: cv }) : withExit(renderCore(r), cv.exitCode));
      process.exitCode = cv.exitCode;
      return;
    }
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(`用法错误：${e.message}\n\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
    if (e instanceof DepsatError) {
      process.stderr.write(`错误：${e.message}\n`);
      process.exitCode = 2;
      return;
    }
    process.stderr.write(`内部错误：${e.stack ?? e.message}\n`);
    process.exitCode = 2;
  }
}
