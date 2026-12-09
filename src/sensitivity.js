import { hiddenGradient } from './gradient.js';
import { replay } from './replay.js';
export function differentiate(gates, initial, objectives) {
  const previous = [initial, ...replay(gates, initial)];
  const upstream = hiddenGradient(gates, objectives);
  return {
    initial: gates.length ? upstream.initial : initial.map(() => 0),
    injections: upstream.states,
    effectiveRetention: upstream.states.map((row, i) => row.map((g, j) => g * previous[i][j])),
  };
}
