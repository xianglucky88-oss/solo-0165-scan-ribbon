/**
 * Exact enumeration over the joint switch assignment space.
 *
 * There are `m` independent Bernoulli switches, each drawn once and shared by
 * all of its associated frames, so a complete run is one of `2^m` assignments.
 * Assignment index `az` encodes bits with bit `k` = the value of switch `k`.
 */
export function assignmentCount(switchCount) {
  if (!Number.isSafeInteger(switchCount) || switchCount < 0) {
    throw new RangeError('invalid switch count');
  }
  const count = 2 ** switchCount;
  if (!Number.isFinite(count)) throw new RangeError('too many switches for exact enumeration');
  return count;
}

export function assignmentBits(az, switchCount) {
  const bits = new Array(switchCount);
  for (let k = 0; k < switchCount; k += 1) {
    bits[k] = Math.floor(az / 2 ** k) % 2;
  }
  return bits;
}

/** Joint prior probability of one assignment under independent Bernoulli draws. */
export function assignmentWeight(bits, probabilities) {
  let weight = 1;
  for (let k = 0; k < probabilities.length; k += 1) {
    const p = probabilities[k];
    weight *= bits[k] === 1 ? p : 1 - p;
    if (weight === 0) return 0;
  }
  return weight;
}

/** Structural positive-probability check (handles p = 0 / p = 1 exactly). */
export function assignmentIsPossible(bits, probabilities) {
  return probabilities.every((p, k) => (bits[k] === 1 ? p > 0 : p < 1));
}

export function enumerateAssignments(switchCount, probabilities) {
  const count = assignmentCount(switchCount);
  const rows = [];
  for (let az = 0; az < count; az += 1) {
    const bits = assignmentBits(az, switchCount);
    rows.push({ index: az, bits, weight: assignmentWeight(bits, probabilities), possible: assignmentIsPossible(bits, probabilities) });
  }
  return rows;
}
