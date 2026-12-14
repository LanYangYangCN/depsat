// 演示：一条命令看完 depsat 能回答的问题。node examples/demo.mjs
//   1. 约束系统有解且唯一吗（audit pinned / underdetermined）
//   2. 无解时最小冲突核心是什么、最少要放弃什么（audit unsat + core）
//   3. 某个包为什么是这个状态（explain）
//   4. 前提不成立时弃权而不是猜（audit unknown）
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  audit, explainPackage, coreVerdict, renderAudit, renderCore, renderExplain, withExit,
} from '../src/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = (name) => JSON.parse(readFileSync(join(HERE, 'fixtures', name), 'utf8'));

const out = [];
const push = (text, code) => out.push(withExit(text, code));

const pinned = audit(FIX('pinned.json'));
push(renderAudit(pinned), pinned.exitCode);

const und = audit(FIX('underdetermined.json'));
push(renderAudit(und), und.exitCode);

const unsat = audit(FIX('unsat.json'));
push(renderAudit(unsat), unsat.exitCode);
push(renderCore(unsat), coreVerdict(unsat).exitCode);

const info = explainPackage(FIX('underdetermined.json'), 'a');
push(renderExplain(info), info.exitCode);

const unknown = audit(FIX('unknown-empty.json'));
push(renderAudit(unknown), unknown.exitCode);

process.stdout.write(out.join('\n'));
process.exitCode = 0;
