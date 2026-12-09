import { blockedScan } from './blocked.js';
import { replay } from './replay.js';
export function drift(gates, initial, blockSize) {
  const reference = replay(gates, initial);
  let maxAbsolute = 0;
  for (const [i, row] of blockedScan(gates, initial, blockSize).entries()) {
    for (const [j, value] of row.entries()) maxAbsolute = Math.max(maxAbsolute, Math.abs(value - reference[i][j]));
  }
  return { maxAbsolute, compared: reference.length * initial.length };
}
