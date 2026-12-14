// L2：输入模型 —— 把 JSON 里的约束系统规范化成可计算的结构，并收集前提问题（DS401 / DS402 / DS504）。
//
// 输入形状：
//   {
//     "registry": { "包名": ["1.0.0", "1.2.0", ...], ... },
//     "roots":    [ { "name": "包名", "range": "^1.0.0" }, ... ],
//     "deps":     { "包名@版本": { "依赖包名": "区间", ... }, ... }
//   }
//
// 语义（单版本模型）：一个「解」是把**每个被选中的包名**指派到 registry 里的一个版本，
// 满足：每条根约束的包被选中且版本落在区间内；每个被选中的 包@版本 的每条依赖边的目标包
// 也被选中且版本落在区间内。同名包在解里只出现一个版本（不做嵌套多版本）。
//
// 解析失败不抛异常：返回 { system, problems }。problems 非空时上层直接弃权（unknown）。
import { parseRange, parseVersion, compareVersions, formatVersion } from './semver.mjs';

function isPlainObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function emptySystem() {
  return {
    registry: new Map(),
    registryNames: [],
    roots: [],
    edges: [],
    constraints: [],
    names: [],
  };
}

export function solutionKey(sol) {
  return Object.keys(sol).sort().map((k) => `${k}@${sol[k]}`).join(',');
}

export function normalizeSystem(raw) {
  const problems = [];
  const add = (code, detail) => problems.push({ code, detail });
  const system = emptySystem();

  if (!isPlainObject(raw)) {
    add('DS401', '输入必须是 JSON 对象 { registry, roots, deps }');
    return { system, problems };
  }
  if (!isPlainObject(raw.registry)) {
    add('DS401', 'registry 必须是对象（包名 → 版本字符串数组）');
  }
  if (!Array.isArray(raw.roots)) {
    add('DS401', 'roots 必须是数组（元素形如 { "name": "a", "range": "^1.0.0" }）');
  }
  if (raw.deps !== undefined && !isPlainObject(raw.deps)) {
    add('DS401', 'deps 必须是对象（"包名@版本" → { 依赖包名: 区间 }）');
  }

  // ── registry ──────────────────────────────────────────────────
  const registry = new Map();
  if (isPlainObject(raw.registry)) {
    for (const name of Object.keys(raw.registry).sort()) {
      const list = raw.registry[name];
      if (!Array.isArray(list)) {
        add('DS402', `registry.${name} 必须是版本字符串数组`);
        continue;
      }
      const seen = new Map(); // 规范化文本 → 首次出现的下标
      const entries = [];
      list.forEach((item, i) => {
        if (typeof item !== 'string') {
          add('DS402', `registry.${name}[${i}] 不是字符串：${JSON.stringify(item)}`);
          return;
        }
        const parsed = parseVersion(item);
        if (!parsed.ok) {
          add('DS402', `registry.${name}[${i}] 不是合法 semver：${JSON.stringify(item)}`);
          return;
        }
        const text = formatVersion(parsed.version);
        if (seen.has(text)) {
          add('DS504', `registry.${name} 里 ${text} 出现了两次（第 ${seen.get(text)} 项与第 ${i} 项规范化后相同）`);
          return;
        }
        seen.set(text, i);
        entries.push({ version: parsed.version, text });
      });
      entries.sort((a, b) => compareVersions(a.version, b.version));
      registry.set(name, entries);
    }
  }
  system.registry = registry;
  system.registryNames = [...registry.keys()].sort();

  // ── roots ─────────────────────────────────────────────────────
  if (Array.isArray(raw.roots)) {
    raw.roots.forEach((r, i) => {
      const id = `root#${i + 1}`;
      if (!isPlainObject(r)) {
        add('DS401', `roots[${i}] 必须是对象 { name, range }`);
        return;
      }
      if (typeof r.name !== 'string' || r.name === '') {
        add('DS401', `roots[${i}].name 必须是非空字符串`);
        return;
      }
      if (typeof r.range !== 'string') {
        add('DS401', `roots[${i}].range 必须是字符串（包 ${r.name}）`);
        return;
      }
      const parsed = parseRange(r.range);
      if (!parsed.ok) {
        add('DS401', `根约束 ${r.name} 的区间无法解析：${JSON.stringify(r.range)}（${parsed.reason}）`);
        return;
      }
      system.roots.push({
        id, index: i + 1, kind: 'root', name: r.name, rangeText: parsed.raw, range: parsed,
        text: `${r.name} ${parsed.raw}`,
      });
    });
  }

  // ── deps ──────────────────────────────────────────────────────
  const edges = [];
  if (isPlainObject(raw.deps)) {
    for (const key of Object.keys(raw.deps).sort()) {
      const at = key.lastIndexOf('@');
      if (at <= 0 || at === key.length - 1) {
        add('DS402', `deps 的键必须是 包名@版本：${JSON.stringify(key)}`);
        continue;
      }
      const sourceName = key.slice(0, at);
      const verText = key.slice(at + 1);
      const parsedVer = parseVersion(verText);
      if (!parsedVer.ok) {
        add('DS402', `deps 的键 ${JSON.stringify(key)} 里的版本号不是合法 semver：${JSON.stringify(verText)}`);
        continue;
      }
      const sourceText = formatVersion(parsedVer.version);
      const sourceKey = `${sourceName}@${sourceText}`;
      const map = raw.deps[key];
      if (!isPlainObject(map)) {
        add('DS401', `deps[${JSON.stringify(key)}] 必须是对象（依赖包名 → 区间）`);
        continue;
      }
      for (const dep of Object.keys(map).sort()) {
        if (dep === '') {
          add('DS401', `deps[${JSON.stringify(key)}] 里有空的依赖包名`);
          continue;
        }
        const rangeRaw = map[dep];
        if (typeof rangeRaw !== 'string') {
          add('DS401', `依赖边 ${key} → ${dep} 的区间必须是字符串`);
          continue;
        }
        const parsedRange = parseRange(rangeRaw);
        if (!parsedRange.ok) {
          add('DS401', `依赖边 ${key} → ${dep} 的区间无法解析：${JSON.stringify(rangeRaw)}（${parsedRange.reason}）`);
          continue;
        }
        edges.push({
          id: `${key} → ${dep}`,
          kind: 'edge',
          sourceKey,
          sourceName,
          sourceText,
          sourceVersion: parsedVer.version,
          dep,
          rangeText: parsedRange.raw,
          range: parsedRange,
          text: `${key} → ${dep} ${parsedRange.raw}`,
        });
      }
    }
  }
  edges.sort((a, b) => {
    if (a.sourceName !== b.sourceName) return a.sourceName < b.sourceName ? -1 : 1;
    const c = compareVersions(a.sourceVersion, b.sourceVersion);
    if (c !== 0) return c;
    return a.dep < b.dep ? -1 : a.dep > b.dep ? 1 : 0;
  });
  system.edges = edges;

  // 约束 = 根约束（按声明顺序）+ 依赖边（按来源包名、版本、依赖名排序）
  system.constraints = [
    ...system.roots.map((r) => ({ id: r.id, kind: 'root', text: r.text })),
    ...edges.map((e) => ({ id: e.id, kind: 'edge', text: e.text })),
  ];

  const names = new Set();
  for (const n of registry.keys()) names.add(n);
  for (const r of system.roots) names.add(r.name);
  for (const e of edges) {
    names.add(e.sourceName);
    names.add(e.dep);
  }
  system.names = [...names].sort();

  return { system, problems };
}

export function systemSummary(system) {
  let versions = 0;
  for (const list of system.registry.values()) versions += list.length;
  return {
    roots: system.roots.length,
    edges: system.edges.length,
    constraints: system.constraints.length,
    packages: system.registry.size,
    versions,
  };
}
