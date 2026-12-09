import { partition } from './partition.js';
import { summarize } from './summarize.js';
import { blockCarries } from './carries.js';
import { replay } from './replay.js';
export function blockedScan(gates, initial, blockSize) {
  const blocks = partition(gates, blockSize);
  const summaries = blocks.map(block => summarize(block.gates, initial.length));
  const carries = blockCarries(summaries, initial);
  return blocks.flatMap((block, i) => replay(block.gates, carries[i]));
}
