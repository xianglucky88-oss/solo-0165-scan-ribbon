import { applyGate } from './apply.js';
import { bounds } from './bounds.js';
import { handover } from './handover.js';
import { compatibleOrders } from './orders.js';
import { addPrecedence } from './precedence.js';
import { vector } from './vector.js';
import { verdict } from './verdict.js';
function digestOf(raw, width) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RangeError('invalid segment');
  }
  const retention = vector(raw.retention, width, 'retention');
  if (retention.some(x => x < 0 || x > 1)) throw new RangeError('retention outside [0,1]');
  const injection = vector(raw.injection, width, 'injection');
  const threshold = (values, label) => {
    if (!Array.isArray(values) || values.length !== width
        || values.some(x => typeof x !== 'number' || Number.isNaN(x))) {
      throw new RangeError(`invalid ${label}`);
    }
    return values.slice();
  };
  return {
    retention,
    injection,
    below: threshold(raw.below, 'below threshold'),
    above: threshold(raw.above, 'above threshold'),
  };
}
export class OrderReview {
  #width; #limit; #sequences;
  constructor(spec) {
    const { width, sequences, maxOrders = 100000 } = spec;
    if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid hidden width');
    if (!Number.isSafeInteger(maxOrders) || maxOrders < 1) throw new RangeError('invalid order limit');
    if (!Array.isArray(sequences)) throw new RangeError('invalid sequences');
    this.#width = width;
    this.#limit = maxOrders;
    this.#sequences = sequences.map(entry => {
      const [lower, upper] = bounds(entry.lower, entry.upper, width);
      const initial = vector(entry.initial, width, 'initial');
      if (!Array.isArray(entry.segments) || entry.segments.length === 0) {
        throw new RangeError('sequence has no segments');
      }
      const digests = entry.segments.map(segment =>
        Array.isArray(segment) ? handover(segment, width, lower, upper) : digestOf(segment, width));
      return { initial, digests, edges: [] };
    });
  }
  confirm(sequence, before, after) {
    if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence >= this.#sequences.length) {
      throw new RangeError('invalid sequence');
    }
    const entry = this.#sequences[sequence];
    addPrecedence(entry.edges, entry.digests.length, before, after);
  }
  assess() {
    return {
      sequences: this.#sequences.map(entry => {
        const orders = compatibleOrders(entry.digests.length, entry.edges, this.#limit);
        return verdict(orders.map(order => {
          let state = entry.initial;
          let violated = false;
          for (const index of order) {
            const segment = entry.digests[index];
            if (state.some((x, i) => x < segment.below[i] || x > segment.above[i])) violated = true;
            state = applyGate(segment, state);
          }
          return { violated, tail: state };
        }));
      }),
    };
  }
}
