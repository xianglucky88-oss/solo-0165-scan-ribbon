import { vector } from './vector.js';

const isPositiveInt = value => Number.isSafeInteger(value) && value > 0;
const isNonNegativeInt = value => Number.isSafeInteger(value) && value >= 0;

function normalizeUse(rawUse, fragment, parameters, parameterOrder) {
  if (typeof rawUse === 'string') {
    if (!rawUse) throw new RangeError('invalid shared parameter id');
    if (!parameters.has(rawUse)) {
      parameters.set(rawUse, { id: rawUse, role: null });
      parameterOrder.push(rawUse);
    }
    return { parameter: rawUse, role: null, frames: null };
  }
  if (!rawUse || typeof rawUse !== 'object') throw new RangeError('invalid fragment parameter usage');
  const parameter = rawUse.parameter ?? rawUse.id ?? rawUse.name;
  if (typeof parameter !== 'string' || parameter.length === 0) {
    throw new RangeError('invalid shared parameter id');
  }
  const role = rawUse.role ?? rawUse.kind ?? null;
  if (role !== null && role !== 'retention' && role !== 'injection') {
    throw new RangeError('invalid gate parameter role');
  }
  if (!parameters.has(parameter)) {
    parameters.set(parameter, { id: parameter, role });
    parameterOrder.push(parameter);
  } else if (role && !parameters.get(parameter).role) {
    parameters.get(parameter).role = role;
  }
  let frames = null;
  if (rawUse.frames !== undefined && rawUse.frames !== null) {
    if (!Array.isArray(rawUse.frames) || rawUse.frames.length === 0) {
      throw new RangeError('invalid usage frame list');
    }
    frames = rawUse.frames.map(position => {
      if (!isNonNegativeInt(position) || position < fragment.start || position >= fragment.end) {
        throw new RangeError('usage frame outside fragment range');
      }
      return position;
    });
  }
  return { parameter, role, frames };
}

function fragmentRange(rawFragment) {
  const start = rawFragment.start ?? rawFragment.offset;
  const end = rawFragment.end ?? (rawFragment.length !== undefined ? start + rawFragment.length : null);
  if (!isNonNegativeInt(start) || !isPositiveInt(end) || end <= start) {
    throw new RangeError('invalid fragment range');
  }
  return { start, end };
}

export function createShardManifest(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new RangeError('invalid shard manifest');
  }
  if (spec.width !== undefined && spec.width !== null && !isPositiveInt(spec.width)) {
    throw new RangeError('invalid hidden width');
  }
  const width = spec.width ?? null;

  const parameters = new Map();
  const parameterOrder = [];
  for (const rawParameter of spec.parameters ?? []) {
    const id = typeof rawParameter === 'string' ? rawParameter : rawParameter?.id ?? rawParameter?.name;
    if (typeof id !== 'string' || id.length === 0) throw new RangeError('invalid shared parameter id');
    if (parameters.has(id)) throw new RangeError(`duplicate shared parameter ${id}`);
    const role = typeof rawParameter === 'object' ? (rawParameter.role ?? rawParameter.kind ?? null) : null;
    if (role !== null && role !== 'retention' && role !== 'injection') {
      throw new RangeError('invalid gate parameter role');
    }
    parameters.set(id, { id, role });
    parameterOrder.push(id);
  }

  const rawFragments = Array.isArray(spec.fragments) ? spec.fragments : [];
  if (rawFragments.length === 0) throw new RangeError('shard manifest requires fragments');
  const hasExplicitSequences = Array.isArray(spec.sequences) && spec.sequences.length > 0;

  // Sequence registry: explicit entries win; otherwise derive one sequence per fragment key.
  const sequences = new Map();
  const sequenceOrder = [];
  const explicitSequences = new Set();
  for (const rawSequence of Array.isArray(spec.sequences) ? spec.sequences : []) {
    if (!rawSequence || typeof rawSequence !== 'object') throw new RangeError('invalid sequence manifest');
    const id = rawSequence.id ?? rawSequence.name;
    if (typeof id !== 'string' || id.length === 0) throw new RangeError('invalid sequence id');
    if (sequences.has(id)) throw new RangeError(`duplicate sequence ${id}`);
    if (!isNonNegativeInt(rawSequence.length)) throw new RangeError(`invalid sequence length for ${id}`);
    let initial = null;
    if (rawSequence.initial !== undefined && rawSequence.initial !== null) {
      initial = vector(rawSequence.initial, rawSequence.initial.length, 'sequence initial');
      if (width !== null && initial.length !== width) throw new RangeError('hidden width mismatch');
    }
    sequences.set(id, { id, length: rawSequence.length, initial });
    sequenceOrder.push(id);
    explicitSequences.add(id);
  }

  const draftRanges = rawFragments.map(rawFragment => {
    if (!rawFragment || typeof rawFragment !== 'object') throw new RangeError('invalid fragment manifest');
    const sequenceId = rawFragment.sequence ?? rawFragment.sequenceId;
    if (typeof sequenceId !== 'string' || sequenceId.length === 0) {
      throw new RangeError('fragment requires a sequence id');
    }
    const range = fragmentRange(rawFragment);
    return { rawFragment, sequenceId, ...range };
  });

  for (const draft of draftRanges) {
    const existing = sequences.get(draft.sequenceId);
    if (!existing) {
      if (hasExplicitSequences) {
        throw new RangeError(`fragment references unknown sequence ${draft.sequenceId}`);
      }
      // Sequence length is derived from the fragment partition when no registry is given.
      sequences.set(draft.sequenceId, { id: draft.sequenceId, length: draft.end, initial: null });
      sequenceOrder.push(draft.sequenceId);
    } else if (explicitSequences.has(draft.sequenceId)) {
      if (draft.end > existing.length) {
        throw new RangeError(`fragment exceeds sequence length for ${draft.sequenceId}`);
      }
    } else if (draft.end > existing.length) {
      existing.length = draft.end;
    }
  }

  const fragments = [];
  const fragmentsById = new Map();
  const fragmentsBySequence = new Map(sequenceOrder.map(id => [id, []]));
  for (const draft of draftRanges) {
    const { rawFragment, sequenceId, start, end } = draft;
    const id = rawFragment.id ?? rawFragment.fragmentId;
    if (typeof id !== 'string' || id.length === 0) throw new RangeError('invalid fragment id');
    if (fragmentsById.has(id)) throw new RangeError(`duplicate fragment ${id}`);
    const uses = (rawFragment.uses ?? rawFragment.parameters ?? []).map(rawUse =>
      normalizeUse(rawUse, { start, end }, parameters, parameterOrder));
    const fragment = {
      id,
      sequence: sequenceId,
      start,
      end,
      length: end - start,
      hasLoss: rawFragment.loss === true || rawFragment.hasLoss === true,
      uses,
    };
    fragments.push(fragment);
    fragmentsById.set(id, fragment);
    fragmentsBySequence.get(sequenceId).push(fragment);
  }

  for (const sequenceId of sequenceOrder) {
    const ordered = fragmentsBySequence.get(sequenceId).slice().sort((a, b) => a.start - b.start);
    fragmentsBySequence.set(sequenceId, ordered);
    const sequence = sequences.get(sequenceId);
    if (ordered.length === 0) {
      if (sequence.length !== 0) throw new RangeError(`sequence ${sequenceId} has no fragments`);
      continue;
    }
    if (ordered[0].start !== 0) throw new RangeError(`sequence ${sequenceId} has an uncovered prefix`);
    for (let i = 1; i < ordered.length; i++) {
      if (ordered[i].start !== ordered[i - 1].end) {
        throw new RangeError(`fragments of sequence ${sequenceId} do not abut`);
      }
    }
    if (ordered.at(-1).end !== sequence.length) {
      throw new RangeError(`sequence ${sequenceId} frames are not fully covered`);
    }
  }

  const resolvedWidth = width ?? sequences.get(sequenceOrder[0])?.initial?.length ?? null;
  return {
    shardPlan: true,
    width: resolvedWidth,
    sequences: sequenceOrder.map(id => sequences.get(id)),
    sequenceById: sequences,
    parameters: parameterOrder.map(id => parameters.get(id)),
    parameterById: parameters,
    fragments,
    fragmentsById,
    fragmentsBySequence,
  };
}

export const normalizeShardManifest = createShardManifest;
