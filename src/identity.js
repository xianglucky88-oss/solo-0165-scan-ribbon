export function identity(width) {
  return { retention: Array(width).fill(1), injection: Array(width).fill(0), gates: [] };
}
