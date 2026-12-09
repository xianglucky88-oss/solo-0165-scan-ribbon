import { applyGate } from './apply.js';
export function replay(gates, initial) {
  let hidden = initial;
  return gates.map(gate => hidden = applyGate(gate, hidden));
}
