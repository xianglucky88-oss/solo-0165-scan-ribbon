import { compose } from './compose.js';

// Copy the single root-to-leaf path for `index`; untouched subtrees are shared.
// Internal summaries along the path are recomposed from their children.
export function replace(node, index, gate) {
  if (node.left === null) return { ...node, gate, summary: gate };
  const left = index < node.left.hi ? replace(node.left, index, gate) : node.left;
  const right = index >= node.right.lo ? replace(node.right, index, gate) : node.right;
  return { ...node, left, right, summary: compose(left.summary, right.summary) };
}
