import { identity } from './identity.js';

// Fold a contiguous run of gates, in chronological order, into one affine
// summary. Metadata is accumulated in place (repeated `compose` would rebuild
// the growing step list each time); the ordered steps travel with the summary
// so applying it replays the scalar recurrence exactly (see `applyGate`).
//
// Metadata accumulation deliberately does not throw: a composed offset can
// overflow (or lose precision) even when every state of the actual recurrence
// from a given initial stays finite.
export function summarize(gates, width) {
  const { retention, injection } = identity(width);
  for (const step of gates) {
    if (step.retention.length !== width) throw new RangeError('invalid gate width');
    for (let i = 0; i < width; i++) {
      injection[i] = injection[i] * step.retention[i] + step.injection[i];
      retention[i] *= step.retention[i];
    }
  }
  return { retention, injection, gates: gates.slice() };
}
