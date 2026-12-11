// Ordered composition of two adjacent affine summaries.
//
// `retention`/`injection` are the usual affine product and are metadata only:
// composed offsets can overflow (or lose precision) even when every state of
// the actual recurrence from a given initial stays finite, so this never
// throws and is never used to advance hidden states directly.
//
// When either input carries ordered steps, the result carries their
// concatenation, so applying it (see `applyGate`) replays the recurrence in
// chronological order. Tree nodes compose plain metadata and therefore stay
// small.
function stepsOf(summary) {
  // A plain single gate (e.g. from `frame`) counts as one ordered step.
  return Array.isArray(summary.gates) ? summary.gates : [summary];
}

export function compose(earlier, later) {
  const summary = {
    retention: earlier.retention.map((x, i) => x * later.retention[i]),
    injection: earlier.injection.map((x, i) => x * later.retention[i] + later.injection[i]),
  };
  if (Array.isArray(earlier.gates) || Array.isArray(later.gates)) {
    summary.gates = stepsOf(earlier).concat(stepsOf(later));
  }
  return summary;
}
