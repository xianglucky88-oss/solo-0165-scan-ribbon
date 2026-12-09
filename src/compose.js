import { applyGate } from './apply.js';
export function compose(earlier, later) {
  return {
    retention: earlier.retention.map((x, i) => x * later.retention[i]),
    injection: applyGate(later, earlier.injection),
  };
}
