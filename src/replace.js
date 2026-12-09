import { compose } from './compose.js';
export function replace(node, index, gate) {
  if (node.hi - node.lo === 1) return { ...node, summary: gate };
  const left = index < node.left.hi ? replace(node.left, index, gate) : node.left;
  const right = index >= node.right.lo ? replace(node.right, index, gate) : node.right;
  return { ...node, left, right, summary: compose(left.summary, right.summary) };
}
