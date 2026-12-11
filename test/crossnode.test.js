import test from 'node:test';
import assert from 'node:assert/strict';
import * as s from '../src/index.js';

const {
  batchNormalize,
  populationMoments,
  CrossNodeBatch,
  CrossNodeAgent,
  crossBatchScan,
  runCrossNode,
  crossNodeBatchNorm,
} = s;

// Independent brute-force centralized reference. It deliberately walks the
// same scalar operation order as the library (roster order accumulation,
// population denominator n) so results must agree bit-for-bit.
function bruteCross(spec) {
  const W = spec.width;
  const eps = spec.epsilon;
  const nodes = spec.nodes.map((node, i) => ({
    id: node.id ?? `node-${i}`,
    h: node.initial.slice(),
    frames: new Map((node.frames ?? []).map(f => [f.at ?? f.time ?? f.t, f])),
    missing: new Set((node.missing ?? []).map(m => (typeof m === 'object' ? m.at ?? m.time ?? m.t : m))),
  }));
  let times = spec.times;
  if (!Array.isArray(times)) times = Array.from({ length: times }, (_, t) => t);
  const states = Object.fromEntries(nodes.map(n => [n.id, []]));
  const outputs = Object.fromEntries(nodes.map(n => [n.id, []]));
  const moments = [];
  for (const t of times) {
    const cohort = [];
    const frameIds = [];
    const missingIds = [];
    for (const n of nodes) {
      const f = n.frames.get(t);
      if (f) {
        const reset = f.reset === true;
        const x = n.h.map((h, j) => h * (reset ? 0 : f.retention[j]) + f.injection[j]);
        cohort.push({ id: n.id, x });
        frameIds.push(n.id);
      } else if (n.missing.has(t)) {
        missingIds.push(n.id);
      }
    }
    let snap;
    if (cohort.length === 0) {
      snap = { time: t, status: 'empty', outputs: {} };
    } else {
      const n = cohort.length;
      const mean = Array(W).fill(0);
      for (const c of cohort) for (let j = 0; j < W; j++) mean[j] += c.x[j];
      for (let j = 0; j < W; j++) mean[j] /= n;
      const variance = Array(W).fill(0);
      for (const c of cohort) for (let j = 0; j < W; j++) {
        const d = c.x[j] - mean[j];
        variance[j] += d * d;
      }
      for (let j = 0; j < W; j++) variance[j] /= n;
      const scale = variance.map(v => Math.sqrt(v + eps));
      const out = {};
      for (const c of cohort) out[c.id] = c.x.map((x, j) => (x - mean[j]) / scale[j]);
      snap = { time: t, status: 'ready', mean, variance, scale, outputs: out };
    }
    moments.push(snap);
    for (const n of nodes) {
      const y = snap.outputs[n.id];
      if (y) n.h = y.slice();
      states[n.id].push(n.h.slice());
      outputs[n.id].push(y ? y.slice() : null);
    }
  }
  return { states, outputs, moments };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let z = Math.imul(a ^ (a >>> 15), 1 | a);
    z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z;
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

function randomSpec(seed) {
  const rnd = mulberry32(seed);
  const W = 1 + Math.floor(rnd() * 3);
  const N = 1 + Math.floor(rnd() * 4);
  const T = 1 + Math.floor(rnd() * 5);
  const eps = [1e-6, 0.01, 0.1, 1, 4][Math.floor(rnd() * 5)];
  const nodes = [];
  for (let i = 0; i < N; i++) {
    const initial = Array.from({ length: W }, () => Math.round((rnd() * 6 - 3) * 100) / 100);
    const frames = [];
    const missing = [];
    for (let t = 0; t < T; t++) {
      const roll = rnd();
      if (roll < 0.55) {
        frames.push({
          at: t,
          retention: Array.from({ length: W }, () => Math.round(rnd() * 100) / 100),
          injection: Array.from({ length: W }, () => Math.round((rnd() * 10 - 5) * 100) / 100),
          ...(rnd() < 0.2 ? { reset: true } : {}),
        });
      } else if (roll < 0.75) {
        missing.push(t);
      }
      // else: node inactive at t (unequal lengths / gaps outside schedule)
    }
    nodes.push({ id: `n${i}`, initial, frames, missing });
  }
  return { width: W, epsilon: eps, times: T, nodes };
}

test('batchNormalize computes mean, population variance and signed deviations', () => {
  const values = [[0, 10], [2, 12], [4, 14], [6, 16]];
  const r = batchNormalize(values, 4, 2);
  assert.deepEqual(r.mean, [3, 13]);
  assert.deepEqual(r.variance, [5, 5]); // population denominator 4
  assert.deepEqual(r.scale, [3, 3]); // sqrt(5 + 4)
  assert.deepEqual(r.normalized, [
    [-1, -1],
    [-1 / 3, -1 / 3],
    [1 / 3, 1 / 3],
    [1, 1],
  ]);
});

test('population variance divides by cohort size, not n-1', () => {
  const { variance } = populationMoments([[0], [2]], 1);
  assert.equal(variance[0], 1); // mean 1, squared deviations 1+1 over 2
});

test('single-frame moment normalizes to zero with epsilon units', () => {
  const r = batchNormalize([[3, -4]], 1, 2);
  assert.deepEqual(r.mean, [3, -4]);
  assert.deepEqual(r.variance, [0, 0]);
  assert.deepEqual(r.scale, [1, 1]);
  assert.deepEqual(r.normalized[0], [0, 0]);
});

test('batchNormalize rejects non-positive or non-finite epsilon', () => {
  assert.throws(() => batchNormalize([[1]], 0, 1), RangeError);
  assert.throws(() => batchNormalize([[1]], -1e-9, 1), RangeError);
  assert.throws(() => batchNormalize([[1]], Number.NaN, 1), RangeError);
  assert.throws(() => batchNormalize([[1]], Number.POSITIVE_INFINITY, 1), RangeError);
  assert.throws(() => batchNormalize([[1]], '1', 1), RangeError);
});

test('batchNormalize validates width and finiteness', () => {
  assert.throws(() => batchNormalize([[1, 2]], 1, 3), RangeError);
  assert.throws(() => batchNormalize([[Number.NaN]], 1, 1), RangeError);
  assert.throws(() => batchNormalize([], 1, 1), RangeError);
});

test('coordinator tracks pending -> ready with waiting list', () => {
  const c = new CrossNodeBatch(2, 1, { times: 2, nodes: ['a', 'b', 'c'] });
  assert.equal(c.status(0), 'pending');
  assert.deepEqual(c.query(0).waiting, ['a', 'b', 'c']);

  c.submitFrame('a', 0, [1, 0]);
  const q1 = c.query(0);
  assert.equal(q1.status, 'pending');
  assert.deepEqual(q1.waiting, ['b', 'c']);
  assert.deepEqual(q1.frames, ['a']);
  assert.deepEqual(q1.outputs, {});

  c.submitFrame('b', 0, [3, 0]);
  assert.equal(c.status(0), 'pending');
  c.submitMissing('c', 0);
  const q = c.query(0);
  assert.equal(q.status, 'ready');
  assert.deepEqual(q.frames, ['a', 'b']);
  assert.deepEqual(q.missing, ['c']);
  // width 1? no width 2: coordinates: col0 [1,3] mean2 var1 eps1 scale sqrt2;
  // col1 both 0 -> mean0 var0 scale1 -> outputs 0.
  assert.ok(Math.abs(q.outputs.a[0] - (1 - 2) / Math.SQRT2) < 1e-15);
  assert.ok(Math.abs(q.outputs.b[0] - (3 - 2) / Math.SQRT2) < 1e-15);
  assert.equal(q.outputs.a[1], 0);
});

test('coordinator resolves an all-missing moment as confirmed empty', () => {
  const c = new CrossNodeBatch({ width: 1, epsilon: 1, times: [0], nodes: ['a', 'b'] });
  c.submitMissing('a', 0);
  assert.equal(c.status(0), 'pending');
  c.submitMissing('b', 0);
  assert.equal(c.status(0), 'empty');
  const q = c.query(0);
  assert.deepEqual(q.missing, ['a', 'b']);
  assert.deepEqual(q.outputs, {});
  assert.deepEqual(c.emptyTimes(), [0]);
  assert.equal(c.isComplete(), true);
});

test('a moment with no scheduled nodes is confirmed empty', () => {
  const c = new CrossNodeBatch(1, 1, { times: 3, nodes: [{ id: 'a', slots: [0] }] });
  assert.equal(c.status(1), 'empty');
  assert.equal(c.status(2), 'empty');
  assert.equal(c.status(0), 'pending');
  c.submitFrame('a', 0, [1]);
  assert.equal(c.status(0), 'ready');
  assert.equal(c.isComplete(), true);
});

test('one slow moment does not block already determined sibling moments', () => {
  const c = new CrossNodeBatch(2, 4, { times: [0, 1, 2], nodes: ['A', 'B', 'C', 'D'] });
  const prog = [[0, 10], [2, 12], [4, 14], [6, 16]];
  c.submitFrame('A', 0, prog[0]);
  c.submitFrame('B', 0, prog[1]);
  c.submitFrame('C', 0, prog[2]);
  c.submitFrame('D', 0, prog[3]);
  assert.equal(c.status(0), 'ready');

  // Moment 1 partial.
  c.submitFrame('A', 1, [0, 0]);
  c.submitFrame('B', 1, [2, 2]);
  assert.equal(c.status(1), 'pending');

  // Moment 2 fully reported and settled while moment 1 waits.
  for (const [id, v] of [['A', [0, 0]], ['B', [2, 2]], ['C', [4, 4]], ['D', [6, 6]]]) {
    c.submitFrame(id, 2, v);
  }
  assert.equal(c.status(2), 'ready');
  assert.deepEqual(c.pendingTimes(), [1]);
  const t2 = c.query(2);
  assert.deepEqual(t2.outputs.C, [1 / 3, 1 / 3]);

  // Late reports close moment 1; moment 2 output is stable.
  c.submitFrame('C', 1, [4, 4]);
  c.submitFrame('D', 1, [6, 6]);
  assert.equal(c.status(1), 'ready');
  assert.deepEqual(c.query(2).outputs, t2.outputs);
  assert.deepEqual(c.readyTimes(), [0, 1, 2]);
});

test('coordinator output order follows roster, not arrival order', () => {
  const build = order => {
    const c = new CrossNodeBatch(1, 1, { times: 0, nodes: ['a', 'b', 'c'] });
    const data = { a: [0], b: [2], c: [4] };
    for (const id of order) c.submitFrame(id, 0, data[id]);
    return c.query(0);
  };
  const q1 = build(['a', 'b', 'c']);
  const q2 = build(['c', 'a', 'b']);
  const q3 = build(['b', 'c', 'a']);
  assert.deepEqual(q1.mean, q2.mean);
  assert.deepEqual(q1.variance, q3.variance);
  assert.deepEqual(q1.outputs, q2.outputs);
  assert.deepEqual(q1.outputs, q3.outputs);
  assert.deepEqual(q1.frames, ['a', 'b', 'c']); // roster order in snapshot
});

test('coordinator rejects unknown nodes, moments, duplicates and out-of-plan reports', () => {
  const c = new CrossNodeBatch(1, 1, { times: [0], nodes: ['a'] });
  assert.throws(() => c.submitFrame('x', 0, [1]), RangeError);
  assert.throws(() => c.submitFrame('a', 5, [1]), RangeError);
  assert.throws(() => c.query(9), RangeError);
  c.submitFrame('a', 0, [1]);
  assert.throws(() => c.submitFrame('a', 0, [2]), RangeError); // finalized + duplicate
  const c2 = new CrossNodeBatch(1, 1, { times: [0, 1], nodes: [{ id: 'a', slots: [0] }] });
  c2.submitFrame('a', 0, [1]);
  assert.throws(() => c2.submitFrame('a', 1, [1]), RangeError); // not scheduled at 1
});

test('coordinator returns defensive copies and invokes onResolve', () => {
  let calls = 0;
  const c = new CrossNodeBatch(1, 1, {
    times: 0, nodes: ['a', 'b'],
    onResolve: q => { calls++; assert.equal(q.status, 'ready'); },
  });
  c.submitFrame('a', 0, [0]);
  c.submitFrame('b', 0, [2]);
  assert.equal(calls, 1);
  const out = c.outputs(0);
  out.a.push(999);
  const again = c.outputs(0);
  assert.equal(again.a.length, 1);
});

test('CrossNodeAgent keeps frames and state on the node and preserves state on gaps', () => {
  const agent = new CrossNodeAgent({
    id: 'x', initial: [2, 3],
    frames: [
      { at: 0, retention: [0.5, 1], injection: [1, 0] },
      { at: 2, reset: true, retention: [0.1, 0.1], injection: [9, 9] },
    ],
    missing: [1],
  }, 2);
  assert.deepEqual(agent.scheduleTimes(), [0, 1, 2]);
  assert.deepEqual(agent.state, [2, 3]); // copy
  const r0 = agent.report(0);
  assert.deepEqual(r0.value, [2, 3]); // 2*0.5+1=2, 3*1+0=3; state untouched by report
  assert.deepEqual(agent.state, [2, 3]);

  agent.settle(0, [0.25, -1]);
  assert.deepEqual(agent.state, [0.25, -1]);
  assert.deepEqual(agent.report(1).kind, 'missing');
  agent.settle(1, undefined); // missing slot ignores any payload
  assert.deepEqual(agent.state, [0.25, -1]); // preserved

  const r2 = agent.report(2);
  assert.deepEqual(r2.value, [9, 9]); // reset erases prior state and raw retention
  agent.settle(2, [1, 1]);
  assert.deepEqual(agent.state, [1, 1]);

  assert.equal(agent.report(5), null); // unscheduled moment
  assert.throws(() => new CrossNodeAgent({ initial: [1] }, 2), RangeError);
  assert.throws(() => new CrossNodeAgent({ initial: [1, 2], frames: [{ at: 0, retention: [2, 0], injection: [0, 0] }] }, 2), RangeError);
});

test('reset frame participates in the same-moment statistics', () => {
  const result = crossBatchScan({
    width: 2, epsilon: 1, times: 1,
    nodes: [
      { id: 'reset', initial: [1000, -1000], frames: [{ at: 0, reset: true, retention: [0, 0], injection: [5, -2] }] },
      { id: 'plain', initial: [0, 0], frames: [{ at: 0, retention: [1, 1], injection: [5, -2] }] },
    ],
  });
  const m = result.moments[0];
  assert.equal(m.status, 'ready');
  assert.deepEqual(m.mean, [5, -2]); // both candidates equal the reset injection
  assert.deepEqual(m.variance, [0, 0]);
  assert.deepEqual(m.outputs.reset, [0, 0]);
});

test('missing mid-sequence frame preserves state while other nodes normalize', () => {
  const result = crossBatchScan({
    width: 1, epsilon: 1, times: 2,
    nodes: [
      { id: 'gap', initial: [2], frames: [{ at: 0, retention: [1], injection: [0] }], missing: [1] },
      { id: 'other', initial: [0], frames: [
        { at: 0, retention: [1], injection: [1] },
        { at: 1, retention: [1], injection: [1] },
      ] },
    ],
  });
  assert.equal(result.moments[0].status, 'ready');
  assert.equal(result.moments[1].status, 'ready');
  assert.deepEqual(result.moments[1].missing, ['gap']);
  assert.deepEqual(result.outputs.gap, [result.outputs.gap[0], null]);
  assert.deepEqual(result.states.gap[1], result.states.gap[0]);
  // The other node's gated candidate at t1 is its previous normalized state
  // plus injection 1; with the gap node absent the t1 cohort is singleton,
  // so batch normalization maps that candidate to zero and the state follows.
  const candidateT1 = result.outputs.other[0][0] + 1;
  assert.ok(Math.abs(result.moments[1].mean[0] - candidateT1) < 1e-15);
  assert.deepEqual(result.states.other[1], result.outputs.other[1]);
  assert.deepEqual(result.outputs.other[1], [0]);
});

test('unequal lengths: ended node is not expected at later moments', () => {
  const spec = {
    width: 1, epsilon: 1, times: 3,
    nodes: [
      { id: 'short', initial: [0], frames: [{ at: 0, retention: [1], injection: [1] }] },
      { id: 'long', initial: [0], frames: [
        { at: 0, retention: [1], injection: [1] },
        { at: 1, retention: [1], injection: [1] },
        { at: 2, retention: [1], injection: [1] },
      ] },
    ],
  };
  const result = crossBatchScan(spec);
  assert.deepEqual(result.moments[2].expected, ['long']);
  assert.deepEqual(result.moments[2].frames, ['long']);
  assert.equal(result.outputs.short[2], null);
  // Short node's state carries after its last frame.
  assert.deepEqual(result.states.short[2], result.states.short[1]);
  const driven = runCrossNode(spec);
  assert.deepEqual(driven.moments, result.moments);
});

test('centralized inference matches independent brute reference on random specs', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const spec = randomSpec(seed);
    const actual = crossBatchScan(spec);
    const expected = bruteCross(spec);
    assert.deepEqual(actual.states, expected.states, `seed ${seed} states`);
    assert.deepEqual(actual.outputs, expected.outputs, `seed ${seed} outputs`);
    for (const [i, m] of actual.moments.entries()) {
      const b = expected.moments[i];
      if (m.status === 'empty') {
        assert.equal(b.status, 'empty', `seed ${seed} moment ${m.time}`);
      } else {
        assert.deepEqual(m.mean, b.mean, `seed ${seed} mean t${m.time}`);
        assert.deepEqual(m.variance, b.variance, `seed ${seed} variance t${m.time}`);
        assert.deepEqual(m.outputs, b.outputs, `seed ${seed} norm t${m.time}`);
      }
    }
  }
});

test('arrival-driven coordinator path equals centralized for all shuffle orders', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const spec = randomSpec(1000 + seed);
    const central = crossBatchScan(spec);
    for (const [mode, opts] of [
      ['roster', {}],
      ['shuffle-seed', { shuffle: true, seed }],
      ['reverse', { permute: (t, ids) => ids.slice().reverse() }],
    ]) {
      const driven = runCrossNode(spec, opts);
      assert.deepEqual(driven.states, central.states, `seed ${seed} ${mode} states`);
      assert.deepEqual(driven.outputs, central.outputs, `seed ${seed} ${mode} outputs`);
      assert.deepEqual(driven.moments, central.moments, `seed ${seed} ${mode} moments`);
      assert.equal(driven.coordinator.isComplete(), true);
    }
  }
});

test('times are inferred from scheduled moments when omitted', () => {
  const result = crossBatchScan({
    width: 1, epsilon: 1,
    nodes: [{ id: 'a', initial: [0], frames: [{ at: 2, retention: [1], injection: [1] }] }],
  });
  assert.deepEqual(result.times, [2]);
  assert.equal(result.moments[0].time, 2);
});

test('spec validation rejects bad inputs', () => {
  const good = { width: 1, epsilon: 1, nodes: [{ initial: [0], frames: [] }] };
  assert.doesNotThrow(() => crossBatchScan(good));
  assert.throws(() => crossBatchScan({ ...good, width: 0 }), RangeError);
  assert.throws(() => crossBatchScan({ ...good, epsilon: 0 }), RangeError);
  assert.throws(() => crossBatchScan({ ...good, nodes: [] }), RangeError);
  assert.throws(() => crossBatchScan(null), RangeError);
  assert.throws(() => crossBatchScan({
    width: 1, epsilon: 1, times: 1,
    nodes: [{ initial: [0], frames: [{ at: 5, retention: [1], injection: [0] }] }],
  }), RangeError);
  assert.throws(() => crossBatchScan({
    width: 1, epsilon: 1,
    nodes: [{ initial: [0], frames: [{ at: 0, retention: [1.5], injection: [0] }] }],
  }), RangeError);
});

test('compact array entry and public aliases are wired', () => {
  const nodes = [{ id: 'a', initial: [0, 0], frames: [{ at: 0, retention: [1, 1], injection: [1, 1] }] }];
  const viaObject = crossBatchScan({ width: 2, epsilon: 1, nodes });
  const viaArray = crossNodeBatchNorm(nodes, { width: 2, epsilon: 1 });
  assert.deepEqual(viaArray.states, viaObject.states);
  assert.equal(typeof s.CrossNodeCoordinator, 'function');
  assert.equal(typeof s.BatchNormCoordinator, 'function');
  assert.equal(typeof s.NodeAgent, 'function');
  assert.equal(typeof s.runCrossNode, 'function');
  assert.equal(typeof s.centralCrossScan, 'function');
  assert.equal(typeof s.gatedBatchNorm, 'function');
  assert.equal(typeof s.crossBatchNorm, 'function');
  // Existing public API remains available.
  assert.equal(typeof s.scanBatch, 'function');
  assert.equal(typeof s.Timeline, 'function');
  assert.equal(typeof s.compile, 'function');
});

test('gate overflow is reported by the node candidate', () => {
  const agent = new CrossNodeAgent({
    id: 'overflow', initial: [Number.MAX_VALUE],
    frames: [{ at: 0, retention: [1], injection: [Number.MAX_VALUE] }],
  }, 1);
  assert.throws(() => agent.report(0), RangeError);
});

test('expectations map and event ingest drive the same state machine', () => {
  const c = new CrossNodeBatch({
    width: 1, epsilon: 1,
    expectations: { 0: ['a', 'b'], 1: ['a'] },
  });
  assert.deepEqual(c.times, [0, 1]);
  assert.equal(c.status(1), 'pending'); // a has not reported yet
  c.ingest({ kind: 'frame', node: 'a', time: 0, value: [0] });
  c.ingest({ type: 'frame', nodeId: 'b', at: 0, vector: [2] });
  assert.equal(c.status(0), 'ready');
  assert.deepEqual(c.query(0).outputs.b, [1 / Math.SQRT2]);
  c.ingest({ kind: 'missing', node: 'a', time: 1 });
  assert.equal(c.status(1), 'empty');
  assert.equal(c.isComplete(), true);

  // expect() extends the roster for a fresh moment.
  const c2 = new CrossNodeBatch(1, 1);
  c2.expect(7, ['x', 'y']);
  assert.equal(c2.status(7), 'pending');
  c2.submitMissing('x', 7);
  c2.submitMissing('y', 7);
  assert.equal(c2.status(7), 'empty');
});
