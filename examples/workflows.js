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
  sharded() {
    const width = 2;
    const baseGate = { retention: [0.5, 1], injection: [1, 2] };
    const resetGate = { retention: [1, 1], injection: [3, 0], reset: true };
    const sequenceFrames = [baseGate, baseGate, resetGate, baseGate, baseGate];
    const sequenceInitial = [2, 0];
    const secondFrames = [baseGate, baseGate];
    const secondInitial = [1, 1];
    const trajectory = s.replay(s.compile(sequenceFrames, width), sequenceInitial);
    const secondTrajectory = s.replay(s.compile(secondFrames, width), secondInitial);
    const label = (frame, sequence) => ({
      ...frame,
      retentionParameter: sequence === 0 ? (frame.reset ? 'R_RESET_RAW' : 'R_A') : 'R_A',
      injectionParameter: sequence === 0 ? (frame.reset ? 'B_RESET' : 'B_A') : 'B_A',
      weight: [1, 1],
    });
    const manifest = {
      width,
      sequences: [
        { id: 's0', length: 5, initial: sequenceInitial },
        { id: 's1', length: 2, initial: secondInitial },
      ],
      parameters: [
        { id: 'R_A', role: 'retention' },
        { id: 'B_A', role: 'injection' },
        { id: 'R_RESET_RAW', role: 'retention' },
        { id: 'B_RESET', role: 'injection' },
      ],
      fragments: [
        { id: 'f0a', sequence: 's0', start: 0, end: 2, loss: true, uses: [
          { parameter: 'R_A', role: 'retention', frames: [0, 1] },
          { parameter: 'B_A', role: 'injection', frames: [0, 1] }] },
        { id: 'f0b', sequence: 's0', start: 2, end: 3, loss: true, uses: [
          { parameter: 'R_RESET_RAW', role: 'retention', frames: [2] },
          { parameter: 'B_RESET', role: 'injection', frames: [2] }] },
        { id: 'f0c', sequence: 's0', start: 3, end: 5, loss: true, uses: [
          { parameter: 'R_A', role: 'retention', frames: [3, 4] },
          { parameter: 'B_A', role: 'injection', frames: [3, 4] }] },
        { id: 'f1a', sequence: 's1', start: 0, end: 1, loss: true, uses: [
          { parameter: 'R_A', role: 'retention', frames: [0] },
          { parameter: 'B_A', role: 'injection', frames: [0] }] },
        { id: 'f1b', sequence: 's1', start: 1, end: 2, loss: true, uses: [
          { parameter: 'R_A', role: 'retention', frames: [1] },
          { parameter: 'B_A', role: 'injection', frames: [1] }] },
      ],
    };
    const payloads = {
      f0a: { frames: [label(sequenceFrames[0], 0), label(sequenceFrames[1], 0)] },
      f0b: { frames: [label(sequenceFrames[2], 0)], entry: trajectory[1] },
      f0c: { frames: [label(sequenceFrames[3], 0), label(sequenceFrames[4], 0)], entry: trajectory[2] },
      f1a: { frames: [label(secondFrames[0], 1)] },
      f1b: { frames: [label(secondFrames[1], 1)], entry: secondTrajectory[0] },
    };
    const trainer = new s.ShardTrainer(manifest);
    const stages = [];
    const deliveryOrder = ['f0c', 'f1b', 'f0b', 'f1a', 'f0a'];
    for (const fragmentId of deliveryOrder) {
      trainer.deliverFragment(fragmentId, payloads[fragmentId]);
      const query = trainer.query();
      stages.push({
        delivered: fragmentId,
        complete: query.complete,
        initialGradients: query.initial,
        partialParameters: query.partial.parameters,
        readyParameters: Object.fromEntries(
          Object.entries(query.parameters).filter(([, view]) => view.complete).map(([id, view]) => [id, view.gradient]),
        ),
        pendingParameters: query.pending.parameters,
      });
    }
    // Early-query checkpoints: suffix fragments determine exact summands; the reset
    // fragment makes B_RESET exact before the two head fragments arrive.
    assert.deepEqual(stages[0].partialParameters.R_A, [7, 2]);
    assert.deepEqual(stages[0].partialParameters.B_A, [2.5, 3]);
    assert.deepEqual(stages[2].readyParameters.B_RESET, [1.75, 3]);
    assert.deepEqual(stages[2].readyParameters.R_RESET_RAW, [0, 0]);
    assert.deepEqual(stages[3].initialGradients.s1, [0.75, 2]);
    assert.equal(stages[3].initialGradients.s0, null);

    const final = trainer.finalize();
    const central = s.centralShardGradient({
      width,
      sequences: [
        { id: 's0', initial: sequenceInitial, frames: sequenceFrames.map((frame, t) => label(frame, 0)) },
        { id: 's1', initial: secondInitial, frames: secondFrames.map(frame => label(frame, 1)) },
      ],
    });
    let maxAbsolute = 0;
    for (const id of Object.keys(central.initial)) {
      final.initial[id].forEach((value, j) => { maxAbsolute = Math.max(maxAbsolute, Math.abs(value - central.initial[id][j])); });
    }
    for (const id of Object.keys(central.parameters)) {
      final.parameters[id].forEach((value, j) => {
        maxAbsolute = Math.max(maxAbsolute, Math.abs(value - central.parameters[id][j]));
      });
    }
    assert.ok(maxAbsolute < 1e-12, `shard/central drift ${maxAbsolute}`);
    assert.deepEqual(final.initial.s0, [0.75, 2]);
    assert.deepEqual(final.initial.s1, [0.75, 2]);
    assert.deepEqual(final.parameters.R_A, [15, 9]);
    assert.deepEqual(final.parameters.B_A, [7.5, 9]);
    assert.deepEqual(final.parameters.B_RESET, [1.75, 3]);
    assert.deepEqual(final.parameters.R_RESET_RAW, [0, 0]);
    assert.throws(() => new s.ShardTrainer(manifest).finalize(), RangeError);
    return { stages, final, centralMaxAbsolute: maxAbsolute, loss: final.loss };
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
};
const work = process.argv[2];
const workflowAliases = {
  shard: 'sharded',
  'shard-training': 'sharded',
  shardTraining: 'sharded',
  sharding: 'sharded',
  shardGradient: 'sharded',
  'shard-gradient': 'sharded',
  'shard-gradients': 'sharded',
  'fragment-gradient': 'sharded',
};
const workflowId = workflowAliases[work] ?? work;
if (work && !Object.hasOwn(runs, workflowId)) throw new RangeError('unknown workflow');
console.log(JSON.stringify(work ? runs[workflowId]() : Object.fromEntries(Object.entries(runs).map(([key, run]) => [key, run()]))));
