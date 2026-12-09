export function applyGate(gate, hidden) {
  return hidden.map((x, i) => {
    const value = x * gate.retention[i] + gate.injection[i];
    if (!Number.isFinite(value)) throw new RangeError('hidden state overflow');
    return value;
  });
}
