import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from '../src/index.js';

/* ------------------------------------------------------------------ */
/* Independent brute-force oracle (deliberately does not use the       */
/* implementation under test for the dynamics / statistics).           */
/* ------------------------------------------------------------------ */

function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const randInt = (rng, max) => Math.floor(rng() * max);
const pick = (rng, arr) => arr[randInt(rng, arr.length)];

function oraclePlan(spec) {
  const { frames, width: d, initial, readout, switches, windows, positions, totalChannels } = spec;
  const W = readout.weights;
  const off = readout.offset ?? 0;
  const offVec = Array.isArray(off) ? off : W.map(() => off);
  const channels = totalChannels ?? W.map((_, k) => k);

  const gates = frames.map(f => ({
    a: f.reset ? Array(d).fill(0) : f.retention.slice(),
    b: f.injection.slice(),
  }));
  const m = switches.length;
  const ps = switches.map(sw => sw.p);
  const owner = Array(frames.length).fill(-1);
  switches.forEach((sw, k) => (sw.frames ?? []).forEach(t => { owner[t] = k; }));
  frames.forEach((f, t) => {
    if (f.switch !== undefined) {
      const k = switches.findIndex(sw => sw.id === f.switch);
      if (k >= 0) owner[t] = k;
    }
  });
  const posResolved = positions.map(p => {
    if (p.weights) return { id: String(p.id), frame: p.frame, w: p.weights.slice(), off: p.offset ?? 0 };
    return { id: String(p.id), frame: p.frame, w: W[p.channel ?? 0].slice(), off: offVec[p.channel ?? 0] };
  });
  const posByFrame = new Map();
  for (const p of posResolved) {
    if (!posByFrame.has(p.frame)) posByFrame.set(p.frame, []);
    posByFrame.get(p.frame).push(p);
  }

  function run(az, q, wIndex, force) {
    const bits = Array.from({ length: m }, (_, k) => Math.floor(az / 2 ** k) % 2);
    const win = wIndex === undefined ? null : windows[wIndex];
    let h = initial.slice();
    let total = 0;
    const pv = new Map();
    for (let t = 0; t < frames.length; t += 1) {
      let gate = gates[t];
      const k = owner[t];
      if (k >= 0) {
        let open = bits[k] === 1;
        if (q !== undefined && k === q && win && t >= win.start && t < win.end) open = force === 1;
        if (!open) gate = { a: Array(d).fill(1), b: Array(d).fill(0) };
      }
      h = h.map((x, j) => x * gate.a[j] + gate.b[j]);
      for (const c of channels) {
        let y = offVec[c];
        for (let j = 0; j < d; j += 1) y += W[c][j] * h[j];
        total += y;
      }
      for (const p of posByFrame.get(t) ?? []) {
        let y = p.off;
        for (let j = 0; j < d; j += 1) y += p.w[j] * h[j];
        pv.set(p.id, y);
      }
    }
    return { total, probes: pv };
  }

  const weights = Array.from({ length: 2 ** m }, (_, az) => {
    let w = 1;
    for (let k = 0; k < m; k += 1) w *= (Math.floor(az / 2 ** k) % 2) ? ps[k] : 1 - ps[k];
    return w;
  });

    function intervalOf(report) {
      if (Array.isArray(report.interval)) return report.interval;
      return [report.lo ?? report.min, report.hi ?? report.max];
    }

    function momentsFor(q, wIndex, reports = []) {
      const diffs = [];
      const mask = [];
      for (let az = 0; az < 2 ** m; az += 1) {
        const on = run(az, q, wIndex, 1).total;
        const closed = run(az, q, wIndex, 0).total;
        diffs.push(on - closed);
        const nat = run(az);
        mask.push(reports.every(r => {
          const [lo, hi] = intervalOf(r);
          const v = nat.probes.get(String(r.position));
          return v >= lo && v <= hi;
        }));
      }
    let mass = 0; let mean = 0; let prob = 0;
    for (let az = 0; az < 2 ** m; az += 1) {
      if (!mask[az]) continue;
      mass += weights[az];
      prob += weights[az];
      mean += weights[az] * diffs[az];
    }
    if (mass === 0) return { feasible: false, probability: 0 };
    mean /= mass;
    let variance = 0;
    for (let az = 0; az < 2 ** m; az += 1) {
      if (!mask[az]) continue;
      variance += weights[az] * (diffs[az] - mean) ** 2;
    }
    variance /= mass;
    return { feasible: true, probability: prob, mean, variance, stddev: Math.sqrt(variance) };
  }

  return { momentsFor, run, weights, owner };
}

function randomSpec(rng) {
  const T = 1 + randInt(rng, 9);
  const d = 1 + randInt(rng, 3);
  const K = 1 + randInt(rng, 3);
  const m = 1 + randInt(rng, 3);
  const frames = [];
  for (let t = 0; t < T; t += 1) {
    frames.push({
      retention: Array.from({ length: d }, () => 0.2 + rng() * 0.8),
      injection: Array.from({ length: d }, () => (rng() - 0.5) * 4),
      ...(rng() < 0.12 ? { reset: true } : {}),
    });
  }
  const readout = {
    weights: Array.from({ length: K }, () => Array.from({ length: d }, () => (rng() - 0.5) * 4)),
    offset: Array.from({ length: K }, () => (rng() - 0.5) * 2),
  };
  const initial = Array.from({ length: d }, () => (rng() - 0.5) * 4);

  // Disjoint frame ownership via per-frame owner choice.
  const ownerOf = frames.map(() => {
    const r = rng();
    if (r < 0.35) return -1;
    return randInt(rng, m);
  });
  const switches = Array.from({ length: m }, (_, k) => {
    const pRoll = rng();
    const p = pRoll < 0.1 ? 0 : pRoll < 0.2 ? 1 : 0.05 + rng() * 0.9;
    return { id: `s${k}`, p, frames: ownerOf.map((o, t) => (o === k ? t : -1)).filter(t => t >= 0) };
  });

  const windowCount = 1 + randInt(rng, 3);
  const windows = Array.from({ length: windowCount }, (_, wi) => {
    const a = randInt(rng, T);
    const b = a + randInt(rng, T - a + 1); // may be empty
    return { id: `w${wi}`, start: a, end: Math.min(b, T) };
  });

  const positionCount = 1 + randInt(rng, 4);
  const positions = Array.from({ length: positionCount }, (_, pi) => {
    const frame = randInt(rng, T);
    if (rng() < 0.5) return { id: `p${pi}`, frame, channel: randInt(rng, K) };
    return { id: `p${pi}`, frame, weights: Array.from({ length: d }, () => (rng() - 0.5) * 4), offset: (rng() - 0.5) };
  });

  return { width: d, initial, frames, readout, switches, windows, positions };
}

function randomCuts(rng, T) {
  if (T < 2 || rng() < 0.25) return undefined; // single station when no interior cut
  const cuts = new Set();
  const n = 1 + randInt(rng, Math.min(3, T - 1));
  for (let i = 0; i < n; i += 1) cuts.add(1 + randInt(rng, T - 1));
  return [...cuts].filter(cut => cut > 0 && cut < T).sort((a, b) => a - b);
}

function approx(actual, expected, eps = 1e-9) {
  assert.ok(Number.isFinite(actual), `non-finite result ${actual}`);
  assert.ok(Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected)),
    `expected ~${expected}, got ${actual} (eps ${eps})`);
}

/* ------------------------------------------------------------------ */
/* Hand-computed canonical scenario (see task derivation).            */
/* ------------------------------------------------------------------ */

const canonical = {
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

test('canonical paired difference has hand-computed mean/variance', () => {
  const board = lib.createCentralBoard(canonical);
  const result = board.impact('s', 'w', { detail: true });
  assert.equal(result.feasible, true);
  approx(result.mean, -0.5, 0);
  approx(result.variance, 0.25, 0);
  approx(result.stddev, 0.5, 0);
  assert.deepEqual(result.distribution.map(d => [d.index, d.difference]), [[0, 0], [1, -1]]);
  // The pairing matters: resampling arms independently would give 6.25.
  const naiveIndependentVar = 2.25 + 4; // Var(T+) + Var(T-) under independent draws
  assert.ok(Math.abs(naiveIndependentVar - result.variance) > 5);
});

test('canonical evidence feasibility and posterior update', () => {
  const central = lib.createCentralBoard(canonical);
  assert.deepEqual(central.feasibility([{ position: 'p2', interval: [1.4, 1.6] }])
    .satisfying.map(x => x.index), [1]);
  assert.deepEqual(central.feasibility([{ position: 'p2', interval: [-0.1, 0.1] }])
    .satisfying.map(x => x.index), [0]);

  const updatedHigh = central.impact('s', 'w', { reports: [{ position: 'p2', interval: [1.4, 1.6] }] });
  approx(updatedHigh.mean, -1, 0);
  assert.equal(updatedHigh.variance, 0);
  assert.equal(updatedHigh.evidence.probability, 0.5);
  assert.equal(updatedHigh.evidence.satisfyingCount, 1);

  const conflict = central.impact('s', 'w', {
    reports: [
      { position: 'p0', interval: [-0.1, 0.1] }, // forces z=0
      { position: 'p2', interval: [1.4, 1.6] },    // forces z=1
    ],
  });
  assert.equal(conflict.feasible, false);
  assert.equal(conflict.evidence.probability, 0);
  assert.throws(() => central.impact('s', 'w', {
    reports: [{ position: 'p2', interval: [10, 20] }], strict: true,
  }), /common positive-probability/);
});

test('distributed handovers match central for canonical partitions', () => {
  for (const cuts of [undefined, [], [1], [2], [1, 2], [[0, 1], [1, 3]]]) {
    const handovers = lib.buildStationHandovers(canonical, cuts);
    const board = lib.assembleStationBoard(handovers, { initial: [0] });
    const unconditional = board.impact('s', 'w');
    approx(unconditional.mean, -0.5, 1e-12);
    approx(unconditional.variance, 0.25, 1e-12);

    const updated = board.impact('s', 'w', { reports: [{ position: 'p2', interval: [1.4, 1.6] }] });
    approx(updated.mean, -1, 1e-12);
    assert.equal(updated.variance, 0);

    // Local raw-slice style handover with frame tags works too.
    if (Array.isArray(cuts) && cuts.length === 1 && typeof cuts[0] === 'number') {
      const [cut] = cuts;
      const localA = lib.buildStationHandover({
        stationId: 'A', range: [0, cut], frames: canonical.frames.slice(0, cut),
        totalFrames: 3, width: 1, switches: canonical.switches, windows: canonical.windows,
        positions: canonical.positions, readout: canonical.readout,
      });
      const localB = lib.buildStationHandover({
        stationId: 'B', range: [cut, 3], frames: canonical.frames.slice(cut),
        totalFrames: 3, width: 1, switches: canonical.switches, windows: canonical.windows,
        positions: canonical.positions, readout: canonical.readout,
      });
      const localBoard = lib.assembleStationBoard([localB, localA], { initial: [0] }); // out of order
      approx(localBoard.impact('s', 'w').variance, 0.25, 1e-12);
    }
  }
});

/* ------------------------------------------------------------------ */
/* Randomized equivalence against the independent oracle.              */
/* ------------------------------------------------------------------ */

test('random plans: central, every partition and oracle agree', () => {
  const rng = makeRng(20261210);
  for (let caseIndex = 0; caseIndex < 60; caseIndex += 1) {
    const spec = randomSpec(rng);
    const oracle = oraclePlan(spec);
    const central = lib.createCentralBoard(spec);

    // A stream of reports from one true (random) unintervened realization.
    const trueAz = randInt(rng, 2 ** spec.switches.length);
    const truth = oracle.run(trueAz);
    const reportCount = 1 + randInt(rng, 3);
    const reports = [];
    for (let r = 0; r < reportCount; r += 1) {
      const pos = pick(rng, spec.positions);
      const value = truth.probes.get(String(pos.id));
      const width = (rng() < 0.7 ? 0.2 + rng() * 0.8 : 1 + rng() * 4);
      reports.push({ position: pos.id, interval: [value - width * rng(), value + width * rng()] });
    }
    // Sometimes add a deliberately conflicting report.
    if (rng() < 0.25 && spec.positions.length > 0) {
      const pos = pick(rng, spec.positions);
      reports.push({ position: pos.id, interval: [999 + rng(), 1000 + rng()] });
    }

    const partitions = [undefined, randomCuts(rng, spec.frames.length), randomCuts(rng, spec.frames.length)];
    for (const cuts of partitions) {
      const handovers = lib.buildStationHandovers(spec, cuts);
      const board = lib.assembleStationBoard(handovers, { initial: spec.initial });

      for (let q = 0; q < spec.switches.length; q += 1) {
        for (let w = 0; w < spec.windows.length; w += 1) {
          const expectedUncond = oracle.momentsFor(q, w, []);
          const gotUncond = board.impact(q, w);
          assert.equal(gotUncond.feasible, true, `case ${caseIndex} q${q} w${w} uncond`);
          approx(gotUncond.mean, expectedUncond.mean, 1e-10);
          approx(gotUncond.variance, expectedUncond.variance, 1e-9);

          const expectedEvidence = oracle.momentsFor(q, w, reports);
          const gotEvidence = board.impact(q, w, { reports });
          assert.equal(gotEvidence.feasible, expectedEvidence.feasible,
            `case ${caseIndex} q${q} w${w} evidence feasibility`);
          if (expectedEvidence.feasible) {
            approx(gotEvidence.mean, expectedEvidence.mean, 1e-9);
            approx(gotEvidence.variance, expectedEvidence.variance, 1e-8);
            approx(gotEvidence.evidence.probability, expectedEvidence.probability, 1e-9);
          }
        }
      }

      // Feasibility verdict directly.
      const verdict = board.feasibility(reports);
      const oracleVerdict = oracle.momentsFor(0, 0, reports);
      assert.equal(verdict.feasible, oracleVerdict.feasible, `case ${caseIndex} verdict`);
    }

    // Central board must agree with the same oracle too.
    for (let q = 0; q < spec.switches.length; q += 1) {
      for (let w = 0; w < spec.windows.length; w += 1) {
        const expected = oracle.momentsFor(q, w, reports);
        const got = central.impact(q, w, { reports });
        assert.equal(got.feasible, expected.feasible);
        if (expected.feasible) {
          approx(got.mean, expected.mean, 1e-10);
          approx(got.variance, expected.variance, 1e-9);
        }
      }
    }
  }
});

test('report ledger accumulates sequentially and updates impact', () => {
  const board = lib.createCentralBoard(canonical);
  board.addReport({ position: 'p2', min: 1.4, max: 1.6 });
  assert.equal(board.getReports().length, 1);
  const updated = board.impact('s', 'w');
  assert.equal(updated.mean, -1);
  board.clearReports();
  assert.equal(board.getReports().length, 0);
  approx(board.impact('s', 'w').mean, -0.5, 0);
});

test('one-shot facade supports central and distributed paths', () => {
  const reports = [{ position: 'p2', interval: [1.4, 1.6] }];
  const central = lib.reviewIntervention(canonical, 's', 'w', reports);
  assert.equal(central.mean, -1);
  const distributed = lib.reviewIntervention(canonical, 's', 'w', reports, { cuts: [1, 2] });
  assert.equal(distributed.mean, -1);
  const verdict = lib.checkReadoutReports(canonical, reports, { cuts: [1] });
  assert.equal(verdict.feasible, true);
});

/* ------------------------------------------------------------------ */
/* Handover volume stays fixed when the frame count grows.             */
/* ------------------------------------------------------------------ */

function sizeSpec(T) {
  return {
    width: 2,
    initial: [0.1, -0.2],
    frames: Array.from({ length: T }, (_, t) => ({
      retention: [0.8, 0.6], injection: [t * 0.01, -t * 0.02],
    })),
    readout: { weights: [[1, 0], [0, 1]], offset: [0.1, -0.1] },
    switches: [{ id: 'a', p: 0.7, frames: [0, 1] }],
    windows: [{ id: 'win', start: 0, end: 2 }],
    positions: [{ id: 'q0', frame: 0 }, { id: 'q1', frame: 1, channel: 1 }],
  };
}

test('single-station handover scalar size is independent of frame count', () => {
  const small = lib.buildStationHandovers(sizeSpec(6), undefined)[0];
  const large = lib.buildStationHandovers(sizeSpec(120), undefined)[0];
  assert.equal(small.scalarSize, large.scalarSize);
  assert.ok(small.scalarSize > 0);
  // The artifact must not carry raw frames.
  assert.equal('frames' in small, false);
  assert.doesNotThrow(() => JSON.stringify(small));
  // Query results still match the centralized checker for the large record.
  const board = lib.assembleStationBoard([large], { initial: [0.1, -0.2] });
  const central = lib.createCentralBoard(sizeSpec(120));
  for (const ref of [['a', 'win']]) {
    const a = board.impact(ref[0], ref[1]);
    const b = central.impact(ref[0], ref[1]);
    approx(a.mean, b.mean, 1e-12);
    approx(a.variance, b.variance, 1e-12);
  }
});

test('more stations do not change the result', () => {
  const spec = sizeSpec(40);
  const one = lib.assembleStationBoard(lib.buildStationHandovers(spec, undefined), { initial: spec.initial }).impact('a', 'win');
  const many = lib.assembleStationBoard(lib.buildStationHandovers(spec, [5, 13, 27, 33]), { initial: spec.initial }).impact('a', 'win');
  approx(many.mean, one.mean, 1e-12);
  approx(many.variance, one.variance, 1e-12);
});

test('handover package carries the fixed-width initial state for offline assembly', () => {
  const spec = sizeSpec(18); // initial [0.1, -0.2], nonzero
  const handovers = lib.buildStationHandovers(spec, [4, 11]);
  assert.deepEqual(handovers[0].initial, spec.initial);
  // Reviewer only holds the handover package: no initial argument needed.
  const offline = lib.assembleStationBoard(handovers).impact('a', 'win');
  const explicit = lib.assembleStationBoard(handovers, { initial: spec.initial }).impact('a', 'win');
  const central = lib.createCentralBoard(spec).impact('a', 'win');
  approx(offline.mean, central.mean, 1e-12);
  approx(offline.variance, central.variance, 1e-12);
  approx(offline.mean, explicit.mean, 1e-15);
});

/* ------------------------------------------------------------------ */
/* Validation and error boundaries.                                    */
/* ------------------------------------------------------------------ */

test('invalid registries are rejected', () => {
  assert.throws(() => lib.createCentralBoard({ ...canonical, switches: [{ id: 's', p: 1.4, frames: [0] }] }), RangeError);
  assert.throws(() => lib.createCentralBoard({ ...canonical, switches: [{ id: 's', p: 0.5, frames: [0, 9] }] }), RangeError);
  assert.throws(() => lib.createCentralBoard({
    ...canonical,
    switches: [
      { id: 'a', p: 0.5, frames: [0] },
      { id: 'b', p: 0.5, frames: [0] },
    ],
  }), /multiple switches/);
  assert.throws(() => lib.createCentralBoard({ ...canonical, windows: [{ id: 'w', start: 1, end: 9 }] }), RangeError);
  assert.throws(() => lib.createCentralBoard({ ...canonical, positions: [{ id: 'x', frame: 9 }] }), RangeError);
  assert.throws(() => lib.createCentralBoard({ ...canonical, width: 0 }), RangeError);
  const board = lib.createCentralBoard(canonical);
  assert.throws(() => board.impact('nope', 'w'), /unknown switch/);
  assert.throws(() => board.impact('s', 'nope'), /unknown intervention window/);
  assert.throws(() => board.addReport({ position: 'ghost', interval: [0, 1] }), /unregistered readout position/);
  assert.throws(() => board.addReport({ position: 'p0', interval: [2, 1] }), /invalid readout interval/);
});

test('partition validation rejects gaps and bad cuts', () => {
  assert.throws(() => lib.splitStationRanges(5, [0, 3]), /interior/);
  assert.throws(() => lib.splitStationRanges(5, [5]), /interior/);
  assert.throws(() => lib.splitStationRanges(5, [[0, 2], [3, 5]]), /abut/);
  assert.throws(() => lib.splitStationRanges(5, [[0, 2], [2, 4]]), /cover/);
  assert.throws(() => lib.buildStationHandovers(canonical, [[0, 1], [2, 3]]), /abut/);
  assert.throws(() => lib.buildStationHandovers(canonical, [[0, 1], [1, 2]]), /cover/);
  assert.throws(() => lib.assembleStationBoard([]), /at least one/);
});

test('assembled handovers must agree on the registry', () => {
  const h = lib.buildStationHandovers(canonical, [1]);
  const tampered = JSON.parse(JSON.stringify(h[0]));
  tampered.width = 9;
  assert.throws(() => lib.assembleStationBoard([tampered, h[1]], { initial: [0] }), /width/);

  const mismatch = JSON.parse(JSON.stringify(h[0]));
  mismatch.switches[0].p = 0.25;
  assert.throws(() => lib.assembleStationBoard([mismatch, h[1]], { initial: [0] }), /switch registry/);
});

test('local handover style validates frame coverage', () => {
  assert.throws(() => lib.buildStationHandover({
    range: [0, 3], frames: canonical.frames.slice(0, 2), totalFrames: 3, width: 1,
    switches: [], windows: [], positions: [], readout: { weights: [] },
  }), /exactly cover/);
});

test('edge probabilities 0 and 1 keep exact feasibility', () => {
  const spec = {
    width: 1, initial: [0],
    frames: [{ retention: [1], injection: [1] }, { retention: [1], injection: [1] }],
    readout: { weights: [[1]] },
    switches: [
      { id: 'alwaysOff', p: 0, frames: [0] },
      { id: 'alwaysOn', p: 1, frames: [1] },
    ],
    windows: [{ id: 'w', start: 0, end: 2 }],
    positions: [{ id: 'q', frame: 1 }],
  };
  const board = lib.createCentralBoard(spec);
  // t0 owned by alwaysOff (p=0): closed -> h0 = 0. t1 owned by alwaysOn
  // (p=1): active with a=1,b=1 -> h1 = 1.
  assert.equal(board.feasibility([{ position: 'q', interval: [1, 1] }]).feasible, true);
  assert.equal(board.feasibility([{ position: 'q', interval: [3, 3] }]).feasible, false);
  const impact = board.impact('alwaysOff', 'w');
  assert.equal(impact.feasible, true);
  assert.ok(Number.isFinite(impact.mean));
  // The alwaysOff switch is forced inside the whole-record window; its own
  // draw is degenerate (p=0), so the paired difference is deterministic.
  assert.equal(impact.variance, 0);
});
