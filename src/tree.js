import { compose } from './compose.js';

// Build an ordered binary tree over the frames. Leaves hold the individual
// gates; internal nodes hold the composed summary of their whole range, so a
// revision only recomputes one root-to-leaf path (see `replace`).
//
// Composing metadata can overflow even when the actual recurrence stays finite;
// `compose` never throws, and evaluation goes through the ordered leaves (see
// `query` and `applyGate`).
export function buildTree(gates, lo = 0, hi = gates.length) {
  if (lo === hi) return null;
  if (hi - lo === 1) return { lo, hi, gate: gates[lo], summary: gates[lo], left: null, right: null };
  const middle = Math.floor((lo + hi) / 2);
  const left = buildTree(gates, lo, middle);
  const right = buildTree(gates, middle, hi);
  return { lo, hi, gate: undefined, summary: compose(left.summary, right.summary), left, right };
}
