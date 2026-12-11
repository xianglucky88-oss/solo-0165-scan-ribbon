import { batchNormalize, checkEpsilon, checkWidth } from './batchnorm.js';
import { momentTime, normalizeNodeId, normalizeTimes } from './moment.js';
import { vector } from './vector.js';

const PENDING = 'pending';
const READY = 'ready';
const EMPTY = 'empty';

// Cross-node batch normalization coordinator.
//
// The coordinator only exchanges numeric moment vectors and missing-frame
// declarations. Input gates and per-sequence states stay inside the node
// agents. Each global moment is an independent state machine:
//
//   pending -> ready  (every expected node answered; at least one frame)
//   pending -> empty  (every expected node declared missing, or no node
//                      is scheduled at the moment)
//
// A slow report for one moment never blocks another moment whose cohort is
// already complete.
export class CrossNodeBatch {
  #width;
  #epsilon;
  #plannedTimes;
  #grid; // Set of declared moment labels, or null for an open (lazy) batch
  #nodes = new Map(); // id -> { id, slots: Set<number> | null } in registration order
  #moments = new Map(); // time -> moment record
  #onResolve;

  constructor(widthOrOptions, maybeEpsilon, maybeOptions) {
    const options = widthOrOptions && typeof widthOrOptions === 'object'
      ? widthOrOptions
      : { width: widthOrOptions, epsilon: maybeEpsilon, ...(maybeOptions ?? {}) };

    this.#width = checkWidth(options.width);
    this.#epsilon = checkEpsilon(options.epsilon);

    // Optional per-moment roster: { [time]: [nodeId, ...] }. It is merged
    // with the explicit time grid and with the node/slot declarations.
    const expectationSlots = new Map(); // nodeId -> Set<time>
    const expectationTimes = new Set();
    if (options.expectations && typeof options.expectations === 'object') {
      for (const [key, ids] of Object.entries(options.expectations)) {
        const t = momentTime(Number(key), 'expected moment');
        expectationTimes.add(t);
        if (!Array.isArray(ids)) throw new RangeError('invalid moment expectations');
        for (const id of ids) {
          const nodeId = normalizeNodeId(id);
          if (!expectationSlots.has(nodeId)) expectationSlots.set(nodeId, new Set());
          expectationSlots.get(nodeId).add(t);
        }
      }
    }

    const declaredTimes = normalizeTimes(options.times ?? options.moments);
    this.#plannedTimes = [...new Set([...declaredTimes, ...expectationTimes])].sort((a, b) => a - b);
    this.#grid = this.#plannedTimes.length > 0 ? new Set(this.#plannedTimes) : null;
    this.#onResolve = typeof options.onResolve === 'function' ? options.onResolve : null;

    for (const t of this.#plannedTimes) this.#ensureMoment(t);
    for (const node of options.nodes ?? []) this.registerNode(node);
    for (const [id, slots] of expectationSlots) {
      if (!this.#nodes.has(id)) this.registerNode({ id, slots: [...slots] });
    }
  }

  get width() {
    return this.#width;
  }

  get epsilon() {
    return this.#epsilon;
  }

  get nodeIds() {
    return [...this.#nodes.keys()];
  }

  // Every moment known to the batch: planned grid plus moments created by
  // arrivals, sorted ascending.
  get times() {
    return [...this.#moments.keys()].sort((a, b) => a - b);
  }

  registerNode(node) {
    const descriptor = typeof node === 'string' || typeof node === 'number'
      ? { id: node }
      : (node ?? {});
    const id = normalizeNodeId(descriptor.id ?? descriptor.node ?? `node-${this.#nodes.size}`);
    if (this.#nodes.has(id)) throw new RangeError(`duplicate node ${String(id)}`);
    const rawSlots = descriptor.slots ?? descriptor.times ?? descriptor.moments ?? null;
    let slots = null;
    if (rawSlots !== null && rawSlots !== undefined) {
      if (!Array.isArray(rawSlots)) throw new RangeError('invalid node moment slots');
      slots = new Set(rawSlots.map(t => momentTime(t, 'node slot')));
    }
    this.#nodes.set(id, { id, slots });
    return this;
  }

  #ensureMoment(time) {
    let record = this.#moments.get(time);
    if (!record) {
      record = { time, responses: new Map(), status: PENDING, result: null };
      this.#moments.set(time, record);
    }
    return record;
  }

  #expects(node, time) {
    return node.slots === null ? true : node.slots.has(time);
  }

  #expectedIds(time) {
    return [...this.#nodes.values()].filter(node => this.#expects(node, time)).map(node => node.id);
  }

  #requireMoment(time) {
    const t = momentTime(time);
    const record = this.#moments.get(t);
    if (!record) throw new RangeError(`unknown moment ${t}`);
    return { t, record };
  }

  #submit(nodeId, time, kind, value) {
    const id = normalizeNodeId(nodeId);
    const node = this.#nodes.get(id);
    if (!node) throw new RangeError(`unknown node ${String(id)}`);
    const t = momentTime(time);
    if (this.#grid && !this.#grid.has(t)) throw new RangeError(`unknown moment ${t}`);
    const record = this.#ensureMoment(t);
    if (record.status !== PENDING) {
      throw new RangeError(`moment ${t} already finalized as ${record.status}`);
    }
    if (!this.#expects(node, t)) throw new RangeError(`node ${String(id)} is not scheduled at moment ${t}`);
    if (record.responses.has(id)) throw new RangeError(`duplicate report from node ${String(id)} at moment ${t}`);
    if (kind === 'frame') {
      record.responses.set(id, { kind: 'frame', value: vector(value, this.#width, 'report vector') });
    } else {
      record.responses.set(id, { kind: 'missing' });
    }
    this.#evaluate(record);
    return this.query(t);
  }

  // Submit a frame's gated candidate vector at a moment.
  submitFrame(nodeId, time, value) {
    return this.#submit(nodeId, time, 'frame', value);
  }

  // Submit an explicit missing-frame declaration at a moment.
  submitMissing(nodeId, time) {
    return this.#submit(nodeId, time, 'missing');
  }

  // Verbose/alias spellings for the report vocabulary.
  reportFrame(nodeId, time, value) {
    return this.submitFrame(nodeId, time, value);
  }

  reportMissing(nodeId, time) {
    return this.submitMissing(nodeId, time);
  }

  declareMissing(nodeId, time) {
    return this.submitMissing(nodeId, time);
  }

  // Feed a single arrival event object:
  //   { kind: 'frame', node, time, value }
  //   { kind: 'missing', node, time }
  // Aliases accepted: type for kind, nodeId/id for node, at/t/moment for
  // time, vector/data/frame for the reported vector.
  ingest(event = {}) {
    const nodeId = event.node ?? event.nodeId ?? event.id;
    const time = event.time ?? event.at ?? event.t ?? event.moment;
    const kind = event.kind ?? event.type;
    if (kind === 'missing' || event.missing === true) {
      return this.submitMissing(nodeId, time);
    }
    const value = event.value ?? event.vector ?? event.data ?? event.frame;
    return this.submitFrame(nodeId, time, value);
  }

  // Declare (or extend) the expected roster for one moment before reports
  // arrive. Registered nodes gain this moment in their slot set.
  expect(time, nodeIds) {
    const t = momentTime(time);
    if (!this.#grid) this.#grid = new Set();
    this.#grid.add(t);
    if (!this.#plannedTimes.includes(t)) {
      this.#plannedTimes = [...this.#plannedTimes, t].sort((a, b) => a - b);
    }
    this.#ensureMoment(t);
    for (const rawId of Array.isArray(nodeIds) ? nodeIds : [nodeIds]) {
      const id = normalizeNodeId(rawId);
      let node = this.#nodes.get(id);
      if (!node) {
        this.registerNode({ id, slots: [t] });
      } else if (node.slots !== null) {
        node.slots.add(t);
      }
    }
    return this.query(t);
  }

  #evaluate(record) {
    if (record.status !== PENDING) return;
    const expected = this.#expectedIds(record.time);
    const responded = expected.filter(id => record.responses.has(id));
    if (expected.length === 0) {
      this.#finalizeEmpty(record, expected);
      return;
    }
    if (responded.length < expected.length) return; // still waiting for reports
    this.#finalize(record, expected);
  }

  #rosterResponses(record, expected) {
    // Roster (registration) order, independent of arrival order, so the
    // reduction order matches the centralized inference exactly.
    const frames = [];
    const missing = [];
    for (const id of expected) {
      const response = record.responses.get(id);
      if (!response) continue;
      if (response.kind === 'frame') frames.push({ id, value: response.value });
      else missing.push(id);
    }
    return { frames, missing };
  }

  #finalizeEmpty(record, expected) {
    const { missing } = this.#rosterResponses(record, expected);
    record.status = EMPTY;
    record.result = {
      time: record.time,
      status: EMPTY,
      expected: expected.slice(),
      frames: [],
      missing: missing.slice(),
      count: 0,
      mean: null,
      variance: null,
      scale: null,
      outputs: {},
    };
    this.#emit(record);
  }

  #finalize(record, expected) {
    const { frames, missing } = this.#rosterResponses(record, expected);
    if (frames.length === 0) {
      this.#finalizeEmpty(record, expected);
      return;
    }
    const normalized = batchNormalize(frames.map(entry => entry.value), this.#epsilon, this.#width);
    const outputs = {};
    frames.forEach((entry, i) => {
      outputs[entry.id] = normalized.normalized[i].slice();
    });
    record.status = READY;
    record.result = {
      time: record.time,
      status: READY,
      expected: expected.slice(),
      frames: frames.map(entry => entry.id),
      missing: missing.slice(),
      count: frames.length,
      mean: normalized.mean.slice(),
      variance: normalized.variance.slice(),
      scale: normalized.scale.slice(),
      outputs,
    };
    this.#emit(record);
  }

  #emit(record) {
    if (this.#onResolve) this.#onResolve(this.query(record.time));
  }

  status(time) {
    const { record } = this.#requireMoment(time);
    this.#evaluate(record);
    return record.status;
  }

  isReady(time) {
    return this.status(time) === READY;
  }

  isEmpty(time) {
    return this.status(time) === EMPTY;
  }

  isPending(time) {
    return this.status(time) === PENDING;
  }

  // Full JSON-safe query snapshot. Pending moments report the expected set
  // and the nodes still awaited; resolved moments carry statistics and the
  // normalized output vectors keyed by node id.
  query(time) {
    const { t, record } = this.#requireMoment(time);
    this.#evaluate(record);
    const expected = this.#expectedIds(t);
    const waiting = expected.filter(id => !record.responses.has(id));
    if (record.status === PENDING || !record.result) {
      const frames = [];
      const missing = [];
      for (const id of this.#nodes.keys()) {
        const response = record.responses.get(id);
        if (!response) continue;
        if (response.kind === 'frame') frames.push(id);
        else missing.push(id);
      }
      return {
        time: t,
        status: PENDING,
        expected: expected.slice(),
        waiting,
        frames,
        missing,
        count: 0,
        mean: null,
        variance: null,
        scale: null,
        outputs: {},
      };
    }
    const result = record.result;
    return {
      time: result.time,
      status: result.status,
      expected: result.expected.slice(),
      waiting: [],
      frames: result.frames.slice(),
      missing: result.missing.slice(),
      count: result.count,
      mean: result.mean?.slice() ?? null,
      variance: result.variance?.slice() ?? null,
      scale: result.scale?.slice() ?? null,
      outputs: Object.fromEntries(Object.entries(result.outputs).map(([id, row]) => [id, row.slice()])),
    };
  }

  // Normalized outputs for a ready moment, keyed by node id; empty map while
  // the moment is still pending or confirmed empty.
  outputs(time) {
    return this.query(time).outputs;
  }

  snapshots() {
    return this.times.map(t => this.query(t));
  }

  pendingTimes() {
    return this.times.filter(t => this.status(t) === PENDING);
  }

  readyTimes() {
    return this.times.filter(t => this.status(t) === READY);
  }

  emptyTimes() {
    return this.times.filter(t => this.status(t) === EMPTY);
  }

  // True once every known moment has reached ready or empty.
  isComplete() {
    return this.times.every(t => this.status(t) !== PENDING);
  }
}

export const CrossNodeCoordinator = CrossNodeBatch;
export const BatchNormCoordinator = CrossNodeBatch;
export const CrossNodeBatchNorm = CrossNodeBatch;
export const GatedBatchNormCoordinator = CrossNodeBatch;
