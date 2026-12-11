// Global moments are non-negative safe-integer time indices. Every module
// shares this normalization so that event keys and query keys agree.
export function momentTime(value, label = 'moment') {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`invalid ${label}`);
  }
  return value;
}

// Accepts a non-negative integer count (moments 0..count-1) or an explicit
// array of integer moment labels, returned as a sorted unique list.
export function normalizeTimes(times) {
  if (times === undefined || times === null) return [];
  if (Number.isSafeInteger(times) && times >= 0) {
    return Array.from({ length: times }, (_, t) => t);
  }
  if (Array.isArray(times)) {
    const seen = new Set();
    const result = [];
    for (const entry of times) {
      const t = momentTime(entry);
      if (seen.has(t)) throw new RangeError('duplicate moment');
      seen.add(t);
      result.push(t);
    }
    return result.sort((a, b) => a - b);
  }
  throw new RangeError('invalid moment list');
}

export function normalizeNodeId(id) {
  if ((typeof id !== 'string' && typeof id !== 'number') || (typeof id === 'number' && !Number.isFinite(id))) {
    throw new RangeError('invalid node id');
  }
  return id;
}
