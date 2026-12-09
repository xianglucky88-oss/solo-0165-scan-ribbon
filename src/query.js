import { compose } from './compose.js';
import { identity } from './identity.js';
export function query(node, lo, hi, width) {
  if (!node || hi <= node.lo || lo >= node.hi || lo === hi) return identity(width);
  if (lo <= node.lo && node.hi <= hi) return node.summary;
  return compose(query(node.left, lo, hi, width), query(node.right, lo, hi, width));
}
