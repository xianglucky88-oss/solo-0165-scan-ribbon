function applyStep(gate, hidden) {
  return hidden.map((x, i) => {
    const value = x * gate.retention[i] + gate.injection[i];
    if (!Number.isFinite(value)) throw new RangeError('hidden state overflow');
    return value;
  });
}

export function applyGate(gate, hidden) {
  // A summary carries its ordered source steps. Applying it replays them in the
  // original order, so rounding, underflow and overflow behave exactly like the
  // scalar recurrence regardless of how the summary was assembled or handed off.
  const steps = Array.isArray(gate.gates) ? gate.gates : [gate];
  let state = hidden.slice();
  for (const step of steps) {
    if (step.retention.length !== state.length) throw new RangeError('invalid gate width');
    state = applyStep(step, state);
  }
  return state;
}
