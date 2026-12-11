import { compile } from './compile.js';
import { normalizeSwitchRegistry } from './switches.js';
import { normalizeWindows } from './windows.js';
import { normalizeReadout, normalizePositions, normalizeTotalChannels } from './positions.js';
import { assignmentCount, assignmentBits } from './assignments.js';
import { buildMenu, overrideForMenuEntry, NATURAL_KEY } from './patterns.js';
import { foldSlice } from './pattern-scan.js';

const HANDOVER_FORMAT = 'scan-ribbon.station-handover/v1';

function numberCount(value) {
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + numberCount(item), 0);
  if (value && typeof value === 'object') {
    return Object.values(value).reduce((sum, item) => sum + numberCount(item), 0);
  }
  return typeof value === 'number' ? 1 : 0;
}

function asSwitchRegistry(input, globalFrames) {
  if (input && Array.isArray(input.list) && input.owner) return input;
  return normalizeSwitchRegistry(input, globalFrames);
}
function asWindowRegistry(input, frameCount) {
  if (input && Array.isArray(input.list) && input.byId) return input;
  return normalizeWindows(input, frameCount);
}
function asPositionRegistry(input, frameCount, width, readout) {
  if (input && Array.isArray(input.list) && input.byId) return input;
  return normalizePositions(input, frameCount, width, readout);
}

function buildArtifact({ stationId, range, totalFrames, width, gates, switches, windows, positions, readout, totalChannels, initial }) {
  const [lo, hi] = range;
  const menu = buildMenu({ switches, windows });
  const assignmentTotal = assignmentCount(switches.list.length);
  const probabilities = switches.list.map(sw => sw.p);

  const localPositions = positions.list
    .filter(position => position.frame >= lo && position.frame < hi)
    .map(position => ({ ...position, localFrame: position.frame - lo }));

  const tables = {};
  for (const entry of menu) {
    const override = overrideForMenuEntry(entry, windows);
    tables[entry.key] = new Array(assignmentTotal);
    for (let az = 0; az < assignmentTotal; az += 1) {
      const folded = foldSlice({
        gates,
        owner: switches.owner,
        globalStart: lo,
        width,
        bits: assignmentBits(az, switches.list.length),
        override,
        readout,
        totalChannels,
        localPositions,
      });
      const probeTable = {};
      for (const [id, affine] of folded.probes) probeTable[id] = { coef: affine.coef.slice(), bias: affine.bias };
      tables[entry.key][az] = {
        summary: { retention: folded.summary.retention.slice(), injection: folded.summary.injection.slice() },
        total: { coef: folded.total.coef.slice(), bias: folded.total.bias },
        probes: probeTable,
      };
    }
  }

  const handover = {
    format: HANDOVER_FORMAT,
    version: 1,
    stationId: String(stationId),
    range: [lo, hi],
    frameCount: hi - lo,
    totalFrames,
    width,
    switches: switches.list.map(sw => ({ id: sw.id, p: sw.p })),
    windows: windows.list.map(w => ({ id: w.id, start: w.start, end: w.end })),
    positions: positions.list.map(p => ({ id: p.id, frame: p.frame })),
    menu: menu.map(entry => ({ ...entry })),
    probabilities,
    initial: Array.isArray(initial) ? initial.slice() : null,
    tables,
  };
  handover.scalarSize = measureHandoverScalars(handover);
  return Object.freeze(handover);
}

/**
 * Build one station's offline handover.
 *
 * Two calling styles are supported:
 *
 * 1. Plan style (used by `buildStationHandovers`):
 *    `buildStationHandover({ plan: normalizedPlan, stationId, range })`
 *    The local raw slice is taken from `plan.frames` and compiled at the
 *    station; registries are the normalized shared ones.
 *
 * 2. Local style (raw frames stay at the station):
 *    `buildStationHandover({ stationId, range:[lo,hi], frames: localRawSlice,
 *      totalFrames:T, width, switches, windows, positions, readout, ... })`
 *    `frames` must contain exactly `hi-lo` local raw frames; global frame tags
 *    on those frames are honoured.
 *
 * The returned artifact contains only fixed-size affine tables indexed by the
 * menu of switch/window patterns and the `2^m` assignments; its scalar volume
 * does not grow with the local frame count.
 */
export function buildStationHandover(options = {}) {
  if (options.plan && options.plan.__scanRibbonPlan === true) {
    const plan = options.plan;
    const range = options.range;
    if (!Array.isArray(range) || range.length !== 2) throw new RangeError('station range must be [start, end)');
    const [lo, hi] = range;
    if (![lo, hi].every(v => Number.isSafeInteger(v)) || lo < 0 || hi < lo || hi > plan.frames.length) {
      throw new RangeError('invalid station range');
    }
    const localFrames = plan.frames.slice(lo, hi);
    const gates = compile(localFrames, plan.width);
    return buildArtifact({
      stationId: options.stationId ?? `station-${lo}-${hi}`,
      range,
      totalFrames: plan.frames.length,
      width: plan.width,
      gates,
      switches: plan.switches,
      windows: plan.windows,
      positions: plan.positions,
      readout: plan.readout,
      totalChannels: plan.totalChannels,
      initial: plan.initial,
    });
  }

  const {
    stationId = `station-${Math.random().toString(36).slice(2, 8)}`,
    range,
    frames: localFrames,
    totalFrames,
    width,
    initial,
    switches: switchInput,
    windows: windowInput,
    positions: positionInput,
    readout: readoutInput,
    totalChannels: channelSelection,
  } = options;

  if (!Array.isArray(range) || range.length !== 2) throw new RangeError('station range must be [start, end)');
  const [lo, hi] = range;
  if (![lo, hi].every(value => Number.isSafeInteger(value)) || lo < 0 || hi < lo) {
    throw new RangeError('invalid station range');
  }
  if (!Number.isSafeInteger(totalFrames) || totalFrames < hi) {
    throw new RangeError('invalid total frame count');
  }
  if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid hidden width');
  if (!Array.isArray(localFrames) || localFrames.length !== hi - lo) {
    throw new RangeError('local frames must exactly cover the station range');
  }

  const gates = compile(localFrames, width);
  // Synthetic global frame array lets frame-side `switch` tags on the local
  // slice participate in owner resolution while raw frames never leave station.
  const globalFrames = Array.from({ length: totalFrames }, (_, t) => (t >= lo && t < hi ? localFrames[t - lo] : {}));
  const switches = asSwitchRegistry(switchInput, globalFrames);
  const windows = asWindowRegistry(windowInput, totalFrames);
  const readout = normalizeReadout(readoutInput, width);
  const positions = asPositionRegistry(positionInput, totalFrames, width, readout);
  const totalChannels = normalizeTotalChannels(channelSelection, readout.channels);

  return buildArtifact({
    stationId, range, totalFrames, width, gates, switches, windows, positions, readout, totalChannels, initial,
  });
}

/** Count numeric scalar entries carried by a handover (frame-count independent). */
export function measureHandoverScalars(handover) {
  return numberCount(handover.tables);
}

export function handoverRowCount(handover) {
  return Object.values(handover.tables).reduce((sum, rows) => sum + rows.length, 0);
}

export { NATURAL_KEY };
