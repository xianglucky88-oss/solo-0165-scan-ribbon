import { asPlan } from './plan.js';
import { buildStationHandover } from './handover.js';

/**
 * Convert a partition description into ordered half-open ranges.
 *
 * Accepted `cuts` forms:
 *   - boundary points `[3, 5]` over T=8 -> `[[0,3],[3,5],[5,8]]`
 *   - explicit ranges `[[0,3],[3,8]]` (each `[lo,hi)`)
 *   - a single station `undefined` / `[]` -> `[[0,T]]`
 * Boundary points must be strictly increasing and inside `(0, T)`.
 */
export function splitStationRanges(frameCount, cuts) {
  if (!Number.isSafeInteger(frameCount) || frameCount < 0) throw new RangeError('invalid frame count');
  if (cuts === undefined || cuts === null) return [[0, frameCount]];

  if (Array.isArray(cuts) && cuts.length > 0 && Array.isArray(cuts[0])) {
    const ranges = cuts.map(range => {
      if (!Array.isArray(range) || range.length !== 2) throw new RangeError('invalid station range');
      const [lo, hi] = range;
      if (![lo, hi].every(v => Number.isSafeInteger(v)) || lo < 0 || hi < lo || hi > frameCount) {
        throw new RangeError('invalid station range');
      }
      return [lo, hi];
    });
    for (let i = 1; i < ranges.length; i += 1) {
      if (ranges[i][0] !== ranges[i - 1][1]) throw new RangeError('station ranges must abut without gaps');
    }
    if (ranges[0][0] !== 0 || ranges.at(-1)[1] !== frameCount) {
      throw new RangeError('station ranges must cover the whole record');
    }
    return ranges;
  }

  const boundaries = Array.isArray(cuts) ? cuts.slice() : [cuts];
  for (const cut of boundaries) {
    if (!Number.isSafeInteger(cut) || cut <= 0 || cut >= frameCount) {
      throw new RangeError('station cut must be an interior frame boundary');
    }
  }
  const sorted = [...new Set(boundaries)].sort((a, b) => a - b);
  const ranges = [];
  let start = 0;
  for (const cut of sorted) {
    ranges.push([start, cut]);
    start = cut;
  }
  ranges.push([start, frameCount]);
  return ranges;
}

/** Build one handover per station for a plan (raw spec or normalized plan). */
export function buildStationHandovers(spec, cuts, options = {}) {
  const plan = asPlan(spec);
  const ranges = splitStationRanges(plan.frames.length, cuts);
  return ranges.map((range, index) => buildStationHandover({
    plan,
    range,
    stationId: options.stationIds?.[index] ?? `station-${index}`,
  }));
}
