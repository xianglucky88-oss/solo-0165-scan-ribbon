import { applyGate } from './apply.js';
import { bounds } from './bounds.js';
import { compile } from './compile.js';
import { compatibleOrders } from './orders.js';
import { addPrecedence } from './precedence.js';
import { vector } from './vector.js';
import { verdict } from './verdict.js';
export function centralReview(spec) {
  const { width, sequences, relations = [], maxOrders = 100000 } = spec;
  if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid hidden width');
  if (!Number.isSafeInteger(maxOrders) || maxOrders < 1) throw new RangeError('invalid order limit');
  if (!Array.isArray(sequences)) throw new RangeError('invalid sequences');
  const rows = sequences.map(entry => {
    const [lower, upper] = bounds(entry.lower, entry.upper, width);
    const initial = vector(entry.initial, width, 'initial');
    if (!Array.isArray(entry.segments) || entry.segments.length === 0) {
      throw new RangeError('sequence has no segments');
    }
    const segments = entry.segments.map(frames => {
      if (!Array.isArray(frames) || frames.length === 0) throw new RangeError('empty segment');
      return compile(frames, width);
    });
    return { initial, lower, upper, segments, edges: [] };
  });
  for (const relation of relations) {
    if (!Array.isArray(relation) || relation.length !== 3) throw new RangeError('invalid precedence');
    const [sequence, before, after] = relation;
    if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence >= rows.length) {
      throw new RangeError('invalid sequence');
    }
    addPrecedence(rows[sequence].edges, rows[sequence].segments.length, before, after);
  }
  return {
    sequences: rows.map(row => {
      const orders = compatibleOrders(row.segments.length, row.edges, maxOrders);
      return verdict(orders.map(order => {
        let state = row.initial;
        let violated = false;
        for (const index of order) {
          for (const gate of row.segments[index]) {
            state = applyGate(gate, state);
            if (state.some((x, i) => x < row.lower[i] || x > row.upper[i])) violated = true;
          }
        }
        return { violated, tail: state };
      }));
    }),
  };
}
