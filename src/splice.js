import { interval } from './interval.js';
import { replay } from './replay.js';
export function spliceReplay(gates, original, initial, start, replacement) {
  interval(start, start + replacement.length, gates.length);
  if (original.length !== gates.length) throw new RangeError('incomplete previous replay');
  if (replacement.length === 0) return original.map(row => row.slice());
  const newGates = replacement.concat(gates.slice(start + replacement.length));
  return original.slice(0, start).map(row => row.slice()).concat(replay(newGates, original[start - 1] ?? initial));
}
