import { compile } from './compile.js';
import { interval } from './interval.js';
import { buildTree } from './tree.js';
import { query } from './query.js';
import { replace } from './replace.js';
import { frame } from './frame.js';

// Detach the exported summary from the tree so it keeps working (and can be
// saved and restored, e.g. through JSON or structuredClone) after the original
// frames are released. The ordered `gates` steps travel with it, letting
// `applyGate` replay the recurrence from any initial state exactly.
function detach(result) {
  return {
    retention: result.retention.slice(),
    injection: result.injection.slice(),
    gates: result.gates.map(step => ({
      retention: step.retention.slice(),
      injection: step.injection.slice(),
    })),
  };
}

export class Timeline {
  #root; #size; #width;
  constructor(frames, width) {
    this.#width = width;
    this.#size = frames.length;
    this.#root = buildTree(compile(frames, width));
  }
  summary(start, end) {
    interval(start, end, this.#size);
    return detach(query(this.#root, start, end, this.#width));
  }
  revise(index, raw) {
    interval(index, index + 1, this.#size);
    this.#root = replace(this.#root, index, frame(raw, this.#width));
  }
}
