import { frame } from './frame.js';
export function compile(frames, width) {
  if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid hidden width');
  return frames.map(item => frame(item, width));
}
