import { applyGate } from './apply.js';
export function blockCarries(summaries, initial) {
  let carry = initial;
  return summaries.map(summary => {
    const start = carry;
    carry = applyGate(summary, carry);
    return start;
  });
}
