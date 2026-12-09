import { vector } from './vector.js';
export function readout(states, weights, offset = 0) {
  if (!Number.isFinite(offset)) throw new RangeError('invalid readout offset');
  const width = states[0]?.length ?? weights[0]?.length ?? 0;
  const rows = weights.map(w => vector(w, width, 'readout weights'));
  return states.map(state => {
    vector(state, width, 'readout state');
    return rows.map(row => {
      const value = row.reduce((sum, weight, i) => sum + weight * state[i], offset);
      if (!Number.isFinite(value)) throw new RangeError('nonfinite readout');
      return value;
    });
  });
}
