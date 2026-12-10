import test from 'node:test';
import assert from 'node:assert/strict';
import * as s from '../src/index.js';

const EPS = 1e-9;
function approxVector(actual, expected, eps = EPS) {
  assert.equal(Array.isArray(actual), true);
  assert.equal(actual.length, expected.length);
  for (let j = 0; j < expected.length; j++) {
    assert.ok(
      Number.isFinite(actual[j]) && Math.abs(actual[j] - expected[j]) <= eps + eps * Math.abs(expected[j]),
      `dimension ${j}: ${actual[j]} vs ${expected[j]}`,
    );
  }
}
function approxMap(actual, expected, eps = EPS) {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
  for (const id of Object.keys(expected)) approxVector(actual[id], expected[id], eps);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = (rng, lo, hi) => lo + rng() * (hi - lo);
const randVector = (rng, width, lo, hi) => Array.from({ length: width }, () => rand(rng, lo, hi));

// The worked scenario from the task narrative: one 5-frame sequence with a reset at
// frame 2 and a second sequence sharing R_A/B_A across sequences and fragments.
function workedScenario() {
  const width = 2;
  const base = { retention: [0.5, 1], injection: [1, 2] };
  const reset = { retention: [1, 1], injection: [3, 0], reset: true };
  const raw0 = [base, base, reset, base, base];
  const initial0 = [2, 0];
  const raw1 = [base, base];
  const initial1 = [1, 1];

  const states0 = s.replay(s.compile(raw0, width), initial0);
  const states1 = s.replay(s.compile(raw1, width), initial1);

  const labelFrame = (frame, t, seq) => {
    const isReset = frame.reset === true;
    return {
      ...frame,
      retentionParameter: seq === 0 ? (isReset ? 'R_RESET_RAW' : 'R_A') : 'R_A',
      injectionParameter: seq === 0 ? (isReset ? 'B_RESET' : 'B_A') : 'B_A',
      weight: [1, 1],
    };
  };

  const manifest = {
    width,
    sequences: [
      { id: 's0', length: 5, initial: initial0 },
      { id: 's1', length: 2, initial: initial1 },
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
        { parameter: 'B_A', role: 'injection', frames: [0, 1] },
      ] },
      { id: 'f0b', sequence: 's0', start: 2, end: 3, loss: true, uses: [
        { parameter: 'R_RESET_RAW', role: 'retention', frames: [2] },
        { parameter: 'B_RESET', role: 'injection', frames: [2] },
      ] },
      { id: 'f0c', sequence: 's0', start: 3, end: 5, loss: true, uses: [
        { parameter: 'R_A', role: 'retention', frames: [3, 4] },
        { parameter: 'B_A', role: 'injection', frames: [3, 4] },
      ] },
      { id: 'f1a', sequence: 's1', start: 0, end: 1, loss: true, uses: [
        { parameter: 'R_A', role: 'retention', frames: [0] },
        { parameter: 'B_A', role: 'injection', frames: [0] },
      ] },
      { id: 'f1b', sequence: 's1', start: 1, end: 2, loss: true, uses: [
        { parameter: 'R_A', role: 'retention', frames: [1] },
        { parameter: 'B_A', role: 'injection', frames: [1] },
      ] },
    ],
  };

  const payloads = {
    f0a: { frames: [labelFrame(raw0[0], 0, 0), labelFrame(raw0[1], 1, 0)] },
    f0b: { frames: [labelFrame(raw0[2], 2, 0)], entry: states0[1].slice() },
    f0c: { frames: [labelFrame(raw0[3], 3, 0), labelFrame(raw0[4], 4, 0)], entry: states0[2].slice() },
    f1a: { frames: [labelFrame(raw1[0], 0, 1)] },
    f1b: { frames: [labelFrame(raw1[1], 1, 1)], entry: states1[0].slice() },
  };

  const central = s.centralShardGradient({
    width,
    sequences: [
      { id: 's0', initial: initial0, frames: raw0.map((frame, t) => labelFrame(frame, t, 0)) },
      { id: 's1', initial: initial1, frames: raw1.map((frame, t) => labelFrame(frame, t, 1)) },
    ],
  });

  return { width, manifest, payloads, central, raw0, initial0, raw1, initial1 };
}

test('early query exposes exact suffix contributions and pending entries', () => {
  const { manifest, payloads } = workedScenario();
  const trainer = new s.ShardTrainer(manifest);

  let q = trainer.query();
  assert.equal(q.complete, false);
  assert.deepEqual(q.initial, { s0: null, s1: null });
  assert.deepEqual(q.gradients.parameters.R_A, null);
  assert.deepEqual(q.pending.fragments.sort(), ['f0a', 'f0b', 'f0c', 'f1a', 'f1b']);
  assert.deepEqual(q.pending.parameters.sort(), ['B_A', 'B_RESET', 'R_A', 'R_RESET_RAW']);
  assert.deepEqual(q.partial.parameters.R_A, [0, 0]);

  trainer.deliverFragment('f0c', payloads.f0c);
  q = trainer.query();
  assert.equal(q.complete, false);
  approxVector(q.parameters.R_A.gradient, [7, 2]);       // frames 3,4 local+right chain at z=0
  approxVector(q.parameters.B_A.gradient, [2.5, 3]);
  assert.equal(q.parameters.R_A.status, 'pending');
  assert.equal(q.parameters.B_RESET.complete, false);
  assert.deepEqual(q.gradients.initial.s0, null);

  trainer.deliverFragment('f1b', payloads.f1b);
  q = trainer.query();
  approxVector(q.parameters.R_A.gradient, [8.5, 5]);
  approxVector(q.parameters.B_A.gradient, [3.5, 4]);

  // The reset fragment's right suffix is present, so its injection gradient is exact
  // even though the head fragment f0a and s1 head f1a are still missing.
  trainer.deliverFragment('f0b', payloads.f0b);
  q = trainer.query();
  assert.equal(q.parameters.B_RESET.complete, true);
  approxVector(q.gradients.parameters.B_RESET, [1.75, 3]);
  assert.equal(q.parameters.R_RESET_RAW.complete, true);
  approxVector(q.gradients.parameters.R_RESET_RAW, [0, 0]);
  assert.deepEqual(q.pending.fragments, ['f0a', 'f1a']);

  // s1 becomes complete once its head arrives; its initial gradient is determined.
  trainer.deliverFragment('f1a', payloads.f1a);
  q = trainer.query();
  approxVector(q.gradients.initial.s1, [0.75, 2]);
  assert.deepEqual(q.gradients.initial.s0, null);
  approxVector(q.partial.parameters.R_A, [10, 7]);
  approxVector(q.partial.parameters.B_A, [5, 6]);

  trainer.deliverFragment('f0a', payloads.f0a);
  q = trainer.query();
  assert.equal(q.complete, true);
  assert.deepEqual(q.pending, { fragments: [], sequences: [], parameters: [] });
});

test('final sharded gradient matches centralized computation and accumulates all uses', () => {
  const { manifest, payloads, central, raw0, initial0 } = workedScenario();
  const order = ['f0c', 'f1b', 'f0b', 'f1a', 'f0a'];
  const final = s.shardedGradient(manifest, order.map(id => ({ fragmentId: id, payload: payloads[id] })));

  assert.equal(final.complete, true);
  approxMap(final.initial, central.initial);
  approxMap(final.parameters, central.parameters);
  assert.ok(Math.abs(final.loss - 35) < EPS);

  // Same shared parameter across frames and across both sequences is fully counted.
  approxVector(final.parameters.R_A, [15, 9]);
  approxVector(final.parameters.B_A, [7.5, 9]);
  approxVector(final.parameters.B_RESET, [1.75, 3]);
  approxVector(final.parameters.R_RESET_RAW, [0, 0]);

  // Sequence initial gradients agree with the existing centralized adjoint.
  const old = s.differentiate(s.compile(raw0, 2), initial0, raw0.map(() => [1, 1]));
  approxVector(final.initial.s0, old.initial);
  // The old per-frame retention row at the reset frame is the un-reset coefficient
  // gradient [3.5, 12]; the new sharded rule attributes zero to the reset raw parameter.
  approxVector(old.effectiveRetention[2], [3.5, 12]);
  approxVector(final.parameters.R_RESET_RAW, [0, 0]);
});

test('reports are serializable handoff packets and carry no frame data or trajectory', () => {
  const { manifest, payloads } = workedScenario();
  const report = s.computeShardFragment(manifest, 'f0a', payloads.f0a);
  const keys = Object.keys(report).sort();
  assert.deepEqual(keys, ['chain', 'end', 'format', 'fragmentId', 'loss', 'lossFrames',
    'parameters', 'resetFrames', 'sequenceId', 'start', 'width']);
  const serialized = JSON.parse(JSON.stringify(report));
  assert.equal(typeof serialized.chain.map[0], 'number');
  assert.ok(!JSON.stringify(report).includes('states'));
  assert.ok(!('frames' in report) && !('weights' in report) && !('trajectory' in report));

  const trainer = new s.ShardTrainer(manifest);
  trainer.deliverReport(serialized);
  // Drop the node payload exactly as raw frame data becomes unreachable after handoff.
  const payload = payloads.f0a;
  assert.ok(payload.frames.length === 2);
  const other = ['f0b', 'f0c', 'f1a', 'f1b'].map(id => ({ fragmentId: id, payload: payloads[id] }));
  const final = s.shardedGradient(manifest, [{ report: serialized }, ...other]);
  const { central } = workedScenario();
  approxMap(final.initial, central.initial);
  approxMap(final.parameters, central.parameters);
});

test('duplicate delivery and invalid inputs are rejected', () => {
  const { manifest, payloads } = workedScenario();
  const trainer = new s.ShardTrainer(manifest);
  trainer.deliverFragment('f0a', payloads.f0a);
  assert.throws(() => trainer.deliverFragment('f0a', payloads.f0a), /already delivered/);

  assert.throws(() => s.computeShardFragment(manifest, 'nope', payloads.f0a), /unknown shard fragment/);
  assert.throws(() => s.computeShardFragment(manifest, 'f0a', { frames: payloads.f0a.frames.slice(0, 1) }),
    /frame count differs/);
  assert.throws(() => s.computeShardFragment(manifest, 'f0b', { frames: payloads.f0b.frames }),
    /entry hidden state/);

  const incomplete = new s.ShardTrainer(manifest);
  incomplete.deliverFragment('f0a', payloads.f0a);
  assert.throws(() => incomplete.finalize(), /missing fragments: f0b, f0c, f1a, f1b/);

  const badReport = s.computeShardFragment(manifest, 'f0a', payloads.f0a);
  badReport.sequenceId = 'wrong';
  const coordinator = new s.ShardCoordinator(manifest);
  assert.throws(() => coordinator.deliverReport(badReport), /mismatched sequence/);

  assert.throws(() => s.createShardManifest({ width: 2, fragments: [] }), /requires fragments/);
  assert.throws(() => s.createShardManifest({
    width: 2,
    sequences: [{ id: 'a', length: 3 }],
    fragments: [{ id: 'x', sequence: 'a', start: 0, end: 2 }],
  }), /not fully covered/);
  assert.throws(() => s.createShardManifest({
    width: 2,
    sequences: [{ id: 'a', length: 3 }],
    fragments: [
      { id: 'x', sequence: 'a', start: 0, end: 1 },
      { id: 'y', sequence: 'a', start: 2, end: 3 },
    ],
  }), /do not abut/);
  assert.throws(() => s.createShardManifest({
    width: 2,
    sequences: [{ id: 'a', length: 2 }],
    fragments: [{ id: 'x', sequence: 'ghost', start: 0, end: 1 }],
  }), /unknown sequence/);
  assert.throws(() => s.createShardManifest({
    width: 2,
    fragments: [
      { id: 'x', sequence: 'a', start: 0, end: 1 },
      { id: 'x', sequence: 'a', start: 1, end: 2 },
    ],
  }), /duplicate fragment/);

  // Without an explicit sequence registry, sequences are derived from the partition.
  const inferred = s.createShardManifest({
    width: 2,
    fragments: [
      { id: 'x', sequence: 'a', start: 0, end: 1 },
      { id: 'y', sequence: 'a', start: 1, end: 2 },
    ],
  });
  assert.equal(inferred.sequences[0].id, 'a');
  assert.equal(inferred.sequences[0].length, 2);
});

test('random sharded batches match centralized and existing adjoints under any delivery order', () => {
  const rng = mulberry32(20261210);
  for (let scenario = 0; scenario < 60; scenario++) {
    const width = 1 + Math.floor(rng() * 3);
    const sequenceCount = 1 + Math.floor(rng() * 3);
    const retentionPool = ['R0', 'R1', 'R2'].slice(0, 1 + Math.floor(rng() * 3));
    const injectionPool = ['B0', 'B1', 'B2'].slice(0, 1 + Math.floor(rng() * 3));

    const manifestSequences = [];
    const manifestFragments = [];
    const centralSequences = [];
    const deliveries = [];
    const allCompiled = [];

    for (let si = 0; si < sequenceCount; si++) {
      const sid = `s${si}`;
      const length = 1 + Math.floor(rng() * 7);
      const initial = randVector(rng, width, -1, 2);
      const rawFrames = [];
      const weightVectors = [];
      for (let t = 0; t < length; t++) {
        const reset = rng() < 0.18;
        const frame = {
          retention: randVector(rng, width, 0, 1),
          injection: randVector(rng, width, -2, 2),
          ...(reset ? { reset: true } : {}),
        };
        const rId = rng() < 0.8 ? retentionPool[Math.floor(rng() * retentionPool.length)]
          : `uR_${sid}_${t}`;
        const bId = rng() < 0.8 ? injectionPool[Math.floor(rng() * injectionPool.length)]
          : `uB_${sid}_${t}`;
        frame.retentionParameter = rId;
        frame.injectionParameter = bId;
        const withLoss = rng() < 0.65;
        const weight = withLoss ? randVector(rng, width, 0, 1.5) : Array(width).fill(0);
        frame.weight = weight;
        rawFrames.push(frame);
        weightVectors.push(weight);
      }
      const compiled = s.compile(rawFrames.map(({ retention, injection, reset }) =>
        ({ retention, injection, ...(reset ? { reset: true } : {}) })), width);
      const states = s.replay(compiled, initial.slice());
      allCompiled.push({ sid, compiled, initial, weightVectors });

      manifestSequences.push({ id: sid, length, initial: initial.slice() });
      centralSequences.push({ id: sid, initial: initial.slice(), frames: rawFrames });

      let start = 0;
      while (start < length) {
        const remaining = length - start;
        const fragLen = Math.min(remaining, 1 + Math.floor(rng() * 3));
        const end = start + fragLen;
        const fid = `f_${sid}_${start}`;
        const useMap = new Map();
        for (let t = start; t < end; t++) {
          for (const [role, id] of [['retention', rawFrames[t].retentionParameter],
            ['injection', rawFrames[t].injectionParameter]]) {
            if (!useMap.has(id)) useMap.set(id, { parameter: id, role, frames: [] });
            useMap.get(id).frames.push(t);
          }
        }
        const entry = start === 0 ? initial.slice() : states[start - 1].slice();
        const payloadFrames = rawFrames.slice(start, end).map(frame => ({ ...frame }));
        manifestFragments.push({
          id: fid, sequence: sid, start, end,
          loss: rawFrames.slice(start, end).some(f => f.weight.some(v => v !== 0)),
          uses: [...useMap.values()],
        });
        deliveries.push({ fragmentId: fid, payload: { frames: payloadFrames, entry } });
        start = end;
      }
    }

    const manifest = { width, sequences: manifestSequences, fragments: manifestFragments };
    const central = s.centralShardGradient({ width, sequences: centralSequences });

    // Shuffle delivery order (Fisher-Yates with the seeded rng).
    const order = deliveries.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }

    const trainer = new s.ShardTrainer(manifest);
    for (let i = 0; i < order.length; i++) {
      trainer.deliverFragment(order[i].fragmentId, order[i].payload);
      const q = trainer.query();
      for (const seq of manifestSequences) {
        const view = q.sequences[seq.id];
        if (view.initialReady) {
          approxVector(q.gradients.initial[seq.id], central.initial[seq.id], 1e-8);
        } else {
          assert.equal(q.gradients.initial[seq.id], null);
        }
      }
      for (const [pid, view] of Object.entries(q.parameters)) {
        if (view.complete) approxVector(q.gradients.parameters[pid], central.parameters[pid], 1e-8);
      }
      assert.equal(q.complete, i === order.length - 1);
    }

    const final = trainer.finalize();
    approxMap(final.initial, central.initial, 1e-8);
    approxMap(final.parameters, central.parameters, 1e-8);

    // Initial gradients must also match the existing recurrence adjoint entry point.
    for (const { sid, compiled, initial, weightVectors } of allCompiled) {
      const reference = s.differentiate(compiled, initial.slice(), weightVectors.map(w => w.slice()));
      approxVector(final.initial[sid], reference.initial, 1e-10);
    }
  }
});

test('preview helper returns pending snapshot without finalizing', () => {
  const { manifest, payloads } = workedScenario();
  const q = s.previewShardGradients(manifest, [
    { fragmentId: 'f0c', payload: payloads.f0c },
    { fragmentId: 'f0b', payload: payloads.f0b },
  ]);
  assert.equal(q.complete, false);
  assert.equal(q.parameters.B_RESET.complete, true);
  approxVector(q.gradients.parameters.B_RESET, [1.75, 3]);
  assert.throws(() => {
    const trainer = new s.ShardTrainer(manifest);
    trainer.deliverFragment('f0c', payloads.f0c);
    trainer.finalize();
  }, /missing fragments/);
});

test('manifest usage map drives attribution when payload frames carry no labels', () => {
  const { manifest, payloads, central } = workedScenario();
  // Strip inline parameter references: attribution must come from the manifest uses.
  const stripped = Object.fromEntries(Object.entries(payloads).map(([id, payload]) => [
    id,
    {
      ...payload,
      frames: payload.frames.map(frame => ({
        retention: frame.retention.slice(),
        injection: frame.injection.slice(),
        ...(frame.reset ? { reset: true } : {}),
        weight: frame.weight.slice(),
      })),
    },
  ]));
  const order = ['f0a', 'f0b', 'f0c', 'f1a', 'f1b'];
  const final = s.shardedGradient(manifest, order.map(id => ({ fragmentId: id, payload: stripped[id] })));
  approxMap(final.initial, central.initial);
  approxMap(final.parameters, central.parameters);
  approxVector(final.parameters.R_RESET_RAW, [0, 0]);
});

test('report width must match the manifest width', () => {
  const plan = s.createShardManifest({
    width: 3,
    sequences: [{ id: 'a', length: 1, initial: [0, 0, 0] }],
    fragments: [{ id: 'f', sequence: 'a', start: 0, end: 1 }],
  });
  const fakeReport = {
    fragmentId: 'f',
    width: 2,
    chain: { map: [1, 1], bias: [0, 0] },
    parameters: {},
  };
  assert.throws(() => s.validateShardReport(plan, fakeReport), /width differs from manifest/);
});

test('zero-length sequences keep a zero initial gradient and need no fragments', () => {
  const manifest = {
    width: 1,
    sequences: [
      { id: 'empty', length: 0, initial: [0.5] },
      { id: 'one', length: 1, initial: [1] },
    ],
    fragments: [
      { id: 'g', sequence: 'one', start: 0, end: 1, loss: true, uses: [
        { parameter: 'G', role: 'retention', frames: [0] },
        { parameter: 'B', role: 'injection', frames: [0] },
      ] },
    ],
  };
  const payload = {
    frames: [{ retention: [0.5], injection: [2], retentionParameter: 'G', injectionParameter: 'B', weight: [3] }],
  };
  const final = s.shardedGradient(manifest, [{ fragmentId: 'g', payload }]);
  approxVector(final.initial.empty, [0]);
  // h0 = 0.5*1 + 2 = 2.5; loss = 3*2.5 = 7.5; lambda0 = 3.
  // dL/dx = a0*lambda0 = 1.5; dL/dB = 3; dL/dG = lambda0*h[-1] = 3*1 = 3.
  approxVector(final.initial.one, [1.5]);
  approxVector(final.parameters.B, [3]);
  approxVector(final.parameters.G, [3]);
  assert.ok(Math.abs(final.loss - 7.5) < EPS);
});

test('a reset cut inside the head fragment fixes the initial gradient before other fragments arrive', () => {
  const width = 1;
  const initial = [3];
  // t0 ordinary frame; t1 reset inside the head fragment; t2/t3 live on later fragments.
  const frames = [
    { retention: [0.5], injection: [1], retentionParameter: 'R', injectionParameter: 'B', weight: [2] },
    { retention: [1], injection: [5], reset: true, retentionParameter: 'R_CUT', injectionParameter: 'B_CUT', weight: [7] },
    { retention: [0.5], injection: [1], retentionParameter: 'R', injectionParameter: 'B', weight: [1] },
    { retention: [0.5], injection: [1], retentionParameter: 'R', injectionParameter: 'B', weight: [1] },
  ];
  const trajectory = s.replay(s.compile(frames.map(f => ({
    retention: f.retention, injection: f.injection, ...(f.reset ? { reset: true } : {}) })), width), initial);
  const manifest = {
    width,
    sequences: [{ id: 'c', length: 4, initial }],
    parameters: [
      { id: 'R', role: 'retention' }, { id: 'B', role: 'injection' },
      { id: 'R_CUT', role: 'retention' }, { id: 'B_CUT', role: 'injection' },
    ],
    fragments: [
      { id: 'h0', sequence: 'c', start: 0, end: 2, loss: true, uses: [
        { parameter: 'R', role: 'retention', frames: [0] },
        { parameter: 'B', role: 'injection', frames: [0] },
        { parameter: 'R_CUT', role: 'retention', frames: [1] },
        { parameter: 'B_CUT', role: 'injection', frames: [1] }] },
      { id: 'm', sequence: 'c', start: 2, end: 3, loss: true, uses: [
        { parameter: 'R', role: 'retention', frames: [2] },
        { parameter: 'B', role: 'injection', frames: [2] }] },
      { id: 't', sequence: 'c', start: 3, end: 4, loss: true, uses: [
        { parameter: 'R', role: 'retention', frames: [3] },
        { parameter: 'B', role: 'injection', frames: [3] }] },
    ],
  };
  const payloads = {
    h0: { frames: [frames[0], frames[1]] },
    m: { frames: [frames[2]], entry: trajectory[1] },
    t: { frames: [frames[3]], entry: trajectory[2] },
  };

  const trainer = new s.ShardTrainer(manifest);
  trainer.deliverFragment('h0', payloads.h0);
  const early = trainer.query();
  assert.equal(early.complete, false);
  assert.equal(early.sequences.c.complete, false);
  assert.equal(early.sequences.c.initialReady, true);
  // The reset at t1 cuts everything to its right from x; c_h0.bias = a0*w0 = 0.5*2 = 1.
  approxVector(early.initial.c, [1]);
  assert.deepEqual(early.pending.sequences, []);
  assert.deepEqual(early.pending.fragments, ['m', 't']);
  // h0's own parameter terms still wait on the unknown right boundary.
  assert.equal(early.parameters.R.complete, false);
  assert.equal(early.parameters.B_CUT.complete, false);

  trainer.deliverFragment('m', payloads.m);
  assert.equal(trainer.query().initial.c[0], 1);

  trainer.deliverFragment('t', payloads.t);
  const final = trainer.finalize();
  const central = s.centralShardGradient({ width, sequences: [{ id: 'c', initial, frames }] });
  approxMap(final.initial, central.initial, 1e-10);
  approxMap(final.parameters, central.parameters, 1e-10);
  // Full chain hand check for the initial gradient: reset at t1 zeroes propagation
  // from t2/t3 and from t1's own loss, leaving only frame t0: a0*w0 = 1.
  approxVector(final.initial.c, [1]);
  approxVector(final.parameters.R_CUT, [0]);
});