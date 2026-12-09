import { cursor } from './cursor.js';
import { blockedScan } from './blocked.js';
export function advance(checkpoint, offset, gates, blockSize) {
  if (checkpoint.offset !== offset) throw new RangeError('chunk does not abut cursor');
  const states = blockedScan(gates, checkpoint.hidden, blockSize);
  return { states, checkpoint: cursor(offset + gates.length, states.at(-1) ?? checkpoint.hidden) };
}
