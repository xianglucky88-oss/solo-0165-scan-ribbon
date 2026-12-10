import { compose } from './compose.js';
import { identity } from './identity.js';
export function segmentDigest(gates, lower, upper) {
  if (gates.length === 0) throw new RangeError('empty segment');
  const width = lower.length;
  let prefix = identity(width);
  const below = Array(width).fill(-Infinity);
  const above = Array(width).fill(Infinity);
  for (const gate of gates) {
    prefix = compose(prefix, gate);
    for (let i = 0; i < width; i += 1) {
      const scale = prefix.retention[i];
      const offset = prefix.injection[i];
      if (scale === 0) {
        if (offset < lower[i]) below[i] = Infinity;
        if (offset > upper[i]) above[i] = -Infinity;
      } else {
        below[i] = Math.max(below[i], (lower[i] - offset) / scale);
        above[i] = Math.min(above[i], (upper[i] - offset) / scale);
      }
    }
  }
  return { retention: prefix.retention, injection: prefix.injection, below, above };
}
