// L6：渲染 —— 只做排版，不做判定。屏幕上出现的每个结论都必须来自 audit 的结果。
//
// 三条纪律（与家族其它项目一致）：
//   · 机器可读的字符串（包名里可能有控制字符）不能原样印到屏幕上：走 show() / screenText()。
//   · 退出码行由 CLI 层用 withExit() 统一追加到最后一行（铁律 128）—— 渲染函数只把「结论」写在倒数第二行。
//   · --json 输出不追加退出码行：退出码在 JSON 的 exitCode 字段里。
import { VERSION } from './version.mjs';
import { RULES, LAYERS, LAYER_LABEL } from './rules.mjs';
import { STATE_LABEL } from './verdict.mjs';
import { coreVerdict } from './audit.mjs';

const PAD = (s, n) => String(s).padEnd(n, ' ');

// 控制字符 → 可见转义（只影响屏幕，不影响 JSON 里的原始值）。
export function screenText(s) {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === 0x0D) out += '\\r';
    else if (c === 0x0A) out += '\\n';
    else if (c === 0x09) out += '\\t';
    else if (c < 0x20 || c === 0x7F || (c >= 0x80 && c <= 0x9F)) out += `\\u${c.toString(16).toUpperCase().padStart(4, '0')}`;
    else out += s[i];
  }
  return out;
}

// 屏幕上的字符串字面量：JSON 转义后再转义 C1 控制字符。
export function show(s) {
  return screenText(JSON.stringify(String(s)));
}

// 由 CLI 统一追加退出码行：保证「最后一行永远是 退出码 N」，且与真实退出码同源。
export function withExit(text, exitCode) {
  const body = text.endsWith('\n') ? text : `${text}\n`;
  return `${body}退出码 ${exitCode}\n`;
}

function solutionLine(sol) {
  return Object.keys(sol).sort().map((k) => `${k}@${sol[k]}`).join(',');
}

function crosscheckLine(result) {
  const cc = result.crosscheck;
  if (!cc || cc.status === 'skipped' || !cc.dfs) {
    if (result.search.status === 'skipped') return '未运行';
    return `未查（${cc && cc.reason ? screenText(cc.reason) : '系统过大或已关闭'}）`;
  }
  if (cc.status === 'agree') {
    return `一致（DFS ${cc.dfs.count} = 穷举 ${cc.brute.count}，${cc.assignments} 种赋值全查）`;
  }
  return `不一致（DFS ${cc.dfs.count} vs 穷举 ${cc.brute.count}）`;
}

function searchLine(result) {
  const sc = result.solutionCount;
  const st = result.search.status;
  const label = st === 'exhausted' ? '已穷举'
    : st === 'capped' ? `达到上限 ${sc.value}（未穷举）`
      : st === 'budget' ? '预算耗尽'
        : '未运行';
  const count = sc.exact ? `精确 ${sc.value}` : `至少 ${sc.value}`;
  return `搜索 ${result.search.nodes} 节点（${label}） · 解的数量 ${count} · 双实现互证 ${crosscheckLine(result)}`;
}

export function renderAudit(result, opts = {}) {
  if (opts.quiet) return `${result.verdict}\n`;
  const s = result.summary;
  const lines = [
    `depsat ${VERSION} · 依赖约束可满足性审计`,
    `约束 ${s.constraints} 条（根 ${s.roots} · 依赖边 ${s.edges}） · 包 ${s.packages} 个 · 版本 ${s.versions} 个`,
    searchLine(result),
  ];

  if (result.packages.length > 0) {
    lines.push('');
    lines.push('包状态：');
    const nameW = Math.max(2, ...result.packages.map((p) => screenText(p.name).length));
    for (const p of result.packages) {
      const vers = p.versions.length > 0 ? p.versions.join(', ') : '—';
      lines.push(`  ${PAD(screenText(p.name), nameW)}  ${PAD(p.state, 8)}  ${vers}`);
    }
  } else if (result.verdict === 'unsat') {
    lines.push('');
    lines.push('包状态：无解，没有包状态可谈（0 个解上的全称断言会真空成立，所以不报）');
  } else {
    lines.push('');
    lines.push('包状态：无法判定');
  }

  if (result.verdict === 'underdetermined' && result.solutions.length > 0) {
    lines.push('');
    const sc = result.solutionCount;
    lines.push(`示例解（前 ${result.solutions.length} 个 / ${sc.exact ? `共 ${sc.value} 个` : `至少 ${sc.value} 个`}）：`);
    result.solutions.forEach((sol, i) => {
      lines.push(`  解 ${i + 1}  ${solutionLine(sol)}`);
    });
  }

  lines.push('');
  if (result.facts.length === 0) {
    lines.push('事实：无');
  } else {
    lines.push('事实：');
    for (const f of result.facts) {
      lines.push(`  ${PAD(`[${f.cls}]`, 10)} ${f.code}  ${screenText(f.detail)}`);
    }
  }

  lines.push('');
  lines.push(`结论 ${result.verdict} —— ${result.label}`);
  return `${lines.join('\n')}\n`;
}

export function renderExplain(info) {
  const lines = [
    `depsat ${VERSION} · 包状态解释`,
    `包 ${screenText(info.package)} · 状态 ${info.state ?? '（无状态）'} —— ${info.stateLabel}`,
    `系统结论 ${info.verdict} —— ${info.label}`,
    '',
    `registry 版本（${info.versions.length} 个）：`,
  ];
  if (info.versions.length === 0) {
    lines.push('  registry 里没有这个包的版本');
  } else {
    const w = Math.max(...info.versions.map((v) => v.version.length));
    for (const v of info.versions) {
      const possible = v.possible === null ? '无法判定' : (v.possible ? '可出现' : '不可出现');
      lines.push(`  ${PAD(v.version, w)}  ${possible}`);
    }
  }
  lines.push('');
  lines.push(`涉及的约束（${info.roles.length} 条）：`);
  if (info.roles.length === 0) {
    lines.push(info.verdict === 'unknown'
      ? '  （前提不成立或输入无法规范化：约束没有进入模型 —— 先看 audit 的 unknown 事实）'
      : '  （没有约束提到它：它只是 registry 里的一个孤立包）');
  } else {
    const idW = Math.max(...info.roles.map((r) => r.id.length));
    for (const r of info.roles) {
      lines.push(`  ${PAD(`[${r.role}]`, 9)} ${PAD(r.id, idW)}  ${screenText(r.text)}`);
    }
  }
  lines.push('');
  lines.push(`结论 ${screenText(info.package)} = ${info.state ?? '无状态'} —— ${info.stateLabel}`);
  return `${lines.join('\n')}\n`;
}

export function renderCore(result) {
  const cv = coreVerdict(result);
  const lines = [
    `depsat ${VERSION} · 无解归因（MUS / MCS）`,
    `约束 ${result.summary.constraints} 条（根 ${result.summary.roots} · 依赖边 ${result.summary.edges}） · 系统结论 ${result.verdict}`,
  ];
  const textOf = (id) => result.constraints.find((c) => c.id === id)?.text ?? id;
  if (result.core && result.verdict === 'unsat') {
    const block = (title, part) => {
      if (!part) return;
      const head = part.proven ? '已证明极小' : '未证明极小（预算耗尽）';
      lines.push('');
      lines.push(`${title}（${part.size} 条约束，${head}）：`);
      part.ids.forEach((id, i) => {
        lines.push(`  ${i + 1}. ${screenText(textOf(id))}`);
      });
    };
    block('MUS 最小不可满足核心', result.core.mus);
    block('MCS 最小修正集', result.core.mcs);
  } else {
    lines.push('');
    lines.push('没有 MUS / MCS：只有无解的系统才有不可满足核心与修正集。');
  }
  lines.push('');
  lines.push(`结论 ${cv.verdict} —— ${cv.label}`);
  return `${lines.join('\n')}\n`;
}

export function renderRules() {
  const lines = [`depsat ${VERSION} · 规则表（${RULES.length} 条 / ${LAYERS.length} 层）`];
  for (const layer of LAYERS) {
    lines.push('');
    lines.push(`[${layer}] ${LAYER_LABEL[layer]}`);
    for (const r of RULES.filter((x) => x.layer === layer)) {
      lines.push(`  ${r.code}  ${PAD(r.cls, 8)}  ${r.title}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function toJson(result) {
  return `${JSON.stringify({ version: VERSION, ...result }, null, 2)}\n`;
}
