// Cross-node gated batch normalization inference.
//
// Public surface for the cross-node feature:
//   batchNormalize / populationMoments  - shared population statistics
//   CrossNodeAgent                      - node-local frames + state owner
//   CrossNodeBatch                      - arrival-driven moment coordinator
//   crossBatchScan                      - centralized reference inference
//   runCrossNode                        - coordinator-driven arrival run
//   crossNodeBatchNorm                  - compact array-form entry
export {
  batchNormalize,
  batchNormalization,
  normalizeBatch,
  populationMoments,
  normalizationScale,
  checkWidth,
  checkEpsilon,
} from './batchnorm.js';
export { momentTime, normalizeTimes, normalizeNodeId } from './moment.js';
export { crossFrame, missingTime } from './crossframe.js';
export { CrossNodeAgent, NodeAgent } from './node.js';
export {
  CrossNodeBatch,
  CrossNodeCoordinator,
  BatchNormCoordinator,
  CrossNodeBatchNorm,
  GatedBatchNormCoordinator,
} from './coordinator.js';
export {
  crossBatchScan,
  centralCrossScan,
  crossNodeScan,
  crossNodeBatchInference,
  runCrossNode,
  runCrossNodeBatch,
  crossNodeBatchNorm,
  gatedBatchNorm,
  crossBatchNorm,
} from './crossscan.js';
