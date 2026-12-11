import { identity } from './identity.js';
import { compose } from './compose.js';
import { applyGate } from './apply.js';
import { effectiveGateAt } from './patterns.js';

function dot(weights, values) {
  let sum = 0;
  for (let i = 0; i < weights.length; i += 1) sum += weights[i] * values[i];
  return sum;
}

function affineApply(affine, hidden) {
  return applyGate({ retention: affine.coef ?? affine.retention, injection: affine.bias ?? affine.injection }, hidden);
}

/** Evaluate a scalar-output affine map `coef . hidden + bias`. */
export function evalScalarAffine(affine, hidden) {
  const coef = affine.coef ?? affine.retention;
  const bias = affine.bias ?? affine.injection;
  let value = typeof bias === 'number' ? bias : 0;
  for (let i = 0; i < coef.length; i += 1) value += coef[i] * hidden[i];
  if (!Number.isFinite(value)) throw new RangeError('nonfinite affine readout');
  return value;
}

/**
 * Fold one station slice into a fixed-size affine row for one assignment and
 * one menu pattern.
 *
 * The row maps the station entry state `h[globalStart-1]` to:
 *   - the slice exit state (`summary`),
 *   - the affine contribution of every frame's readout to the whole-segment
 *     total (`total`),
 *   - each registered readout position inside the slice (`probes`).
 *
 * Work is proportional to the local frame count, but the handed-over row size
 * depends only on width, channel/position count and the fixed menu — never on
 * the number of frames.
 */
export function foldSlice(options) {
  const {
    gates, // compiled local gates
    owner, // Int32Array over GLOBAL frame indices
    globalStart,
    width,
    bits,
    override,
    readout,
    totalChannels,
    localPositions, // normalized positions filtered to this slice, with localFrame
  } = options;

  const identityGate = identity(width);
  let prefix = identity(width); // affine map: station entry -> current post-frame state
  const totalCoef = Array(width).fill(0);
  let totalBias = 0;
  const probes = new Map();
  const positionsByFrame = new Map();
  for (const position of localPositions) {
    if (!positionsByFrame.has(position.localFrame)) positionsByFrame.set(position.localFrame, []);
    positionsByFrame.get(position.localFrame).push(position);
  }

  for (let tau = 0; tau < gates.length; tau += 1) {
    const globalFrame = globalStart + tau;
    const effective = effectiveGateAt(gates[tau], globalFrame, owner, bits, override, identityGate);
    prefix = compose(prefix, effective);

    for (const channel of totalChannels) {
      const weights = readout.weights[channel];
      const offset = readout.offset[channel];
      for (let j = 0; j < width; j += 1) totalCoef[j] += weights[j] * prefix.retention[j];
      totalBias += dot(weights, prefix.injection) + offset;
    }

    const here = positionsByFrame.get(tau);
    if (here) {
      for (const position of here) {
        probes.set(position.id, {
          coef: position.weights.map((w, j) => w * prefix.retention[j]),
          bias: dot(position.weights, prefix.injection) + position.offset,
        });
      }
    }
  }

  return {
    summary: { retention: prefix.retention.slice(), injection: prefix.injection.slice() },
    total: { coef: totalCoef, bias: totalBias },
    probes,
  };
}

/**
 * Direct whole-record replay for one assignment / pattern — the centralized
 * oracle. Produces the逐帧 states, the whole-segment readout total and the
 * value of every registered position.
 */
export function simulateRun(plan, az, override) {
  const { gates, width, readout, totalChannels, positions } = plan;
  const owner = plan.switches.owner;
  const switchCount = plan.switches.list.length;
  const bits = planBits(az, switchCount);
  const identityGate = identity(width);

  const positionsByFrame = new Map();
  for (const position of positions.list) {
    if (!positionsByFrame.has(position.frame)) positionsByFrame.set(position.frame, []);
    positionsByFrame.get(position.frame).push(position);
  }

  let hidden = plan.initial.slice();
  const states = [];
  let total = 0;
  const probeValues = new Map();

  for (let t = 0; t < gates.length; t += 1) {
    const effective = effectiveGateAt(gates[t], t, owner, bits, override, identityGate);
    hidden = applyGate(effective, hidden);
    states.push(hidden.slice());

    for (const channel of totalChannels) {
      total += dot(readout.weights[channel], hidden) + readout.offset[channel];
    }
    for (const position of positionsByFrame.get(t) ?? []) {
      probeValues.set(position.id, dot(position.weights, hidden) + position.offset);
    }
  }

  return { az, bits, states, total, probes: probeValues };
}

function planBits(az, switchCount) {
  const bits = new Array(switchCount);
  for (let k = 0; k < switchCount; k += 1) bits[k] = Math.floor(az / 2 ** k) % 2;
  return bits;
}

export { affineApply, dot };
