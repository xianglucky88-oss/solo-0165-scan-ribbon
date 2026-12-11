import assert from 'node:assert/strict';
import * as s from '../src/index.js';

/**
 * 分站局部开关干预查询 · 可运行示例
 *
 * 运行：node examples/switch-stations.js
 *
 * 场景（宽度 d=1，初态 h0=0，读出为恒等探针 y[t]=h[t]）：
 *   t0 门 G0: h = h + 1        （开关 s 关联）
 *   t1 门 G1: h = 0.5 h        （开关 s 关联，位于登记时段 w=[1,2)）
 *   t2 门 G2: h = h + 1        （开关 s 关联）
 * 开关 s 以 p=0.5 取一次值，三个关联帧共用。
 *
 * 配对差 D(z)=整段读出总量(时段内强制开)-整段读出总量(时段内强制关)：
 *   z=1（自然取值开）: D = 3 - 4 = -1
 *   z=0（自然取值关）: D = 0 - 0 =  0
 * 先验 E[D] = -0.5，Var[D] = 0.25。两种情形共用同一 z（公共随机数配对）。
 */

const spec = {
  width: 1,
  initial: [0],
  frames: [
    { retention: [1], injection: [1] },
    { retention: [0.5], injection: [0] },
    { retention: [1], injection: [1] },
  ],
  readout: { weights: [[1]], offset: 0 },
  switches: [{ id: 's', p: 0.5, frames: [0, 1, 2] }],
  windows: [{ id: 'w', start: 1, end: 2 }],
  positions: [
    { id: 'p0', frame: 0 },
    { id: 'p2', frame: 2 },
  ],
};

function section(title) {
  console.log(`\n=== ${title} ===`);
}
function pretty(value) {
  return JSON.stringify(value, (key, v) => (typeof v === 'number' ? Number(v.toFixed(10)) : v), 2);
}

// 1) 集中核对（同一批记录，不分站）-------------------------------------
section('1. 集中核对：先验配对影响');
const central = s.createCentralBoard(spec);
const prior = central.impact('s', 'w', { detail: true });
console.log(pretty({
  mean: prior.mean,
  variance: prior.variance,
  stddev: prior.stddev,
  distribution: prior.distribution.map(d => ({ assignment: d.index, bits: d.bits, difference: d.difference })),
}));
assert.ok(Math.abs(prior.mean - -0.5) < 1e-12);
assert.ok(Math.abs(prior.variance - 0.25) < 1e-12);

// 2) 分站交接：三种切分方式，结果必须与集中一致 ------------------------
section('2. 分站交接与换站等价性');
const partitions = {
  'single-station': undefined,
  'cut@1': [1],
  'cut@2': [2],
  'cuts@1,2 (three stations)': [1, 2],
  'explicit ranges': [[0, 1], [1, 2], [2, 3]],
};
const partitionResults = {};
for (const [name, cuts] of Object.entries(partitions)) {
  const handovers = s.buildStationHandovers(spec, cuts);
  const board = s.assembleStationBoard(handovers, { initial: spec.initial });
  const result = board.impact('s', 'w');
  partitionResults[name] = { mean: result.mean, variance: result.variance, handoverScalars: handovers.map(h => h.scalarSize) };
  assert.ok(Math.abs(result.mean - prior.mean) < 1e-12, name);
  assert.ok(Math.abs(result.variance - prior.variance) < 1e-12, name);
}
console.log(pretty(partitionResults));

// 3) 原始帧留站：交接物不含帧，且体量不随帧数增长 ---------------------
section('3. 交接量与帧数无关');
function longSpec(T) {
  return {
    ...spec,
    frames: Array.from({ length: T }, (_, t) => ({ retention: [0.9], injection: [0.01 * (t % 3)] })),
    switches: [{ id: 's', p: 0.5, frames: [0, 1] }],
    windows: [{ id: 'w', start: 0, end: 2 }],
    positions: [{ id: 'p0', frame: 0 }, { id: 'p2', frame: 1 }],
  };
}
const handoverSmall = s.buildStationHandovers(longSpec(6), undefined)[0];
const handoverLarge = s.buildStationHandovers(longSpec(240), undefined)[0];
console.log(pretty({
  framesSmall: 6,
  framesLarge: 240,
  scalarSizeSmall: handoverSmall.scalarSize,
  scalarSizeLarge: handoverLarge.scalarSize,
  artifactHasRawFrames: 'frames' in handoverLarge,
  menuRows: Object.values(handoverLarge.tables).reduce((n, rows) => n + rows.length, 0),
}));
assert.equal(handoverSmall.scalarSize, handoverLarge.scalarSize);
assert.equal('frames' in handoverLarge, false);

// 4) 现场陆续回报同一未干预运行的读出区间 -----------------------------
section('4. 实测区间的联合正概率可行性');
const review = s.assembleStationBoard(s.buildStationHandovers(spec, [1, 2]), { initial: spec.initial });

review.addReport({ position: 'p2', interval: [1.4, 1.6] }); // 只可能来自 z=1（p2 真值 1.5）
const firstVerdict = review.feasibility();
console.log('first report p2∈[1.4,1.6]:', pretty({
  feasible: firstVerdict.feasible,
  probability: firstVerdict.probability,
  commonAssignments: firstVerdict.satisfying.map(a => a.index),
}));
assert.equal(firstVerdict.feasible, true);
assert.deepEqual(firstVerdict.satisfying.map(a => a.index), [1]);

const updatedAfterFirst = review.impact('s', 'w');
console.log('有共同依据后的更新影响:', pretty({
  mean: updatedAfterFirst.mean,
  variance: updatedAfterFirst.variance,
  evidenceProbability: updatedAfterFirst.evidence.probability,
  satisfyingCount: updatedAfterFirst.evidence.satisfyingCount,
}));
assert.ok(Math.abs(updatedAfterFirst.mean - -1) < 1e-12);
assert.equal(updatedAfterFirst.variance, 0);

// 第二份回报把共同依据推向 z=0，与第一份矛盾 ---------------------------
review.addReport({ position: 'p0', interval: [-0.1, 0.1] }); // p0 真值：z=0→0，z=1→1
const conflictVerdict = review.feasibility();
console.log('second report p0∈[-0.1,0.1] (与第一份冲突):', pretty({
  feasible: conflictVerdict.feasible,
  probability: conflictVerdict.probability,
}));
assert.equal(conflictVerdict.feasible, false);
const conflictQuery = review.impact('s', 'w');
assert.equal(conflictQuery.feasible, false);
console.log('冲突时查询返回:', pretty({ feasible: conflictQuery.feasible, evidence: conflictQuery.evidence }));
assert.throws(() => review.impact('s', 'w', { strict: true }), /common positive-probability/);

// 清除不可共存的回报后，复核人员可基于单一证据重新查询 -----------------
review.clearReports();
review.addReport({ position: 'p2', interval: [-0.1, 0.1] }); // 只可能来自 z=0（p2 真值 0）
const updatedZ0 = review.impact('s', 'w');
console.log('仅 p2∈[-0.1,0.1]（共同依据 z=0）:', pretty({ mean: updatedZ0.mean, variance: updatedZ0.variance }));
assert.ok(Math.abs(updatedZ0.mean - 0) < 1e-12);
assert.equal(updatedZ0.variance, 0);

// 5) 一次性门面：集中 / 分站同一结论 -----------------------------------
section('5. 一次性查询门面');
const viaCentral = s.reviewIntervention(spec, 's', 'w', [{ position: 'p2', interval: [1.4, 1.6] }]);
const viaStations = s.reviewIntervention(spec, 's', 'w', [{ position: 'p2', interval: [1.4, 1.6] }], { cuts: [1] });
console.log(pretty({ viaCentral: { mean: viaCentral.mean, variance: viaCentral.variance }, viaStations: { mean: viaStations.mean, variance: viaStations.variance } }));
assert.ok(Math.abs(viaCentral.mean - viaStations.mean) < 1e-12);

console.log('\n✅ switch-stations example all checks passed');
console.log(JSON.stringify({
  example: 'switch-stations',
  prior: { mean: prior.mean, variance: prior.variance },
  updatedHigh: { mean: updatedAfterFirst.mean, variance: updatedAfterFirst.variance },
  updatedLow: { mean: updatedZ0.mean, variance: updatedZ0.variance },
  partitions: Object.keys(partitionResults).length,
  handoverSizeIndependentOfFrames: handoverSmall.scalarSize === handoverLarge.scalarSize,
}, null, 2));
