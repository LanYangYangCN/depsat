# depsat 架构

## 一句话

`depsat` 不替你解析依赖、不装包、不改锁文件。它只回答一个问题：
**这组依赖约束，到底有没有解？解是不是唯一？哪些版本被钉死？无解时最小冲突核心是什么？**

## 判什么 / 不判什么

- **判**：给定 `{ registry, roots, deps }`，输出四值结论之一（`pinned` / `underdetermined` / `unsat` / `unknown`）；
  每个包在全部解里的状态（`forced` / `free` / `optional` / `absent`）；解的数量（精确或「至少 N」）；
  无解时的 MUS（最小不可满足核心）与 MCS（最小修正集）。
- **不判**：不下载包、不读真实 registry、不解析 `package-lock.json`；不做嵌套多版本（同名包在解里只有一个版本）；
  不评价区间写得「好不好」；不做全称证明（`pinned` 只对这份输入里的有限 registry 成立）。

## 解的定义（闭包）

一个「解」是把**被选中的包名**映射到 registry 里的一个版本，满足三条：

1. 每条根约束 `{name, range}`：`name` 被选中，且版本落在区间内；
2. 每个被选中的 `包@版本` 的每条依赖边 `dep: range`：`dep` 被选中，且版本落在区间内；
3. **闭包**：每个被选中的包都能从某条根约束出发、沿着被选中版本的依赖边到达（不允许「多装」没人要的包）。

第 3 条是必需的：没有它，任何没被用到的包都能以任意版本「顺便」出现在解里，把唯一解变成无穷多解。
DFS 只给被需求触发的包名赋值，天然满足闭包；穷举基准则显式做一次可达性 BFS 来剔除多装的赋值。

## 两条独立路径 + 一个外部基准

| 路径 | 怎么做 | 用途 |
|---|---|---|
| `search`（DFS 回溯） | 需求传播 + 前向检查 + 回溯 | 主判定（`audit` / `check` / `explain` / `core`） |
| `bruteCheck`（穷举） | 枚举 `∏(版本数+1)` 种赋值，逐个全量检查 + 闭包 BFS | 双实现互证：不一致 → DS503（unknown） |

两条路径**只共享 semver 判定**（`testVersion`）。semver 本身由 `scripts/crosscheck.mjs` 拿
npm 自带的 `semver@7.7.4` 当外部基准逐对比对（铁律 7：基准不能是自己的理解）。
穷举只在赋值总数 ≤ `bruteLimit`（默认 50000）时启用，超过就 `skipped`（不是「一致」，是「没查」）。

## 依赖分层（`scripts/check-rules-sync.mjs` 解析此表并逐条断言 import 方向）

| 层 | 模块 | 允许 import |
|---|---|---|
| L0 | errors, rules, semver-helpers, version, verdict | （无内部依赖） |
| L1 | semver | L0 |
| L2 | model | L0–L1 |
| L3 | brute, solver | L0–L2 |
| L4 | core | L0–L3 |
| L5 | audit | L0–L4 |
| L6 | report | L0–L5 |
| L7 | cli | L0–L6 |
| L8 | index | L0–L7 |

规则：**import / re-export 只能向下**（层号严格更小）。新增模块必须同时补这张表，
否则 `npm run sync` 直接红。表里的模块在 `src/` 下不存在也会红（表不能比代码旧）。

## 数据流

```
JSON ──normalizeSystem──► system { registry, roots, edges, constraints, names }
                              │        （前提问题 DS401/402/504 在这里收集）
                              ├── roots 为空 ──► DS502 unknown
                              ▼
                         search(DFS) ──► solutions / status / deadEnds / prerelease
                              │            （DS104/105/106 死路；budget → DS501）
                              ├── bruteCheck ──► crosscheckVerdict（DS503）
                              ▼
                  解的数量（DS205）──► 0 ──► DS103 + analyzeCore（DS301–305）
                              │
                              └── ≥1 ──► 包状态（DS201–204）+ 预发布提示（DS403）
                              ▼
                      结论合成（任何 unknown 类事实 → unknown）
```

判定顺序即因果顺序（`src/audit.mjs` 顶部注释）：
前提（DS401/402/504、DS502）→ 求解（DS104–106、DS501）→ 互证（DS503）→ 可满足性（DS101–103）
→ 解的数量（DS205）→ 包状态（DS201–204）→ 预发布（DS403）→ 无解归因（DS301–305）。

## 四值结论 ↔ 退出码

| 结论 | 含义 | 退出码 |
|---|---|---|
| `pinned` | 有解且唯一：锁文件可由约束复现 | 0 |
| `underdetermined` | 有解但不唯一：至少一个包的版本取决于解析器 | 1 |
| `unsat` | 无解：不存在满足全部约束的版本指派 | 1 |
| `unknown` | 无法判定（前提不成立 / 预算耗尽 / 双实现不一致） | 3 |

`unknown` 是**弃权**：既不折叠进「有解」，也不折叠进「无解」。
合成规则只有一条：**只要有一条 unknown 类事实，结论就是 `unknown`**。

## 包状态（五个值）

| 状态 | 判据（对全部解而言） |
|---|---|
| `forced` | 每个解里都出现，且版本相同 |
| `free` | 每个解里都出现，但版本不唯一 |
| `optional` | 只在部分解里出现（可有可无） |
| `absent` | 不在任何解里出现 |
| `unknown` | 解的数量达到上限未穷举、且判定查询耗尽预算（DS501） |

**无解时不报包状态**：0 个解上「每个解里都是同一版本」会真空成立（全称断言在空集上为真），
把真空真话印到屏幕上就是撒谎。所以 `unsat` 的 `packages` 一律是空数组。

包状态在穷举完成时直接数解；解的数量达到上限（`--max-solutions`）时改用受控查询：
对每个包问「能不能不选它」（`forbidden`）与「能不能是某个版本」（`match` 谓词），
每个查询各自受 `--budget` 约束。

## MUS / MCS（`src/core.mjs`）

约束 = 全部根约束（`root#1`, `root#2`, …）+ 全部依赖边（`a@1.0.0 → b`）。

- **MUS（最小不可满足核心）**：从全量约束出发逐条试删，**删掉后仍不可满足才删**。
  不可满足对「加约束」向上封闭 → 结束时任何一条都删不掉 = 极小。
- **MCS（最小修正集）**：从空集出发逐条试加，**加入后仍可满足才加**，得到极大可满足子集 R；
  `C = 全量 \ R`。可满足对「减约束」向下封闭 → C 极小。
  注意不能用「逐个试删、删完还可满足就删」的贪心：两条根约束直接冲突时它会给出 `{r1, r2}`，
  而删任意一条就够了 —— 必须从空集往上长。

两者都不唯一：这里给的是**按约束声明顺序**做删除法得到的那个（确定性，可复跑）。
任一侧某次子集判定耗尽预算 → `proven = false`，只给出「一个不可满足子集 / 一个修正集」，
发 DS302（info），不声称极小。

## 23 条规则 / 5 层

| 层 | 规则 | 类别 | 说明 |
|---|---|---|---|
| sat | DS101 | ok | 有解且唯一 |
| sat | DS102 | finding | 有解但不唯一 |
| sat | DS103 | finding | 无解 |
| sat | DS104 | finding | 根约束在 registry 里没有任何可满足版本（含包名不存在） |
| sat | DS105 | finding | 依赖边指向 registry 里不存在的包名 |
| sat | DS106 | finding | 依赖边存在该包，但没有版本落在区间内 |
| determinacy | DS201 | info | forced |
| determinacy | DS202 | finding | free |
| determinacy | DS203 | finding | optional |
| determinacy | DS204 | info | absent |
| determinacy | DS205 | info | 解的数量：精确 N / 至少 N（达到上限未穷举） |
| core | DS301 | finding | MUS 最小不可满足核心 |
| core | DS302 | info | 极小性未证明（预算耗尽） |
| core | DS303 | finding | MCS 最小修正集 |
| core | DS304 | info | MUS 大小为 1（单条约束自身不可满足） |
| core | DS305 | finding | MCS 大小 ≥ 2：不存在只删一条的修法 |
| semver | DS401 | unknown | 区间语法不在支持子集内 / 输入结构不合法 |
| semver | DS402 | unknown | 版本号不是合法 semver |
| semver | DS403 | info | 预发布版本数值上落在区间内但被 npm 预发布规则排除 |
| unknown | DS501 | unknown | 搜索节点超过预算 |
| unknown | DS502 | unknown | 空输入：roots 为空 |
| unknown | DS503 | unknown | 双实现结论不一致 |
| unknown | DS504 | unknown | registry 里出现重复的 包名@版本 |

「死路归因」（DS104/105/106）只在搜索**真的撞到**它时发射：一条指向不存在包的依赖边，
如果来源版本根本不会被选中（例如根约束把它排除了），它不会出现在事实里。
`unsat` 时 MUS 与 MCS 覆盖全部约束（含依赖边），所以修正方式既可能是放宽根约束，也可能是删掉一条依赖边。

## semver 子集（`src/semver.mjs`）

按 npm 的 `node-semver` 真实行为实现：预发布默认排除（比较器集合里没有与它同 `[major,minor,patch]`
的预发布比较器则不匹配）；上界带 `-0`（`^1.2.3` → `>=1.2.3 <2.0.0-0`）；0.x 收紧
（`^0.2.3` → `>=0.2.3 <0.3.0-0`；`^0.0.3` → `>=0.0.3 <0.0.4-0`）；部分版本（`1.2` = `1.2.x`；
`>1.2` = `>=1.3.0`；`<=1.2` = `<1.3.0-0`；`<1.2` = `<1.2.0-0`）；连字符区间 `1.2.3 - 2.3.4`；
`||` 并集、空格交集；build 元数据被忽略。解析失败不抛异常，返回 `{ ok:false, reason }`。

`testVersion` 返回三值：`ok`（匹配）/ `prerelease-excluded`（数值在区间内但被预发布规则排除，
发射 DS403）/ `outside`（不匹配）。

## 屏幕渲染的三条纪律（`src/report.mjs`）

1. **机器可读的字符串不能原样印到屏幕上**：包名 / 区间文本里可能有控制字符，屏幕上一律走 `show()` / `screenText()`。
2. **退出码行由 CLI 层 `withExit()` 统一追加到最后一行**：渲染函数只把「结论 …」写在倒数第二行，
   报告体无论多长、分几段，最后一行永远是 `退出码 N`，且与真实 `process.exitCode` 同源。
3. **`--json` 输出不追加退出码文本行**：退出码在 JSON 的 `exitCode` 字段里，同时带 `version`。

## 归因的边界

- **`pinned` 只对这份输入成立**：registry 是调用方给的有限列表；真实 registry 里多一个版本就可能变成 `underdetermined`。
- **解的数量达到上限时**：`solutionCount.exact = false`，DS205 说「至少 N」；包状态走受控查询（每个查询各自受预算约束）。
- **MUS / MCS 是「一个」而不是「全部」**：按约束顺序的删除法结果，换顺序可能得到另一个同样合法的核心。
- **DS503 是自检不是证明**：两条路径共享 semver 判定；semver 的正确性由 `npm run crosscheck` 的外部基准负责。
- **输入结构不合法时弃权（DS401）**：宁可不判，也不猜调用方想表达什么。
