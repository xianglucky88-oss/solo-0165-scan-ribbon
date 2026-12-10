function reaches(edges, from, to) {
  const seen = new Set([from]);
  const stack = [from];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === to) return true;
    for (const [before, after] of edges) {
      if (before === node && !seen.has(after)) {
        seen.add(after);
        stack.push(after);
      }
    }
  }
  return false;
}
export function addPrecedence(edges, count, before, after) {
  if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after) || before === after
      || before < 0 || after < 0 || before >= count || after >= count) {
    throw new RangeError('invalid precedence');
  }
  if (reaches(edges, after, before)) throw new RangeError('contradictory precedence');
  if (!edges.some(([b, a]) => b === before && a === after)) edges.push([before, after]);
  return edges;
}
