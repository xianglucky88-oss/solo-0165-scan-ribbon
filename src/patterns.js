/**
 * Query menu shared by the central checker and every station handover.
 *
 * A menu row is either the unintervened (`natural`) assignment pattern, or a
 * counterfactual pattern for one registered switch x window pair with the
 * selected switch forced to `force` (0 = closed/frozen, 1 = open/applied)
 * inside that window. Outside the window the shared assignment bits are used
 * unchanged — the same draw is paired across the forced-open and forced-closed
 * arms.
 */
export const NATURAL_KEY = 'natural';

export function forceKey(switchIndex, windowIndex, force) {
  return `force:${switchIndex}:${windowIndex}:${force}`;
}

export function buildMenu(plan) {
  const menu = [{ key: NATURAL_KEY, kind: 'natural' }];
  const switchCount = plan.switches.list.length;
  const windowCount = plan.windows.list.length;
  for (let q = 0; q < switchCount; q += 1) {
    for (let w = 0; w < windowCount; w += 1) {
      menu.push({ key: forceKey(q, w, 1), kind: 'force', switchIndex: q, windowIndex: w, force: 1 });
      menu.push({ key: forceKey(q, w, 0), kind: 'force', switchIndex: q, windowIndex: w, force: 0 });
    }
  }
  return menu;
}

/**
 * Resolve the effective gate for global frame `t`.
 *
 * Frames without an owning switch always run their compiled gate. An owned
 * frame whose shared switch value is 0 is closed: the frame is skipped and the
 * state carries forward unchanged (identity map), while readout still happens
 * at the original timestamp. Inside a registered window the queried switch's
 * frames are overridden by the arm's forced value.
 */
export function effectiveGateAt(baseGate, t, owner, bits, override, identityGate) {
  const switchIndex = owner[t];
  if (switchIndex === -1) return baseGate;
  let open = bits[switchIndex] === 1;
  if (
    override &&
    override.switchIndex === switchIndex &&
    t >= override.start &&
    t < override.end
  ) {
    open = override.force === 1;
  }
  return open ? baseGate : identityGate;
}

export function overrideForMenuEntry(entry, windows) {
  if (entry.kind !== 'force') return null;
  const window = windows.list[entry.windowIndex];
  return { switchIndex: entry.switchIndex, start: window.start, end: window.end, force: entry.force };
}
