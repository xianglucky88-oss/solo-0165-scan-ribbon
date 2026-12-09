export function interval(start, end, size) {
  if (![start, end].every(Number.isSafeInteger) || start < 0 || end < start || end > size) {
    throw new RangeError('invalid half-open interval');
  }
  return [start, end];
}
