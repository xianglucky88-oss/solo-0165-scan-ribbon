# Scan Ribbon · 门控递推扫描

将成段仿射门控输入转换为逐位置隐状态、可拼接区间摘要和续跑状态。

## 输入、计算和边界

- 每步计算 `h[t] = a[t] ⊙ h[t-1] + b[t]`。`compile` 校验向量宽度及 `[0,1]` 留存系数，重置将当前步的有效留存设为零。块摘要按时间顺序复合仿射变换，分块浮点舍入可能与逐步结果略有差异。
- `Timeline` 对半开区间查询仿射摘要，替换一帧只更新树的一条路径。拼接重放保留未改动前缀，从其末态计算新后缀。打包批次的每条序列独立初始化，长度必须完全覆盖帧。游标只接受与绝对偏移相接的块。
- 伴随返回对有效门参数与初态的导数。物理重置帧的原始留存不参与实际计算。反演逐维区分可唯一求解及信息被抹掉的情况。
- `OrderReview` 在已确认的跨片段先后关系下枚举相容排法：段内帧序固定，越界判定覆盖每一帧后的状态（初态不在其列），越界后仍按原门控推进，窗尾给出各坐标在相容排法下实际可达的上下界。`handover` 把每段压成 4×宽度 的固定数值项（仿射摘要加逐坐标越界阈值），交接后即可释放原始帧；`centralReview` 对同一批记录逐帧重放，二者结论一致（分块浮点舍入差异除外）。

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

### 跨站顺序复核

`OrderReview` 的示例命令是 `node examples/workflows.js review`。按当前已确认的关系判定每条序列必然、仅在部分排法下还是从不越界，窗尾另给各坐标可达上下界；分站摘要结论与集中复核一致。矛盾补报拒绝。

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
- `src/bounds.js` 校验各坐标允许区间。
- `src/digest.js` 提取段内帧的固定大小摘要。
- `src/handover.js` 分站编译并交出段摘要。
- `src/precedence.js` 登记并校验先后关系。
- `src/orders.js` 枚举相容的片段排法。
- `src/verdict.js` 汇总越界分类与窗尾界。
- `src/review.js` 维护可补报的跨站顺序复核。
- `src/central.js` 按帧重放的集中复核。
- `src/index.js` 暴露对外入口。
