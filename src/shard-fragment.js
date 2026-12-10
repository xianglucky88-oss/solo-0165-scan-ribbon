import { frame } from './frame.js';
import { replay } from './replay.js';
import { vector } from './vector.js';
import { createShardManifest } from './shard-manifest.js';

export const SHARD_REPORT_FORMAT = 'scan-ribbon/shard-fragment/v1';

export function frameParameterId(rawFrame, role) {
  if (role === 'retention') {
    return rawFrame.retentionParameter ?? rawFrame.retentionParam ?? rawFrame.aParameter ?? null;
  }
  return rawFrame.injectionParameter ?? rawFrame.injectionParam ?? rawFrame.bParameter ?? null;
}

function widthFromPayload(plan, rawFrames) {
  if (plan.width !== null) return plan.width;
  const first = rawFrames[0];
  const width = first?.retention?.length;
  if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid hidden width');
  return width;
}

const elementwise = (left, right) => left.map((value, index) => value * right[index]);
const addInto = (target, base, slope) => {
  for (let j = 0; j < target.base.length; j++) {
    target.base[j] += base[j];
    target.slope[j] += slope[j];
  }
};

// Manifest-declared usage can drive attribution when the node payload only carries
// concrete gate vectors: role + absolute frame map (or a single fragment-wide id).
function manifestAttribution(fragment) {
  const byPosition = { retention: new Map(), injection: new Map() };
  const wide = { retention: [], injection: [] };
  for (const use of fragment.uses) {
    if (use.role !== 'retention' && use.role !== 'injection') continue;
    if (Array.isArray(use.frames) && use.frames.length > 0) {
      for (const position of use.frames) byPosition[use.role].set(position, use.parameter);
    } else {
      wide[use.role].push(use.parameter);
    }
  }
  return { byPosition, wide };
}

function resolveParameterId(rawFrame, role, fragment, attribution, globalPosition) {
  const inline = frameParameterId(rawFrame, role);
  if (inline !== null && inline !== undefined) return inline;
  const mapped = attribution.byPosition[role].get(globalPosition);
  if (mapped !== undefined) return mapped;
  const wide = attribution.wide[role];
  return wide.length === 1 ? wide[0] : null;
}

/**
 * Node-side computation for one fragment.
 *
 * The node owns the per-frame gates, loss weights and hidden trajectory. It returns a
 * serializable affine packet: for an unknown adjoint `z` entering at the fragment's
 * right boundary, every reported quantity is `base + slope * z` (dimensionwise), and
 * the adjoint leaving at the left boundary is `chain.map * z + chain.bias`.
 * Reset frames contribute an effective retention of zero and their raw retention
 * parameter receives no term at all.
 */
export function computeShardFragment(manifest, fragmentId, payload = {}) {
  const plan = manifest?.shardPlan ? manifest : createShardManifest(manifest);
  const fragment = plan.fragmentsById.get(fragmentId);
  if (!fragment) throw new RangeError(`unknown shard fragment ${fragmentId}`);

  const rawFrames = payload.frames ?? payload.gates ?? payload.data;
  if (!Array.isArray(rawFrames) || rawFrames.length !== fragment.length) {
    throw new RangeError('fragment frame count differs from manifest');
  }
  const width = widthFromPayload(plan, rawFrames);

  const gates = rawFrames.map((rawFrame, index) => {
    if (!rawFrame || typeof rawFrame !== 'object') {
      throw new RangeError(`invalid fragment frame at ${fragmentId}:${index}`);
    }
    return frame(rawFrame, width);
  });

  let entry = payload.entry ?? payload.initial ?? payload.startHidden ?? payload.carry;
  if (entry === undefined || entry === null) {
    if (fragment.start === 0) entry = plan.sequenceById.get(fragment.sequence).initial;
  }
  if (entry === undefined || entry === null) {
    throw new RangeError(`fragment ${fragmentId} requires its entry hidden state`);
  }
  entry = vector(entry, width, 'fragment entry');

  const states = replay(gates, entry);
  const previous = [entry, ...states];

  const weights = rawFrames.map(rawFrame => {
    const weight = rawFrame.weight ?? rawFrame.lossWeight ?? rawFrame.objective ?? null;
    return weight === null || weight === undefined ? Array(width).fill(0) : vector(weight, width, 'loss weight');
  });

  let loss = 0;
  let lossFrames = 0;
  const resetFrames = [];
  for (let k = 0; k < rawFrames.length; k++) {
    if (weights[k].some(value => value !== 0)) lossFrames += 1;
    for (let j = 0; j < width; j++) {
      loss += weights[k][j] * states[k][j];
      if (!Number.isFinite(loss)) throw new RangeError('nonfinite fragment loss');
    }
    if (rawFrames[k].reset === true) resetFrames.push(fragment.start + k);
  }

  const parameterTerms = new Map();
  const ensureTerm = id => {
    let term = parameterTerms.get(id);
    if (!term) {
      term = { base: Array(width).fill(0), slope: Array(width).fill(0) };
      parameterTerms.set(id, term);
    }
    return term;
  };
  const registerAffine = (id, base, slope) => addInto(ensureTerm(id), base, slope);

  // Incoming boundary adjoint C is affine in the unknown right-boundary vector z: C = z.
  let carryMap = Array(width).fill(1);
  let carryBias = Array(width).fill(0);
  const attribution = manifestAttribution(fragment);

  for (let k = gates.length - 1; k >= 0; k--) {
    const retention = gates[k].retention; // effective retention: zero at physical resets
    const lambdaMap = carryMap.slice();
    const lambdaBias = weights[k].map((value, j) => value + carryBias[j]);
    const globalPosition = fragment.start + k;

    const injectionId = resolveParameterId(rawFrames[k], 'injection', fragment, attribution, globalPosition);
    if (injectionId !== null && injectionId !== undefined) {
      registerAffine(injectionId, lambdaBias, lambdaMap);
    }

    const retentionId = resolveParameterId(rawFrames[k], 'retention', fragment, attribution, globalPosition);
    if (retentionId !== null && retentionId !== undefined) {
      if (rawFrames[k].reset === true) {
        // The raw retention of a reset frame never enters h[t]; no gradient is attributed.
        ensureTerm(retentionId);
      } else {
        const before = previous[k];
        registerAffine(
          retentionId,
          elementwise(lambdaBias, before),
          elementwise(lambdaMap, before),
        );
      }
    }

    carryMap = elementwise(retention, lambdaMap);
    carryBias = elementwise(retention, lambdaBias);
  }

  return {
    format: SHARD_REPORT_FORMAT,
    fragmentId: fragment.id,
    sequenceId: fragment.sequence,
    start: fragment.start,
    end: fragment.end,
    width,
    chain: { map: carryMap, bias: carryBias },
    parameters: Object.fromEntries(parameterTerms),
    loss,
    lossFrames,
    resetFrames,
  };
}

export const computeShardFragmentReport = computeShardFragment;
export const buildShardFragmentReport = computeShardFragment;
