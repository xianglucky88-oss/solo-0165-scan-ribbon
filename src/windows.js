const DEFAULT_WINDOW_ID = index => `window-${index}`;

/**
 * Normalize registered intervention time windows.
 *
 * Windows are half-open global frame ranges `[start, end)` (same convention as
 * `Timeline.summary`). Accepted forms:
 *   - `[{ id, start, end }]` (also `{ from, to }` / `{ begin, stop }`)
 *   - `[[start, end], ...]`
 *   - `{ id: [start, end] }` or `{ id: { start, end } }`
 */
export function normalizeWindows(input, frameCount) {
  let entries = [];
  if (input === undefined || input === null) {
    entries = [];
  } else if (Array.isArray(input)) {
    entries = input.map((entry, index) => {
      if (Array.isArray(entry)) return { id: DEFAULT_WINDOW_ID(index), start: entry[0], end: entry[1] };
      if (entry == null || typeof entry !== 'object') throw new RangeError('invalid intervention window');
      return {
        id: entry.id ?? entry.name ?? DEFAULT_WINDOW_ID(index),
        start: entry.start ?? entry.from ?? entry.begin ?? entry[0],
        end: entry.end ?? entry.to ?? entry.stop ?? entry[1],
      };
    });
  } else if (typeof input === 'object') {
    entries = Object.entries(input).map(([id, spec]) => {
      if (Array.isArray(spec)) return { id, start: spec[0], end: spec[1] };
      if (spec == null || typeof spec !== 'object') throw new RangeError('invalid intervention window');
      return {
        id: spec.id ?? id,
        start: spec.start ?? spec.from ?? spec.begin,
        end: spec.end ?? spec.to ?? spec.stop,
      };
    });
  } else {
    throw new RangeError('invalid intervention window registry');
  }

  const list = entries.map(entry => {
    const { start, end } = entry;
    if (![start, end].every(value => Number.isSafeInteger(value)) || start < 0 || end < start || end > frameCount) {
      throw new RangeError(`invalid intervention window ${String(entry.id)}`);
    }
    return { id: entry.id, start, end };
  });

  const ids = new Set();
  for (const window of list) {
    const key = String(window.id);
    if (ids.has(key)) throw new RangeError(`duplicate window id ${key}`);
    ids.add(key);
  }
  const byId = new Map(list.map((window, index) => [String(window.id), { ...window, index }]));
  return { list, byId };
}

export function resolveWindowRef(ref, registry) {
  const list = registry.list;
  if (ref == null) throw new RangeError('intervention window is required');
  if (typeof ref === 'number' && Number.isSafeInteger(ref)) {
    if (ref >= 0 && ref < list.length) return ref;
    const byNumericId = registry.byId.get(String(ref));
    if (byNumericId) return byNumericId.index;
    throw new RangeError('unknown window index');
  }
  if (typeof ref === 'object') {
    if (ref.index !== undefined && Number.isSafeInteger(ref.index)) return resolveWindowRef(ref.index, registry);
    ref = ref.id ?? ref.windowId;
  }
  const found = registry.byId.get(String(ref));
  if (!found) throw new RangeError(`unknown intervention window ${String(ref)}`);
  return found.index;
}
