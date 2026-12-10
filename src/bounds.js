export function bounds(lower, upper, width) {
  const check = (values, label) => {
    if (!Array.isArray(values) || values.length !== width
        || values.some(x => typeof x !== 'number' || Number.isNaN(x))) {
      throw new RangeError(`invalid ${label}`);
    }
    return values.slice();
  };
  const lo = check(lower, 'lower bound');
  const hi = check(upper, 'upper bound');
  if (lo.some((x, i) => x > hi[i])) throw new RangeError('inverted bounds');
  return [lo, hi];
}
