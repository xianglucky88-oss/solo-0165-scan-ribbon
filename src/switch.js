// Compatibility entry point: the switch intervention subsystem is implemented
// across `switches.js`, `patterns.js`, `board.js` and `intervention.js` and
// re-exported in full from `index.js`. This file allows imports from the
// singular `switch` module name.
export * from './index.js';
