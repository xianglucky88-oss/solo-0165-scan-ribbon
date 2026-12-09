import { gate } from './gate.js';
import { afterBoundary } from './boundary.js';
export function frame(raw, width) {
  if (raw.reset !== undefined && typeof raw.reset !== 'boolean') throw new RangeError('invalid reset');
  return afterBoundary(gate(raw, width), raw.reset);
}
