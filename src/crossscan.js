import { CrossNodeAgent } from './node.js';
import { CrossNodeBatch } from './coordinator.js';
import { batchNormalize, checkEpsilon, checkWidth } from './batchnorm.js';
import { normalizeTimes } from './moment.js';

function prepareSpec(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new RangeError('cross-node batch spec must be an object');
  }
  const width = checkWidth(spec.width);
  const epsilon = checkEpsilon(spec.epsilon);
  const rawNodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  if (rawNodes.length === 0) throw new RangeError('cross-node batch requires at least one node');

  const descriptors = rawNodes.map((node, i) => ({
    ...(node && typeof node === 'object' ? node : { initial: node }),
    id: node?.id ?? node?.node ?? `node-${i}`,
  }));

  let times = normalizeTimes(spec.times ?? spec.moments);
  const declared = new Set();
  for (const descriptor of descriptors) {
    for (const raw of descriptor.frames ?? []) declared.add(raw.at ?? raw.time ?? raw.t);
    for (const entry of descriptor.missing ?? []) {
      declared.add(typeof entry === 'object' ? (entry.at ?? entry.time ?? entry.t) : entry);
    }
  }
  if (times.length === 0) {
    times = normalizeTimes([...declared].map(Number));
  } else {
    const grid = new Set(times);
    for (const value of declared) {
      const t = Number(value);
      if (!Number.isSafeInteger(t) || t < 0 || !grid.has(t)) {
        throw new RangeError(`scheduled moment ${String(value)} is outside the batch time grid`);
      }
    }
  }
  return { width, epsilon, times, descriptors };
}

function resolveMoment(time, epsilon, width, expectedIds, frameEntries, missingIds) {
  if (frameEntries.length === 0) {
    return {
      time, status: 'empty', expected: expectedIds.slice(), waiting: [],
      frames: [], missing: missingIds.slice(), count: 0,
      mean: null, variance: null, scale: null, outputs: {},
    };
  }
  const normalized = batchNormalize(frameEntries.map(entry => entry.value), epsilon, width);
  const outputs = {};
  frameEntries.forEach((entry, i) => {
    outputs[entry.id] = normalized.normalized[i].slice();
  });
  return {
    time, status: 'ready', expected: expectedIds.slice(), waiting: [],
    frames: frameEntries.map(entry => entry.id),
    missing: missingIds.slice(), count: frameEntries.length,
    mean: normalized.mean.slice(), variance: normalized.variance.slice(),
    scale: normalized.scale.slice(), outputs,
  };
}

function emptyHistories(agents) {
  const states = {};
  const outputs = {};
  for (const agent of agents) {
    states[agent.id] = [];
    outputs[agent.id] = [];
  }
  return { states, outputs };
}

// Centralized reference: all node frames and states are available in one
// process. Moments advance in order: each node's gated candidate is computed
// from the state carried from the previous moment, the cohort is normalized
// with shared population statistics, and the normalized outputs become the
// nodes' next states before the next moment is evaluated.
export function crossBatchScan(spec) {
  const { width, epsilon, times, descriptors } = prepareSpec(spec);
  const agents = descriptors.map(descriptor => new CrossNodeAgent(descriptor, width));
  const snapshots = [];
  const { states, outputs } = emptyHistories(agents);

  for (const t of times) {
    const expectedIds = [];
    const frameEntries = [];
    const missingIds = [];
    for (const agent of agents) {
      if (!agent.expects(t)) continue;
      expectedIds.push(agent.id);
      const report = agent.report(t);
      if (report.kind === 'missing') missingIds.push(agent.id);
      else frameEntries.push({ id: agent.id, value: report.value });
    }

    const snapshot = resolveMoment(t, epsilon, width, expectedIds, frameEntries, missingIds);
    snapshots.push(snapshot);

    // Distribute normalized outputs as the next per-sequence states.
    // Missing/unscheduled slots are preserved inside the agent.
    for (const agent of agents) {
      const normalized = snapshot.outputs[agent.id] ?? null;
      agent.settle(t, normalized);
      states[agent.id].push(agent.state);
      outputs[agent.id].push(normalized ? normalized.slice() : null);
    }
  }

  return { width, epsilon, times: times.slice(), nodeIds: agents.map(a => a.id), states, outputs, moments: snapshots };
}

export const centralCrossScan = crossBatchScan;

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

// Arrival-driven execution through CrossNodeBatch. Moments still advance in
// time order because a node's next gated candidate needs the previous
// moment's normalized state; within each moment the node reports are
// submitted in the order produced by `options.permute` (or a deterministic
// shuffle), exercising out-of-order arrival.
export function runCrossNode(spec, options = {}) {
  const { width, epsilon, times, descriptors } = prepareSpec(spec);
  const agents = descriptors.map(descriptor => new CrossNodeAgent(descriptor, width));
  const coordinator = new CrossNodeBatch(width, epsilon, {
    times,
    nodes: agents.map(agent => ({ id: agent.id, slots: agent.scheduleTimes() })),
  });
  const random = options.seed === undefined ? null : mulberry32(options.seed);
  const arrivals = [];
  const snapshots = [];
  const { states, outputs } = emptyHistories(agents);

  const orderFor = (t, active) => {
    const ids = active.map(entry => entry.agent.id);
    if (typeof options.permute === 'function') return options.permute(t, ids.slice(), active) ?? ids;
    if (options.order && Object.hasOwn(options.order, t)) return options.order[t].slice();
    if (options.shuffle) {
      const rng = random ?? Math.random;
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
    }
    return ids;
  };

  for (const t of times) {
    const active = [];
    for (const agent of agents) {
      const report = agent.report(t);
      if (report) active.push({ agent, report });
    }
    const byId = new Map(active.map(entry => [entry.agent.id, entry]));
    for (const id of orderFor(t, active)) {
      const entry = byId.get(id);
      if (!entry) throw new RangeError(`permuted order references inactive node ${String(id)}`);
      const { agent, report } = entry;
      if (report.kind === 'missing') {
        coordinator.submitMissing(agent.id, t);
      } else {
        coordinator.submitFrame(agent.id, t, report.value);
      }
      arrivals.push({ time: t, node: agent.id, kind: report.kind });
    }

    const snapshot = coordinator.query(t);
    snapshots.push(snapshot);
    for (const agent of agents) {
      const normalized = snapshot.outputs[agent.id] ?? null;
      agent.settle(t, normalized);
      states[agent.id].push(agent.state);
      outputs[agent.id].push(normalized ? normalized.slice() : null);
    }
  }

  return {
    width, epsilon, times: times.slice(), nodeIds: agents.map(a => a.id),
    states, outputs, moments: snapshots, coordinator, arrivals,
  };
}

// Compact form: crossNodeBatchNorm(nodes, { width, epsilon, times }).
export function crossNodeBatchNorm(nodes, options = {}) {
  if (Array.isArray(nodes)) return crossBatchScan({ ...options, nodes });
  return crossBatchScan(nodes);
}

export const gatedBatchNorm = crossBatchScan;
export const crossBatchNorm = crossNodeBatchNorm;
export const crossNodeScan = crossBatchScan;
export const runCrossNodeBatch = runCrossNode;
export const crossNodeBatchInference = crossBatchScan;
