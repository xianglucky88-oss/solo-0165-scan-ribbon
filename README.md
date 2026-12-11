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

## 分站局部开关干预查询

在确定性门控递推之上新增一层**共享随机开关**与**分站交接复核**：每个开关按各自概率独立做一次 Bernoulli 取值，并被其全部关联帧共用；开关关闭的帧跳过本帧更新、状态沿用前态（等价恒等仿射），但仍在原时刻产生读出。交接前登记可选干预时段（半开全局帧区间）与可核对读出位置（单帧线性探针）；各站把原始帧留在站内，只上交按 `2^m` 开关取值 × 已登记「开关×时段」菜单预折好的定宽仿射表。复核方仅凭各站交接物即可：

- 选一个开关和一个已登记时段，查询时段内**强制开/强制关**两种反事实下，整段读出总量配对差 `D(z)=T_on(z)-T_off(z)` 的期望与方差。两种情形共用同一次开关取值 `z`（公共随机数配对），时段外该次取值照常作用于关联帧；
- 陆续登记同一**未干预运行**回报的读出区间，判定这些实测能否以正概率同时出现（枚举全部开关配置求联合质量）；
- 仅当所有回报存在共同实现（`feasible`）时，按后验权重更新配对差的期望与方差；互相矛盾时返回 `feasible:false`（`strict:true` 时抛 `RangeError`）；
- 任意分站切分与集中核对同一批记录结果一致（仿射表按区间顺序复合，浮点差异仅为分块舍入量级）；单站交接标量规模只取决于开关数、时段数、读出位置数与状态宽度，不随帧数增长。

```sh
npm run switch-example   # 手算场景 + 5 种分站切分 + 证据更新 + 体量不变性自检
npm test                # node:test 独立预言机：60 组随机方案 × 多种切分全量对照
```

核心入口（均从 `src/index.js` 导出，另提供 `reviewSwitchIntervention`、`querySwitchIntervention`、`interventionImpact`、`checkEvidence`、`stationHandover` 等别名）：

```js
import {
  createCentralBoard,        // 集中核对：直接逐帧枚举
  buildStationHandovers,     // 按切分生成各站定宽交接物（原始帧留站）
  assembleStationBoard,      // 组合任意分站交接物为复核板
  reviewIntervention,        // 一次性查询（{ cuts } 走分站，否则集中）
  checkReadoutReports,
} from './src/index.js';

const spec = {
  width: 1, initial: [0],
  frames: [
    { retention: [1], injection: [1] },
    { retention: [0.5], injection: [0] },
    { retention: [1], injection: [1] },
  ],
  readout: { weights: [[1]], offset: 0 },      // 整段读出总量 = 所有帧 × 所有通道之和
  switches: [{ id: 's', p: 0.5, frames: [0, 1, 2] }], // 也可用帧上的 switch/id 标签关联
  windows: [{ id: 'w', start: 1, end: 2 }],   // 半开时段 [start,end)
  positions: [                                 // 可核对读出位置（证据探针）
    { id: 'p0', frame: 0 },                    // 引用 readout 第 0 行
    { id: 'p2', frame: 2, weights: [1], offset: 0 }, // 或内联线性权重
  ],
};

const board = createCentralBoard(spec);
board.impact('s', 'w');
// { feasible:true, paired:true, mean:-0.5, variance:0.25, stddev:0.5, ... }

board.addReport({ position: 'p2', interval: [1.4, 1.6] }); // 也接受 { min, max } / [lo,hi]
board.feasibility();   // { feasible:true, probability:0.5, satisfying:[{index:1,...}] }
board.impact('s', 'w'); // 共同依据 z=1 下更新为 { mean:-1, variance:0 }

// 分站路径：cuts 为内部分界点（如 [1,2]）或显式相接区间 [[0,1],[1,2],[2,3]]
const handovers = buildStationHandovers(spec, [1, 2]);
const stationBoard = assembleStationBoard(handovers, { initial: [0] });
stationBoard.impact('s', 'w'); // 与集中核对逐项一致
```

底层模块：`src/switches.js`（开关注册表与引用解析）、`src/windows.js`（时段校验）、`src/positions.js`（读出层与位置规范化）、`src/assignments.js`（`2^m` 配置、独立概率权重）、`src/patterns.js`（自然/强制菜单与关帧恒等规则）、`src/pattern-scan.js`（站切片仿射折叠与集中逐帧模拟）、`src/handover.js`（单站定宽交接物）、`src/stations.js`（切分与批量交接）、`src/evidence.js`（区间回报与联合可行性）、`src/moments.js`（配对/条件加权矩）、`src/board.js`（`ReviewBoard` 与两种引擎）、`src/intervention.js`（一次性门面）。
