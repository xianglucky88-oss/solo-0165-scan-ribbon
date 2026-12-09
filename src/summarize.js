import { compose } from './compose.js';
import { identity } from './identity.js';
export function summarize(gates, width) {
  return gates.reduce(compose, identity(width));
}
