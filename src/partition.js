export function partition(items, size) {
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError('invalid block size');
  const blocks = [];
  for (let start = 0; start < items.length; start += size) {
    blocks.push({ start, gates: items.slice(start, start + size) });
  }
  return blocks;
}
