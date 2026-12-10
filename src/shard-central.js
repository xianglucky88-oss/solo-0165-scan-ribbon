import { frame } from './frame.js';
import { replay } from './replay.js';
import { vector } from './vector.js';
import { frameParameterId } from './shard-fragment.js';

const zeros = width => Array(width).fill(0);
const product = (left, right) => left.map((value, index) => value * right[index]);

function inferredWidth(spec, sequence) {
  if (Number.isSafeInteger(spec.width) && spec.width > 0) return spec.width;
  if (sequence.initial) return sequence.initial.length;
  const firstRetention = sequence.frames?.[0]?.retention;
  if (Array.isArray(firstRetention)) return firstRetention.length;
  throw new RangeError('invalid hidden width');
}

/**
 * Straight centralized reference for the same batch loss
 * `L = sum w[t] . h[t]` with shared gate parameters labelled per frame.
 * It is the oracle the sharded assembly must match once every fragment is delivered.
 * Physical reset frames propagate a zero effective retention and their raw retention
 * parameter receives no gradient.
 */
export function centralShardGradient(spec) {
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.sequences) || spec.sequences.length === 0) {
    throw new RangeError('central gradient requires sequences');
  }
  const initial = {};
  const parameters = new Map();
  let loss = 0;

  const addParameter = (id, gradient) => {
    if (!parameters.has(id)) parameters.set(id, zeros(gradient.length));
    const target = parameters.get(id);
    for (let j = 0; j < target.length; j++) target[j] += gradient[j];
  };

  spec.sequences.forEach((sequence, sequenceIndex) => {
    if (!sequence || !Array.isArray(sequence.frames)) {
      throw new RangeError('central gradient requires sequence frames');
    }
    const width = inferredWidth(spec, sequence);
    const initialState = vector(sequence.initial, width, 'sequence initial');
    const gates = sequence.frames.map(rawFrame => frame(rawFrame, width));
    const states = replay(gates, initialState);
    const previous = [initialState, ...states];

    let carry = zeros(width);
    for (let t = gates.length - 1; t >= 0; t--) {
      const rawFrame = sequence.frames[t];
      const rawWeight = rawFrame.weight ?? rawFrame.lossWeight ?? rawFrame.objective ?? null;
      const weight = rawWeight === null || rawWeight === undefined
        ? zeros(width) : vector(rawWeight, width, 'loss weight');
      const lambda = weight.map((value, j) => value + carry[j]);

      const injectionId = frameParameterId(rawFrame, 'injection')
        ?? `__frame__${sequence.id ?? sequenceIndex}#${t}#injection`;
      addParameter(injectionId, lambda);

      const retentionId = frameParameterId(rawFrame, 'retention')
        ?? `__frame__${sequence.id ?? sequenceIndex}#${t}#retention`;
      if (rawFrame.reset !== true) {
        addParameter(retentionId, product(lambda, previous[t]));
      } else {
        // The raw retention of a reset frame is bypassed: its gradient is exactly zero,
        // but the parameter still exists in the gradient map.
        addParameter(retentionId, zeros(width));
      }

      carry = product(lambda, gates[t].retention);
    }
    initial[sequence.id ?? String(sequenceIndex)] = carry;

    for (let t = 0; t < states.length; t++) {
      const rawWeight = sequence.frames[t].weight ?? sequence.frames[t].lossWeight ?? null;
      if (rawWeight !== null && rawWeight !== undefined) {
        const weight = vector(rawWeight, width, 'loss weight');
        for (let j = 0; j < width; j++) {
          loss += weight[j] * states[t][j];
          if (!Number.isFinite(loss)) throw new RangeError('nonfinite batch loss');
        }
      }
    }
  });

  return {
    complete: true,
    initial,
    parameters: Object.fromEntries(parameters),
    loss,
  };
}

export const shardCentralGradient = centralShardGradient;
export const centralizedShardGradient = centralShardGradient;
