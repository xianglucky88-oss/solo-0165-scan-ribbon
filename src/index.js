export { compile } from './compile.js';
export { replay } from './replay.js';
export { blockedScan } from './blocked.js';
export { scanBatch } from './batch.js';
export { Timeline } from './timeline.js';
export { cursor } from './cursor.js';
export { advance } from './advance.js';
export { influence } from './influence.js';
export { readout } from './readout.js';
export { differentiate } from './sensitivity.js';
export { drift } from './drift.js';
export { predecessor } from './inverse.js';
export { spliceReplay } from './splice.js';
export { applyGate } from './apply.js';

// --- 分站局部开关干预查询 (per-station switch intervention review) ---
export { normalizePlan, asPlan } from './plan.js';
export {
  normalizeSwitchRegistry,
  resolveSwitchRef,
  switchProbabilityVector,
} from './switches.js';
export { normalizeWindows, resolveWindowRef } from './windows.js';
export {
  normalizeReadout,
  normalizePositions,
  normalizeTotalChannels,
} from './positions.js';
export {
  assignmentCount,
  assignmentBits,
  assignmentWeight,
  assignmentIsPossible,
  enumerateAssignments,
} from './assignments.js';
export {
  NATURAL_KEY,
  forceKey,
  buildMenu,
  effectiveGateAt,
  overrideForMenuEntry,
} from './patterns.js';
export { foldSlice, simulateRun, affineApply } from './pattern-scan.js';
export {
  buildStationHandover,
  measureHandoverScalars,
  handoverRowCount,
} from './handover.js';
export { splitStationRanges, buildStationHandovers } from './stations.js';
export {
  ReviewBoard,
  createCentralBoard,
  assembleStationBoard,
  stationReviewBoard,
  HANDOVER_FORMAT,
} from './board.js';
export { normalizeReports, evaluateEvidence } from './evidence.js';
export { weightedMoments, conditionalMoments, momentResult } from './moments.js';
export {
  reviewIntervention,
  checkReadoutReports,
  distributedReviewBoard,
} from './intervention.js';

// --- Friendly aliases for the new feature vocabulary ---
export { ReviewBoard as SwitchReviewBoard } from './board.js';
export { createCentralBoard as createReviewBoard, createCentralBoard as centralReview } from './board.js';
export { buildStationHandover as stationHandover } from './handover.js';
export {
  reviewIntervention as reviewSwitchIntervention,
  reviewIntervention as querySwitchIntervention,
  reviewIntervention as interventionImpact,
  checkReadoutReports as checkEvidence,
} from './intervention.js';
export { buildStationHandovers as buildHandovers } from './stations.js';
export { splitStationRanges as partitionRanges } from './stations.js';

// --- Additional literal aliases for the intervention/review vocabulary ---
export { reviewIntervention as switchIntervention } from './intervention.js';
export { reviewIntervention as interventionQuery } from './intervention.js';
export { reviewIntervention as updatedInterventionImpact } from './intervention.js';
export { checkReadoutReports as jointFeasibility } from './intervention.js';
export { checkReadoutReports as checkReports } from './intervention.js';
export { stationReviewBoard as createStationReview } from './board.js';
export { assembleStationBoard as reconcileStations } from './board.js';
export { buildStationHandover as buildHandover } from './handover.js';
export { ReviewBoard as StationReviewBoard } from './board.js';
export { ReviewBoard as InterventionBoard } from './board.js';
