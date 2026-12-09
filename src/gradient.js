export function hiddenGradient(gates, objectives) {
  if (gates.length !== objectives.length) throw new RangeError('objective count differs');
  const totals = Array(gates.length);
  let carry = objectives.at(-1)?.map(() => 0) ?? [];
  for (let i = gates.length - 1; i >= 0; i--) {
    if (objectives[i].length !== gates[i].retention.length) throw new RangeError('gradient width differs');
    const total = objectives[i].map((value, j) => value + carry[j]);
    totals[i] = total;
    carry = total.map((value, j) => value * gates[i].retention[j]);
  }
  return { initial: carry, states: totals };
}
