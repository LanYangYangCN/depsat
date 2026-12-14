// 叶子模块：规则表（单一事实来源）。
// 规则码 / 分层 / 类别都在这里；每条规则都必须在 rules.mjs 以外有发射点（sync 门禁逐条核对）。
//
// 分层 = 在哪一层被检出：
//   sat          可满足性层：这组约束有没有解
//   determinacy  确定性层：解是不是唯一、每个包是不是被钉死
//   core         核心层：无解时为什么无解（MUS）、最少要放弃什么（MCS）
//   semver       语义版本层：区间 / 版本号本身能不能被这套语义判定
//   unknown      不可判定层：算不出来 / 前提不成立 —— 不折叠进「有解」也不折叠进「无解」
//
// 类别 = 事实的性质：
//   ok       肯定结论（不是缺陷）                       → 退出码 0
//   finding  发现（需要人处理：多解 / 无解 / 冲突）      → 退出码 1
//   info     提示（解释性事实，不改变结论）              → 退出码 0
//   unknown  无法判定                                    → 退出码 3
export const LAYERS = Object.freeze(['sat', 'determinacy', 'core', 'semver', 'unknown']);

export const LAYER_LABEL = Object.freeze({
  sat: '可满足性层',
  determinacy: '确定性层',
  core: '核心层',
  semver: '语义版本层',
  unknown: '不可判定层',
});

export const CLASSES = Object.freeze({
  OK: 'ok',
  FINDING: 'finding',
  INFO: 'info',
  UNKNOWN: 'unknown',
});

export const RULES = Object.freeze([
  { code: 'DS101', layer: 'sat', cls: CLASSES.OK, title: '有解且唯一：每个可达包的版本都被约束钉死' },
  { code: 'DS102', layer: 'sat', cls: CLASSES.FINDING, title: '有解但不唯一：至少一个包的版本在多个解之间可变' },
  { code: 'DS103', layer: 'sat', cls: CLASSES.FINDING, title: '无解：不存在满足全部约束的版本指派' },
  { code: 'DS104', layer: 'sat', cls: CLASSES.FINDING, title: '根约束在 registry 里没有任何可满足的版本' },
  { code: 'DS105', layer: 'sat', cls: CLASSES.FINDING, title: '依赖边指向 registry 里不存在的包名' },
  { code: 'DS106', layer: 'sat', cls: CLASSES.FINDING, title: '依赖边存在该包，但没有任何版本落在区间内' },

  { code: 'DS201', layer: 'determinacy', cls: CLASSES.INFO, title: 'forced：该包在全部解里都是同一版本' },
  { code: 'DS202', layer: 'determinacy', cls: CLASSES.FINDING, title: 'free：该包在全部解里都出现，但版本可变' },
  { code: 'DS203', layer: 'determinacy', cls: CLASSES.FINDING, title: 'optional：该包只在部分解里出现（装不装取决于解析器选了什么）' },
  { code: 'DS204', layer: 'determinacy', cls: CLASSES.INFO, title: 'absent：任何解里都不会安装这个包' },
  { code: 'DS205', layer: 'determinacy', cls: CLASSES.INFO, title: '解的数量：精确 N / 达到上限 N 仍未穷举（至少 N 个）' },

  { code: 'DS301', layer: 'core', cls: CLASSES.FINDING, title: '最小不可满足核心（MUS）：删掉其中任一条后该核心可解' },
  { code: 'DS302', layer: 'core', cls: CLASSES.INFO, title: '极小性未证明（预算耗尽：只给出一个不可满足子集 / 一个修正集，不声称极小）' },
  { code: 'DS303', layer: 'core', cls: CLASSES.FINDING, title: '最小修正集（MCS）：移除这组约束后全量可解，且少移除任何一条都仍无解' },
  { code: 'DS304', layer: 'core', cls: CLASSES.INFO, title: '单条约束自身不可满足（MUS 大小为 1）' },
  { code: 'DS305', layer: 'core', cls: CLASSES.FINDING, title: '需要同时移除至少两条约束（MCS 大小 ≥ 2）：不存在只删一条的修法' },

  { code: 'DS401', layer: 'semver', cls: CLASSES.UNKNOWN, title: '区间语法不在支持子集内（如 workspace: / file: / git URL / 标签名）或输入结构不合法' },
  { code: 'DS402', layer: 'semver', cls: CLASSES.UNKNOWN, title: '版本号不是合法 semver' },
  { code: 'DS403', layer: 'semver', cls: CLASSES.INFO, title: '预发布版本数值上落在区间内，但被 npm 预发布规则排除' },

  { code: 'DS501', layer: 'unknown', cls: CLASSES.UNKNOWN, title: '搜索节点超过预算：算不出来，不折叠进「无解」' },
  { code: 'DS502', layer: 'unknown', cls: CLASSES.UNKNOWN, title: '空输入：roots 为空（真空可满足不算可满足）' },
  { code: 'DS503', layer: 'unknown', cls: CLASSES.UNKNOWN, title: '双实现结论不一致：DFS 求解器与穷举基准给出不同答案' },
  { code: 'DS504', layer: 'unknown', cls: CLASSES.UNKNOWN, title: 'registry 里出现重复的 包名@版本（数据自相矛盾）' },
]);

export const RULE_BY_CODE = Object.freeze(Object.fromEntries(RULES.map((r) => [r.code, r])));

export function ruleOf(code) {
  return RULE_BY_CODE[code] ?? null;
}

export function rulesOfLayer(layer) {
  return RULES.filter((r) => r.layer === layer);
}
