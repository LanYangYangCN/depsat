// L1：语义版本（node-semver 子集）—— 版本解析 / 比较 / 区间匹配。
//
// 为什么自己写而不是用依赖：本家族零运行时依赖；且这套语义是外部事实
// （npm 用的 semver 包），scripts/crosscheck.mjs 会拿 npm 自带的 semver 做基准逐对比对。
//
// 语义要点（都是 npm 真实行为，不是「看起来对」的直觉）：
//   · 预发布默认排除：`^1.0.0` 不匹配 `1.2.0-beta.1` —— 数值上在 [1.0.0, 2.0.0) 内，
//     但比较器集合里没有与它同 [major,minor,patch] 的预发布比较器。
//   · 上界带 `-0`：`^1.2.3` 脱糖为 `>=1.2.3 <2.0.0-0`，这样 `2.0.0-alpha` 才不会被放进来。
//   · 0.x 收紧：`^0.2.3` → `>=0.2.3 <0.3.0-0`；`^0.0.3` → `>=0.0.3 <0.0.4-0`。
//   · 部分版本：`1.2` = `1.2.x`；`>1.2` = `>=1.3.0`；`<=1.2` = `<1.3.0-0`；`<1.2` = `<1.2.0-0`。
//   · 连字符区间：`1.2.3 - 2.3.4`；`||` 是并集；空格是交集；build 元数据被忽略。
// 解析失败不抛异常：返回 { ok:false, reason } —— 「这个区间我判不了」是结论，不是程序错误。
import { compareIdentifiers } from './semver-helpers.mjs';

export { compareIdentifiers };

const NUM = '0|[1-9]\\d*';
const PRE_ID = `(?:${NUM}|\\d*[A-Za-z-][0-9A-Za-z-]*)`;
const PRE = `${PRE_ID}(?:\\.${PRE_ID})*`;
const BUILD_ID = '[0-9A-Za-z-]+';
const BUILD = `${BUILD_ID}(?:\\.${BUILD_ID})*`;

const VERSION_RE = new RegExp(`^[v\\s]*(${NUM})\\.(${NUM})\\.(${NUM})(?:-(${PRE}))?(?:\\+(${BUILD}))?\\s*$`);
const PARTIAL_RE = new RegExp(
  `^v?(\\d+|x|X|\\*)(?:\\.(\\d+|x|X|\\*))?(?:\\.(\\d+|x|X|\\*))?(?:-(${PRE}))?(?:\\+(${BUILD}))?$`,
);
const X = (s) => s === undefined || s === 'x' || s === 'X' || s === '*';

export function formatVersion(v) {
  const base = `${v.major}.${v.minor}.${v.patch}`;
  const pre = v.prerelease && v.prerelease.length > 0 ? `-${v.prerelease.join('.')}` : '';
  return `${base}${pre}`;
}

export function parseVersion(input) {
  if (typeof input !== 'string') return { ok: false, reason: '版本号不是字符串' };
  const m = VERSION_RE.exec(input.trim());
  if (!m) return { ok: false, reason: `不是合法的 semver 版本号：${JSON.stringify(input)}` };
  return {
    ok: true,
    version: {
      major: Number(m[1]),
      minor: Number(m[2]),
      patch: Number(m[3]),
      prerelease: m[4] ? m[4].split('.') : [],
      build: m[5] ? m[5].split('.') : [],
    },
  };
}

// 预发布优先级：无预发布 > 有预发布；数字段按数值比、数字段永远低于字母段、前缀相同则短的低。
export function compareVersions(a, b) {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  const ap = a.prerelease;
  const bp = b.prerelease;
  if (ap.length === 0 && bp.length === 0) return 0;
  if (ap.length === 0) return 1;
  if (bp.length === 0) return -1;
  const n = Math.min(ap.length, bp.length);
  for (let i = 0; i < n; i += 1) {
    const c = compareIdentifiers(ap[i], bp[i]);
    if (c !== 0) return c;
  }
  if (ap.length === bp.length) return 0;
  return ap.length < bp.length ? -1 : 1;
}

function mkComparator(op, major, minor, patch, prerelease) {
  return { op, version: { major, minor, patch, prerelease: prerelease ?? [], build: [] } };
}

export function formatComparator(c) {
  return `${c.op}${formatVersion(c.version)}`;
}

export function formatRange(range) {
  if (range.sets.length === 0) return '(空区间)';
  return range.sets
    .map((set) => (set.length === 0 ? '*' : set.map(formatComparator).join(' ')))
    .join(' || ');
}

// 部分版本：`1`、`1.2`、`1.x`、`1.2.3-beta.1`。x 表示「任意」，null 表示缺省/通配。
function parsePartial(str) {
  const m = PARTIAL_RE.exec(str);
  if (!m) return null;
  const part = (x) => {
    if (X(x)) return null;
    if (!/^(0|[1-9]\d*)$/.test(x)) return undefined; // 前导零不是合法数值标识符
    return Number(x);
  };
  const major = part(m[1]);
  const minor = part(m[2]);
  const patch = part(m[3]);
  if (major === undefined || minor === undefined || patch === undefined) return null;
  return {
    major,
    minor,
    patch,
    prerelease: m[4] ? m[4].split('.') : [],
  };
}

function parseComparatorToken(tok) {
  const m = /^(~>|~|\^|>=|<=|>|<|=)?(.*)$/.exec(tok);
  const op = m[1] ?? '';
  const p = parsePartial(m[2]);
  if (!p) return { ok: false, reason: `无法解析的比较器：${JSON.stringify(tok)}` };
  const { major: M, minor: mi, patch: pt, prerelease: pre } = p;

  if (op === '^') {
    if (M === null) return { ok: true, comparators: [] };
    if (mi === null) return { ok: true, comparators: [mkComparator('>=', M, 0, 0), mkComparator('<', M + 1, 0, 0, ['0'])] };
    if (pt === null) {
      if (M === 0) return { ok: true, comparators: [mkComparator('>=', 0, mi, 0), mkComparator('<', 0, mi + 1, 0, ['0'])] };
      return { ok: true, comparators: [mkComparator('>=', M, mi, 0), mkComparator('<', M + 1, 0, 0, ['0'])] };
    }
    if (M === 0) {
      if (mi === 0) return { ok: true, comparators: [mkComparator('>=', 0, 0, pt, pre), mkComparator('<', 0, 0, pt + 1, ['0'])] };
      return { ok: true, comparators: [mkComparator('>=', 0, mi, pt, pre), mkComparator('<', 0, mi + 1, 0, ['0'])] };
    }
    return { ok: true, comparators: [mkComparator('>=', M, mi, pt, pre), mkComparator('<', M + 1, 0, 0, ['0'])] };
  }

  if (op === '~' || op === '~>') {
    if (M === null) return { ok: true, comparators: [] };
    if (mi === null) return { ok: true, comparators: [mkComparator('>=', M, 0, 0), mkComparator('<', M + 1, 0, 0, ['0'])] };
    if (pt === null) return { ok: true, comparators: [mkComparator('>=', M, mi, 0), mkComparator('<', M, mi + 1, 0, ['0'])] };
    return { ok: true, comparators: [mkComparator('>=', M, mi, pt, pre), mkComparator('<', M, mi + 1, 0, ['0'])] };
  }

  let gtlt = op === '=' ? '' : op;
  const xM = M === null;
  const xm = xM || mi === null;
  const xp = xm || pt === null;

  if (gtlt === '' && xp) {
    if (xM) return { ok: true, comparators: [] };
    if (xm) return { ok: true, comparators: [mkComparator('>=', M, 0, 0), mkComparator('<', M + 1, 0, 0, ['0'])] };
    return { ok: true, comparators: [mkComparator('>=', M, mi, 0), mkComparator('<', M, mi + 1, 0, ['0'])] };
  }

  if (gtlt !== '' && xp) {
    if (xM) {
      if (gtlt === '>' || gtlt === '<') return { ok: true, comparators: [mkComparator('<', 0, 0, 0, ['0'])] };
      return { ok: true, comparators: [] };
    }
    let M2 = M;
    let m2 = xm ? 0 : mi;
    const p2 = 0;
    if (gtlt === '>') {
      gtlt = '>=';
      if (xm) { M2 = M + 1; m2 = 0; } else { m2 = mi + 1; }
    } else if (gtlt === '<=') {
      gtlt = '<';
      if (xm) M2 = M + 1; else m2 = mi + 1;
    }
    const pre2 = gtlt === '<' ? ['0'] : [];
    return { ok: true, comparators: [mkComparator(gtlt, M2, m2, p2, pre2)] };
  }

  return { ok: true, comparators: [mkComparator(op === '' ? '=' : op, M, mi, pt, pre)] };
}

function parseComparatorSet(part) {
  let s = part.trim();
  if (s === '') return { ok: true, comparators: [] };

  // 连字符区间只认「整段就是一个连字符区间」—— 与 node-semver 的锚定替换一致。
  const hm = /^(\S+)\s+-\s+(\S+)$/.exec(s);
  if (hm) {
    const a = parsePartial(hm[1]);
    const b = parsePartial(hm[2]);
    if (!a || !b) return { ok: false, reason: `无法解析的连字符区间：${JSON.stringify(part)}` };
    const out = [];
    if (a.major !== null) {
      if (a.minor === null) out.push(mkComparator('>=', a.major, 0, 0));
      else if (a.patch === null) out.push(mkComparator('>=', a.major, a.minor, 0));
      else out.push(mkComparator('>=', a.major, a.minor, a.patch, a.prerelease));
    }
    if (b.major !== null) {
      if (b.minor === null) out.push(mkComparator('<', b.major + 1, 0, 0, ['0']));
      else if (b.patch === null) out.push(mkComparator('<', b.major, b.minor + 1, 0, ['0']));
      else out.push(mkComparator('<=', b.major, b.minor, b.patch, b.prerelease));
    }
    return { ok: true, comparators: out };
  }

  // `>= 1.2.3` 这种运算符与版本之间的空白：与 node-semver 的 COMPARATORTRIM 一致（不含 ^ 与 ~）。
  // 只有「运算符 + 空白 + 版本起始字符」才合并：`> = 1.2.3` 这类畸形写法必须保持不可解析（node 也拒绝）。
  s = s.replace(/(>=|<=|>|<|=)\s+(?=[v\d*xX])/g, '$1');
  const tokens = s.split(/\s+/).filter(Boolean);
  const comparators = [];
  for (const tok of tokens) {
    const c = parseComparatorToken(tok);
    if (!c.ok) return c;
    comparators.push(...c.comparators);
  }
  return { ok: true, comparators };
}

export function parseRange(input) {
  if (typeof input !== 'string') return { ok: false, reason: '区间不是字符串' };
  const raw = input.trim();
  const parts = raw.split(/\s*\|\|\s*/);
  const sets = [];
  for (const part of parts) {
    const set = parseComparatorSet(part);
    if (!set.ok) return set;
    sets.push(set.comparators);
  }
  return { ok: true, sets, raw };
}

function testComparator(c, v) {
  const d = compareVersions(v, c.version);
  switch (c.op) {
    case '=': return d === 0;
    case '>': return d > 0;
    case '>=': return d >= 0;
    case '<': return d < 0;
    case '<=': return d <= 0;
    default: return false;
  }
}

// 对已解析的版本与区间给出三值结果：ok / prerelease-excluded / outside。
export function testVersion(version, range) {
  let sawPrereleaseExcluded = false;
  for (const set of range.sets) {
    if (!set.every((c) => testComparator(c, version))) continue;
    if (version.prerelease.length > 0) {
      const allowed = set.some((c) => c.version.prerelease.length > 0
        && c.version.major === version.major
        && c.version.minor === version.minor
        && c.version.patch === version.patch);
      if (!allowed) { sawPrereleaseExcluded = true; continue; }
    }
    return { matched: true, reason: 'ok' };
  }
  return { matched: false, reason: sawPrereleaseExcluded ? 'prerelease-excluded' : 'outside' };
}

// 便捷封装：任一不可解析都返回 false（需要区分原因请用 parseRange + parseVersion + testVersion）。
export function satisfies(versionInput, rangeInput) {
  const v = typeof versionInput === 'string'
    ? parseVersion(versionInput)
    : (versionInput && typeof versionInput === 'object' && 'major' in versionInput)
      ? { ok: true, version: versionInput }
      : { ok: false, reason: '版本不是字符串' };
  const r = typeof rangeInput === 'string'
    ? parseRange(rangeInput)
    : (rangeInput && Array.isArray(rangeInput.sets))
      ? { ok: true, sets: rangeInput.sets }
      : { ok: false, reason: '区间不可解析' };
  if (!v.ok || !r.ok) return false;
  return testVersion(v.version, r).matched;
}
