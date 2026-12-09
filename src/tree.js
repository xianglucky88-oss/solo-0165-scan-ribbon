import { compose } from './compose.js';
export function buildTree(gates, lo = 0, hi = gates.length) {
  if (lo === hi) return null;
  if (hi - lo === 1) return { lo, hi, summary: gates[lo], left: null, right: null };
  const middle = Math.floor((lo + hi) / 2);
  const left = buildTree(gates, lo, middle);
  const right = buildTree(gates, middle, hi);
  return { lo, hi, summary: compose(left.summary, right.summary), left, right };
}
