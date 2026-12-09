export function afterBoundary(gate, reset) {
  return reset ? { ...gate, retention: gate.retention.map(() => 0) } : gate;
}
