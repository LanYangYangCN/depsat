// 公开入口：只导出稳定 API。导出数量由 scripts/check-rules-sync.mjs 对账。
export { VERSION } from './version.mjs';
export { DepsatError, UsageError } from './errors.mjs';
export { RULES, RULE_BY_CODE, LAYERS, LAYER_LABEL, CLASSES, ruleOf, rulesOfLayer } from './rules.mjs';
export { compareIdentifiers } from './semver-helpers.mjs';
export { VERDICTS, VERDICT_EXIT, VERDICT_LABEL, PACKAGE_STATES, STATE_LABEL, verdictExit } from './verdict.mjs';
export {
  parseVersion, formatVersion, compareVersions, parseRange, formatComparator, formatRange, testVersion, satisfies,
} from './semver.mjs';
export { normalizeSystem, systemSummary, solutionKey } from './model.mjs';
export { search } from './solver.mjs';
export { bruteCheck, DEFAULT_BRUTE_LIMIT } from './brute.mjs';
export { analyzeCore } from './core.mjs';
export { audit, explainPackage, crosscheckVerdict, coreVerdict, DEFAULTS } from './audit.mjs';
export {
  renderAudit, renderExplain, renderCore, renderRules, screenText, show, withExit, toJson,
} from './report.mjs';
export { main } from './cli.mjs';
