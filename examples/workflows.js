import assert from 'node:assert/strict';
import * as s from '../src/index.js';
const base = { retention: [0.5, 1], injection: [1, 2] };
const reset = { retention: [1, 1], injection: [3, 0], reset: true };
const raw = [base, base, reset, base, base];
const h = [2, 0];
const gates = s.compile(raw, 2);
const expected = [[2, 2], [2, 4], [3, 0], [2.5, 2], [2.25, 4]];
const runs = {
  blocks() {
    const result = s.blockedScan(gates, h, 2);
    assert.deepEqual(result, expected);
    assert.throws(() => s.blockedScan(gates, h, 0), RangeError);
    return result;
  },
  interval() {
    const timeline = new s.Timeline(raw, 2);
    const result = s.applyGate(timeline.summary(1, 4), expected[0]);
    assert.deepEqual(result, expected[3]);
    assert.throws(() => timeline.summary(1, 6), RangeError);
    return result;
  },
  revise() {
    const timeline = new s.Timeline(raw, 2);
    timeline.revise(2, base);
    const result = s.applyGate(timeline.summary(0, 5), h);
    assert.deepEqual(result, [2, 10]);
    assert.throws(() => timeline.revise(5, base), RangeError);
    return result;
  },
  ragged() {
    const result = s.scanBatch(gates, [2, 0, 3], [h, [0, 0], h], 2);
    assert.deepEqual(result, [expected.slice(0, 2), [], expected.slice(2)]);
    assert.throws(() => s.scanBatch(gates, [1], [h], 2), RangeError);
    return result;
  },
  cursor() {
    const first = s.advance(s.cursor(0, h), 0, gates.slice(0, 2), 2);
    const second = s.advance(first.checkpoint, 2, gates.slice(2), 2);
    assert.deepEqual(first.states.concat(second.states), expected);
    assert.throws(() => s.advance(first.checkpoint, 1, gates, 1), RangeError);
    return second.checkpoint;
  },
  influence() {
    const timeline = new s.Timeline(raw, 2);
    assert.throws(() => s.influence(timeline, 4, 2, 5), RangeError);
    const result = [s.influence(timeline, 0, 2, 5), s.influence(timeline, 0, 4, 5)];
    assert.deepEqual(result, [[0.25, 1], [0, 0]]);
    return result;
  },
  readout() {
    const result = s.readout(s.blockedScan(gates, h, 3), [[1, -1], [0, 2]]);
    assert.deepEqual(result, [[0, 4], [-2, 8], [3, 0], [0.5, 4], [-1.75, 8]]);
    assert.throws(() => s.readout(expected, [[1]]), RangeError);
    return result;
  },
  adjoints() {
    const result = s.differentiate(gates, h, gates.map(() => [1, 1]));
    assert.deepEqual(result.initial, [0.75, 2]);
    assert.deepEqual(result.injections[2], [1.75, 3]);
    assert.throws(() => s.differentiate(gates, h, []), RangeError);
    return result;
  },
  drift() {
    const large = s.compile([{ retention: [1], injection: [Number.MAX_VALUE] }], 1);
    assert.throws(() => s.drift(large, [Number.MAX_VALUE], 1), RangeError);
    const values = [1, 2, 4, 8].map(size => s.drift(gates, h, size));
    assert(values.every(v => v.maxAbsolute === 0 && v.compared === 10));
    return values;
  },
  replayEdit() {
    assert.throws(() => s.spliceReplay(gates, [], h, 2, []), RangeError);
    const result = s.spliceReplay(gates, expected, h, 2, s.compile([base], 2));
    assert.deepEqual(result.at(-1), [2, 10]);
    const inverse = s.predecessor(new s.Timeline(raw, 2).summary(1, 4), expected[3]);
    assert(inverse.every(entry => entry.value === null && entry.consistent));
    return { result, inverse };
  },
  crossbn() {
    const round6 = value => Math.round(value * 1e6) / 1e6;
    const vec = row => (row ? row.map(round6) : null);
    const outputs = map => Object.fromEntries(Object.entries(map).map(([id, row]) => [id, row.map(round6)]));
    const slim = moment => ({
      time: moment.time,
      status: moment.status,
      expected: moment.expected,
      waiting: moment.waiting,
      frames: moment.frames,
      missing: moment.missing,
      count: moment.count,
      mean: vec(moment.mean),
      variance: vec(moment.variance),
      scale: vec(moment.scale),
      outputs: outputs(moment.outputs),
    });

    // Three nodes over four global moments. Alpha has a mid-sequence gap
    // (moment 1 missing declaration) and a reset frame at moment 2; gamma
    // has a reset at moment 1 and a gap at moment 2; beta ends after
    // moment 2 (unequal length). Epsilon = 1.
    const scenario = {
      width: 2,
      epsilon: 1,
      times: 4,
      nodes: [
        {
          id: 'alpha', initial: [1, 2],
          frames: [
            { at: 0, retention: [1, 1], injection: [0, 0] },
            { at: 2, reset: true, retention: [0.5, 0.5], injection: [7, 8] },
            { at: 3, retention: [1, 1], injection: [1, 1] },
          ],
          missing: [1],
        },
        {
          id: 'beta', initial: [3, 0],
          frames: [
            { at: 0, retention: [1, 1], injection: [0, 0] },
            { at: 1, retention: [1, 1], injection: [2, 2] },
            { at: 2, retention: [0.5, 1], injection: [0, 0] },
          ],
        },
        {
          id: 'gamma', initial: [0, 0],
          frames: [
            { at: 0, retention: [1, 1], injection: [1, 1] },
            { at: 1, reset: true, retention: [1, 1], injection: [5, -2] },
            { at: 3, retention: [1, 1], injection: [0, 0] },
          ],
          missing: [2],
        },
      ],
    };

    const central = s.crossBatchScan(scenario);
    const driven = s.runCrossNode(scenario, { shuffle: true, seed: 20261210 });
    assert.deepEqual(driven.states, central.states);
    assert.deepEqual(driven.outputs, central.outputs);
    assert.deepEqual(driven.moments, central.moments);
    assert(driven.arrivals.some((event, i, all) => i > 0 && all[i - 1].time === event.time && all[i - 1].node !== event.node));

    // Reset keeps its original meaning: with reset=true the raw retention
    // is irrelevant and the candidate is exactly the injection, even when
    // the prior state is far away. The reset candidate still enters stats.
    const resetAgent = new s.CrossNodeAgent({
      id: 'reset-only', initial: [123, -456],
      frames: [{ at: 0, reset: true, retention: [0.2, 0.9], injection: [7, 8] }],
    }, 2);
    assert.deepEqual(resetAgent.report(0).value, [7, 8]);
    const resetStats = s.crossBatchScan({
      width: 2, epsilon: 1, times: 1,
      nodes: [
        { id: 'r', initial: [999, 999], frames: [{ at: 0, reset: true, retention: [0, 0], injection: [5, -2] }] },
        { id: 'o', initial: [0, 0], frames: [{ at: 0, retention: [1, 1], injection: [5, -2] }] },
      ],
    });
    assert.deepEqual(resetStats.moments[0].mean, [5, -2]);
    assert.deepEqual(resetStats.moments[0].outputs.r, [0, 0]);

    // Missing frames preserve the carried state exactly.
    const gap = s.crossBatchScan({
      width: 1, epsilon: 1, times: 2,
      nodes: [
        { id: 'g', initial: [2], frames: [{ at: 0, retention: [1], injection: [0] }], missing: [1] },
        { id: 'o', initial: [0], frames: [
          { at: 0, retention: [1], injection: [1] },
          { at: 1, retention: [1], injection: [1] },
        ] },
      ],
    });
    assert.deepEqual(gap.states.g[1], gap.states.g[0]);
    assert.equal(gap.outputs.g[1], null);

    // Out-of-order arrival protocol on a fresh coordinator. Epsilon=4 makes
    // the arithmetic progression cohorts normalize to +/-1 and +/-1/3.
    const proto = new s.CrossNodeBatch(2, 4, { times: [0, 1, 2, 3], nodes: ['A', 'B', 'C', 'D'] });
    const protocol = {};

    proto.submitFrame('A', 0, [0, 10]);
    protocol.t0AfterFirst = slim(proto.query(0));
    assert.equal(proto.status(0), 'pending');
    assert.deepEqual(proto.query(0).waiting, ['B', 'C', 'D']);

    proto.submitFrame('B', 0, [2, 12]);
    proto.submitFrame('C', 0, [4, 14]);
    proto.submitFrame('D', 0, [6, 16]);
    protocol.t0Ready = slim(proto.query(0));
    assert.equal(proto.status(0), 'ready');
    const t0 = proto.outputs(0);
    assert.ok(Math.abs(t0.A[0] + 1) < 1e-12 && Math.abs(t0.B[0] + 1 / 3) < 1e-12);
    assert.ok(Math.abs(t0.C[0] - 1 / 3) < 1e-12 && Math.abs(t0.D[0] - 1) < 1e-12);
    assert.deepEqual(t0.A, [-1, -1]);

    // Moment 1 is only partially reported and stays pending.
    proto.submitFrame('A', 1, [0, 0]);
    proto.submitFrame('B', 1, [2, 2]);
    protocol.t1Partial = slim(proto.query(1));
    assert.equal(proto.status(1), 'pending');
    assert.deepEqual(proto.query(1).waiting, ['C', 'D']);

    // Moment 2 is reported completely now; it resolves even though moment 1
    // still waits on its late reporters.
    proto.submitFrame('D', 2, [6, 6]);
    proto.submitFrame('A', 2, [0, 0]);
    proto.submitFrame('C', 2, [4, 4]);
    proto.submitFrame('B', 2, [2, 2]);
    protocol.t2ReadyWhileT1Pending = { t1: slim(proto.query(1)), t2: slim(proto.query(2)) };
    assert.equal(proto.status(1), 'pending');
    assert.equal(proto.status(2), 'ready');
    const t2BeforeLate = proto.query(2);

    // Moment 3 receives only missing-frame declarations -> confirmed empty.
    proto.submitMissing('A', 3);
    proto.submitMissing('B', 3);
    proto.submitMissing('C', 3);
    protocol.t3PartialEmpty = slim(proto.query(3));
    assert.equal(proto.status(3), 'pending');
    proto.submitMissing('D', 3);
    protocol.t3ConfirmedEmpty = slim(proto.query(3));
    assert.equal(proto.status(3), 'empty');
    assert.deepEqual(proto.query(3).missing, ['A', 'B', 'C', 'D']);

    // The late reports for moment 1 finally arrive; its output is now fixed.
    proto.submitFrame('C', 1, [4, 4]);
    proto.submitFrame('D', 1, [6, 6]);
    protocol.t1LateReady = slim(proto.query(1));
    assert.equal(proto.status(1), 'ready');
    const t1 = proto.outputs(1);
    assert.ok(Math.abs(t1.C[0] - 1 / 3) < 1e-12 && Math.abs(t1.D[0] - 1) < 1e-12);

    // Already-determined outputs of the other moments are untouched.
    assert.deepEqual(proto.query(2).outputs, t2BeforeLate.outputs);
    assert.deepEqual(proto.query(0).outputs, t0);
    assert.equal(proto.isComplete(), true);

    return {
      equivalence: { centralizedEqualsArrivalDriven: true, arrivals: driven.arrivals.length },
      scenario: {
        times: central.times,
        nodeIds: central.nodeIds,
        moments: central.moments.map(slim),
        states: Object.fromEntries(Object.entries(central.states).map(([id, rows]) => [id, rows.map(vec)])),
      },
      resetAndGapChecks: { resetCandidate: [7, 8], resetStatsMean: [5, -2], gapStatePreserved: true },
      protocol,
    };
  },
};
const aliases = {
  crossbn: 'crossbn',
  crossBn: 'crossbn',
  'cross-bn': 'crossbn',
  crossnode: 'crossbn',
  crossNode: 'crossbn',
  'cross-node': 'crossbn',
  crossnorm: 'crossbn',
  crossNorm: 'crossbn',
  batchnorm: 'crossbn',
  batchNorm: 'crossbn',
  gatedbn: 'crossbn',
  gatedBatchNorm: 'crossbn',
};
const work = process.argv[2] ? (aliases[process.argv[2]] ?? process.argv[2]) : undefined;
if (work && !Object.hasOwn(runs, work)) throw new RangeError('unknown workflow');
console.log(JSON.stringify(work ? runs[work]() : Object.fromEntries(Object.entries(runs).map(([key, run]) => [key, run()]))));
