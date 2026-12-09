import { vector } from './vector.js';
export function gate(raw, width) {
  const retention = vector(raw.retention, width, 'retention');
  if (retention.some(x => x < 0 || x > 1)) throw new RangeError('retention outside [0,1]');
  return { retention, injection: vector(raw.injection, width, 'injection') };
}
