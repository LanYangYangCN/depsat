// 叶子模块：只定义错误类型，不 import 任何内部模块。
export class DepsatError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'DepsatError';
    this.code = code;
  }
}

export class UsageError extends DepsatError {
  constructor(message) {
    // 用法错误的机器码用 ERR_USAGE，刻意不与规则码 DSxxx 共用一个命名空间
    // （sync 门禁会把 src 里任何 'DS\d{3}' 字面量当成规则发射点核对）。
    super(message, 'ERR_USAGE');
    this.name = 'UsageError';
    this.usage = true;
  }
}
