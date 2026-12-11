import { gate } from './gate.js';
import { afterBoundary } from './boundary.js';
import { momentTime } from './moment.js';

// A frame placed on a global moment. Accepts `at`, `time` or `t` for the
// moment index and the same raw gate shape as the single-sequence scan
// ({ retention, injection, reset? }). A reset frame is compiled with the
// effective retention zeroed, exactly as in compile()/frame().
export function crossFrame(raw, width) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RangeError('invalid cross-node frame');
  }
  const at = raw.at ?? raw.time ?? raw.t;
  if (at === undefined) throw new RangeError('cross-node frame missing moment');
  const time = momentTime(at, 'frame moment');
  if (raw.reset !== undefined && typeof raw.reset !== 'boolean') {
    throw new RangeError('invalid reset');
  }
  const compiled = afterBoundary(gate(raw, width), raw.reset);
  return { time, gate: compiled };
}

// Normalize a missing-frame declaration entry: a bare integer moment or an
// object carrying `at`/`time`/`t`.
export function missingTime(entry) {
  if (entry === null || entry === undefined) throw new RangeError('invalid missing declaration');
  const value = typeof entry === 'object' ? (entry.at ?? entry.time ?? entry.t) : entry;
  return momentTime(value, 'missing moment');
}
