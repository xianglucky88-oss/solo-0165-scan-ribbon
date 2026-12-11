import { vector } from './vector.js';
import { applyGate } from './apply.js';
import { checkWidth } from './batchnorm.js';
import { crossFrame, missingTime } from './crossframe.js';

// A node owns its input frames (gated scan definitions) and its per-sequence
// state. Only the gated candidate vector produced at a frame moment leaves
// the node; the coordinator never sees the gates or the state.
//
// Schedule entries are keyed by global moment:
//   { kind: 'frame', gate }   -> advance the local gated recurrence
//   { kind: 'missing' }        -> no frame; the state is carried unchanged
export class CrossNodeAgent {
  #id;
  #width;
  #state;
  #schedule = new Map();

  constructor(descriptor = {}, width) {
    const w = checkWidth(width ?? descriptor.width);
    this.#width = w;
    this.#id = descriptor.id ?? descriptor.node ?? `node`;
    this.#state = vector(descriptor.initial ?? descriptor.state, w, 'node initial state');

    for (const raw of descriptor.frames ?? []) {
      const { time, gate } = crossFrame(raw, w);
      if (this.#schedule.has(time)) throw new RangeError(`duplicate frame at moment ${time}`);
      this.#schedule.set(time, { kind: 'frame', gate });
    }
    for (const entry of descriptor.missing ?? []) {
      const time = missingTime(entry);
      if (this.#schedule.has(time)) throw new RangeError(`conflicting declaration at moment ${time}`);
      this.#schedule.set(time, { kind: 'missing' });
    }
  }

  get id() {
    return this.#id;
  }

  get width() {
    return this.#width;
  }

  // A copy of the current per-sequence state.
  get state() {
    return this.#state.slice();
  }

  // Moments this node is expected to answer at, in ascending order.
  scheduleTimes() {
    return [...this.#schedule.keys()].sort((a, b) => a - b);
  }

  expects(time) {
    return this.#schedule.has(time);
  }

  slotAt(time) {
    return this.#schedule.get(time) ?? null;
  }

  // Produce the report for moment `time` from the current state without
  // mutating it. Returns null when the node has no slot at that moment
  // (the sequence is not active there, e.g. it already ended).
  report(time) {
    const slot = this.#schedule.get(time);
    if (!slot) return null;
    if (slot.kind === 'missing') return { kind: 'missing', node: this.#id, time };
    // Reset frames already carry effective retention zero, so the original
    // reset meaning is preserved and the previous state cannot influence
    // this candidate.
    const value = applyGate(slot.gate, this.#state);
    return { kind: 'frame', node: this.#id, time, value };
  }

  // Absorb the coordinator's normalized output for a frame moment as the
  // next state. Missing (and unscheduled) moments keep the prior state.
  settle(time, normalized) {
    const slot = this.#schedule.get(time);
    if (slot && slot.kind === 'frame') {
      if (!Array.isArray(normalized)) throw new RangeError('missing normalized output for frame');
      this.#state = vector(normalized, this.#width, 'cross-node normalized state');
    }
    return this.#state.slice();
  }
}

// Alias matching the distributed-node vocabulary.
export const NodeAgent = CrossNodeAgent;
