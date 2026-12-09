import { raggedOffsets } from './ragged.js';
import { blockedScan } from './blocked.js';
import { vector } from './vector.js';
export function scanBatch(gates, lengths, initials, blockSize) {
  if (initials.length !== lengths.length) throw new RangeError('wrong number of initial states');
  const offsets = raggedOffsets(lengths, gates.length);
  const width = gates[0]?.retention.length ?? initials[0]?.length ?? 0;
  return initials.map((initial, row) => blockedScan(gates.slice(offsets[row], offsets[row + 1]),
    vector(initial, width, 'initial'), blockSize));
}
