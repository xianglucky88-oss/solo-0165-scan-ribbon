import { solveBounds } from './lp.js';
import {
  buildDigest,
  chainDigests,
  normalizeDigest,
} from './station.js';

const DEFAULT_TOLERANCE = 1e-6;

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function coordinateReport(result, width) {
  if (!result.feasible) {
    return {
      width,
      feasible: false,
      coordinates: null,
      unboundedBelow: null,
      unboundedAbove: null,
      witness: null,
    };
  }
  return {
    width,
    feasible: true,
    coordinates: result.coordinates.map(entry => ({
      index: entry.index,
      lower: entry.lower,
      upper: entry.upper,
      boundedBelow: entry.boundedBelow,
      boundedAbove: entry.boundedAbove,
    })),
    unboundedBelow: result.coordinates.filter(entry => !entry.boundedBelow).map(entry => entry.index),
    unboundedAbove: result.coordinates.filter(entry => !entry.boundedAbove).map(entry => entry.index),
    witness: result.witness.slice(),
  };
}

function evaluate(digests, width, options) {
  const { halfspaces } = chainDigests(digests, width);
  return coordinateReport(solveBounds(halfspaces, width, options), width);
}

function validateStationId(id) {
  if (typeof id !== 'string' || id.length === 0) throw new RangeError('invalid station id');
  return id;
}

/**
 * Accept stations either as an ordered array or as `{ id: record }`. Order is
 * significant: stations are consecutive segments of one gated sequence.
 */
function stationEntries(stations) {
  if (Array.isArray(stations)) return stations;
  if (!isObject(stations)) throw new RangeError('invalid station list');
  return Object.entries(stations).map(([id, station]) => {
    if (!isObject(station)) throw new RangeError('invalid station record');
    if (station.id !== undefined && station.id !== id) throw new RangeError('station id mismatch');
    return { ...station, id };
  });
}

function buildDigestList(stations, width, tolerance) {
  const seen = new Set();
  return stationEntries(stations).map(record => {
    const digest = buildDigest(record, width, tolerance);
    if (seen.has(digest.id)) throw new RangeError('duplicate station id');
    seen.add(digest.id);
    return digest;
  });
}

/**
 * One-shot joint feasibility review of station records.
 *
 * `stations` is an ordered list (or `{ id: record }` map) of
 * `{ id, frames, readout }`, or of prebuilt station digests. `frames` are the
 * raw gate frames owned by that station, resets included, and `readout` follows
 * `station.js`.
 *
 * Stations are consecutive segments of one gated sequence, so each continues
 * from the previous one's outgoing state and an upstream frame correction
 * changes every downstream readout. The only shared unknown is the sequence's
 * initial state; raw frames and readouts stay with their station.
 *
 * Returns `{ width, feasible, coordinates, unboundedBelow, unboundedAbove,
 * witness }`. On success every initial coordinate carries the tightest
 * `lower`/`upper` implied by all station records. A coordinate with no finite
 * lower or upper bound has `boundedBelow`/`boundedAbove` false and a null bound,
 * and its index appears in `unboundedBelow`/`unboundedAbove`. On failure
 * `coordinates`, the unbounded lists and the witness are null.
 *
 * Readouts taken after a reset still take part: they cannot constrain the
 * initial state, but they must still agree with the state the resets inject.
 */
export function reviewStations(stations, width, options = {}) {
  if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid hidden width');
  if (!isObject(options)) throw new RangeError('invalid review options');
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
  return evaluate(buildDigestList(stations, width, tolerance), width, {
    epsilon: options.epsilon,
    feasibilityEpsilon: options.feasibilityEpsilon,
  });
}

export const reviewInitialStates = reviewStations;

function normalizeRevision(version) {
  if (!Number.isSafeInteger(version) || version < 1) throw new RangeError('invalid revision version');
  return version;
}

/**
 * Versioned reviewer for station records that stay where they are.
 *
 * Stations are supplied in sequence order as records with an `id` (or as
 * prebuilt digests), and are immediately reduced to portable digests; the raw
 * frames and readouts are not retained here. Version 0 is the initial evidence.
 *
 * A revision names the stations it touches and receives one report per named
 * station: a digest from `buildDigest`, a raw local record, or `{ digest }`.
 * Nothing changes until every named station has reported, so queries keep
 * returning the previous complete version while a revision is in flight.
 * Declaring a newer revision supersedes any older revision still in flight, and
 * a report for a superseded or already-merged revision is acknowledged as stale.
 * No report can move the active version backwards.
 *
 * `review()` and `station()` both evaluate the same active evidence snapshot
 * (the current one, or the latest at or before an optional version), so a
 * station query reports the same version, feasibility and coordinate ranges as
 * a central review of that evidence. `digests()` exposes that snapshot.
 */
export class StationReview {
  #width;
  #options;
  #order;
  #snapshot;
  #history;
  #pending;

  constructor(stations, width, options = {}) {
    if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid hidden width');
    if (!isObject(options)) throw new RangeError('invalid review options');
    this.#width = width;
    this.#options = {
      tolerance: options.tolerance ?? DEFAULT_TOLERANCE,
      epsilon: options.epsilon,
      feasibilityEpsilon: options.feasibilityEpsilon,
    };
    const digests = buildDigestList(stations, width, this.#options.tolerance);
    const evidence = new Map();
    const stationVersions = new Map();
    for (const digest of digests) {
      evidence.set(digest.id, digest);
      stationVersions.set(digest.id, 0);
    }
    this.#order = digests.map(digest => digest.id);
    const initial = { version: 0, evidence, stationVersions, order: this.#order.slice() };
    this.#snapshot = initial;
    this.#history = [initial];
    this.#pending = new Map();
  }

  get activeVersion() {
    return this.#snapshot.version;
  }

  get width() {
    return this.#width;
  }

  /** Stations in sequence order, with the version each last changed at. */
  get stations() {
    return this.#order.map(id => ({ id, version: this.#snapshot.stationVersions.get(id) }));
  }

  pending(version) {
    const entry = this.#pending.get(normalizeRevision(version));
    return entry ? this.#pendingView(version, entry) : null;
  }

  #pendingView(version, entry) {
    return {
      version,
      activeVersion: this.#snapshot.version,
      stations: entry.stations.slice(),
      reported: entry.stations.filter(id => entry.digests.has(id)),
      remaining: entry.stations.filter(id => !entry.digests.has(id)),
    };
  }

  declare(version, stationIds) {
    normalizeRevision(version);
    if (!Array.isArray(stationIds) || stationIds.length === 0
      || !stationIds.every(id => typeof id === 'string' && id.length > 0)) {
      throw new RangeError('invalid revision stations');
    }
    if (new Set(stationIds).size !== stationIds.length) throw new RangeError('duplicate revision station');
    for (const id of stationIds) {
      if (!this.#order.includes(id)) throw new RangeError(`unknown station: ${id}`);
    }
    if (version <= this.#snapshot.version) {
      return { version, stale: true, activeVersion: this.#snapshot.version };
    }
    for (const key of this.#pending.keys()) {
      if (key > version) return { version, stale: true, activeVersion: this.#snapshot.version };
    }
    const existing = this.#pending.get(version);
    if (existing) {
      const same = existing.stations.length === stationIds.length
        && existing.stations.every(id => stationIds.includes(id));
      if (!same) throw new RangeError('revision redeclared with different stations');
      return { ...this.#pendingView(version, existing), stale: false };
    }
    // A newly declared revision supersedes older in-flight revisions; their
    // late reports are stale rather than activating out of order.
    for (const key of this.#pending.keys()) {
      if (key < version) this.#pending.delete(key);
    }
    // Station order is sequence order, never declaration order.
    const stations = this.#order.filter(id => stationIds.includes(id));
    const entry = { stations, digests: new Map() };
    this.#pending.set(version, entry);
    return { ...this.#pendingView(version, entry), stale: false };
  }

  /** Normalise a report: a digest, a `{ digest }` wrapper, or a raw record. */
  #reportDigest(stationId, report) {
    if (!isObject(report)) throw new RangeError('invalid station report');
    const candidate = report.digest ?? report;
    const digest = candidate.kind === 'station-digest' || candidate.halfspaces !== undefined
      ? normalizeDigest(candidate, this.#width)
      : buildDigest({ ...candidate, id: candidate.id ?? stationId }, this.#width, this.#options.tolerance);
    if (digest.id !== stationId) throw new RangeError('station digest id differs');
    return digest;
  }

  submit(version, stationId, report) {
    normalizeRevision(version);
    validateStationId(stationId);
    if (version <= this.#snapshot.version) {
      return { version, stale: true, activated: false, activeVersion: this.#snapshot.version };
    }
    const pending = this.#pending.get(version);
    if (!pending) {
      for (const key of this.#pending.keys()) {
        if (key > version) {
          return { version, stale: true, activated: false, activeVersion: this.#snapshot.version };
        }
      }
      throw new RangeError('revision not declared');
    }
    if (!pending.stations.includes(stationId)) throw new RangeError('station not part of revision');
    if (pending.digests.has(stationId)) throw new RangeError('duplicate station update');
    return this.#activate(version, stationId, this.#reportDigest(stationId, report));
  }

  #activate(version, stationId, digest) {
    const pending = this.#pending.get(version);
    pending.digests.set(stationId, digest);

    const remaining = pending.stations.filter(id => !pending.digests.has(id));
    if (remaining.length > 0) {
      return {
        version,
        stale: false,
        activated: false,
        activeVersion: this.#snapshot.version,
        remaining,
      };
    }

    const evidence = new Map(this.#snapshot.evidence);
    const stationVersions = new Map(this.#snapshot.stationVersions);
    for (const id of pending.stations) {
      evidence.set(id, pending.digests.get(id));
      stationVersions.set(id, version);
    }
    const snapshot = { version, evidence, stationVersions, order: this.#order.slice() };
    this.#snapshot = snapshot;
    this.#history.push(snapshot);
    for (const key of this.#pending.keys()) {
      if (key <= version) this.#pending.delete(key);
    }
    return { version, stale: false, activated: true, activeVersion: version, remaining: [] };
  }

  /**
   * Adopt a complete revision in one step when the caller already holds every
   * declared station's report. Equivalent to `declare` followed by one
   * `submit` per station, in sequence order. Every report is validated before
   * any of them is recorded, so a malformed report leaves the revision
   * untouched.
   */
  revise(version, reports) {
    if (!isObject(reports)) throw new RangeError('invalid revision payload');
    const ids = Object.keys(reports);
    if (ids.length === 0) throw new RangeError('invalid revision stations');
    const prepared = new Map();
    for (const id of ids) {
      validateStationId(id);
      prepared.set(id, this.#reportDigest(id, reports[id]));
    }
    const declared = this.declare(version, ids);
    if (declared.stale) {
      return { version, stale: true, activated: false, activeVersion: this.#snapshot.version };
    }
    let result = null;
    for (const id of declared.stations) {
      result = this.#activate(version, id, prepared.get(id));
    }
    return result;
  }

  #resolve(version) {
    if (version === undefined || version === null) return this.#snapshot;
    if (!Number.isSafeInteger(version) || version < 0) throw new RangeError('invalid revision version');
    let best = this.#history[0];
    for (const snapshot of this.#history) {
      if (snapshot.version <= version && snapshot.version > best.version) best = snapshot;
    }
    return best;
  }

  #report(snapshot) {
    const digests = snapshot.order
      .filter(id => snapshot.evidence.has(id))
      .map(id => snapshot.evidence.get(id));
    return { version: snapshot.version, ...evaluate(digests, this.#width, this.#options) };
  }

  review(version) {
    return this.#report(this.#resolve(version));
  }

  station(id, version) {
    validateStationId(id);
    const snapshot = this.#resolve(version);
    if (!snapshot.evidence.has(id)) throw new RangeError('unknown station');
    return {
      station: id,
      stationVersion: snapshot.stationVersions.get(id) ?? null,
      ...this.#report(snapshot),
    };
  }

  /**
   * The activated evidence for `version`, in sequence order, as digests. Passing
   * this list to `reviewStations` reproduces `review(version)` exactly.
   */
  digests(version) {
    const snapshot = this.#resolve(version);
    return snapshot.order
      .filter(id => snapshot.evidence.has(id))
      .map(id => ({
        ...snapshot.evidence.get(id),
        version: snapshot.stationVersions.get(id),
      }));
  }
}
