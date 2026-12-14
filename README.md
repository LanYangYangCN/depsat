# depsat

**审一组依赖约束：到底有没有解？解是不是唯一？哪些版本被钉死？无解时最小冲突核心是什么？**

零运行时依赖 · MIT · Node ≥ 20 · 离线可用 · 126 条用例

```console
$ node bin/depsat.mjs check examples/fixtures/unsat.json
unsat
退出码 1
```

`examples/fixtures/unsat.json` 里只有 3 条根约束和 2 条依赖边。`npm install` 会在其中一条边上报
`ERESOLVE`，然后给你 40 行日志；`depsat` 给出的是：**无解**，最小不可满足核心是
`a ^1.0.0 · b ^1.0.0 · a@1.0.0 → b ^2.0.0` 这 3 条，而**最少只需删掉 1 条**
（`a@1.0.0 → b ^2.0.0`）就能让系统有解。

## 痛点

「装不上」每个人都遇到过。但真正的问题不是装不上的那一刻，而是**你无法回答下面这几个问题**：

| 问题 | 现实里你怎么回答 | 为什么它不够 |
|---|---|---|
| 这组约束有解吗？ | 跑 `npm install`，看报不报 ERESOLVE | 解析器只给你**一个**它试出来的结果 |
| 锁文件是被约束**唯一**确定的吗？ | 重装一遍，看是否一样 | 解析器选哪个版本取决于排序、声明顺序、解析器版本。换台机器或升一次 npm，锁文件就变了 —— **没有任何一层会告诉你「这组约束本来就不唯一」** |
| 这个包为什么被钉在 1.2.3？能不能是别的版本？ | 翻 lockfile / `npm why` | `npm why` 说「谁依赖它」，不说「换一个版本行不行」 |
| 为什么装不上？最少改哪一条？ | 读 40 行 ERESOLVE 日志，一条条试 | 日志给的是解析器**走错的那一条路**，不保证是**最小的冲突核心** |
| 我放宽一个区间，会让哪些包从「必装」变成「可选」？ | 改完再装一遍 | 你无法穷举「所有解」 |

依赖求解器（npm 的 arborist、pubgrub、pip 的 resolvelib、cargo 的 resolver）都是**找一个解**的机器：
它们是给「装包」用的 —— 找到一个解就停，找不到就报错。
**没有工具回答「这组约束的解空间长什么样」**：有解吗？解唯一吗？每个包在全部解里的状态是什么？
无解时最小不可满足核心（MUS）是什么？最少删掉哪几条约束就能有解（MCS）？

这套东西在 SAT / SMT 社区是标准配置（backbone / MUS / MCS），但在**包管理**领域没有落到一个
可审计、可离线跑、有退出码语义的工具上。

## 它回答什么

给定 `{ registry, roots, deps }`，`depsat` 给出四值结论之一：

| 结论 | 含义 | 退出码 |
|---|---|---|
| `pinned` | 有解且唯一：每个可达包的版本都被约束钉死（锁文件可由约束复现） | 0 |
| `underdetermined` | 有解但不唯一：至少一个包的版本取决于解析器（锁文件不可由约束复现） | 1 |
| `unsat` | 无解：不存在满足全部约束的版本指派 | 1 |
| `unknown` | 无法判定（前提不成立 / 预算耗尽 / 双实现不一致） | 3 |

`unknown` 是**弃权**：既不折叠进「有解」，也不折叠进「无解」。空输入（`roots: []`）不会被当成
「真空可满足」。

有解时，每个包在**全部解**里的状态是五值之一：

| 状态 | 判据（对全部解而言） |
|---|---|
| `forced` | 每个解里都出现，且版本相同 |
| `free` | 每个解里都出现，但版本不唯一 |
| `optional` | 只在部分解里出现（装不装取决于解析器选了什么） |
| `absent` | 不在任何解里出现 |
| `unknown` | 解的数量达到上限未穷举、且受控查询耗尽预算（DS501） |

无解时不报包状态：0 个解上的全称断言（「每个解里都是同一版本」）会真空成立，把真空真话印到屏幕上
就是撒谎。

无解时给出 **MUS**（最小不可满足核心：删掉其中任一条后该核心可解）与 **MCS**（最小修正集：移除这组
约束后全量可解，且少移除任何一条都仍无解）。两者都是「按约束声明顺序」做删除法得到的那个，
确定性、可复跑；预算耗尽时只给出「一个不可满足子集 / 一个修正集」，发 DS302，不声称极小。

## 近邻与差异化（如实披露）

调研跑了四轮检索（原始响应 `research/2026-12-14-day48.raw-search-{1,2,3,4}.json`，45 条查询，另核验 10 个 npm 包名），
读了 8 个近邻仓库的 README 正文（`research/2026-12-14-day48.readme-stats.json`）：

| 仓库 | 星 | 它做什么 | 它不做什么 |
|---|---|---|---|
| `pubgrub-rs/pubgrub` / `jhawthorn/pub_grub` | 820 / 153 | 带冲突解释的版本求解**实现库** | 找一个解就停；不枚举解空间、不判「唯一」、不输出机器可读的判定与退出码 |
| `algorist/dep_selector` | 14 | Ruby 的依赖求解器（把包→版本映射解出来） | 同上是求解器；`backbone` / `mus` / `all solutions` 在 README 里 0 命中 |
| `Shahnawaz75/pip-conflict-explainer` | 1 | 读 pip `ResolutionImpossible` 错误文本，解释并查 PyPI 找可用版本 | 消费的是**解析器已经报出来的错误**（事后），不判给定约束系统有没有解 / 解是否唯一 |
| `thiraphat-ps-dev/eresolve-reader` | 0 | 一个 HTML 文件，把 npm `ERESOLVE` 错误排版成卡片 | 同上：只读日志，不做求解 |
| `CloudCorpRecords/peerconflict` | 0 | 把已解析的树里 peer 依赖不满足的边画成图 | 只看 peer 边；不回答「有没有别的解」 |
| `sindhunaydu/dependency-doc` | 1 | MCP server：解释 Maven 为什么选了这个版本 | 面向 Maven 的解析规则解释；不做 SAT 式判定 |
| `mysukriramli/dependency-unsat-core-wire` | 1 | GitHub Actions 上从解析器日志提取 MUS 做「矛盾证明」 | **方向最接近**：但它消费的是**日志**（外部数据），不做约束系统的穷举与极小性证明，没有退出码语义与双实现互证 |
| `ElNeMeR70/devtool-go-semver-lock-auditor` | 0 | Go 写的 SemVer 区间解析 + 锁文件钉住审计 | 单条区间的语义审计，不判整个约束系统的解空间 |

**差异化**：`depsat` 的输入是**一组约束**（不是解析器日志、不是已解析的树），输出是**解空间的完整判定**：

- 有解吗（`pinned` / `underdetermined` / `unsat` / `unknown` 四值，`unknown` 独立存在）
- 每个包在全部解里的状态（`forced` / `free` / `optional` / `absent`）
- 解的数量（精确 N / 至少 N）
- 无解时 MUS 与 MCS，且**极小性有证明**（穷举子集复核），预算耗尽就明说「未证明」
- **双实现互证**：DFS 回溯求解器 vs 穷举基准，零共享判据代码，不一致即弃权（DS503）
- **外部基准**：semver 判定拿 npm 自带的 `semver@7.7.4` 逐项对拍（2604 项区间匹配矩阵）

## 安装

```sh
# 不需要安装任何依赖；Node ≥ 20 即可
git clone https://github.com/LanYangYangCN/depsat.git
cd depsat
node bin/depsat.mjs --help

# 或者全局链接
npm link
depsat --version
```

## 输入形状

`audit` / `check` / `explain` / `core` 的输入是一个 JSON 对象（文件路径或 `-` 读 stdin）：

```json
{
  "registry": { "a": ["1.0.0", "2.0.0"], "b": ["1.0.0", "2.0.0", "2.1.0"] },
  "roots": [{ "name": "a", "range": "^1.0.0" }],
  "deps": { "a@1.0.0": { "b": "~2.0.0" } }
}
```

- `registry`：包名 → 版本字符串数组（版本必须是合法 semver）
- `roots`：根约束数组 `{ name, range }`
- `deps`：`"包名@版本"` → `{ 依赖包名: 区间 }`（只在这个版本被选中时生效）

一个**解**是把被选中的包名映射到 registry 里的一个版本，满足三条：每条根约束的包被选中且版本落在
区间内；每个被选中的 `包@版本` 的每条依赖边的目标包被选中且版本落在区间内；**闭包** —— 每个被选中
的包都能从某条根约束出发、沿着被选中版本的依赖边到达（不允许「多装」没人要的包）。

semver 按 npm `node-semver` 的真实行为实现：预发布默认排除、`^1.2.3` → `>=1.2.3 <2.0.0-0`、
0.x 收紧、部分版本（`1.2` / `>1.2` / `<=1.2` / `<1.2`）、连字符区间、`||` 与空格、build 元数据忽略。
不在支持子集内的区间（`workspace:` / `file:` / git URL / 标签名）不猜，发 DS401 弃权。

## 快速上手

### 1. 审一组有唯一解的约束（`pinned`）

<!-- run: node bin/depsat.mjs audit examples/fixtures/pinned.json -->
```console
$ node bin/depsat.mjs audit examples/fixtures/pinned.json
depsat 0.1.0 · 依赖约束可满足性审计
约束 5 条（根 2 · 依赖边 3） · 包 3 个 · 版本 6 个
搜索 4 节点（已穷举） · 解的数量 精确 1 · 双实现互证 一致（DFS 1 = 穷举 1，24 种赋值全查）

包状态：
  a   forced    1.0.0
  b   forced    2.0.0
  c   absent    —

事实：
  [ok]       DS101  有解且唯一：唯一解 a@1.0.0,b@2.0.0
  [info]     DS205  解的数量：精确 1
  [info]     DS201  a 被钉死在 1.0.0：全部解里都是这个版本
  [info]     DS201  b 被钉死在 2.0.0：全部解里都是这个版本
  [info]     DS204  c 不出现在任何解里

结论 pinned —— 有解且唯一：每个可达包的版本都被约束钉死（锁文件可由约束复现）
退出码 0
```

`a` 被根约束 `^1.0.0` 钉在 `1.0.0`；`a@1.0.0` 依赖 `b ~2.0.0`，把 `b` 钉在 `2.0.0`；
`c` 只在 `b@2.1.0` 的依赖里出现，而 `b` 到不了 `2.1.0`，所以 `c` 是 `absent`。

### 2. 有解但不唯一（`underdetermined`）

<!-- run: node bin/depsat.mjs audit examples/fixtures/underdetermined.json -->
```console
$ node bin/depsat.mjs audit examples/fixtures/underdetermined.json
depsat 0.1.0 · 依赖约束可满足性审计
约束 3 条（根 1 · 依赖边 2） · 包 3 个 · 版本 4 个
搜索 5 节点（已穷举） · 解的数量 精确 2 · 双实现互证 一致（DFS 2 = 穷举 2，12 种赋值全查）

包状态：
  a   free      1.0.0, 1.1.0
  b   optional  1.0.0
  c   optional  2.0.0

示例解（前 2 个 / 共 2 个）：
  解 1  a@1.0.0
  解 2  a@1.1.0,b@1.0.0,c@2.0.0

事实：
  [finding]  DS102  有解但不唯一：2 个解
  [info]     DS205  解的数量：精确 2
  [finding]  DS202  a 在全部解里出现，但版本不唯一：1.0.0 / 1.1.0
  [finding]  DS203  b 只在部分解里出现（装不装取决于解析器选了什么）：1.0.0
  [finding]  DS203  c 只在部分解里出现（装不装取决于解析器选了什么）：2.0.0

结论 underdetermined —— 有解但不唯一：至少一个包的版本取决于解析器（锁文件不可由约束复现）
退出码 1
```

两个解：`a@1.0.0`（没有依赖）与 `a@1.1.0`（带出 `b@1.0.0`、`c@2.0.0`）。所以 `a` 是 `free`，
`b`、`c` 是 `optional` —— **装不装取决于解析器选了 `a` 的哪个版本**。这正是「锁文件不可由约束复现」
的含义：同一份 `package.json`，换一个解析器或换一次排序，装出来的树可能不同。

### 3. 无解：MUS 与 MCS

<!-- run: node bin/depsat.mjs audit examples/fixtures/unsat.json -->
```console
$ node bin/depsat.mjs audit examples/fixtures/unsat.json
depsat 0.1.0 · 依赖约束可满足性审计
约束 5 条（根 3 · 依赖边 2） · 包 4 个 · 版本 5 个
搜索 2 节点（已穷举） · 解的数量 精确 0 · 双实现互证 一致（DFS 0 = 穷举 0，24 种赋值全查）

包状态：无解，没有包状态可谈（0 个解上的全称断言会真空成立，所以不报）

事实：
  [finding]  DS103  无解：穷举 2 个搜索节点，没有任何赋值满足全部约束
  [finding]  DS301  MUS 最小不可满足核心（3 条约束）：a ^1.0.0 · b ^1.0.0 · a@1.0.0 → b ^2.0.0
  [finding]  DS303  MCS 最小修正集（1 条约束）：a@1.0.0 → b ^2.0.0 —— 移除它后系统有解，不存在更小的修正集

结论 unsat —— 无解：不存在满足全部约束的版本指派
退出码 1
```

`audit` 在结论里同时给出 MUS（3 条）与 MCS（1 条）。`core` 子命令把归因单独拿出来：

<!-- run: node bin/depsat.mjs core examples/fixtures/unsat.json -->
```console
$ node bin/depsat.mjs core examples/fixtures/unsat.json
depsat 0.1.0 · 无解归因（MUS / MCS）
约束 5 条（根 3 · 依赖边 2） · 系统结论 unsat

MUS 最小不可满足核心（3 条约束，已证明极小）：
  1. a ^1.0.0
  2. b ^1.0.0
  3. a@1.0.0 → b ^2.0.0

MCS 最小修正集（1 条约束，已证明极小）：
  1. a@1.0.0 → b ^2.0.0

结论 has-core —— 无解：存在不可满足核心（MUS / MCS 见下）
退出码 1
```

当两条根约束直接打架时，不存在「只删一条」的修法 —— MCS 大小为 2，发 DS305：

<!-- run: node bin/depsat.mjs audit examples/fixtures/unsat-two.json -->
```console
$ node bin/depsat.mjs audit examples/fixtures/unsat-two.json
depsat 0.1.0 · 依赖约束可满足性审计
约束 4 条（根 4 · 依赖边 0） · 包 2 个 · 版本 4 个
搜索 1 节点（已穷举） · 解的数量 精确 0 · 双实现互证 一致（DFS 0 = 穷举 0，9 种赋值全查）

包状态：无解，没有包状态可谈（0 个解上的全称断言会真空成立，所以不报）

事实：
  [finding]  DS103  无解：穷举 1 个搜索节点，没有任何赋值满足全部约束
  [finding]  DS301  MUS 最小不可满足核心（2 条约束）：b ^1.0.0 · b ^2.0.0
  [finding]  DS303  MCS 最小修正集（2 条约束）：a ^2.0.0 · b ^2.0.0 —— 移除它们后系统有解，且少移除其中任何一条都仍无解
  [finding]  DS305  不存在只删一条的修法：MCS 大小为 2

结论 unsat —— 无解：不存在满足全部约束的版本指派
退出码 1
```

### 4. 解释一个包

<!-- run: node bin/depsat.mjs explain examples/fixtures/underdetermined.json a -->
```console
$ node bin/depsat.mjs explain examples/fixtures/underdetermined.json a
depsat 0.1.0 · 包状态解释
包 a · 状态 free —— 在全部解里都出现，但版本可变
系统结论 underdetermined —— 有解但不唯一：至少一个包的版本取决于解析器（锁文件不可由约束复现）

registry 版本（2 个）：
  1.0.0  可出现
  1.1.0  可出现

涉及的约束（3 条）：
  [root]    root#1       a ^1.0.0
  [source]  a@1.1.0 → b  a@1.1.0 → b ^1.0.0
  [source]  a@1.1.0 → c  a@1.1.0 → c ^2.0.0

结论 a = free —— 在全部解里都出现，但版本可变
退出码 1
```

### 5. 前提不成立时弃权（`unknown`）

空输入（`roots` 为空）不会被当成「真空可满足」：

<!-- run: node bin/depsat.mjs audit examples/fixtures/unknown-empty.json -->
```console
$ node bin/depsat.mjs audit examples/fixtures/unknown-empty.json
depsat 0.1.0 · 依赖约束可满足性审计
约束 0 条（根 0 · 依赖边 0） · 包 0 个 · 版本 0 个
搜索 0 节点（未运行） · 解的数量 至少 0 · 双实现互证 未运行

包状态：无法判定

事实：
  [unknown]  DS502  roots 为空：没有任何根约束，空指派真空满足 —— 真空可满足不算可满足

结论 unknown —— 无法判定（见事实）
退出码 3
```

区间语法不在支持子集内时，不猜调用方想表达什么：

<!-- run: node bin/depsat.mjs audit examples/fixtures/unknown-range.json -->
```console
$ node bin/depsat.mjs audit examples/fixtures/unknown-range.json
depsat 0.1.0 · 依赖约束可满足性审计
约束 0 条（根 0 · 依赖边 0） · 包 1 个 · 版本 1 个
搜索 0 节点（未运行） · 解的数量 至少 0 · 双实现互证 未运行

包状态：无法判定

事实：
  [unknown]  DS401  根约束 a 的区间无法解析："1.2.3.4"（无法解析的比较器："1.2.3.4"）

结论 unknown —— 无法判定（见事实）
退出码 3
```

### 6. 预发布被排除是「提示」，不是「缺陷」

<!-- run: node bin/depsat.mjs audit examples/fixtures/prerelease.json -->
```console
$ node bin/depsat.mjs audit examples/fixtures/prerelease.json
depsat 0.1.0 · 依赖约束可满足性审计
约束 1 条（根 1 · 依赖边 0） · 包 1 个 · 版本 2 个
搜索 2 节点（已穷举） · 解的数量 精确 1 · 双实现互证 一致（DFS 1 = 穷举 1，3 种赋值全查）

包状态：
  a   forced    1.0.0

事实：
  [ok]       DS101  有解且唯一：唯一解 a@1.0.0
  [info]     DS205  解的数量：精确 1
  [info]     DS201  a 被钉死在 1.0.0：全部解里都是这个版本
  [info]     DS403  预发布 a@1.2.0-beta.1 数值上落在 ^1.0.0 内，但被 npm 预发布规则排除（区间里没有与它同 [major,minor,patch] 的预发布比较器）

结论 pinned —— 有解且唯一：每个可达包的版本都被约束钉死（锁文件可由约束复现）
退出码 0
```

`1.2.0-beta.1` 数值上落在 `^1.0.0` 内，但 npm 的预发布规则要求区间里有与它同 `[major,minor,patch]`
的预发布比较器才放行 —— 所以它被排除。这是 `info`（DS403），不改变结论。

### 7. CI 用法：`check` 只输出结论词

<!-- run: node bin/depsat.mjs check examples/fixtures/pinned.json -->
```console
$ node bin/depsat.mjs check examples/fixtures/pinned.json
pinned
退出码 0
```

`check` 是给脚本消费的：stdout 第一行就是结论词，最后一行永远是 `退出码 N`（与真实退出码同源）。
`--json` 输出完整审计结果（退出码在 JSON 的 `exitCode` 字段里，不追加文本行）：

```sh
depsat check system.json --json | jq -r '.verdict, .exitCode'
```

### 8. 规则表

<!-- run: node bin/depsat.mjs rules -->
```console
$ node bin/depsat.mjs rules
depsat 0.1.0 · 规则表（23 条 / 5 层）

[sat] 可满足性层
  DS101  ok        有解且唯一：每个可达包的版本都被约束钉死
  DS102  finding   有解但不唯一：至少一个包的版本在多个解之间可变
  DS103  finding   无解：不存在满足全部约束的版本指派
  DS104  finding   根约束在 registry 里没有任何可满足的版本
  DS105  finding   依赖边指向 registry 里不存在的包名
  DS106  finding   依赖边存在该包，但没有任何版本落在区间内

[determinacy] 确定性层
  DS201  info      forced：该包在全部解里都是同一版本
  DS202  finding   free：该包在全部解里都出现，但版本可变
  DS203  finding   optional：该包只在部分解里出现（装不装取决于解析器选了什么）
  DS204  info      absent：任何解里都不会安装这个包
  DS205  info      解的数量：精确 N / 达到上限 N 仍未穷举（至少 N 个）

[core] 核心层
  DS301  finding   最小不可满足核心（MUS）：删掉其中任一条后该核心可解
  DS302  info      极小性未证明（预算耗尽：只给出一个不可满足子集 / 一个修正集，不声称极小）
  DS303  finding   最小修正集（MCS）：移除这组约束后全量可解，且少移除任何一条都仍无解
  DS304  info      单条约束自身不可满足（MUS 大小为 1）
  DS305  finding   需要同时移除至少两条约束（MCS 大小 ≥ 2）：不存在只删一条的修法

[semver] 语义版本层
  DS401  unknown   区间语法不在支持子集内（如 workspace: / file: / git URL / 标签名）或输入结构不合法
  DS402  unknown   版本号不是合法 semver
  DS403  info      预发布版本数值上落在区间内，但被 npm 预发布规则排除

[unknown] 不可判定层
  DS501  unknown   搜索节点超过预算：算不出来，不折叠进「无解」
  DS502  unknown   空输入：roots 为空（真空可满足不算可满足）
  DS503  unknown   双实现结论不一致：DFS 求解器与穷举基准给出不同答案
  DS504  unknown   registry 里出现重复的 包名@版本（数据自相矛盾）
退出码 0
```

## 子命令

| 子命令 | 做什么 | 退出码 |
|---|---|---|
| `audit <file\|->` | 完整审计：四值结论 + 包状态 + 示例解 + 事实列表 | 0 / 1 / 3 |
| `check <file\|->` | 只输出结论词（脚本可消费） | 0 / 1 / 3 |
| `explain <file\|-> <pkg>` | 解释一个包：状态、每个版本是否可出现、涉及它的约束 | 同系统结论 |
| `core <file\|->` | 无解归因（MUS / MCS）；有解时说明没有核心 | 0 有解 / 1 无解 / 3 无法判定 |
| `rules` | 规则表（23 条 / 5 层） | 0 |
| `--help` / `--version` | 用法 / 版本 | 0 |

通用标志：`--json`、`--quiet`（`audit` 只印结论词）、`--budget N`（搜索节点上限）、
`--max-solutions N`（解的数量上限，下限 2）。用法错误退出码 2。

## 23 条规则（5 层）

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
| determinacy | DS205 | info | 解的数量：精确 N / 至少 N |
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

每条规则在 `src/` 里都有发射点，`npm run sync` 逐条核对（23 条 / 5 层 / 4 类别）。

## 库 API

```js
import { audit, explainPackage, coreVerdict, renderAudit, renderCore, search, parseRange, testVersion } from 'depsat';

const result = audit(system);          // { verdict, exitCode, packages, solutionCount, facts, core, crosscheck, ... }
console.log(result.verdict);           // 'pinned' | 'underdetermined' | 'unsat' | 'unknown'
console.log(renderAudit(result));      // 人类可读报告（不含退出码行 —— 由调用方追加）
```

公开导出 46 个（`npm run sync` 对账：声明 46 = 运行时 46）。模块分层与数据流见
[`ARCHITECTURE.md`](ARCHITECTURE.md)。

## 测试与门禁

126 条用例，8 个测试文件，`node --test` 跑完约 1.7 秒。除了单元测试，还有五道门禁：

| 门禁 | 命令 | 它证明什么 |
|---|---|---|
| 单元测试 | `npm test` | 126 条用例全绿 |
| 规则与分层对账 | `npm run sync` | 版本号单点；ARCHITECTURE 分层表 ↔ 代码 import 方向（14 模块 / 36 条内部依赖全部向下）；23 条规则每条都有发射点；46 个导出声明 = 运行时 |
| README 对账 | `npm run check:readme` | 每个 `console` 块**真跑一遍逐字节比对** + 最后一行 `退出码 N` 与真实退出码一致；跑前跑后项目树 sha256 一致；用例数三向对齐（文档 = 静态 `test(` = 实跑 `# tests`） |
| 变异测试 | `npm run mutate` | 38 条变异**全部被杀且红在预期用例上**（0 存活 / 0 指错）；另 5 条对账脚本受控实验证明每条对账断言都能被证伪 |
| 确定性压测 | `npm run stress` | 38 条命令 × 3 轮 stdout+stderr+退出码逐字节相同；库级 API 重跑一致；换 cwd / TMPDIR 输出不变 |
| 外部基准对拍 | `npm run crosscheck` | semver 对 npm 自带 `semver@7.7.4`：版本解析 47/47、区间脱糖 93/93、匹配矩阵 2604/2604、比较 378/378、畸形区间 27/27；求解器双实现 29/29；MUS/MCS 证书穷举复核 75/75 |
| 演示 | `npm run demo` | 一条命令跑完 pinned / underdetermined / unsat + core / explain / unknown 五种场景 |

## 依赖清单与运行 / 部署

- **运行时依赖：零**。只用 Node 内置模块（`node:fs`、`node:path`、`node:url`、`node:child_process`）。
- **Node ≥ 20**（开发机实测 22.23.4）。`package.json` 的 `engines` 声明 `>=20.0.0`。
- **安装 / 运行**：`git clone` 后直接 `node bin/depsat.mjs …`；或 `npm link` 后用 `depsat …`。
- **CI 接入**（任意 CI 都能跑，无网络、无安装步骤）：

```yaml
- name: dependency constraints must be pinned
  run: node bin/depsat.mjs check constraints.json
  # 退出码 0 = pinned；1 = underdetermined 或 unsat；3 = unknown（弃权）；2 = 用法错误
```

把 `constraints.json` 当作「约束快照」入库：约束（`roots` + 区间 + `deps`）改了就重新审一次。
`check` 的退出码 1 表示「这组约束不是唯一解 / 无解」，退出码 3 表示「前提不成立，别当成通过」。

## 局限（诚实边界）

- **`pinned` 只对这份输入成立**：registry 是调用方给的有限列表；真实 registry 里多一个版本就可能变成
  `underdetermined`。
- **不做嵌套多版本**：同名包在解里只有一个版本（单版本模型）；npm 的嵌套 `node_modules` 不在范围内。
- **不读真实 registry、不解析 `package-lock.json`**：输入就是约束系统本身。
- **解的数量达到上限时**：`solutionCount.exact = false`，DS205 说「至少 N」；包状态走受控查询
  （每个查询各自受预算约束），查询耗尽预算 → 该包 `unknown` + DS501，整体结论降为 `unknown`。
- **MUS / MCS 是「一个」而不是「全部」**：按约束声明顺序的删除法结果，换顺序可能得到另一个同样合法的
  核心。
- **DS503 是自检不是证明**：两条路径共享 semver 判定；semver 的正确性由 `npm run crosscheck` 的外部
  基准负责。
- **输入结构不合法时弃权（DS401）**：宁可不判，也不猜调用方想表达什么。

## License

MIT
