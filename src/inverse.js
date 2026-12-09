export function predecessor(summary, end) {
  return end.map((value, i) => {
    const scale = summary.retention[i];
    if (scale === 0) return { value: null, consistent: value === summary.injection[i] };
    const previous = (value - summary.injection[i]) / scale;
    if (!Number.isFinite(previous)) throw new RangeError('unrepresentable predecessor');
    return { value: previous, consistent: true };
  });
}
