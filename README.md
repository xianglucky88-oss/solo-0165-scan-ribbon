# Scan Ribbon · 门控递推扫描

将成段仿射门控输入转换为逐位置隐状态、可拼接区间摘要和续跑状态。

每步计算 `h[t] = a[t] ⊙ h[t-1] + b[t]`。`compile` 校验向量宽度及 `[0,1]` 留存系数，重置将当前步的有效留存设为零。块摘要按时间顺序复合仿射变换，分块浮点舍入可能与逐步结果略有差异。

## 运行

需要 Node.js 20 或更新版本。在仓库根目录执行以下命令。

```sh
npm run build
npm run example
node examples/workflows.js blocks
node examples/workflows.js crossbn
npm test
```

`src/index.js` 为公共 ES module 入口，`examples/workflows.js` 包含完整调用示例，`.project-runtime.json` 列出可独立运行的工作流。输入约束及模块职责见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。

跨节点门控批归一化（同刻共享逐坐标均值与总体方差、归一化输出成为各序列下一状态、缺帧保态、重置帧参与统计、到达乱序与 `pending/ready/empty` 查询）的入口为 `crossBatchScan`（集中推理）、`runCrossNode`（到达驱动）与 `CrossNodeBatch`（报送协调器），语义与示例见 [PROJECT_SPEC.md](PROJECT_SPEC.md#跨节点门控批归一化)。
