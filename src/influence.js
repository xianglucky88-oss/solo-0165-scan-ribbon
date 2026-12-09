import { interval } from './interval.js';
export function influence(timeline, start, end, length) {
  interval(start, end, length);
  return timeline.summary(start, end).retention;
}
