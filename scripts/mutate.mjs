// 门禁 4：变异测试。
//
// 判据不是「跑了几条变异」，而是：**每一条变异都必须被杀，而且红在预期的那条用例上**。
// 存活 → 说明那条断言是空转的；红在别的用例上 → 说明 expect 指错了（铁律 139）。
//
// 两条纪律：
//   · 基线必须先全绿，否则后面的「红」毫无意义（铁律 10）。
//   · 变异在 mkdtemp 副本里做，绝不碰工作区的 src（铁律 126）。
//
// 退出码：0 全杀 / 1 有存活或指错 / 2 基线就不绿（跑不下去）。
import { readFileSync, writeFileSync, mkdtempSync, cpSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const MUTATIONS = [
  // ── semver：区间脱糖与三值判定 ────────────────────────────────
  {
    id: 'M01',
    file: 'src/semver.mjs',
    find: `mkComparator('<', 0, mi + 1, 0, ['0'])] };\n    }\n    return { ok: true, comparators: [mkComparator('>=', M, mi, pt, pre)`,
    replace: `mkComparator('<', 0, mi + 2, 0, ['0'])] };\n    }\n    return { ok: true, comparators: [mkComparator('>=', M, mi, pt, pre)`,
    why: '脱字符 0.x 的上界不再收紧到下一个次版本（^0.2.3 变成 <0.4.0-0）',
    expect: 'semver：脱字符 0.x 收紧（^0.2.3 / ^0.0.3 / ^0.0.0）',
  },
  {
    id: 'M02',
    file: 'src/semver.mjs',
    find: `mkComparator('<', M + 1, 0, 0, ['0'])] };\n  }\n\n  if (op === '~' || op === '~>') {`,
    replace: `mkComparator('<', M + 1, 0, 0, [])] };\n  }\n\n  if (op === '~' || op === '~>') {`,
    why: '脱字符上界丢掉 -0（^1.2.3 变成 <2.0.0，2.0.0-alpha 被放进来）',
    expect: 'semver：脱字符区间 ^1.2.3 等价于 >=1.2.3 <2.0.0-0',
  },
  {
    id: 'M03',
    file: 'src/semver.mjs',
    find: 'if (!allowed) { sawPrereleaseExcluded = true; continue; }',
    replace: 'if (false) { sawPrereleaseExcluded = true; continue; }',
    why: '预发布默认排除规则失效（^1.0.0 放行 1.2.0-beta.1）',
    expect: 'semver：预发布默认排除，并给出 prerelease-excluded 原因',
  },
  {
    id: 'M04',
    file: 'src/semver.mjs',
    find: `    : (versionInput && typeof versionInput === 'object' && 'major' in versionInput)\n      ? { ok: true, version: versionInput }\n      : { ok: false, reason: '版本不是字符串' };`,
    replace: '    : { ok: true, version: versionInput };',
    why: 'satisfies 不再做类型防御（undefined 直接当已解析版本往下走）',
    expect: 'semver：satisfies 对不可解析输入返回 false（不抛异常）',
  },
  {
    id: 'M05',
    file: 'src/semver.mjs',
    find: 'if (ap.length === 0) return 1;',
    replace: 'if (ap.length === 0) return -1;',
    why: '正式版不再高于同版本号的预发布（1.0.0 排在 1.0.0-rc.1 前面）',
    expect: 'semver：compareVersions 按 semver §11 排序（预发布优先级链）',
  },
  {
    id: 'M06',
    file: 'src/semver.mjs',
    find: 'if (xm) { M2 = M + 1; m2 = 0; } else { m2 = mi + 1; }',
    replace: 'if (xm) { M2 = M + 1; m2 = 0; } else { m2 = mi; }',
    why: '部分版本上的 > 不再进位（>1.2 变成 >=1.2.0）',
    expect: 'semver：部分版本上的比较运算符（>1.2 / <=1.2 / <1.2 / >=1）',
  },
  {
    id: 'M07',
    file: 'src/semver.mjs',
    find: 'const parts = raw.split(/\\s*\\|\\|\\s*/);',
    replace: 'const parts = [raw];',
    why: '|| 不再被当成并集（整串被当成一个比较器集合）',
    expect: 'semver：|| 是并集、空格是交集',
  },

  // ── solver：搜索状态、受控查询、死路归因 ──────────────────────
  {
    id: 'M08',
    file: 'src/solver.mjs',
    find: "if (solutions.length >= maxSolutions) status = 'capped';",
    replace: "if (false) status = 'capped';",
    why: '解数达到上限也报 exhausted（「至少 N」被说成「精确 N」）',
    expect: 'solver：maxSolutions 达到上限 → status=capped，解「至少 N 个」',
  },
  {
    id: 'M09',
    file: 'src/solver.mjs',
    find: "if (nodes >= maxNodes) { status = 'budget'; return; }",
    replace: "if (false) { status = 'budget'; return; }",
    why: '节点预算耗尽不停（把没搜完说成已穷举）',
    expect: 'solver：maxNodes 耗尽 → status=budget（不谎称 exhausted）',
  },
  {
    id: 'M10',
    file: 'src/solver.mjs',
    find: 'if (forbidden && forbidden.has(req.name)) return; // 冲突：该包名被禁止选中',
    replace: 'if (false) return; // 冲突：该包名被禁止选中',
    why: 'forbidden 受控查询失效（被禁的包名照样能被选中）',
    expect: 'solver：forbidden 让某个包名不能被选中 → 依赖它的分支无解',
  },
  {
    id: 'M11',
    file: 'src/solver.mjs',
    find: 'if (matchingThis.length === 0) {',
    replace: 'if (false) {',
    why: '死路归因（DS104/105/106）永不发射',
    expect: 'solver：DS104 死路归因 —— 根约束没有任何可满足版本',
  },
  {
    id: 'M12',
    file: 'src/solver.mjs',
    find: '} else if (req.kind === \'edge\') {\n        if (reg.length === 0) {',
    replace: '} else if (req.kind === \'edge\') {\n        if (false) {',
    why: '依赖边指向不存在的包被报成 DS106（区间无版本）而不是 DS105（缺包）',
    expect: 'solver：DS105 死路归因 —— 依赖边指向 registry 里不存在的包',
  },
  {
    id: 'M13',
    file: 'src/solver.mjs',
    find: "if (testVersion(v.version, req.range).reason === 'prerelease-excluded') {",
    replace: 'if (false) {',
    why: '预发布被排除这件事不再被归因（DS403 永不发射）',
    expect: 'solver：DS403 归因 —— 预发布版本数值在区间内但被 npm 规则排除',
  },

  // ── brute：独立第二条路径 ──────────────────────────────────────
  {
    id: 'M14',
    file: 'src/brute.mjs',
    find: 'if (a && !reachable.has(n)) return false;',
    replace: 'if (false) return false;',
    why: '闭包检查失效（没人要的包也能「顺便」出现在解里）',
    expect: 'brute：闭包检查 —— 没人要的包不会「顺便」出现在解里',
  },
  {
    id: 'M15',
    file: 'src/brute.mjs',
    find: 'if (product > limit) { over = true; break; }',
    replace: 'if (product > limit * 1000) { over = true; break; }',
    why: '穷举上限被放大（超过 limit 也硬算，不报 skipped）',
    expect: 'brute：赋值总数超过 limit → skipped（不是一致，是没查）',
  },
  {
    id: 'M16',
    file: 'src/brute.mjs',
    find: 'if (!a || a.text !== e.sourceText) continue; // 来源版本没被选中 → 这条边不生效',
    replace: 'if (!a) continue; // 来源版本没被选中 → 这条边不生效',
    why: '条件式依赖边变成无条件的（来源版本没选中也要检查）',
    expect: 'brute：条件式依赖边只在该来源版本被选中时检查',
  },
  {
    id: 'M17',
    file: 'src/brute.mjs',
    find: 'if (!a || !r.allowed.has(a.text)) return false;',
    replace: 'if (!a) return false;',
    why: '根约束的区间不再被检查（只检查包被选中）',
    expect: 'brute：与 DFS 在 pinned 系统上给出一致的解集',
  },

  // ── core：MUS / MCS ───────────────────────────────────────────
  {
    id: 'M18',
    file: 'src/core.mjs',
    find: 'if (r.solutions.length === 0) keep = trial;',
    replace: 'if (r.solutions.length > 0) keep = trial;',
    why: 'MUS 删除法的方向反了（删掉后可满足才删）',
    expect: 'core：unsat.json 的 MUS 是 3 条且已证明极小',
  },
  {
    id: 'M19',
    file: 'src/core.mjs',
    find: 'if (r.solutions.length > 0) R = trial;',
    replace: 'if (false) R = trial;',
    why: 'MCS 的极大可满足子集 R 永远为空（修正集变成全量约束）',
    expect: 'core：unsat.json 的 MCS 是 1 条 —— 移除那条依赖边系统就有解',
  },
  {
    id: 'M20',
    file: 'src/core.mjs',
    find: "if (r.status === 'budget') { musProven = false; break; }",
    replace: "if (false) { musProven = false; break; }",
    why: 'MUS 侧预算耗尽仍声称已证明极小（proven 恒 true）',
    expect: 'core：预算耗尽 —— proven=false，只给出一个子集，不声称极小',
  },

  // ── audit：编排、包状态、结论合成 ──────────────────────────────
  {
    id: 'M21',
    file: 'src/audit.mjs',
    find: 'maxSolutions: Math.max(2, options.maxSolutions ?? DEFAULTS.maxSolutions),',
    replace: 'maxSolutions: options.maxSolutions ?? DEFAULTS.maxSolutions,',
    why: 'maxSolutions 的下限 2 被去掉（传 1 时 capped 变成 1 个解）',
    expect: 'audit：DEFAULTS 与 maxSolutions 的下限夹取（至少 2）',
  },
  {
    id: 'M22',
    file: 'src/audit.mjs',
    find: 'if (inconclusive.length > 0) {\n    return make(VERDICTS.UNKNOWN, { search: searchInfo, crosscheck, packages, solutions: witnesses }, solutionCount);\n  }',
    replace: 'if (false) {\n    return make(VERDICTS.UNKNOWN, { search: searchInfo, crosscheck, packages, solutions: witnesses }, solutionCount);\n  }',
    why: '包状态判定不了时仍给出 underdetermined / pinned（弃权被折叠进有解）',
    expect: 'audit：受控查询预算耗尽 → 包状态 unknown、DS501、结论 unknown（退出码 3）',
  },
  {
    id: 'M23',
    file: 'src/audit.mjs',
    find: "else if (run.status === 'budget') bad = true;",
    replace: 'else if (false) bad = true;',
    why: '受控查询预算耗尽被当成「这个版本不可能」（unknown 变 free）',
    expect: 'audit：受控查询预算耗尽 → 包状态 unknown、DS501、结论 unknown（退出码 3）',
  },
  {
    id: 'M24',
    file: 'src/audit.mjs',
    find: 'else if (present < total) state = PACKAGE_STATES.OPTIONAL;',
    replace: 'else if (present <= total) state = PACKAGE_STATES.OPTIONAL;',
    why: '每个解都出现的包也被报成 optional（forced 永远算不出来）',
    expect: 'audit：pinned —— 唯一解、退出码 0、包被钉死或缺席',
  },
  {
    id: 'M25',
    file: 'src/audit.mjs',
    find: "if (core.mus.size === 1) facts.push(fact('DS304'",
    replace: "if (core.mus.size >= 1) facts.push(fact('DS304'",
    why: 'MUS 大于 1 条也发射 DS304（单条约束自身不可满足）',
    expect: 'audit：unsat —— 退出码 1、不报包状态（0 个解上的全称断言真空成立）',
  },

  // ── verdict：结论 ↔ 退出码 ────────────────────────────────────
  {
    id: 'M26',
    file: 'src/verdict.mjs',
    find: '[VERDICTS.UNKNOWN]: 3,',
    replace: '[VERDICTS.UNKNOWN]: 1,',
    why: '弃权被折进失败（退出码 3 → 1）',
    expect: 'audit：unknown-empty —— roots 为空 → DS502，真空可满足不算可满足',
  },
  {
    id: 'M27',
    file: 'src/verdict.mjs',
    find: '[VERDICTS.UNDERDETERMINED]: 1,',
    replace: '[VERDICTS.UNDERDETERMINED]: 0,',
    why: '不唯一的解被当成 pinned 退出 0',
    expect: 'audit：underdetermined —— 两解、退出码 1、free 与 optional',
  },

  // ── report：屏幕纪律 ──────────────────────────────────────────
  {
    id: 'M28',
    file: 'src/report.mjs',
    find: 'else if (c < 0x20 || c === 0x7F || (c >= 0x80 && c <= 0x9F)) out +=',
    replace: 'else if (c < 0x20) out +=',
    why: 'DEL 与 C1 控制字符不再转义（屏幕上印出不可见控制符）',
    expect: 'report：screenText 把控制字符转成可见转义（换行 / 制表 / C0 / DEL / C1）',
  },
  {
    id: 'M29',
    file: 'src/report.mjs',
    find: 'return `${body}退出码 ${exitCode}\\n`;',
    replace: 'return body;',
    why: '屏幕上不再印退出码（用户只能靠 $? 猜）',
    expect: 'report：withExit 永远把退出码放在最后一行（原文本带不带换行都一样）',
  },
  {
    id: 'M30',
    file: 'src/report.mjs',
    find: 'if (opts.quiet) return `${result.verdict}\\n`;',
    replace: 'if (false) return `${result.verdict}\\n`;',
    why: '--quiet 不再只输出结论词（整份报告照印）',
    expect: 'report：renderAudit 的 --quiet 只输出结论词',
  },
  {
    id: 'M31',
    file: 'src/report.mjs',
    find: "} else if (result.verdict === 'unsat') {",
    replace: '} else if (false) {',
    why: 'unsat 时不再明说「没有包状态可谈」（落进「无法判定」分支）',
    expect: 'report：renderAudit(unsat) 不打印包状态表，而是明说没有包状态可谈',
  },
  {
    id: 'M32',
    file: 'src/report.mjs',
    find: "if (result.core && result.verdict === 'unsat') {",
    replace: 'if (false) {',
    why: 'core 渲染永不列出 MUS / MCS（无解也说没有核心）',
    expect: 'report：renderCore(unsat) 列出 MUS / MCS 与已证明极小；有解时明说没有核心',
  },
  {
    id: 'M33',
    file: 'src/report.mjs',
    find: 'if (result.packages.length > 0) {',
    replace: 'if (false) {',
    why: '有包状态也不打印包状态表',
    expect: 'report：renderAudit(pinned) 的屏幕行 —— 搜索行、包状态表、结论行',
  },

  // ── cli：退出码与参数校验 ─────────────────────────────────────
  {
    id: 'M34',
    file: 'src/cli.mjs',
    find: '        process.stdout.write(args.json ? toJson(r) : withExit(renderAudit(r, { quiet: args.quiet === true }), r.exitCode));\n      }\n      process.exitCode = r.exitCode;',
    replace: '        process.stdout.write(args.json ? toJson(r) : withExit(renderAudit(r, { quiet: args.quiet === true }), r.exitCode));\n      }\n      process.exitCode = 0;',
    why: 'audit 的进程退出码恒为 0（屏幕上的退出码行与真实退出码互相否定）',
    expect: 'cli：audit unsat —— 退出码 1，屏幕上有 MUS / MCS',
  },
  {
    id: 'M35',
    file: 'src/cli.mjs',
    find: 'process.exitCode = (args.help || cmd === \'help\') ? 0 : 2;',
    replace: 'process.exitCode = 2;',
    why: '--help / help 被当成用法错误（描述型调用退出 2）',
    expect: 'cli：--help 打印用法并退出 0（描述型调用不是错误）',
  },
  {
    id: 'M36',
    file: 'src/cli.mjs',
    find: 'if (!allowed.has(k)) {',
    replace: 'if (false) {',
    why: '子命令不再拒绝不属于它的标志',
    expect: 'cli：子命令不接受不属于它的标志（check 不认识 --quiet）',
  },
  {
    id: 'M37',
    file: 'src/cli.mjs',
    find: 'if (n < min) throw new UsageError(`--${name} 必须不小于 ${min}，收到：${n}`);',
    replace: 'if (false) throw new UsageError(`--${name} 必须不小于 ${min}，收到：${n}`);',
    why: '--budget 0 / --max-solutions 1 的下限校验失效',
    expect: 'cli：--budget / --max-solutions 的参数校验 → 用法错误退出 2',
  },
  {
    id: 'M38',
    file: 'src/cli.mjs',
    find: 'process.exitCode = cv.exitCode;',
    replace: 'process.exitCode = r.exitCode;',
    why: 'core 直接继承审计退出码（underdetermined 的 1 被当成有核心）',
    expect: 'cli：core —— unsat 退出码 1（has-core）、pinned 退出码 0（no-core）、unknown 退出码 3',
  },
];

function cleanEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

function runTests(dir) {
  const r = spawnSync(process.execPath, ['--test'], {
    cwd: dir,
    encoding: 'utf8',
    env: cleanEnv(),
    maxBuffer: 32 * 1024 * 1024,
  });
  const text = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const failed = [...text.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1].trim());
  const total = Number((/# tests (\d+)/.exec(text) ?? [])[1] ?? -1);
  const pass = Number((/# pass (\d+)/.exec(text) ?? [])[1] ?? -1);
  return { status: r.status, failed, total, pass, text };
}

// ── 基线 ────────────────────────────────────────────────────────
const base = runTests(ROOT);
if (base.status !== 0 || base.failed.length > 0) {
  process.stderr.write(`基线不是全绿（${base.pass}/${base.total}），变异测试无意义：\n${base.failed.join('\n')}\n`);
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), 'depsat-mutate-'));
const rows = [];
let survived = 0;
let misdirected = 0;

try {
  for (const m of MUTATIONS) {
    const dir = join(work, m.id);
    mkdirSync(dir, { recursive: true });
    for (const sub of ['src', 'test', 'examples', 'bin']) {
      cpSync(join(ROOT, sub), join(dir, sub), { recursive: true });
    }
    cpSync(join(ROOT, 'package.json'), join(dir, 'package.json'));

    const target = join(dir, m.file);
    const before = readFileSync(target, 'utf8');
    if (!before.includes(m.find)) {
      rows.push({ id: m.id, state: '无效', detail: `找不到变异点：${m.find.slice(0, 48)}` });
      misdirected += 1;
      continue;
    }
    writeFileSync(target, before.replace(m.find, m.replace));
    const r = runTests(dir);
    writeFileSync(target, before);

    if (r.status === 0) {
      rows.push({ id: m.id, state: '存活', detail: `${m.why}（${r.pass}/${r.total} 仍全绿）` });
      survived += 1;
      continue;
    }
    const hit = r.failed.some((n) => n === m.expect);
    if (!hit) {
      rows.push({ id: m.id, state: '指错', detail: `${m.why} → 红在：${r.failed.slice(0, 2).join(' / ') || '（未捕获）'}` });
      misdirected += 1;
      continue;
    }
    rows.push({ id: m.id, state: '被杀', detail: `${m.why} → ${r.failed.length} 条红，含预期用例` });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

// ── 对账脚本自身的受控实验（铁律 136）─────────────────────────────
// 分层表只是散文的话，它错了也没人知道。这里故意把表改错，确认 sync 真的会红。
const SYNC_EXPERIMENTS = [
  {
    id: 'S01',
    why: '把 verdict 从分层表里挪走（表与代码脱节）',
    file: 'ARCHITECTURE.md',
    find: '| L0 | errors, rules, semver-helpers, version, verdict | （无内部依赖） |',
    replace: '| L0 | errors, rules, semver-helpers, version | （无内部依赖） |',
  },
  {
    id: 'S02',
    why: '把 semver-helpers 从 L0 里删掉（模块不在表里）',
    file: 'ARCHITECTURE.md',
    find: '| L0 | errors, rules, semver-helpers, version, verdict | （无内部依赖） |',
    replace: '| L0 | errors, rules, version, verdict | （无内部依赖） |',
  },
  {
    id: 'S03',
    why: '把版本号改成与 package.json 不一致',
    file: 'src/version.mjs',
    find: "export const VERSION = '0.1.0';",
    replace: "export const VERSION = '9.9.9';",
  },
  {
    id: 'S04',
    why: '给 L0 的 errors 加一条同层依赖（errors → version，方向不向下）',
    file: 'src/errors.mjs',
    find: 'export class DepsatError extends Error {',
    replace: "import { VERSION } from './version.mjs';\nexport class DepsatError extends Error {",
  },
  {
    id: 'S05',
    why: '在 src 里塞一个未登记的规则码 DS999',
    file: 'src/solver.mjs',
    find: 'if (forbidden && forbidden.has(req.name)) return; // 冲突：该包名被禁止选中',
    replace: "const _unregistered = 'DS999';\n    if (forbidden && forbidden.has(req.name)) return; // 冲突：该包名被禁止选中",
  },
];

function runSync(dir) {
  const r = spawnSync(process.execPath, ['scripts/check-rules-sync.mjs'], {
    cwd: dir,
    encoding: 'utf8',
    env: cleanEnv(),
    maxBuffer: 32 * 1024 * 1024,
  });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const syncRows = [];
let syncMissed = 0;
try {
  for (const e of SYNC_EXPERIMENTS) {
    const dir = join(work, e.id);
    mkdirSync(dir, { recursive: true });
    for (const sub of ['src', 'scripts', 'test', 'examples', 'bin']) {
      cpSync(join(ROOT, sub), join(dir, sub), { recursive: true });
    }
    for (const f of ['package.json', 'ARCHITECTURE.md']) {
      cpSync(join(ROOT, f), join(dir, f));
    }
    const target = join(dir, e.file);
    const before = readFileSync(target, 'utf8');
    if (!before.includes(e.find)) {
      syncRows.push({ id: e.id, state: '无效', detail: `找不到实验点：${e.find.slice(0, 40)}` });
      syncMissed += 1;
      continue;
    }
    writeFileSync(target, before.replace(e.find, e.replace));
    const r = runSync(dir);
    writeFileSync(target, before);
    if (r.status === 0) {
      syncRows.push({ id: e.id, state: '漏检', detail: `${e.why}（sync 仍然退出 0）` });
      syncMissed += 1;
    } else {
      const firstFail = (r.out.match(/FAIL (.+)/) ?? [])[1] ?? '（有失败但没印原因）';
      syncRows.push({ id: e.id, state: '被抓', detail: `${e.why} → ${firstFail}` });
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

const out = [];
out.push('depsat · 变异测试');
out.push('');
out.push(`基线 ${base.pass}/${base.total} 全绿，变异 ${MUTATIONS.length} 条，对账受控实验 ${SYNC_EXPERIMENTS.length} 条`);
out.push('');
out.push('【源码变异】');
for (const row of rows) {
  out.push(`  ${row.id}  ${row.state.padEnd(2, '　')}  ${row.detail}`);
}
out.push('');
out.push('【对账脚本受控实验】');
for (const row of syncRows) {
  out.push(`  ${row.id}  ${row.state.padEnd(2, '　')}  ${row.detail}`);
}
out.push('');
out.push(`被杀 ${rows.filter((r) => r.state === '被杀').length} / 存活 ${survived} / 指错 ${misdirected}`
  + ` / 对账漏检 ${syncMissed}`);
const ok = survived === 0 && misdirected === 0 && syncMissed === 0;
out.push(ok ? '结论 全部变异被杀，对账脚本的每条断言都能被证伪' : '结论 有变异存活、expect 指错或对账漏检');
out.push(`退出码 ${ok ? 0 : 1}`);
process.stdout.write(`${out.join('\n')}\n`);
process.exitCode = ok ? 0 : 1;
