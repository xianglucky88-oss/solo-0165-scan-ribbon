export function compatibleOrders(count, edges, limit = 100000) {
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError('invalid segment count');
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('invalid order limit');
  const outgoing = Array.from({ length: count }, () => []);
  const indegree = Array(count).fill(0);
  const seen = new Set();
  for (const [before, after] of edges) {
    if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after) || before === after
        || before < 0 || after < 0 || before >= count || after >= count) {
      throw new RangeError('invalid precedence');
    }
    const key = before * count + after;
    if (seen.has(key)) continue;
    seen.add(key);
    outgoing[before].push(after);
    indegree[after] += 1;
  }
  const orders = [];
  const current = [];
  const remaining = indegree.slice();
  const placed = Array(count).fill(false);
  const walk = () => {
    if (current.length === count) {
      if (orders.length >= limit) throw new RangeError('too many orderings');
      orders.push(current.slice());
      return;
    }
    for (let node = 0; node < count; node += 1) {
      if (placed[node] || remaining[node] !== 0) continue;
      placed[node] = true;
      current.push(node);
      for (const next of outgoing[node]) remaining[next] -= 1;
      walk();
      for (const next of outgoing[node]) remaining[next] += 1;
      current.pop();
      placed[node] = false;
    }
  };
  walk();
  if (orders.length === 0) throw new RangeError('contradictory precedence');
  return orders;
}
