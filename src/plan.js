import { compile } from './compile.js';
import { vector } from './vector.js';
import { normalizeSwitchRegistry } from './switches.js';
import { normalizeWindows } from './windows.js';
import { normalizeReadout, normalizePositions, normalizeTotalChannels } from './positions.js';
import { buildMenu } from './patterns.js';

/**
 * Validate and normalize one batch of records plus its pre-handover registry.
 *
 * The normalized plan keeps the ORIGINAL raw frames (`plan.frames`) so stations
 * can compile their own slice locally; `plan.gates` is the centrally compiled
 * form used by the direct (centralized) checker.
 */
export function normalizePlan(spec = {}) {
  if (spec && spec.__scanRibbonPlan === true) return spec;
  if (!spec || typeof spec !== 'object') throw new RangeError('invalid review plan');

  const { frames, width } = spec;
  if (!Array.isArray(frames)) throw new RangeError('frames must be an array');
  if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid hidden width');

  const gates = compile(frames, width);
  const initial = spec.initial === undefined ? Array(width).fill(0) : vector(spec.initial, width, 'initial');
  const readout = normalizeReadout(spec.readout ?? spec.weights, width);
  const switches = normalizeSwitchRegistry(spec.switches ?? spec.switchRegistry ?? [], frames);
  const windows = normalizeWindows(spec.windows ?? spec.interventionWindows ?? spec.timeWindows ?? [], frames.length);
  const positions = normalizePositions(
    spec.positions ?? spec.readoutPositions ?? spec.probes ?? [],
    frames.length,
    width,
    readout,
  );
  const totalChannels = normalizeTotalChannels(spec.totalChannels ?? spec.channels, readout.channels);

  const plan = {
    __scanRibbonPlan: true,
    frames,
    width,
    gates,
    initial,
    readout,
    switches,
    windows,
    positions,
    totalChannels,
    menu: null,
  };
  plan.menu = buildMenu(plan);
  return plan;
}

/** Accept either a raw spec or an already normalized plan. */
export function asPlan(spec) {
  if (spec && spec.__scanRibbonPlan === true) return spec;
  return normalizePlan(spec);
}
