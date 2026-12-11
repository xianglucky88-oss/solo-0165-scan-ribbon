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
  switchStations() {
    const switchSpec = {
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
      positions: [{ id: 'p0', frame: 0 }, { id: 'p2', frame: 2 }],
    };
    const central = s.createCentralBoard(switchSpec);
    const prior = central.impact('s', 'w');
    const handovers = s.buildStationHandovers(switchSpec, [1, 2]);
    const board = s.assembleStationBoard(handovers, { initial: [0] });
    const distributed = board.impact('s', 'w');
    const updated = board.impact('s', 'w', { reports: [{ position: 'p2', interval: [1.4, 1.6] }] });
    const conflict = board.impact('s', 'w', {
      reports: [
        { position: 'p2', interval: [1.4, 1.6] },
        { position: 'p0', interval: [-0.1, 0.1] },
      ],
    });
    assert.ok(Math.abs(prior.mean - -0.5) < 1e-12);
    assert.ok(Math.abs(prior.variance - 0.25) < 1e-12);
    assert.ok(Math.abs(distributed.mean - prior.mean) < 1e-12);
    assert.ok(Math.abs(distributed.variance - prior.variance) < 1e-12);
    assert.equal(updated.mean, -1);
    assert.equal(updated.variance, 0);
    assert.equal(conflict.feasible, false);
    return {
      prior: { mean: prior.mean, variance: prior.variance },
      distributed: { mean: distributed.mean, variance: distributed.variance },
      updatedEvidence: { mean: updated.mean, variance: updated.variance },
      conflictingReports: { feasible: conflict.feasible },
      handoverScalars: handovers.map(handover => handover.scalarSize),
    };
  },
  switch() {
    return runs.switchStations();
  },
  switchIntervention() {
    return runs.switchStations();
  },
};
const work = process.argv[2];
if (work && !Object.hasOwn(runs, work)) throw new RangeError('unknown workflow');
console.log(JSON.stringify(work ? runs[work]() : Object.fromEntries(Object.entries(runs).map(([key, run]) => [key, run()]))));
