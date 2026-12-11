/**
 * Weighted moments of the paired counterfactual difference
 * `D(z) = T_forceOpen(z) - T_forceClosed(z)` over joint switch assignments.
 *
 * `weights` are the unnormalized joint prior (or posterior) masses; the mean
 * and variance are computed under the normalized weights, so callers may pass
 * either the prior product weights or evidence-masked masses.
 */
export function weightedMoments(values, weights) {
  if (!Array.isArray(values) || !Array.isArray(weights) || values.length !== weights.length) {
    throw new RangeError('moment samples and weights must align');
  }
  let mass = 0;
  let mean = 0;
  for (let i = 0; i < values.length; i += 1) {
    const w = weights[i];
    if (!Number.isFinite(w) || w < 0) throw new RangeError('invalid moment weight');
    mass += w;
    mean += w * values[i];
  }
  if (mass <= 0) throw new RangeError('no positive-probability assignments for moments');
  mean /= mass;

  let squared = 0;
  for (let i = 0; i < values.length; i += 1) {
    const delta = values[i] - mean;
    squared += weights[i] * delta * delta;
  }
  const variance = squared / mass;
  return { mean, variance, stddev: Math.sqrt(Math.max(0, variance)), mass };
}

/** Moments restricted to the assignments selected by an evidence mask. */
export function conditionalMoments(differences, weights, mask) {
  const posteriorWeights = weights.map((w, az) => (mask[az] ? w : 0));
  return weightedMoments(differences, posteriorWeights);
}

export function momentResult(moments, extra = {}) {
  return {
    mean: moments.mean,
    expectation: moments.mean,
    variance: moments.variance,
    stddev: moments.stddev,
    standardDeviation: moments.stddev,
    ...extra,
  };
}
