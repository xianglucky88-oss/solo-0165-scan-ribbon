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
  review() {
    const lower = [0, 0];
    const upper = [12, 12];
    const segments = [
      [{ retention: [1, 1], injection: [4, 1] }, { retention: [1, 1], injection: [4, 1] }],
      [{ retention: [0.5, 0.5], injection: [0, 0] }],
      [{ retention: [1, 0.5], injection: [4, 2] }],
    ];
    // 分站交接：每段摘要固定为 4×宽度 个数值项，不随段内帧数增加，交接后原始帧可释放离线
    const digests = segments.map(frames => s.handover(frames, 2, lower, upper));
    assert(digests.every(d => Object.values(d).every(column => column.length === 2)));
    const review = new s.OrderReview({
      width: 2,
      sequences: [
        { initial: [1, 0], lower, upper, segments: digests },
        { initial: [2, 0], lower, upper, segments: digests },
      ],
    });
    const first = review.assess();
    assert.deepEqual(first.sequences.map(row => row.status), ['sometimes', 'sometimes']);
    assert.deepEqual(first.sequences[0].tail, { lower: [6.5, 1.5], upper: [12.5, 4] });
    assert.equal(first.sequences[0].orders, 6);
    assert.equal(first.sequences[0].violating, 4);
    review.confirm(0, 0, 1);
    const second = review.assess();
    assert.equal(second.sequences[0].status, 'sometimes');
    assert.equal(second.sequences[0].orders, 3);
    assert.deepEqual(second.sequences[0].tail, { lower: [6.5, 1.5], upper: [8.5, 2.5] });
    review.confirm(0, 2, 1);
    review.confirm(1, 2, 1);
    review.confirm(1, 1, 0);
    const third = review.assess();
    assert.deepEqual(third.sequences.map(row => row.status), ['always', 'never']);
    assert.deepEqual(third.sequences[0].tail, { lower: [6.5, 1.5], upper: [6.5, 2] });
    assert.deepEqual(third.sequences[1].tail, { lower: [11, 3], upper: [11, 3] });
    assert.throws(() => review.confirm(0, 1, 0), RangeError);
    assert.throws(() => review.confirm(0, 0, 3), RangeError);
    assert.throws(() => s.handover([], 2, lower, upper), RangeError);
    // 分站摘要结论与集中复核同一批记录一致
    const central = s.centralReview({
      width: 2,
      sequences: [
        { initial: [1, 0], lower, upper, segments },
        { initial: [2, 0], lower, upper, segments },
      ],
      relations: [[0, 0, 1], [0, 2, 1], [1, 2, 1], [1, 1, 0]],
    });
    assert.deepEqual(central, third);
    return third;
  },
};
const work = process.argv[2];
if (work && !Object.hasOwn(runs, work)) throw new RangeError('unknown workflow');
console.log(JSON.stringify(work ? runs[work]() : Object.fromEntries(Object.entries(runs).map(([key, run]) => [key, run()]))));
