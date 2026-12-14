// 渲染层：屏幕转义、退出码行、各渲染函数的行级断言、JSON 输出。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  audit, explainPackage, screenText, show, withExit,
  renderAudit, renderExplain, renderCore, renderRules, toJson,
} from '../src/index.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const load = (name) => JSON.parse(readFileSync(join(ROOT, 'examples', 'fixtures', name), 'utf8'));
const lastLine = (s) => s.replace(/\n+$/, '').split('\n').pop();

test('report：screenText 把控制字符转成可见转义（换行 / 制表 / C0 / DEL / C1）', () => {
  assert.equal(screenText('a\nb\tc\rd'), 'a\\nb\\tc\\rd');
  assert.equal(screenText('\u0000'), '\\u0000');
  assert.equal(screenText('\u001b'), '\\u001B');
  assert.equal(screenText('\u007f'), '\\u007F');
  assert.equal(screenText('\u0085'), '\\u0085');
  assert.equal(screenText('\u009f'), '\\u009F');
  assert.equal(screenText('普通文本 a@1.0.0'), '普通文本 a@1.0.0');
});

test('report：show 是带引号的屏幕字面量（换行转义、C1 也转义）', () => {
  assert.equal(show('a\nb'), '"a\\nb"');
  assert.equal(show('x\u0085y'), '"x\\u0085y"');
  assert.equal(show('plain'), '"plain"');
});

test('report：withExit 永远把退出码放在最后一行（原文本带不带换行都一样）', () => {
  assert.equal(withExit('abc', 3), 'abc\n退出码 3\n');
  assert.equal(withExit('abc\n', 0), 'abc\n退出码 0\n');
  assert.equal(withExit('a\nb', 1), 'a\nb\n退出码 1\n');
  assert.equal(lastLine(withExit('多行\n结论 x\n', 3)), '退出码 3');
});

test('report：renderAudit(pinned) 的屏幕行 —— 搜索行、包状态表、结论行', () => {
  const r = audit(load('pinned.json'));
  const text = renderAudit(r);
  assert.match(text, /^depsat 0\.1\.0 · 依赖约束可满足性审计$/m);
  assert.match(text, /^约束 5 条（根 2 · 依赖边 3） · 包 3 个 · 版本 6 个$/m);
  assert.match(text, /^搜索 4 节点（已穷举） · 解的数量 精确 1 · 双实现互证 一致（DFS 1 = 穷举 1，24 种赋值全查）$/m);
  assert.match(text, /^  a\s+forced\s+1\.0\.0$/m);
  assert.match(text, /^  b\s+forced\s+2\.0\.0$/m);
  assert.match(text, /^  c\s+absent\s+—$/m);
  assert.match(text, /^  \[ok\]\s+DS101\s+有解且唯一：唯一解 a@1\.0\.0,b@2\.0\.0$/m);
  assert.match(text, /^结论 pinned —— 有解且唯一/m);
  assert.doesNotMatch(text, /退出码/);
  assert.doesNotMatch(text, /示例解/);
});

test('report：renderAudit 的 --quiet 只输出结论词', () => {
  const r = audit(load('pinned.json'));
  assert.equal(renderAudit(r, { quiet: true }), 'pinned\n');
});

test('report：renderAudit(unsat) 不打印包状态表，而是明说没有包状态可谈', () => {
  const text = renderAudit(audit(load('unsat.json')));
  assert.match(text, /^包状态：无解，没有包状态可谈（0 个解上的全称断言会真空成立，所以不报）$/m);
  assert.doesNotMatch(text, /^\s+a\s+(forced|free|optional|absent)/m);
  assert.match(text, /^  \[finding\]\s+DS103\s+无解：穷举 2 个搜索节点/m);
  assert.match(text, /^  \[finding\]\s+DS301\s+MUS 最小不可满足核心（3 条约束）/m);
  assert.match(text, /^结论 unsat —— 无解：不存在满足全部约束的版本指派$/m);
});

test('report：renderAudit(underdetermined) 列出示例解（前 N 个 / 共 M 个）', () => {
  const text = renderAudit(audit(load('underdetermined.json')));
  assert.match(text, /^示例解（前 2 个 \/ 共 2 个）：$/m);
  assert.match(text, /^  解 1  a@1\.0\.0$/m);
  assert.match(text, /^  解 2  a@1\.1\.0,b@1\.0\.0,c@2\.0\.0$/m);
  assert.match(text, /^  a\s+free\s+1\.0\.0, 1\.1\.0$/m);
  assert.match(text, /^  b\s+optional\s+1\.0\.0$/m);
});

test('report：renderAudit 在未知结论时显示「包状态：无法判定」与 [unknown] 事实', () => {
  const text = renderAudit(audit(load('unknown-empty.json')));
  assert.match(text, /^搜索 0 节点（未运行） · 解的数量 至少 0 · 双实现互证 未运行$/m);
  assert.match(text, /^包状态：无法判定$/m);
  assert.match(text, /^  \[unknown\]\s+DS502\s+roots 为空/m);
  assert.match(text, /^结论 unknown —— 无法判定（见事实）$/m);
});

test('report：renderExplain 每个版本标可出现 / 不可出现，列出涉及约束与角色', () => {
  const text = renderExplain(explainPackage(load('underdetermined.json'), 'a'));
  assert.match(text, /^depsat 0\.1\.0 · 包状态解释$/m);
  assert.match(text, /^包 a · 状态 free —— 在全部解里都出现，但版本可变$/m);
  assert.match(text, /^系统结论 underdetermined —— /m);
  assert.match(text, /^registry 版本（2 个）：$/m);
  assert.match(text, /^  1\.0\.0  可出现$/m);
  assert.match(text, /^  1\.1\.0  可出现$/m);
  assert.match(text, /^  \[root\]\s+root#1\s+a \^1\.0\.0$/m);
  assert.match(text, /^  \[source\]\s+a@1\.1\.0 → b\s+a@1\.1\.0 → b \^1\.0\.0$/m);
  assert.match(text, /^结论 a = free —— 在全部解里都出现，但版本可变$/m);
  const unsat = renderExplain(explainPackage(load('unsat.json'), 'c'));
  assert.match(unsat, /^包 c · 状态 （无状态） —— 系统无解：没有包状态可谈$/m);
  assert.match(unsat, /^  1\.0\.0  不可出现$/m);
  assert.match(unsat, /^结论 c = 无状态 —— 系统无解：没有包状态可谈$/m);
});

test('report：renderCore(unsat) 列出 MUS / MCS 与已证明极小；有解时明说没有核心', () => {
  const text = renderCore(audit(load('unsat.json')));
  assert.match(text, /^depsat 0\.1\.0 · 无解归因（MUS \/ MCS）$/m);
  assert.match(text, /^约束 5 条（根 3 · 依赖边 2） · 系统结论 unsat$/m);
  assert.match(text, /^MUS 最小不可满足核心（3 条约束，已证明极小）：$/m);
  assert.match(text, /^  1\. a \^1\.0\.0$/m);
  assert.match(text, /^  2\. b \^1\.0\.0$/m);
  assert.match(text, /^  3\. a@1\.0\.0 → b \^2\.0\.0$/m);
  assert.match(text, /^MCS 最小修正集（1 条约束，已证明极小）：$/m);
  assert.match(text, /^  1\. a@1\.0\.0 → b \^2\.0\.0$/m);
  assert.match(text, /^结论 has-core —— 无解：存在不可满足核心/m);
  const pinned = renderCore(audit(load('pinned.json')));
  assert.match(pinned, /^没有 MUS \/ MCS：只有无解的系统才有不可满足核心与修正集。$/m);
  assert.match(pinned, /^结论 no-core —— 系统有解（pinned），不存在不可满足核心$/m);
});

test('report：renderRules 列出 23 条规则与 5 层标题', () => {
  const text = renderRules();
  assert.match(text, /^depsat 0\.1\.0 · 规则表（23 条 \/ 5 层）$/m);
  for (const label of ['[sat] 可满足性层', '[determinacy] 确定性层', '[core] 核心层', '[semver] 语义版本层', '[unknown] 不可判定层']) {
    assert.ok(text.includes(label), `缺层标题：${label}`);
  }
  const lines = text.split('\n').filter((l) => /^\s+DS\d{3}\s/.test(l));
  assert.equal(lines.length, 23);
  assert.match(text, /^  DS101\s+ok\s+有解且唯一/m);
});

test('report：toJson 带 version 字段、是纯 JSON、不夹带退出码行', () => {
  const r = audit(load('pinned.json'));
  const out = toJson(r);
  assert.ok(out.endsWith('\n'));
  assert.equal(out.slice(0, -1).includes('退出码'), false);
  const parsed = JSON.parse(out);
  assert.equal(parsed.version, '0.1.0');
  assert.equal(parsed.verdict, 'pinned');
  assert.equal(parsed.exitCode, 0);
  assert.deepEqual(parsed.packages, r.packages);
});

test('report：屏幕上的控制字符不会原样印出（包名里的换行被转义）', () => {
  const raw = {
    registry: { 'a\nb': ['1.0.0'] },
    roots: [{ name: 'a\nb', range: '^1.0.0' }],
    deps: {},
  };
  const r = audit(raw);
  const text = renderAudit(r);
  assert.ok(text.includes('a\\nb'));
  assert.equal(text.includes('a\nb'), false);
  assert.match(text, /^  a\\nb\s+forced\s+1\.0\.0$/m);
  const exp = renderExplain(explainPackage(raw, 'a\nb'));
  assert.match(exp, /^包 a\\nb · 状态 forced/m);
  assert.ok(exp.includes('a\\nb ^1.0.0'));
});

test('report：renderExplain 在 unknown 系统上说「无法判定」，不谎称孤立包 / 不可出现', () => {
  const text = renderExplain(explainPackage(load('unknown-range.json'), 'a'));
  assert.match(text, /^包 a · 状态 （无状态） —— 无法判定：没有包状态可谈$/m);
  assert.match(text, /^  1\.0\.0  无法判定$/m);
  assert.equal(/不可出现/.test(text), false);
  assert.equal(/孤立包/.test(text), false);
  assert.match(text, /约束没有进入模型/);
  assert.match(text, /^结论 a = 无状态 —— 无法判定：没有包状态可谈$/m);
});
