export function verdict(runs) {
  if (runs.length === 0) throw new RangeError('no compatible orderings');
  const violating = runs.filter(run => run.violated).length;
  const status = violating === 0 ? 'never' : violating === runs.length ? 'always' : 'sometimes';
  const lower = runs[0].tail.slice();
  const upper = runs[0].tail.slice();
  for (const run of runs.slice(1)) {
    run.tail.forEach((value, i) => {
      if (value < lower[i]) lower[i] = value;
      if (value > upper[i]) upper[i] = value;
    });
  }
  return { status, orders: runs.length, violating, tail: { lower, upper } };
}
