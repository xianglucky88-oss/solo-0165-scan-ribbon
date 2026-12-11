import { summarize } from './summarize.js';

function collect(node, lo, hi, out) {
  if (!node || hi <= node.lo || lo >= node.hi) return;
  if (node.left === null) { out.push(node.gate); return; }
  collect(node.left, lo, hi, out);
  collect(node.right, lo, hi, out);
}

// Return the summary of [lo, hi). The covered leaves are folded in chronological
// order rather than by reusing internal metadata, so the reported retention and
// injection match a chronological fold of exactly those frames (the same
// rounding the scalar recurrence sees). The ordered steps travel with it.
export function query(node, lo, hi, width) {
  const gates = [];
  if (hi > lo) collect(node, lo, hi, gates);
  return summarize(gates, width);
}
