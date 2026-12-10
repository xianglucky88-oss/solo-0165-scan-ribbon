import { compile } from './compile.js';

const DEFAULT_TOLERANCE = 1e-6;

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeTolerances(value, rows, label) {
  const values = Array.isArray(value) ? value : Array(rows).fill(value);
  if (values.length !== rows || !values.every(x => Number.isFinite(x) && x >= 0)) {
    throw new RangeError(`invalid ${label} tolerance`);
  }
  return values.slice();
}

function normalizeTargets(targets, rows, label) {
  const values = rows === 1 && Number.isFinite(targets) ? [targets] : targets;
  if (!Array.isArray(values) || values.length !== rows || !values.every(Number.isFinite)) {
    throw new RangeError(`invalid ${label} targets`);
  }
  return values.slice();
}

function dot(left, right) {
  let sum = 0;
  for (let i = 0; i < left.length; i++) sum += left[i] * right[i];
  return sum;
}

/**
 * Validate and normalise a station readout.
 *
 * A readout maps one hidden state to `weights.length` scores:
 *   score[r] = offsets[r] + sum_i weights[r][i] * hidden[i]
 * Every observation lists the observed target score per row and the local frame
 * whose post-frame state was read (`frame` defaults to the station's last
 * frame). The observation is consistent when every row score lies within its
 * tolerance of its target.
 *
 * `offset` or `offsets` sets the constant term. `tolerance`/`tolerances` may be
 * a scalar or one value per row; a single observation may carry its own
 * tolerance in the same shape. A readout with `targets`/`target` instead of
 * `observations` is treated as one observation. Normalising an
 * already-normalised readout is a no-op.
 */
export function normalizeReadout(readout, width, defaultTolerance = DEFAULT_TOLERANCE) {
  if (readout === null || readout === undefined) return null;
  if (!isObject(readout)) throw new RangeError('invalid station readout');
  const weights = readout.weights ?? readout.rows;
  if (!Array.isArray(weights) || weights.length === 0) {
    throw new RangeError('invalid readout weights');
  }
  const rows = weights.map(row => {
    if (!Array.isArray(row) || row.length !== width || !row.every(Number.isFinite)) {
      throw new RangeError('invalid readout weights');
    }
    return row.slice();
  });

  let offsets;
  if (readout.offsets !== undefined) {
    if (!Array.isArray(readout.offsets) || readout.offsets.length !== rows.length
      || !readout.offsets.every(Number.isFinite)) {
      throw new RangeError('invalid readout offsets');
    }
    offsets = readout.offsets.slice();
  } else {
    const offset = readout.offset ?? 0;
    if (!Number.isFinite(offset)) throw new RangeError('invalid readout offset');
    offsets = Array(rows.length).fill(offset);
  }
  const tolerances = normalizeTolerances(
    readout.tolerance ?? readout.tolerances ?? defaultTolerance,
    rows.length,
    'readout',
  );

  let rawObservations = readout.observations;
  if (rawObservations === undefined) {
    const targets = readout.targets ?? readout.target;
    if (targets === undefined) throw new RangeError('readout observations missing');
    rawObservations = [{ frame: readout.frame, targets, ...(readout.tolerance === undefined
      && readout.tolerances !== undefined ? { tolerances: readout.tolerances } : {}) }];
  }
  if (!Array.isArray(rawObservations) || rawObservations.length === 0) {
    throw new RangeError('readout observations missing');
  }
  const observations = rawObservations.map(observation => {
    if (!isObject(observation)) throw new RangeError('invalid readout observation');
    let { frame } = observation;
    if (frame === undefined || frame === null) frame = null;
    else if (!Number.isSafeInteger(frame) || frame < 0) throw new RangeError('invalid readout frame');
    const targets = normalizeTargets(observation.targets ?? observation.target, rows.length, 'readout');
    const observationTolerance = observation.tolerance ?? observation.tolerances;
    const observationTolerances = observationTolerance === undefined
      ? tolerances.slice()
      : normalizeTolerances(observationTolerance, rows.length, 'observation');
    return { frame, targets, tolerances: observationTolerances };
  });
  return { rows, offsets, tolerances, observations };
}

function resolveFrame(observation, frameCount) {
  if (observation.frame !== null) return observation.frame;
  if (frameCount < 1) throw new RangeError('readout frame outside station');
  return frameCount - 1;
}

export function assertReadoutFrames(readout, frameCount) {
  if (!readout) return;
  for (const observation of readout.observations) {
    if (observation.frame === null) {
      if (frameCount < 1) throw new RangeError('readout frame outside station');
      continue;
    }
    if (observation.frame >= frameCount) throw new RangeError('readout frame outside station');
  }
}

function advanceState(state, gate) {
  const retention = state.retention.map((value, i) => value * gate.retention[i]);
  const injection = state.injection.map((value, i) => value * gate.retention[i] + gate.injection[i]);
  if (!retention.every(Number.isFinite) || !injection.every(Number.isFinite)) {
    throw new RangeError('station record overflow');
  }
  return { retention, injection };
}

/**
 * Compile a station's local raw record into a portable digest.
 *
 * The digest keeps only derived data, so the raw frames and readouts can stay
 * on the station:
 * - `outgoing` is the affine map from the station's incoming state to the state
 *   after its last frame (diagonal retention plus injection),
 * - `halfspaces` are the readout constraints expressed over the station's
 *   incoming state. A readout row seeing h = retention .* incoming + injection
 *   becomes `coefficients . incoming <= limit`, with coefficients
 *   `weights .* retention` and the injected part moved into the limit.
 *
 * A reset zeroes the effective retention from that frame onward, so readouts
 * after it get all-zero coefficients over the incoming state; they are kept as
 * constant consistency checks and still take part in the review.
 *
 * Also accepts an already-built digest (returned unchanged after validation),
 * so a station can resubmit local corrections without shipping raw data.
 */
export function buildDigest(record, width, defaultTolerance = DEFAULT_TOLERANCE) {
  if (!isObject(record)) throw new RangeError('invalid station record');
  if (record.kind === 'station-digest' || record.digest !== undefined) {
    return normalizeDigest(record.digest ?? record, width);
  }
  const { id } = record;
  if (typeof id !== 'string' || id.length === 0) throw new RangeError('invalid station id');
  const frames = record.frames ?? [];
  if (!Array.isArray(frames)) throw new RangeError('invalid station frames');
  const gates = compile(frames, width);
  const readout = normalizeReadout(record.readout, width, defaultTolerance);
  assertReadoutFrames(readout, gates.length);

  let state = { retention: Array(width).fill(1), injection: Array(width).fill(0) };
  const states = [state];
  for (const gate of gates) {
    state = advanceState(state, gate);
    states.push(state);
  }

  const halfspaces = [];
  if (readout) {
    readout.observations.forEach((observation, observationIndex) => {
      const observed = states[resolveFrame(observation, gates.length) + 1];
      for (let r = 0; r < readout.rows.length; r++) {
        const weights = readout.rows[r];
        const tolerance = observation.tolerances[r];
        const coefficients = new Array(width);
        for (let i = 0; i < width; i++) coefficients[i] = weights[i] * observed.retention[i];
        const centre = observation.targets[r] - readout.offsets[r] - dot(weights, observed.injection);
        const source = { station: id, observation: observationIndex, row: r };
        halfspaces.push({ coefficients, limit: centre + tolerance, source: { ...source, side: 'upper' } });
        halfspaces.push({
          coefficients: coefficients.map(value => -value),
          limit: tolerance - centre,
          source: { ...source, side: 'lower' },
        });
      }
    });
  }

  return {
    kind: 'station-digest',
    id,
    width,
    frames: gates.length,
    outgoing: {
      retention: state.retention.slice(),
      injection: state.injection.slice(),
    },
    halfspaces,
  };
}

/** Validate a portable digest and return a defensive copy. */
export function normalizeDigest(digest, width) {
  if (!isObject(digest)) throw new RangeError('invalid station digest');
  if (!Number.isSafeInteger(digest.width) || digest.width !== width) {
    throw new RangeError('station digest width differs');
  }
  const { id } = digest;
  if (typeof id !== 'string' || id.length === 0) throw new RangeError('invalid station id');
  if (!Number.isSafeInteger(digest.frames) || digest.frames < 0) throw new RangeError('invalid station frames');
  const outgoing = digest.outgoing;
  if (!isObject(outgoing) || !Array.isArray(outgoing.retention) || !Array.isArray(outgoing.injection)
    || outgoing.retention.length !== width || outgoing.injection.length !== width
    || !outgoing.retention.every(Number.isFinite) || !outgoing.injection.every(Number.isFinite)) {
    throw new RangeError('invalid station digest outgoing map');
  }
  if (!Array.isArray(digest.halfspaces)) throw new RangeError('invalid station digest halfspaces');
  const halfspaces = digest.halfspaces.map(halfspace => {
    if (!isObject(halfspace) || !Array.isArray(halfspace.coefficients)
      || halfspace.coefficients.length !== width
      || !halfspace.coefficients.every(Number.isFinite)
      || !Number.isFinite(halfspace.limit)) {
      throw new RangeError('invalid station digest halfspace');
    }
    const copy = {
      coefficients: halfspace.coefficients.slice(),
      limit: halfspace.limit,
    };
    if (halfspace.source !== undefined) copy.source = { ...halfspace.source };
    return copy;
  });
  return {
    kind: 'station-digest',
    id,
    width,
    frames: digest.frames,
    outgoing: { retention: outgoing.retention.slice(), injection: outgoing.injection.slice() },
    halfspaces,
  };
}

/**
 * Chain station digests, in sequence order, into halfspaces over the one shared
 * initial state.
 *
 * Stations are consecutive segments of a single gated sequence: the incoming
 * state of each station is the outgoing state of the previous one. A digest's
 * local constraints are expressed over its own incoming state; substituting the
 * composed upstream affine map puts them over the shared initial state, so an
 * upstream gate frame correction automatically reshapes every downstream
 * constraint without touching downstream digests.
 *
 * Returns `{ halfspaces, outgoing }` where `outgoing` is the affine map from
 * the initial state to the state after the last station.
 */
export function chainDigests(digests, width) {
  const halfspaces = [];
  let state = { retention: Array(width).fill(1), injection: Array(width).fill(0) };
  for (const digest of digests) {
    if (digest.width !== width) throw new RangeError('station digest width differs');
    for (const halfspace of digest.halfspaces) {
      const coefficients = new Array(width);
      for (let j = 0; j < width; j++) coefficients[j] = halfspace.coefficients[j] * state.retention[j];
      const shifted = dot(halfspace.coefficients, state.injection);
      halfspaces.push({
        coefficients,
        limit: halfspace.limit - shifted,
        ...(halfspace.source === undefined ? {} : { source: { ...halfspace.source } }),
      });
    }
    state = {
      retention: state.retention.map((value, i) => digest.outgoing.retention[i] * value),
      injection: state.injection.map((value, i) => digest.outgoing.retention[i] * value + digest.outgoing.injection[i]),
    };
    if (!state.retention.every(Number.isFinite) || !state.injection.every(Number.isFinite)) {
      throw new RangeError('station chain overflow');
    }
  }
  return { halfspaces, outgoing: state };
}
