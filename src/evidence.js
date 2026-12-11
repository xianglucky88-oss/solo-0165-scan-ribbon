import { assignmentBits, assignmentWeight } from './assignments.js';

function asInterval(report) {
  let lo;
  let hi;
  if (Array.isArray(report.interval)) {
    [lo, hi] = report.interval;
  } else if (Array.isArray(report.range)) {
    [lo, hi] = report.range;
  } else if (report.interval && typeof report.interval === 'object') {
    lo = report.interval.lo ?? report.interval.min ?? report.interval.low;
    hi = report.interval.hi ?? report.interval.max ?? report.interval.high;
  } else {
    lo = report.lo ?? report.min ?? report.low ?? report.lower;
    hi = report.hi ?? report.max ?? report.high ?? report.upper;
  }
  if (typeof lo !== 'number' || !Number.isFinite(lo) || typeof hi !== 'number' || !Number.isFinite(hi) || lo > hi) {
    throw new RangeError('invalid readout interval');
  }
  return [lo, hi];
}

/**
 * Normalize field reports into conjunction constraints
 * `{ positionId, lo, hi }`. Every report is an interval measurement of the
 * SAME unintervened run at a registered readout position; all reports must hold
 * simultaneously.
 */
export function normalizeReports(reports, positionIds) {
  if (reports === undefined || reports === null) return [];
  if (!Array.isArray(reports)) throw new RangeError('readout reports must be an array');
  const known = positionIds instanceof Set ? positionIds : new Set(positionIds ?? []);
  return reports.map((report, index) => {
    if (report == null || typeof report !== 'object') throw new RangeError('invalid readout report');
    const positionId = report.position ?? report.positionId ?? report.readoutPosition ?? report.probe;
    if (positionId === undefined) throw new RangeError(`report ${index} missing position`);
    if (!known.has(String(positionId)) && !known.has(positionId)) {
      throw new RangeError(`report ${index} targets unregistered readout position ${String(positionId)}`);
    }
    const [lo, hi] = asInterval(report);
    return { positionId: String(positionId), lo, hi, reportIndex: index };
  });
}

/**
 * Check which joint switch assignments satisfy every reported interval.
 * Returns the feasibility verdict, the total probability mass of the common
 * basis, the per-assignment mask and the satisfying assignments.
 */
export function evaluateEvidence(probeValuesByPosition, reports, probabilities) {
  const switchCount = probabilities.length;
  const count = 2 ** switchCount;
  const mask = new Array(count).fill(true);
  const satisfying = [];
  let probability = 0;

  for (let az = 0; az < count; az += 1) {
    let ok = true;
    for (const report of reports) {
      const values = probeValuesByPosition.get(report.positionId);
      if (!values) throw new RangeError(`missing readout values for position ${report.positionId}`);
      const value = values[az];
      if (!Number.isFinite(value) || value < report.lo || value > report.hi) {
        ok = false;
        break;
      }
    }
    mask[az] = ok;
    if (ok) {
      const bits = assignmentBits(az, switchCount);
      const weight = assignmentWeight(bits, probabilities);
      probability += weight;
      satisfying.push({ index: az, bits, weight });
    }
  }

  return {
    feasible: probability > 0,
    probability,
    mask,
    satisfying,
    reportCount: reports.length,
  };
}
