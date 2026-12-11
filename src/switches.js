import { vector } from './vector.js';

const DEFAULT_ID = index => `switch-${index}`;

function pickId(item, index, fallback = DEFAULT_ID(index)) {
  return item.id ?? item.name ?? item.key ?? fallback;
}

function pickProbability(item) {
  const p = item.p ?? item.probability ?? item.openProbability ?? item.openChance;
  if (p === undefined) throw new RangeError('switch probability is required');
  if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) {
    throw new RangeError('invalid switch open probability');
  }
  return p;
}

function toDescriptor(entry, index) {
  if (Array.isArray(entry)) {
    // Compact form: [id, p, frames?]
    const [id, p, frames] = entry;
    if (p === undefined) throw new RangeError('invalid switch descriptor');
    return { id: id ?? DEFAULT_ID(index), p: pickProbability({ p }), frames: frames ?? [] };
  }
  if (entry == null || typeof entry !== 'object') throw new RangeError('invalid switch descriptor');
  const frames = entry.frames ?? entry.frameIndexes ?? entry.associatedFrames ?? entry.members ?? [];
  if (!Array.isArray(frames)) throw new RangeError('switch frames must be an array');
  return { id: pickId(entry, index), p: pickProbability(entry), frames: frames.slice() };
}

/**
 * Normalize the switch registry.
 *
 * Every switch gets exactly one Bernoulli draw (its open probability) that is
 * shared by every frame it is associated with. Association may be declared by
 * listing global frame indices on the switch and/or by tagging raw frames with
 * `switch` / `switchId`. A frame may be owned by at most one switch.
 *
 * Returns `{ list, owner, byId }` where `owner[t]` is the switch index of the
 * frame controlling frame `t`, or `-1` when the frame always runs its own
 * deterministic gate.
 */
export function normalizeSwitchRegistry(input, frames = []) {
  let descriptors = [];
  if (input === undefined || input === null) {
    descriptors = [];
  } else if (Array.isArray(input)) {
    descriptors = input.map(toDescriptor);
  } else if (typeof input === 'object') {
    descriptors = Object.entries(input).map(([id, spec], index) => {
      if (Array.isArray(spec)) return toDescriptor([id, spec[0], spec[1]], index);
      const descriptor = toDescriptor(spec ?? {}, index);
      return { ...descriptor, id: spec?.id ?? id };
    });
  } else {
    throw new RangeError('invalid switch registry');
  }

  const frameCount = frames.length;
  const list = descriptors.map((descriptor, index) => {
    if (!Number.isSafeInteger(index)) throw new RangeError('invalid switch index');
    const declared = descriptor.frames.map(t => {
      if (!Number.isSafeInteger(t) || t < 0 || t >= frameCount) {
        throw new RangeError(`switch ${String(descriptor.id)} references out-of-range frame ${String(t)}`);
      }
      return t;
    });
    const framesSet = new Set(declared);
    return { id: descriptor.id, p: descriptor.p, frames: [...framesSet].sort((a, b) => a - b) };
  });

  const ids = new Set();
  for (const sw of list) {
    const key = String(sw.id);
    if (ids.has(key)) throw new RangeError(`duplicate switch id ${key}`);
    ids.add(key);
  }

  const owner = new Int32Array(frameCount).fill(-1);
  list.forEach((sw, switchIndex) => {
    for (const t of sw.frames) {
      if (owner[t] !== -1 && owner[t] !== switchIndex) {
        throw new RangeError(`frame ${t} is associated with multiple switches`);
      }
      owner[t] = switchIndex;
    }
  });

  // Frame-side association tags (e.g. raw frame `{ switch: 's1', ... }`).
  frames.forEach((raw, t) => {
    const ref = raw?.switch ?? raw?.switchId ?? raw?.switchRef ?? raw?.gateSwitch;
    if (ref === undefined || ref === null) return;
    const switchIndex = list.findIndex(sw => sw.id === ref || String(sw.id) === String(ref));
    if (switchIndex === -1) throw new RangeError(`frame ${t} references unknown switch ${String(ref)}`);
    if (owner[t] !== -1 && owner[t] !== switchIndex) {
      throw new RangeError(`frame ${t} is associated with multiple switches`);
    }
    owner[t] = switchIndex;
    const sw = list[switchIndex];
    if (!sw.frames.includes(t)) sw.frames.push(t);
    sw.frames.sort((a, b) => a - b);
  });

  const byId = new Map(list.map((sw, index) => [String(sw.id), { ...sw, index }]));
  return { list, owner, byId };
}

/** Resolve a switch reference (id, index, or `{ id }`) to a registry index. */
export function resolveSwitchRef(ref, registry) {
  const list = registry.list;
  if (ref == null) throw new RangeError('switch is required');
  if (typeof ref === 'number' && Number.isSafeInteger(ref)) {
    // Plain numbers are frame/registry indices first...
    if (ref >= 0 && ref < list.length) return ref;
    // ...but a numeric id outside the index range resolves by id.
    const byNumericId = registry.byId.get(String(ref));
    if (byNumericId) return byNumericId.index;
    throw new RangeError('unknown switch index');
  }
  if (typeof ref === 'object') {
    if (ref.index !== undefined && Number.isSafeInteger(ref.index)) return resolveSwitchRef(ref.index, registry);
    ref = ref.id ?? ref.switchId;
  }
  const found = registry.byId.get(String(ref));
  if (!found) throw new RangeError(`unknown switch ${String(ref)}`);
  return found.index;
}

export function switchProbabilityVector(registry) {
  return registry.list.map(sw => sw.p);
}

export { vector as validateWidthVector };
