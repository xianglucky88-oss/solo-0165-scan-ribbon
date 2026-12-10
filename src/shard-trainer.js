import { createShardManifest } from './shard-manifest.js';
import { computeShardFragment } from './shard-fragment.js';
import { ShardCoordinator, createShardCoordinator } from './shard-coordinator.js';

/**
 * Trainer-side entry point for sharded gradient training.
 *
 * Construct it with the manifest (the plan the trainer hands out before delivery),
 * then call `deliverFragment` once per fragment as nodes report back. Delivery order
 * is arbitrary. `query` exposes the values already determined together with the
 * pending entries; `finalize` yields the batch gradients once every fragment is in.
 */
export class ShardTrainer {
  constructor(manifestSpec) {
    this.plan = createShardManifest(manifestSpec);
    this.coordinator = new ShardCoordinator(this.plan);
  }

  deliverFragment(fragmentId, payload) {
    const report = computeShardFragment(this.plan, fragmentId, payload ?? {});
    this.coordinator.deliverReport(report);
    return report;
  }

  deliverReport(report) {
    return this.coordinator.deliverReport(report);
  }

  receiveFragment(fragmentId, payload) {
    return this.deliverFragment(fragmentId, payload);
  }

  receiveReport(report) {
    return this.deliverReport(report);
  }

  query() {
    return this.coordinator.query();
  }

  preview() {
    return this.query();
  }

  snapshot() {
    return this.query();
  }

  status() {
    return this.coordinator.status();
  }

  finalize() {
    return this.coordinator.finalize();
  }

  result() {
    return this.finalize();
  }

  gradients() {
    return this.finalize();
  }
}

export const createShardTrainer = manifestSpec => new ShardTrainer(manifestSpec);
export const createShardTraining = createShardTrainer;

/**
 * One-shot simulation of a sharded batch: build node reports from payloads, deliver
 * them in the given order (any order works), and return the complete gradient.
 * Each delivery is either `{ fragmentId, payload }` or `{ report }`.
 */
export function shardedGradient(manifestSpec, deliveries = []) {
  const trainer = new ShardTrainer(manifestSpec);
  for (const delivery of deliveries) {
    if (delivery?.report) {
      trainer.deliverReport(delivery.report);
    } else if (delivery?.fragmentId !== undefined) {
      trainer.deliverFragment(delivery.fragmentId, delivery.payload ?? delivery.data ?? {});
    } else {
      throw new RangeError('invalid shard delivery');
    }
  }
  return trainer.finalize();
}

export const shardGradients = shardedGradient;
export const computeShardedGradient = shardedGradient;
export const shardBatchGradient = shardedGradient;

/** Run deliveries and return the pending-aware query snapshot instead of finalizing. */
export function previewShardGradients(manifestSpec, deliveries = []) {
  const trainer = new ShardTrainer(manifestSpec);
  for (const delivery of deliveries) {
    if (delivery?.report) trainer.deliverReport(delivery.report);
    else if (delivery?.fragmentId !== undefined) {
      trainer.deliverFragment(delivery.fragmentId, delivery.payload ?? delivery.data ?? {});
    } else {
      throw new RangeError('invalid shard delivery');
    }
  }
  return trainer.query();
}

export const queryShardGradients = previewShardGradients;
export const shardQuery = previewShardGradients;

export { createShardCoordinator };
