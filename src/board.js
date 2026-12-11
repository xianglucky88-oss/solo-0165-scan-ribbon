import { vector } from './vector.js';
import { normalizePlan } from './plan.js';
import { assignmentCount, assignmentBits, assignmentWeight } from './assignments.js';
import { forceKey } from './patterns.js';
import { simulateRun, affineApply, evalScalarAffine } from './pattern-scan.js';
import { normalizeReports, evaluateEvidence } from './evidence.js';
import { weightedMoments, conditionalMoments, momentResult } from './moments.js';
import { resolveSwitchRef } from './switches.js';
import { resolveWindowRef } from './windows.js';
import { buildStationHandovers } from './stations.js';

const HANDOVER_FORMAT = 'scan-ribbon.station-handover/v1';

function registryFromHandovers(handovers) {
  const base = handovers[0];
  const switches = {
    list: base.switches.map((sw, index) => ({ ...sw, index })),
    byId: new Map(base.switches.map((sw, index) => [String(sw.id), { ...sw, index }])),
  };
  const windows = {
    list: base.windows.map((win, index) => ({ ...win, index })),
    byId: new Map(base.windows.map((win, index) => [String(win.id), { ...win, index }])),
  };
  const positions = {
    list: base.positions.map((pos, index) => ({ ...pos, index })),
    byId: new Map(base.positions.map(pos => [String(pos.id), pos])),
  };
  return { switches, windows, positions };
}

function validateHandovers(handovers) {
  if (!Array.isArray(handovers) || handovers.length === 0) throw new RangeError('at least one station handover is required');
  const base = handovers[0];
  if (base.format !== HANDOVER_FORMAT) throw new RangeError('unrecognized station handover format');
  for (const h of handovers) {
    if (h.format !== HANDOVER_FORMAT) throw new RangeError('mixed station handover formats');
    if (h.width !== base.width || h.totalFrames !== base.totalFrames) {
      throw new RangeError('station handovers disagree on width or frame count');
    }
    if (JSON.stringify(h.switches) !== JSON.stringify(base.switches)) {
      throw new RangeError('station handovers disagree on the switch registry');
    }
    if (JSON.stringify(h.windows) !== JSON.stringify(base.windows)) {
      throw new RangeError('station handovers disagree on intervention windows');
    }
    if (JSON.stringify(h.positions) !== JSON.stringify(base.positions)) {
      throw new RangeError('station handovers disagree on readout positions');
    }
    if (JSON.stringify(h.menu) !== JSON.stringify(base.menu)) {
      throw new RangeError('station handovers disagree on the query menu');
    }
    const expectedAssignments = assignmentCount(base.switches.length);
    for (const key of Object.keys(base.tables)) {
      if (!Array.isArray(h.tables[key]) || h.tables[key].length !== expectedAssignments) {
        throw new RangeError(`station handover table ${key} has wrong assignment count`);
      }
    }
  }
  const ordered = handovers.slice().sort((a, b) => a.range[0] - b.range[0]);
  if (ordered[0].range[0] !== 0 || ordered.at(-1).range[1] !== base.totalFrames) {
    throw new RangeError('station ranges must cover the whole record');
  }
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i].range[0] !== ordered[i - 1].range[1]) {
      throw new RangeError('station ranges must abut without gaps or overlaps');
    }
  }
  return ordered;
}

/** Centralized engine: direct whole-record replay for every pattern/assignment. */
function createCentralEngine(plan) {
  const count = assignmentCount(plan.switches.list.length);
  const probabilities = plan.switches.list.map(sw => sw.p);
  const weights = Array.from({ length: count }, (_, az) => assignmentWeight(assignmentBits(az, plan.switches.list.length), probabilities));
  const runCache = new Map();

  const run = (az, override) => {
    const cacheKey = override ? `${az}|${override.switchIndex}:${override.start}:${override.end}:${override.force}` : `${az}|natural`;
    let result = runCache.get(cacheKey);
    if (!result) {
      result = simulateRun(plan, az, override);
      runCache.set(cacheKey, result);
    }
    return result;
  };

  return {
    mode: 'central',
    count,
    probabilities,
    weights,
    positionIds: plan.positions.list.map(p => String(p.id)),
    naturalProbes() {
      const probes = new Map();
      for (const position of plan.positions.list) probes.set(String(position.id), new Array(count));
      for (let az = 0; az < count; az += 1) {
        const result = run(az, null);
        for (const position of plan.positions.list) {
          probes.get(String(position.id))[az] = result.probes.get(position.id);
        }
      }
      return probes;
    },
    armTotals(q, w, force) {
      const window = plan.windows.list[w];
      const override = { switchIndex: q, start: window.start, end: window.end, force };
      return Array.from({ length: count }, (_, az) => run(az, override).total);
    },
  };
}

/** Distributed engine: compose fixed-size station affine tables in range order. */
function createHandoverEngine(orderedHandovers, initial, registry) {
  const base = orderedHandovers[0];
  const count = assignmentCount(base.switches.length);
  const probabilities = base.probabilities.slice();
  const weights = Array.from({ length: count }, (_, az) => assignmentWeight(assignmentBits(az, base.switches.length), probabilities));
  const totalCache = new Map();
  let probeCache = null;

  const propagate = key => {
    const cached = totalCache.get(key);
    if (cached) return cached;
    const totals = new Array(count);
    for (let az = 0; az < count; az += 1) {
      let entry = initial.slice();
      let total = 0;
      for (const station of orderedHandovers) {
        const row = station.tables[key][az];
        total += evalScalarAffine(row.total, entry);
        entry = affineApply(row.summary, entry);
      }
      if (!Number.isFinite(total)) throw new RangeError('nonfinite intervention total');
      totals[az] = total;
    }
    totalCache.set(key, totals);
    return totals;
  };

  return {
    mode: 'stations',
    count,
    probabilities,
    weights,
    positionIds: registry.positions.list.map(p => String(p.id)),
    naturalProbes() {
      if (probeCache) return probeCache;
      const probes = new Map(registry.positions.list.map(p => [String(p.id), new Array(count)]));
      for (let az = 0; az < count; az += 1) {
        let entry = initial.slice();
        for (const station of orderedHandovers) {
          const row = station.tables.natural[az];
          for (const [pid, affine] of Object.entries(row.probes)) {
            probes.get(pid)[az] = evalScalarAffine(affine, entry);
          }
          entry = affineApply(row.summary, entry);
        }
      }
      probeCache = probes;
      return probes;
    },
    armTotals(q, w, force) {
      return propagate(forceKey(q, w, force));
    },
  };
}

/**
 * Review board used after stations are offline (or for centralized checking).
 * Holds the accumulating field report ledger and answers switch x window
 * intervention queries with paired-draw expectation and variance.
 */
export class ReviewBoard {
  constructor(engine, registry, options = {}) {
    this.engine = engine;
    this.registry = registry;
    this.initial = options.initial ?? null;
    this.source = options.source ?? engine.mode;
    this.#reports = [];
  }

  #reports;

  /** Append one field readout interval report (normalized immediately). */
  addReport(report) {
    this.#reports.push(...normalizeReports([report], new Set(this.engine.positionIds)));
    return this;
  }

  /** Append several reports arriving successively from the same run. */
  addReports(reports) {
    this.#reports.push(...normalizeReports(reports, new Set(this.engine.positionIds)));
    return this;
  }

  getReports() {
    return this.#reports.map(report => ({ ...report }));
  }

  clearReports() {
    this.#reports = [];
    return this;
  }

  get positionIds() {
    return this.engine.positionIds.slice();
  }

  /**
   * Check whether the given (or accumulated) readout intervals can occur
   * simultaneously with positive probability under the single shared draws.
   */
  feasibility(reports) {
    const use = reports === undefined
      ? this.#reports
      : normalizeReports(reports, new Set(this.engine.positionIds));
    if (use.length === 0) {
      return { feasible: true, probability: 1, reportCount: 0, mask: null, satisfying: null };
    }
    const probes = this.engine.naturalProbes();
    return evaluateEvidence(probes, use, this.engine.probabilities);
  }

  /**
   * Query the paired difference of whole-segment readout totals between forcing
   * the selected switch open and closed inside the registered window.
   *
   * The two arms share the same joint assignment `z`; the queried switch's draw
   * is used normally outside the window. When reports are present (ledger or
   * `options.reports`), moments are updated under the common-basis posterior;
   * if the reports are jointly impossible the result carries `feasible:false`
   * (or throws with `strict:true`).
   */
  impact(switchRef, windowRef, options = {}) {
    const q = resolveSwitchRef(switchRef, this.registry.switches);
    const w = resolveWindowRef(windowRef, this.registry.windows);
    const reports = options.reports !== undefined
      ? normalizeReports(options.reports, new Set(this.engine.positionIds))
      : this.#reports;

    const openTotals = this.engine.armTotals(q, w, 1);
    const closedTotals = this.engine.armTotals(q, w, 0);
    const differences = openTotals.map((value, az) => value - closedTotals[az]);
    const weights = this.engine.weights;

    const switchEcho = { ...this.registry.switches.list[q] };
    const windowEcho = { ...this.registry.windows.list[w] };
    delete switchEcho.index;
    delete windowEcho.index;

    let evidence = null;
    let moments;
    if (reports.length > 0) {
      const verdict = this.feasibility(reports);
      evidence = {
        reportCount: reports.length,
        probability: verdict.probability,
        feasible: verdict.feasible,
        satisfyingCount: verdict.satisfying?.length ?? 0,
      };
      if (!verdict.feasible) {
        if (options.strict) {
          throw new RangeError('readout reports have no common positive-probability realization');
        }
        return {
          feasible: false,
          paired: true,
          switch: switchEcho,
          window: windowEcho,
          evidence,
          assignmentCount: this.engine.count,
        };
      }
      moments = conditionalMoments(differences, weights, verdict.mask);
    } else {
      moments = weightedMoments(differences, weights);
    }

    const result = momentResult(moments, {
      feasible: true,
      paired: true,
      switch: switchEcho,
      window: windowEcho,
      assignmentCount: this.engine.count,
      evidence,
    });

    if (options.detail) {
      result.distribution = differences.map((difference, az) => ({
        index: az,
        bits: assignmentBits(az, this.registry.switches.list.length),
        weight: weights[az],
        difference,
      }));
    }
    return result;
  }

  /** Alias for `impact`. */
  query(switchRef, windowRef, options) {
    return this.impact(switchRef, windowRef, options);
  }
}

/** Build the centralized review board directly from a batch of records. */
export function createCentralBoard(spec) {
  const plan = normalizePlan(spec);
  const engine = createCentralEngine(plan);
  return new ReviewBoard(engine, { switches: plan.switches, windows: plan.windows, positions: plan.positions }, {
    initial: plan.initial,
    source: 'central',
  });
}

/** Assemble per-station handovers (any partition) into one review board. */
export function assembleStationBoard(handovers, options = {}) {
  const ordered = validateHandovers(handovers);
  const base = ordered[0];
  const registry = registryFromHandovers(ordered);
  const width = base.width;
  const stampedInitial = ordered.map(h => h.initial).find(value => Array.isArray(value));
  const initialSource = options.initial ?? stampedInitial ?? Array(width).fill(0);
  const initial = vector(initialSource, width, 'initial');
  const engine = createHandoverEngine(ordered, initial, registry);
  return new ReviewBoard(engine, registry, { initial, source: 'stations' });
}

/** Convenience: build handovers for a partition and assemble the board. */
export function stationReviewBoard(spec, cuts, options = {}) {
  const plan = normalizePlan(spec);
  const handovers = buildStationHandovers(plan, cuts, options);
  return assembleStationBoard(handovers, { initial: options.initial ?? plan.initial });
}

export { HANDOVER_FORMAT };
