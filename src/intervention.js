import { createCentralBoard, assembleStationBoard, stationReviewBoard } from './board.js';
import { buildStationHandovers } from './stations.js';
import { normalizePlan } from './plan.js';

/**
 * One-call intervention impact query.
 *
 * `spec` is the full batch-of-records plan (frames, width, initial, readout,
 * switches, windows, positions). With `options.cuts` the query runs through
 * per-station handovers for that partition; without it the centralized checker
 * is used. The two must agree for every partition.
 *
 * `reports` (optional) are field readout intervals from the same unintervened
 * run; when supplied they update the moments only if jointly feasible.
 */
export function reviewIntervention(spec, switchRef, windowRef, reports, options = {}) {
  const board = options.board ?? createBoardFor(spec, options);
  if (reports !== undefined && reports !== null) board.addReports(reports);
  return board.impact(switchRef, windowRef, {
    strict: options.strict ?? false,
    detail: options.detail ?? false,
  });
}

/** Feasibility verdict for a list of field reports, via central or stations. */
export function checkReadoutReports(spec, reports, options = {}) {
  const board = options.board ?? createBoardFor(spec, options);
  return board.feasibility(reports);
}

function createBoardFor(spec, options) {
  if (options.handovers) return assembleStationBoard(options.handovers, { initial: options.initial });
  if (options.cuts !== undefined) return stationReviewBoard(spec, options.cuts, options);
  return createCentralBoard(spec);
}

/** Build the distributed review board from a spec and a station partition. */
export function distributedReviewBoard(spec, cuts, options = {}) {
  const plan = normalizePlan(spec);
  const handovers = buildStationHandovers(plan, cuts, options);
  const board = assembleStationBoard(handovers, { initial: options.initial ?? plan.initial });
  return { board, handovers };
}

export { createCentralBoard, assembleStationBoard, stationReviewBoard };
