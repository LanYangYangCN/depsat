// L0：预发布标识符比较 —— node-semver 的 compareIdentifiers 子集。
// 规则（semver 2.0.0 §11.4）：
//   · 只含数字的标识符按数值比较（且不能有前导零，解析层已保证）
//   · 数字标识符永远低于含字母的标识符
//   · 其余按 ASCII 字符串比较
export function compareIdentifiers(a, b) {
  const as = String(a);
  const bs = String(b);
  const anum = /^[0-9]+$/.test(as);
  const bnum = /^[0-9]+$/.test(bs);
  if (anum && bnum) {
    const an = Number(as);
    const bn = Number(bs);
    if (an === bn) return 0;
    return an < bn ? -1 : 1;
  }
  if (anum !== bnum) return anum ? -1 : 1;
  if (as === bs) return 0;
  return as < bs ? -1 : 1;
}
