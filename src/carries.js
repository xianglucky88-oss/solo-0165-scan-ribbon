import { applyGate } from './apply.js';

export function blockCarries(summaries, initial) {
  let carry = initial;
  return summaries.map(summary => {
    const start = carry;
    // A block summary carries its ordered steps, so applying it replays those
    // steps from the carry. That reproduces the scalar recurrence exactly: no
    // composed-offset rounding, no spurious overflow, no lost small differences.
    carry = applyGate(summary, carry);
    return start;
  });
}
