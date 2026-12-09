import { compile } from './compile.js';
import { interval } from './interval.js';
import { buildTree } from './tree.js';
import { query } from './query.js';
import { replace } from './replace.js';
import { frame } from './frame.js';
export class Timeline {
  #root; #size; #width;
  constructor(frames, width) {
    this.#width = width;
    this.#size = frames.length;
    this.#root = buildTree(compile(frames, width));
  }
  summary(start, end) {
    interval(start, end, this.#size);
    const result = query(this.#root, start, end, this.#width);
    return { retention: result.retention.slice(), injection: result.injection.slice() };
  }
  revise(index, raw) {
    interval(index, index + 1, this.#size);
    this.#root = replace(this.#root, index, frame(raw, this.#width));
  }
}
