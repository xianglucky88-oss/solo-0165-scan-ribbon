import { vector } from './vector.js';

/**
 * Normalize the linear readout layer.
 *
 * `readout` is either a `K x width` weight matrix (one row per readout
 * channel / position family, exactly as `readout(states, weights)`) or
 * `{ weights, offset }` where `offset` is a scalar or a per-channel vector.
 */
export function normalizeReadout(readout, width) {
  let weightsInput = [];
  let offsetInput = 0;
  if (readout === undefined || readout === null) {
    weightsInput = [];
  } else if (Array.isArray(readout)) {
    weightsInput = readout;
  } else if (typeof readout === 'object') {
    weightsInput = readout.weights ?? readout.matrix ?? readout.rows ?? [];
    offsetInput = readout.offset ?? readout.bias ?? 0;
  } else {
    throw new RangeError('invalid readout specification');
  }
  if (!Array.isArray(weightsInput)) throw new RangeError('invalid readout weights');
  const weights = weightsInput.map((row, k) => vector(row, width, `readout weights[${k}]`));
  const channels = weights.length;

  let offset;
  if (Array.isArray(offsetInput)) {
    offset = vector(offsetInput, channels, 'readout offset');
  } else {
    if (typeof offsetInput !== 'number' || !Number.isFinite(offsetInput)) {
      throw new RangeError('invalid readout offset');
    }
    offset = Array(channels).fill(offsetInput);
  }
  return { weights, offset, channels };
}

/**
 * Normalize the registered, checkable readout positions.
 *
 * A position is a single scalar probe at one frame:
 *   `{ id, frame, channel }`  -> linear row `readout.weights[channel]`
 *   `{ id, frame, weights }`   -> inline `width`-vector probe
 * optionally with a scalar `offset`.
 */
export function normalizePositions(input, frameCount, width, readout) {
  let entries = [];
  if (input === undefined || input === null) {
    entries = [];
  } else if (Array.isArray(input)) {
    entries = input.map((entry, index) => {
      if (Array.isArray(entry)) return { id: `position-${index}`, frame: entry[0], weights: entry[1] };
      if (entry == null || typeof entry !== 'object') throw new RangeError('invalid readout position');
      return { ...entry, id: entry.id ?? entry.name ?? `position-${index}` };
    });
  } else if (typeof input === 'object') {
    entries = Object.entries(input).map(([id, spec]) => ({ ...(spec ?? {}), id: spec?.id ?? id }));
  } else {
    throw new RangeError('invalid readout position registry');
  }

  const list = entries.map((entry, index) => {
    const frame = entry.frame ?? entry.at ?? entry.t ?? entry.time;
    if (!Number.isSafeInteger(frame) || frame < 0 || frame >= frameCount) {
      throw new RangeError(`readout position ${String(entry.id)} needs an in-range frame`);
    }
    let weights;
    let offset = entry.offset ?? 0;
    if (entry.weights !== undefined) {
      weights = vector(entry.weights, width, `position ${String(entry.id)} weights`);
      if (Array.isArray(offset)) offset = offset[0];
      if (typeof offset !== 'number' || !Number.isFinite(offset)) throw new RangeError('invalid position offset');
    } else {
      const channel = entry.channel ?? entry.channelIndex ?? 0;
      if (!Number.isSafeInteger(channel) || channel < 0 || channel >= readout.channels) {
        throw new RangeError(`readout position ${String(entry.id)} references unknown channel`);
      }
      weights = readout.weights[channel].slice();
      if (entry.offset === undefined) offset = readout.offset[channel];
    }
    return { id: entry.id, index, frame, weights, offset };
  });

  const ids = new Set();
  for (const position of list) {
    const key = String(position.id);
    if (ids.has(key)) throw new RangeError(`duplicate readout position id ${key}`);
    ids.add(key);
  }
  const byId = new Map(list.map(position => [String(position.id), position]));
  return { list, byId };
}

/** Normalize the channel subset contributing to the whole-segment total. */
export function normalizeTotalChannels(selected, channelCount) {
  if (selected === undefined || selected === null || selected === 'all') {
    return Array.from({ length: channelCount }, (_, k) => k);
  }
  if (!Array.isArray(selected) || selected.length === 0) {
    throw new RangeError('total readout channels must be a non-empty array or "all"');
  }
  const seen = new Set();
  const channels = selected.map(channel => {
    if (!Number.isSafeInteger(channel) || channel < 0 || channel >= channelCount) {
      throw new RangeError('invalid total readout channel');
    }
    if (seen.has(channel)) throw new RangeError('duplicate total readout channel');
    seen.add(channel);
    return channel;
  });
  return channels;
}
