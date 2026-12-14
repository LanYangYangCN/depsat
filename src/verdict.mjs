// 叶子模块：四值结论 ↔ 退出码，以及包状态的五个枚举值。
// 结论只由可满足性状态决定（audit.mjs），这里只做映射与文案。
//
// 优先级：unknown 压过一切（前提不成立时「有解 / 无解」都不可信）；
// 有解时看唯一性：唯一 = pinned（0），多解 = underdetermined（1）；无解 = unsat（1）。
export const VERDICTS = Object.freeze({
  PINNED: 'pinned',
  UNDERDETERMINED: 'underdetermined',
  UNSAT: 'unsat',
  UNKNOWN: 'unknown',
});

export const VERDICT_EXIT = Object.freeze({
  [VERDICTS.PINNED]: 0,
  [VERDICTS.UNDERDETERMINED]: 1,
  [VERDICTS.UNSAT]: 1,
  [VERDICTS.UNKNOWN]: 3,
});

export const VERDICT_LABEL = Object.freeze({
  [VERDICTS.PINNED]: '有解且唯一：每个可达包的版本都被约束钉死（锁文件可由约束复现）',
  [VERDICTS.UNDERDETERMINED]: '有解但不唯一：至少一个包的版本取决于解析器（锁文件不可由约束复现）',
  [VERDICTS.UNSAT]: '无解：不存在满足全部约束的版本指派',
  [VERDICTS.UNKNOWN]: '无法判定（见事实）',
});

export const PACKAGE_STATES = Object.freeze({
  FORCED: 'forced',
  FREE: 'free',
  OPTIONAL: 'optional',
  ABSENT: 'absent',
  UNKNOWN: 'unknown',
});

export const STATE_LABEL = Object.freeze({
  [PACKAGE_STATES.FORCED]: '在全部解里都是同一版本',
  [PACKAGE_STATES.FREE]: '在全部解里都出现，但版本可变',
  [PACKAGE_STATES.OPTIONAL]: '只在部分解里出现（装不装取决于解析器选了什么）',
  [PACKAGE_STATES.ABSENT]: '任何解里都不会安装',
  [PACKAGE_STATES.UNKNOWN]: '无法判定（判定查询耗尽预算）',
});

export function verdictExit(verdict) {
  return Object.prototype.hasOwnProperty.call(VERDICT_EXIT, verdict) ? VERDICT_EXIT[verdict] : 3;
}
