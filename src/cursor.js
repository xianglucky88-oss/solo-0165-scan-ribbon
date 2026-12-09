export function cursor(offset, hidden) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError('invalid offset');
  return Object.freeze({ offset, hidden: Object.freeze(hidden.slice()) });
}
