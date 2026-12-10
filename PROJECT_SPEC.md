# Scan Ribbon · 门控递推扫描

将成段仿射门控输入转换为逐位置隐状态、可拼接区间摘要和续跑状态。

## 输入、计算和边界

- 每步计算 `h[t] = a[t] ⊙ h[t-1] + b[t]`。`compile` 校验向量宽度及 `[0,1]` 留存系数，重置将当前步的有效留存设为零。块摘要按时间顺序复合仿射变换，分块浮点舍入可能与逐步结果略有差异。
- `Timeline` 对半开区间查询仿射摘要，替换一帧只更新树的一条路径。拼接重放保留未改动前缀，从其末态计算新后缀。打包批次的每条序列独立初始化，长度必须完全覆盖帧。游标只接受与绝对偏移相接的块。
- 伴随返回对有效门参数与初态的导数。物理重置帧的原始留存不参与实际计算。反演逐维区分可唯一求解及信息被抹掉的情况。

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

### 分片训练梯度

`ShardTrainer` 的示例命令是 `node examples/workflows.js sharded`（别名 `shard`）。训练方事先给出清单 `createShardManifest`：每条序列的长度与初态、片段的半开绝对位置 `[start,end)`（同序列片段必须首尾相接并完整覆盖）、片段是否带损失项，以及每个片段使用的共享门参数（按 `retention`/`injection` 角色和绝对帧位置登记）。

每个节点只收到一次本地片段载荷（逐帧原始门、损失权重和用于本地重放的入口隐状态），由 `computeShardFragment` 在节点内完成前向轨迹与反向伴随，交出可序列化的仿射包 `report`：对片段右边界待定伴随 `z`，每个共享参数在该片段的梯度贡献为 `base + slope ⊙ z`，左边界输出为 `chain.map ⊙ z + chain.bias`。包内不含逐帧输入、损失权重或隐状态轨迹；交接后原始数据即可丢弃。

协调方 `ShardCoordinator`/`ShardTrainer` 按清单拓扑组装：序列尾端以零伴随锚定，右向左穿过连续已交付片段；若某片段的链映射逐维为零（含重置截断或留存为零），其左边界消息是与右边界无关的常数 `chain.bias`，可作为额外锚点继续解析左侧已交付前缀。片段可乱序交付且每个片段只接受一次（重复交付拒绝）。`query()` 返回：已能凭清单和已交付包确定的精确部分和 `parameters[id].gradient`（以及 `partial`、按序列的 `initial` 叶值与 `sequences[id].initialReady`），并用 `status`/`complete`/`pending` 标出仍待定的参数、序列和片段；某参数的全部使用片段一旦都完成边界解析，其 `gradients.parameters[id]` 即为确定终值（重置帧的留存参数在包中记零且不产生梯度）。全部片段交齐后 `finalize()`/`shardedGradient` 返回各序列初态与全部共享门参数的整批梯度，与 `centralShardGradient` 的集中计算在浮点舍入内一致；同一参数在不同帧、不同序列中的使用全部累加。片段缺失时 `finalize()` 拒绝并列出缺失片段。帧损失统一为 `Σ w[t]·h[t]`。`test/sharded.test.js` 以 `node --test` 覆盖早期待定、重置截断、跨序列共享、乱序等价与清单校验。

### 分块误差对照

`drift` 的示例命令是 `node examples/workflows.js drift`。报告相对标量顺序的最大绝对差异。溢出时报错。

### 修订后缀与逆像

`spliceReplay` 的示例命令是 `node examples/workflows.js replayEdit`。后缀重放且报告不可恢复维度。输入轨迹不完整拒绝。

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
- `src/shard-manifest.js` 校验分片清单：序列、半开位置、覆盖衔接与共享参数用途。
- `src/shard-fragment.js` 节点内重放并生成仿射伴随片段包（重置留存不计梯度）。
- `src/shard-coordinator.js` 乱序交付组装、待定查询与交齐终值。
- `src/shard-central.js` 集中式共享参数梯度参照。
- `src/shard-trainer.js` 训练方分片入口与一次性整批梯度。
- `src/index.js` 暴露对外入口。
