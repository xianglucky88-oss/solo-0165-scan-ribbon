# Scan Ribbon · 门控递推扫描

将成段仿射门控输入转换为逐位置隐状态、可拼接区间摘要和续跑状态。

## 输入、计算和边界

- 每步计算 `h[t] = a[t] ⊙ h[t-1] + b[t]`。`compile` 校验向量宽度及 `[0,1]` 留存系数，重置将当前步的有效留存设为零。块摘要按时间顺序复合仿射变换，分块浮点舍入可能与逐步结果略有差异。
- `Timeline` 对半开区间查询仿射摘要，替换一帧只更新树的一条路径。拼接重放保留未改动前缀，从其末态计算新后缀。打包批次的每条序列独立初始化，长度必须完全覆盖帧。游标只接受与绝对偏移相接的块。
- 伴随返回对有效门参数与初态的导数。物理重置帧的原始留存不参与实际计算。反演逐维区分可唯一求解及信息被抹掉的情况。

## 分站局部开关干预

- 开关注册表 `switches: [{ id, p, frames }]`（`p∈[0,1]` 为开启概率，也可用帧上的 `switch`/`switchId` 标签关联）。不同开关独立 Bernoulli 取值，同一开关在全部关联帧共用一次取值；`m` 个开关对应 `2^m` 个联合配置，配置 `az` 的第 `k` 位即开关 `k` 的共用取值，先验质量为各开关概率因子之积。
- 关联帧在其开关取关（0）时跳过本帧仿射更新、状态沿用前态（有效门为恒等元），但读出仍在原时刻逐帧产生；取开（1）时执行编译后的帧门（重置帧仍以零留存生效）。无开关关联的帧始终执行原门。
- 交接前登记 `windows: [{ id, start, end }]` 半开干预时段与 `positions: [{ id, frame, channel? | weights, offset? }]` 可核对读出位置；整段读出总量默认为全部帧×全部读出通道之和，可用 `totalChannels` 选通道。
- 复核查询 `ReviewBoard.impact(switchRef, windowRef)` 对每个联合配置 `z` 计算配对差 `D(z)=T_强制开(z)-T_强制关(z)`：两臂使用同一 `z`，仅在该时段内把所选开关的关联帧覆盖为强制值，时段外仍用 `z`。返回 `{ mean, variance, stddev }`（`detail:true` 附逐配置分布）；方差为配对耦合下的总体方差，不是两臂独立方差之和。
- 现场回报 `{ position, interval:[lo,hi] }`（亦接受 `{min,max}` 等）是同一未干预运行上的合取约束。`feasibility(reports)` 枚举配置返回 `{ feasible, probability, mask, satisfying }`；`impact(...,{ reports })` 或板上 `addReport` 台账在可行时按证据后验权重更新矩，不可共存时返回 `feasible:false`，`strict:true` 抛 `RangeError`。
- 分站交接 `buildStationHandover` 只含按菜单（自然模式 + 每个开关×时段的强制开/关）×配置预折的定宽仿射行（站摘要、总量仿射、站内位置探针仿射）；原始帧仅在站内编译。`assembleStationBoard` 校验各站注册表/菜单一致且区间相接覆盖全记录，按序复合入口态。标量规模为 `O(2^m·m·w·(d+r·d))`，与站内帧数无关；任意切分经同一动力核心，结果与 `createCentralBoard` 集中核对一致（浮点仅分块舍入差异）。

## 可运行工作流

### 分块扫描

`blockedScan` 的示例命令是 `node examples/workflows.js blocks`。输出逐帧隐状态。零块长拒绝。

### 区间摘要

`Timeline.summary` 的示例命令是 `node examples/workflows.js interval`。将半开区间映射为独立变换。越界拒绝。

### 单点修订

`Timeline.revise` 的示例命令是 `node examples/workflows.js revise`。修订后查询使用新摘要。无效索引拒绝。

### 不等长批次

`scanBatch` 的示例命令是 `node examples/workflows.js ragged`。空行保留且相邻行不共享隐状态。长度总和与流入不符时拒绝。

### 游标续接

`advance` 的示例命令是 `node examples/workflows.js cursor`。连续分块输出可拼回完整结果。偏移空洞拒绝。

### 初态影响系数

`influence` 的示例命令是 `node examples/workflows.js influence`。返回每个维度的留存系数。反向区间无效。

### 线性读出

`readout` 的示例命令是 `node examples/workflows.js readout`。从隐状态输出多列分数。观测向量维度不符拒绝。

### 递推伴随

`differentiate` 的示例命令是 `node examples/workflows.js adjoints`。梯度跨时间传播并由重置截断。目标数不符拒绝。

### 分块误差对照

`drift` 的示例命令是 `node examples/workflows.js drift`。报告相对标量顺序的最大绝对差异。溢出时报错。

### 修订后缀与逆像

`spliceReplay` 的示例命令是 `node examples/workflows.js replayEdit`。后缀重放且报告不可恢复维度。输入轨迹不完整拒绝。

### 分站开关干预查询

`examples/switch-stations.js` 的命令是 `node examples/switch-stations.js`（或 `npm run switch-example`）。手算场景核对配对差先验 `mean=-0.5`、`variance=0.25`，证据 `p2∈[1.4,1.6]`（共同配置 z=1）更新为 `mean=-1、variance=0`，叠加矛盾回报后 `feasible:false`；五种分站切分与集中核对一致，交接标量规模不随帧数增长。独立预言机随机对照见 `npm test`（`test/switch-intervention.test.js`，60 组随机方案 × 三种切分 × 全部开关/时段）。

## 源码职责

- `src/vector.js` 验证定宽数值向量。
- `src/gate.js` 验证逐维留存门。
- `src/boundary.js` 消除重置边界前的影响。
- `src/frame.js` 规范单帧输入。
- `src/identity.js` 构造仿射恒等元。
- `src/apply.js` 应用单步仿射变换。
- `src/compose.js` 有序复合前后变换。
- `src/summarize.js` 汇总连续门序列。
- `src/partition.js` 切分有界帧块。
- `src/carries.js` 传递块间初态。
- `src/replay.js` 逐步展开递推状态。
- `src/compile.js` 编译原始门序列。
- `src/blocked.js` 以块摘要和局部重放执行。
- `src/interval.js` 校验半开区间。
- `src/tree.js` 构建有序摘要树。
- `src/query.js` 读取指定区间摘要。
- `src/replace.js` 重算单帧修订影响路径。
- `src/timeline.js` 管理可编辑的摘要树。
- `src/ragged.js` 计算不等长序列偏移。
- `src/batch.js` 执行隔离的打包批次。
- `src/cursor.js` 建立续跑偏移和状态。
- `src/advance.js` 延续邻接帧块。
- `src/influence.js` 读出初态留存影响。
- `src/readout.js` 从隐状态做线性读出。
- `src/gradient.js` 沿序列反向积累伴随。
- `src/sensitivity.js` 导出注入与留存灵敏度。
- `src/drift.js` 比较分块与标量误差。
- `src/inverse.js` 反解上游单步状态。
- `src/splice.js` 复用前缀并重放修订后缀。
- `src/switches.js` 规范化开关概率、关联帧与帧侧标签，解析开关引用。
- `src/windows.js` 校验半开干预时段并解析时段引用。
- `src/positions.js` 规范化线性读出层与可核对读出位置、总量通道。
- `src/assignments.js` 枚举 `2^m` 开关配置并计算独立概率权重。
- `src/patterns.js` 定义自然/强制菜单与关帧沿用前态的有效门规则。
- `src/pattern-scan.js` 折叠站切片定宽仿射行，并提供集中逐帧模拟预言机。
- `src/plan.js` 汇总规范化整批记录与登记注册表。
- `src/handover.js` 生成不含原始帧、体量不随帧数增长的单站交接物。
- `src/stations.js` 切分分站区间并批量生成交接物。
- `src/evidence.js` 规范化读出区间回报并判定联合正概率可行性。
- `src/moments.js` 计算配对差的加权矩与证据后验条件矩。
- `src/board.js` 实现 `ReviewBoard`、集中引擎与交接物组装引擎。
- `src/intervention.js` 提供一次性干预查询与证据核查门面。
- `src/index.js` 暴露对外入口。
