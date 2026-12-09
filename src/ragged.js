export function raggedOffsets(lengths, total) {
  const offsets = [0];
  for (const length of lengths) {
    if (!Number.isSafeInteger(length) || length < 0) throw new RangeError('invalid sequence length');
    const next = offsets.at(-1) + length;
    if (next > total) throw new RangeError('sequence exceeds packed input');
    offsets.push(next);
  }
  if (offsets.at(-1) !== total) throw new RangeError('packed input has unclaimed frames');
  return offsets;
}
