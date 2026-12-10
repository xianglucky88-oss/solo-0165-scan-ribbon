import { compile } from './compile.js';
import { bounds } from './bounds.js';
import { segmentDigest } from './digest.js';
export function handover(frames, width, lower, upper) {
  if (!Array.isArray(frames) || frames.length === 0) throw new RangeError('empty segment');
  const gates = compile(frames, width);
  const [lo, hi] = bounds(lower, upper, width);
  return segmentDigest(gates, lo, hi);
}
