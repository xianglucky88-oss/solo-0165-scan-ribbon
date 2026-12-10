import { createShardManifest } from './shard-manifest.js';

const zeros = width => Array(width).fill(0);
const addVector = (target, values) => {
  for (let j = 0; j < target.length; j++) target[j] += values[j];
};
const affineValue = (term, z) => term.map ? term.map.map((scale, j) => scale * z[j] + term.bias[j])
  : term.base.map((value, j) => value + term.slope[j] * z[j]);

function reportWidth(report) {
  return report?.width ?? report?.chain?.map?.length ?? report?.chain?.bias?.length ?? null;
}

export function validateShardReport(plan, report) {
  if (!report || typeof report !== 'object') throw new RangeError('invalid shard fragment report');
  const fragmentId = report.fragmentId ?? report.id;
  if (typeof fragmentId !== 'string' || !fragmentId) throw new RangeError('report missing fragment id');
  const fragment = plan.fragmentsById.get(fragmentId);
  if (!fragment) throw new RangeError(`report references unknown fragment ${fragmentId}`);
  if (report.sequenceId !== undefined && report.sequenceId !== fragment.sequence) {
    throw new RangeError(`report ${fragmentId} has mismatched sequence`);
  }
  if (report.start !== undefined && report.start !== fragment.start) {
    throw new RangeError(`report ${fragmentId} has mismatched start`);
  }
  if (report.end !== undefined && report.end !== fragment.end) {
    throw new RangeError(`report ${fragmentId} has mismatched end`);
  }
  const width = reportWidth(report);
  if (!Number.isSafeInteger(width) || width < 1) throw new RangeError(`report ${fragmentId} has invalid width`);
  if (plan.width !== null && width !== plan.width) {
    throw new RangeError(`report ${fragmentId} width differs from manifest`);
  }
  if (!report.chain || !Array.isArray(report.chain.map) || !Array.isArray(report.chain.bias)
    || report.chain.map.length !== width || report.chain.bias.length !== width
    || ![...report.chain.map, ...report.chain.bias].every(Number.isFinite)) {
    throw new RangeError(`report ${fragmentId} has invalid chain packet`);
  }
  if (!report.parameters || typeof report.parameters !== 'object') {
    throw new RangeError(`report ${fragmentId} missing parameter terms`);
  }
  for (const [parameterId, term] of Object.entries(report.parameters)) {
    if (!term || !Array.isArray(term.base) || !Array.isArray(term.slope)
      || term.base.length !== width || term.slope.length !== width
      || ![...term.base, ...term.slope].every(Number.isFinite)) {
      throw new RangeError(`report ${fragmentId} has invalid term for ${parameterId}`);
    }
  }
  if (fragment.uses.length > 0) {
    const declared = new Set(fragment.uses.map(use => use.parameter));
    const reported = new Set(Object.keys(report.parameters));
    for (const id of reported) {
      if (!declared.has(id)) throw new RangeError(`fragment ${fragmentId} reports undeclared parameter ${id}`);
    }
    for (const id of declared) {
      if (!reported.has(id)) throw new RangeError(`fragment ${fragmentId} missing term for parameter ${id}`);
    }
  }
  return fragment;
}

function assemble(plan, reports) {
  let width = plan.width;
  if (width === null) {
    for (const report of reports.values()) {
      width = reportWidth(report);
      if (width !== null) break;
    }
  }
  width = width ?? 0;

  const missingFragments = [];
  for (const fragment of plan.fragments) {
    if (!reports.has(fragment.id)) missingFragments.push(fragment.id);
  }
  const complete = missingFragments.length === 0;

  // Parameter registry: catalog + manifest usage + any report-only ids.
  const parameterIds = new Set(plan.parameters.map(parameter => parameter.id));
  const usedBy = new Map();
  const requiredFragments = new Map();
  for (const fragment of plan.fragments) {
    for (const use of fragment.uses) {
      parameterIds.add(use.parameter);
      if (!usedBy.has(use.parameter)) usedBy.set(use.parameter, []);
      usedBy.get(use.parameter).push({
        sequence: fragment.sequence, fragment: fragment.id,
        role: use.role, frames: use.frames,
      });
      if (!requiredFragments.has(use.parameter)) requiredFragments.set(use.parameter, new Set());
      requiredFragments.get(use.parameter).add(fragment.id);
    }
  }
  for (const report of reports.values()) {
    for (const parameterId of Object.keys(report.parameters)) {
      parameterIds.add(parameterId);
      if (!requiredFragments.has(parameterId)) requiredFragments.set(parameterId, new Set());
      requiredFragments.get(parameterId).add(report.fragmentId);
    }
  }

  const parameterGradient = new Map([...parameterIds].map(id => [id, zeros(width)]));
  const contributions = new Map([...parameterIds].map(id => [id, []]));
  const evaluatedFragments = new Set();
  const sequenceViews = {};
  const initialGradient = {};

  for (const sequence of plan.sequences) {
    const fragments = plan.fragmentsBySequence.get(sequence.id);
    const count = fragments.length;
    // boundary[i] is the adjoint r_i entering fragment i at its right boundary;
    // boundary[i-1] is the adjoint leaving fragment i toward its left.
    const boundary = new Array(count).fill(null);
    const evaluated = new Array(count).fill(false);
    // An empty sequence has no frames: its initial state receives a zero gradient.
    let sequenceInitial = count === 0 ? zeros(width) : null; // r_{-1}: dL/d initial state

    // Tail anchor: no frames follow the last fragment, so its right boundary is zero.
    if (count > 0 && width > 0) boundary[count - 1] = zeros(width);

    // A fragment whose chain map is all zero is a hard cut (e.g. contains a reset):
    // its left message is the constant chain.bias, independent of the unknown right
    // boundary. Seed that left boundary so the delivered prefix can be resolved early.
    for (let i = 0; i < count; i++) {
      const report = reports.get(fragments[i].id);
      if (!report || width === 0) continue;
      if (report.chain.map.every(scale => scale === 0)) {
        const constant = report.chain.bias.slice();
        if (i === 0) {
          if (sequenceInitial === null) sequenceInitial = constant;
        } else if (boundary[i - 1] === null) {
          boundary[i - 1] = constant;
        }
      }
    }

    // Propagate known right boundaries leftward through consecutive delivered
    // fragments; each evaluation turns that fragment's affine parameter terms concrete.
    let progress = true;
    while (progress) {
      progress = false;
      for (let i = count - 1; i >= 0; i--) {
        const fragment = fragments[i];
        const report = reports.get(fragment.id);
        if (!report || evaluated[i] || boundary[i] === null) continue;
        evaluated[i] = true;
        progress = true;
        evaluatedFragments.add(fragment.id);
        for (const [parameterId, term] of Object.entries(report.parameters)) {
          const value = affineValue(term, boundary[i]);
          addVector(parameterGradient.get(parameterId), value);
          contributions.get(parameterId).push({ sequence: sequence.id, fragment: fragment.id, value });
        }
        const left = affineValue(report.chain, boundary[i]);
        if (i === 0) sequenceInitial = left;
        else boundary[i - 1] = left;
      }
    }

    const sequenceComplete = fragments.every(fragment => reports.has(fragment.id));
    const initialReady = sequenceInitial !== null;
    sequenceViews[sequence.id] = {
      id: sequence.id,
      complete: sequenceComplete,
      initialReady,
      initialGradient: initialReady ? sequenceInitial.slice() : null,
      boundaries: Object.fromEntries(fragments.map((fragment, i) => [fragment.id, boundary[i]])),
      resolved: Object.fromEntries(fragments.map((fragment, i) => [fragment.id, evaluated[i]])),
    };
    initialGradient[sequence.id] = sequenceViews[sequence.id].initialGradient;
  }

  const parameters = {};
  const pendingParameters = [];
  for (const parameterId of [...parameterIds].sort()) {
    const required = requiredFragments.get(parameterId) ?? new Set();
    const pendingFragments = [...required].filter(id => !evaluatedFragments.has(id));
    const ready = pendingFragments.length === 0;
    if (!ready) pendingParameters.push(parameterId);
    parameters[parameterId] = {
      id: parameterId,
      gradient: parameterGradient.get(parameterId).slice(),
      complete: ready,
      status: ready ? 'ready' : 'pending',
      contributions: contributions.get(parameterId),
      usedBy: usedBy.get(parameterId) ?? [],
      pendingFragments,
    };
  }

  let loss = 0;
  for (const report of reports.values()) loss += report.loss ?? 0;

  const pendingSequences = plan.sequences
    .filter(sequence => !sequenceViews[sequence.id].initialReady)
    .map(sequence => sequence.id);

  return {
    width,
    complete,
    deliveredCount: reports.size,
    totalFragments: plan.fragments.length,
    missingFragments,
    loss: { value: loss, complete },
    sequenceViews,
    initialGradient,
    parameters,
    pending: { fragments: missingFragments, sequences: pendingSequences, parameters: pendingParameters },
  };
}

export function assembleShardGradient(manifest, reports) {
  const plan = manifest?.shardPlan ? manifest : createShardManifest(manifest);
  const reportMap = reports instanceof Map
    ? new Map(reports)
    : new Map((reports ?? []).map(report => [report.fragmentId ?? report.id, report]));
  for (const report of reportMap.values()) validateShardReport(plan, report);
  return assemble(plan, reportMap);
}

export class ShardCoordinator {
  #plan;
  #reports = new Map();

  constructor(manifest) {
    this.#plan = manifest?.shardPlan ? manifest : createShardManifest(manifest);
  }

  get plan() {
    return this.#plan;
  }

  deliverReport(report) {
    const fragmentId = report?.fragmentId ?? report?.id;
    if (typeof fragmentId !== 'string') throw new RangeError('invalid shard fragment report');
    if (this.#reports.has(fragmentId)) {
      throw new RangeError(`fragment ${fragmentId} was already delivered`);
    }
    validateShardReport(this.#plan, report);
    this.#reports.set(fragmentId, report);
    return this.status();
  }

  submitReport(report) {
    return this.deliverReport(report);
  }

  status() {
    const view = assemble(this.#plan, this.#reports);
    return {
      complete: view.complete,
      delivered: view.deliveredCount,
      total: view.totalFragments,
      missing: view.missingFragments.slice(),
    };
  }

  query() {
    const view = assemble(this.#plan, this.#reports);
    const gradients = { initial: {}, parameters: {} };
    const partial = { initial: {}, parameters: {} };
    for (const sequence of this.#plan.sequences) {
      gradients.initial[sequence.id] = view.initialGradient[sequence.id]
        ? view.initialGradient[sequence.id].slice() : null;
      partial.initial[sequence.id] = gradients.initial[sequence.id];
    }
    for (const [parameterId, parameter] of Object.entries(view.parameters)) {
      partial.parameters[parameterId] = parameter.gradient.slice();
      gradients.parameters[parameterId] = parameter.complete ? parameter.gradient.slice() : null;
    }
    return {
      complete: view.complete,
      width: view.width,
      deliveredCount: view.deliveredCount,
      totalFragments: view.totalFragments,
      missingFragments: view.missingFragments,
      loss: { value: view.loss.value, complete: view.loss.complete },
      initial: gradients.initial,
      gradients,
      partial,
      sequences: view.sequenceViews,
      parameters: view.parameters,
      pending: view.pending,
    };
  }

  snapshot() {
    return this.query();
  }

  finalize() {
    const view = assemble(this.#plan, this.#reports);
    if (!view.complete) {
      throw new RangeError(`shard gradient incomplete; missing fragments: ${view.missingFragments.join(', ')}`);
    }
    const initial = {};
    const parameters = {};
    for (const sequence of this.#plan.sequences) {
      initial[sequence.id] = view.initialGradient[sequence.id].slice();
    }
    for (const [parameterId, parameter] of Object.entries(view.parameters)) {
      parameters[parameterId] = parameter.gradient.slice();
    }
    return { complete: true, width: view.width, initial, parameters, loss: view.loss.value };
  }

  result() {
    return this.finalize();
  }

  gradient() {
    return this.finalize();
  }
}

export const createShardCoordinator = manifest => new ShardCoordinator(manifest);
