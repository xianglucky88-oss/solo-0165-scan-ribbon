// Convenience barrel for the sharded-training gradient subsystem.
// The canonical public surface is also re-exported from ./index.js.
export { createShardManifest, normalizeShardManifest } from './shard-manifest.js';
export {
  computeShardFragment,
  computeShardFragmentReport,
  buildShardFragmentReport,
  frameParameterId,
  SHARD_REPORT_FORMAT,
} from './shard-fragment.js';
export {
  ShardCoordinator,
  createShardCoordinator,
  assembleShardGradient,
  validateShardReport,
} from './shard-coordinator.js';
export { centralShardGradient, shardCentralGradient, centralizedShardGradient } from './shard-central.js';
export {
  ShardTrainer,
  createShardTrainer,
  createShardTraining,
  shardedGradient,
  shardGradients,
  computeShardedGradient,
  shardBatchGradient,
  previewShardGradients,
  queryShardGradients,
  shardQuery,
} from './shard-trainer.js';
