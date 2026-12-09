export function vector(values, width, label) {
  if (!Array.isArray(values) || values.length !== width || !values.every(Number.isFinite)) {
    throw new RangeError(`invalid ${label} vector`);
  }
  return values.slice();
}
