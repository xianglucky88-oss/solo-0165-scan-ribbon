import { vector } from './vector.js';

export function checkWidth(width) {
  if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid batch width');
  return width;
}

export function checkEpsilon(epsilon) {
  if (!Number.isFinite(epsilon) || epsilon <= 0) {
    throw new RangeError('epsilon must be a positive finite stabilization term');
  }
  return epsilon;
}

// Per-coordinate mean and population variance (divide by the cohort size,
// never n - 1). The cohort order must be fixed by the caller so that the
// distributed and centralized paths accumulate in the same order.
export function populationMoments(values, width) {
  const w = checkWidth(width);
  if (!Array.isArray(values) || values.length === 0) {
    throw new RangeError('batch moment requires at least one frame');
  }
  const rows = values.map(row => vector(row, w, 'batch frame'));
  const count = rows.length;
  const mean = Array(w).fill(0);
  for (const row of rows) {
    for (let j = 0; j < w; j++) mean[j] += row[j];
  }
  for (let j = 0; j < w; j++) mean[j] /= count;

  const variance = Array(w).fill(0);
  for (const row of rows) {
    for (let j = 0; j < w; j++) {
      const delta = row[j] - mean[j];
      variance[j] += delta * delta;
    }
  }
  for (let j = 0; j < w; j++) variance[j] /= count;
  if (variance.some(value => !Number.isFinite(value))) {
    throw new RangeError('nonfinite batch population variance');
  }
  return { count, mean, variance };
}

// Units of normalization: sqrt(population variance + positive epsilon).
export function normalizationScale(variance, epsilon) {
  checkEpsilon(epsilon);
  return variance.map(value => {
    if (!Number.isFinite(value) || value < 0) throw new RangeError('invalid batch variance');
    const scale = Math.sqrt(value + epsilon);
    if (!Number.isFinite(scale) || scale === 0) throw new RangeError('invalid normalization scale');
    return scale;
  });
}

// Signed deviation of every frame coordinate relative to the cohort mean,
// measured in sqrt(var + epsilon) units.
export function batchNormalize(values, epsilon, width) {
  const w = width ?? values?.[0]?.length ?? 0;
  const moments = populationMoments(values, w);
  const scale = normalizationScale(moments.variance, epsilon);
  const normalized = moments.count ? values.map((row, i) => {
    const checked = vector(row, moments.mean.length, 'batch frame');
    return checked.map((x, j) => {
      const value = (x - moments.mean[j]) / scale[j];
      if (!Number.isFinite(value)) throw new RangeError('nonfinite batch normalization output');
      return value;
    });
  }) : [];
  return {
    count: moments.count,
    mean: moments.mean,
    variance: moments.variance,
    scale,
    normalized,
  };
}

// Vocabulary aliases.
export const batchNormalization = batchNormalize;
export const normalizeBatch = batchNormalize;
