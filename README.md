# Scan Ribbon · 门控递推扫描

将成段仿射门控输入转换为逐位置隐状态、可拼接区间摘要和续跑状态。

每步计算 `h[t] = a[t] ⊙ h[t-1] + b[t]`。`compile` 校验向量宽度及 `[0,1]` 留存系数，重置将当前步的有效留存设为零。块摘要按时间顺序复合仿射变换，分块浮点舍入可能与逐步结果略有差异。

## 运行

需要 Node.js 20 或更新版本。在仓库根目录执行以下命令。

```sh
npm run build
npm run example
node examples/workflows.js blocks
```

`src/index.js` 为公共 ES module 入口，`examples/workflows.js` 包含完整调用示例，`.project-runtime.json` 列出可独立运行的工作流。输入约束及模块职责见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。

## 分站初态复核

各站只保留本地的门控帧和带容差的线性读出，把由此导出的摘要交给复核：

```js
import { StationReview, buildDigest } from './src/index.js';

const demo = new StationReview([
  { id: 'alpha', frames: [/* 本地帧 */], readout: { /* 本地读出 */ } },
  { id: 'beta', frames: [/* 本地帧 */], readout: { /* 本地读出 */ } },
], 2);

demo.review();               // { version, feasible, coordinates, unboundedBelow, unboundedAbove, witness }
demo.declare(7, ['alpha']);  // 本次修订涉及 alpha
demo.submit(7, 'alpha', buildDigest(correctedRecord, 2));
demo.station('alpha');       // 与 demo.review() 同一版本、同一可行性及坐标范围
```

修订未到齐时查询继续返回上一完整版本，迟到的旧报告标记为 `stale` 且不会回退版本。`coordinates` 中 `lower`/`upper` 为 `null` 时表示该方向没有有限界，`unboundedBelow`/`unboundedAbove` 列出这些坐标。
