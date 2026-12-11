# Scan Ribbon · 门控递推扫描

将成段仿射门控输入转换为逐位置隐状态、可拼接区间摘要和续跑状态。

## 输入、计算和边界

- 每步计算 `h[t] = a[t] ⊙ h[t-1] + b[t]`。`compile` 校验向量宽度及 `[0,1]` 留存系数，重置将当前步的有效留存设为零。块摘要按时间顺序复合仿射变换，分块浮点舍入可能与逐步结果略有差异。
- `Timeline` 对半开区间查询仿射摘要，替换一帧只更新树的一条路径。拼接重放保留未改动前缀，从其末态计算新后缀。打包批次的每条序列独立初始化，长度必须完全覆盖帧。游标只接受与绝对偏移相接的块。
- 伴随返回对有效门参数与初态的导数。物理重置帧的原始留存不参与实际计算。反演逐维区分可唯一求解及信息被抹掉的情况。
- 跨节点门控批归一化按全局时刻对齐多个节点序列：帧时刻先在节点本地用门控从自身上一状态计算候选 `x[t] = a[t] ⊙ h[t-1] + b[t]`，重置帧的有效留存为零且仍保留原定重置含义；同一时刻有帧的序列按节点登记顺序共享逐坐标均值与总体方差（除以当刻帧数），归一化输出 `y = (x - μ) / sqrt(σ² + ε)`，其中 `ε` 是调用方给定的正稳定项，`y` 表示各坐标相对均值的带符号偏差，并成为该序列接下来的状态。缺帧或节点当刻未排程时保留原状态；重置帧的候选照常参与当刻统计。协调器为每个时刻维护独立状态机：收齐该时刻全部预期报送（帧或缺帧声明）后才结算，全部缺帧为 `empty`（已确认无输出），至少一帧为 `ready`（输出确定），否则为 `pending`（仍在等报送并给出等待名单）。各时刻互不阻塞，一个时刻迟报不能挡住同批其他已确定输出。输入门帧与逐序列状态始终留在原节点，协调器只接收数值候选向量与缺帧声明；集中入口 `crossBatchScan` 与到达驱动 `runCrossNode` 共用 `batchNormalize` 与同一登记顺序，最终输出逐值一致。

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

### 跨节点门控批归一化

`crossbn` 的示例命令是 `node examples/workflows.js crossbn`（别名 `crossBn`、`cross-bn`、`crossnode`、`batchnorm`、`gatedbn`）。示例用三个不等长节点、全局四时刻演示：中途缺帧声明保留原状态，重置帧参与当刻统计且重置含义不变；随后用独立协调器按交错顺序报送，核对 `pending`（附等待名单）、`ready`（含均值、总体方差、缩放与逐节点输出）、`empty`（全部缺帧声明）三类查询，以及一个时刻迟报不影响同批已结算时刻。示例内断言到达驱动 `runCrossNode`（固定种子洗牌）与集中推理 `crossBatchScan` 的状态、输出和时刻快照完全一致。`epsilon` 非正、宽度不符、未知时刻/节点、重复报送或排程越界均拒绝；等价性与随机对照见 `npm test`（`test/crossnode.test.js`）。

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
- `src/batchnorm.js` 计算逐坐标均值、总体方差与 `sqrt(var + epsilon)` 归一化。
- `src/moment.js` 规范全局时刻网格与节点标识。
- `src/crossframe.js` 规范带全局时刻的跨节点门控帧和缺帧声明，复用重置边界。
- `src/node.js` 节点侧代理：持有输入帧与逐序列状态，产出本地门控候选并吸收归一化输出。
- `src/coordinator.js` 跨节点协调器：接收帧与缺帧声明，按时刻维护 `pending/ready/empty` 状态机并提供查询快照。
- `src/crossscan.js` 集中推理 `crossBatchScan` 与乱序到达驱动 `runCrossNode`。
- `src/crossnode.js` 跨节点门控批归一化的特性出口。
- `src/index.js` 暴露对外入口。
