const DEFAULT_EPSILON = 1e-10;
const DEFAULT_FEASIBILITY_EPSILON = 1e-13;
const MAX_PIVOTS = 100000;

function pivot(tableau, basis, row, column) {
  const pivotRow = tableau[row];
  const pivotValue = pivotRow[column];
  for (let j = 0; j < pivotRow.length; j++) pivotRow[j] /= pivotValue;
  for (let i = 0; i < tableau.length; i++) {
    if (i === row) continue;
    const factor = tableau[i][column];
    if (factor === 0) continue;
    const line = tableau[i];
    for (let j = 0; j < line.length; j++) line[j] -= factor * pivotRow[j];
  }
  basis[row] = column;
}

function evaluate(tableau, basis, costs, columns) {
  const reduced = costs.slice();
  let value = 0;
  for (let i = 0; i < tableau.length; i++) {
    const basicCost = costs[basis[i]];
    if (basicCost !== 0) {
      const line = tableau[i];
      for (let j = 0; j < columns; j++) reduced[j] -= basicCost * line[j];
    }
    value += basicCost * tableau[i][columns];
  }
  return { reduced, value };
}

function ratioTolerance(reference) {
  return 1e-12 * Math.max(1, Math.abs(reference));
}

function simplex(tableau, basis, costs, allowed, columns, epsilon) {
  for (let iteration = 0; iteration < MAX_PIVOTS; iteration++) {
    const { reduced, value } = evaluate(tableau, basis, costs, columns);
    const basic = new Set(basis);
    let entering = -1;
    for (const column of allowed) {
      if (!basic.has(column) && reduced[column] > epsilon) {
        entering = column;
        break;
      }
    }
    if (entering === -1) return { status: 'optimal', value };

    let leaving = -1;
    let bestRatio = Infinity;
    for (let i = 0; i < tableau.length; i++) {
      const coefficient = tableau[i][entering];
      if (coefficient <= epsilon) continue;
      const ratio = Math.max(0, tableau[i][columns]) / coefficient;
      const tolerance = ratioTolerance(bestRatio);
      if (leaving === -1 || ratio < bestRatio - tolerance
        || (ratio <= bestRatio + tolerance && basis[i] < basis[leaving])) {
        leaving = i;
        bestRatio = ratio;
      }
    }
    if (leaving === -1) return { status: 'unbounded', value };
    pivot(tableau, basis, leaving, entering);
  }
  throw new RangeError('linear program did not converge');
}

/**
 * Maximise `costs . x` over `coefficients * x <= limits`, x >= 0, using a
 * two-phase simplex with explicit slack and artificial variables.
 */
function solveNonnegative(coefficients, limits, costs, options) {
  const { epsilon, feasibilityEpsilon } = options;
  const rows = coefficients.length;
  const variables = costs.length;
  if (rows === 0) {
    const unbounded = costs.some(cost => cost > epsilon);
    return unbounded
      ? { status: 'unbounded', value: Infinity }
      : { status: 'optimal', value: 0, solution: Array(variables).fill(0) };
  }

  const slackStart = variables;
  const artificialStart = variables + rows;
  const columns = variables + 2 * rows;
  const paddedCosts = costs.concat(Array(2 * rows).fill(0));
  const tableau = [];
  const basis = Array(rows);
  for (let i = 0; i < rows; i++) {
    const line = Array(columns + 1).fill(0);
    let rhs = limits[i];
    const sign = rhs < 0 ? -1 : 1;
    if (sign < 0) rhs = -rhs;
    for (let j = 0; j < variables; j++) line[j] = sign * coefficients[i][j];
    if (sign > 0) {
      line[slackStart + i] = 1;
      basis[i] = slackStart + i;
    } else {
      line[slackStart + i] = -1;
      basis[i] = artificialStart + i;
    }
    line[artificialStart + i] = 1;
    line[columns] = rhs;
    tableau.push(line);
  }

  const allowed = [];
  for (let j = 0; j < variables + rows; j++) allowed.push(j);

  const phaseOneCosts = Array(columns).fill(0);
  for (let i = 0; i < rows; i++) phaseOneCosts[artificialStart + i] = -1;
  const phaseOne = simplex(tableau, basis, phaseOneCosts, allowed, columns, epsilon);
  if (phaseOne.status === 'unbounded' || phaseOne.value < -feasibilityEpsilon) {
    return { status: 'infeasible' };
  }

  for (let i = 0; i < rows; i++) {
    if (basis[i] < artificialStart) continue;
    const rhs = tableau[i][columns];
    if (rhs > feasibilityEpsilon) return { status: 'infeasible' };
    if (rhs !== 0) tableau[i][columns] = 0;
    const basic = new Set(basis);
    let entering = -1;
    for (const column of allowed) {
      if (!basic.has(column) && Math.abs(tableau[i][column]) > epsilon) {
        entering = column;
        break;
      }
    }
    if (entering !== -1) pivot(tableau, basis, i, entering);
  }

  const phaseTwo = simplex(tableau, basis, paddedCosts, allowed, columns, epsilon);
  if (phaseTwo.status !== 'optimal') return { status: phaseTwo.status };

  const solution = Array(variables).fill(0);
  for (let i = 0; i < rows; i++) {
    if (basis[i] < variables) solution[basis[i]] = Math.max(0, tableau[i][columns]);
  }
  return { status: 'optimal', value: phaseTwo.value, solution };
}

function splitCoefficients(coefficients, width) {
  return coefficients.map(row => {
    const line = Array(2 * width).fill(0);
    for (let j = 0; j < width; j++) {
      line[j] = row[j];
      line[width + j] = -row[j];
    }
    return line;
  });
}

function solveFree(coefficients, limits, objective, width, options) {
  return solveNonnegative(splitCoefficients(coefficients, width), limits, objective, options);
}

function scaleHalfspaces(halfspaces, width) {
  const rows = [];
  for (const halfspace of halfspaces) {
    if (!halfspace || !Array.isArray(halfspace.coefficients)
      || halfspace.coefficients.length !== width
      || !halfspace.coefficients.every(Number.isFinite)
      || !Number.isFinite(halfspace.limit)) {
      throw new RangeError('invalid halfspace');
    }
    let magnitude = 0;
    for (const value of halfspace.coefficients) magnitude = Math.max(magnitude, Math.abs(value));
    if (magnitude === 0) {
      if (!(halfspace.limit >= 0)) return null;
      continue;
    }
    // Normalise the coefficients to O(1) so pivot comparisons are meaningful.
    // A limit that overflows to +Infinity leaves the row satisfied; one that
    // overflows to -Infinity makes the system infeasible.
    const limit = halfspace.limit / magnitude;
    if (limit === Infinity) continue;
    if (limit === -Infinity) return null;
    rows.push({
      coefficients: halfspace.coefficients.map(value => value / magnitude),
      limit,
    });
  }
  return rows;
}

/**
 * Solve `coefficients * x <= limit` over real-valued coordinates.
 *
 * Returns `{ feasible, coordinates, witness }`.
 * - `feasible` says whether all halfspaces can hold at once.
 * - `coordinates` is null when infeasible; otherwise every entry is
 *   `{ index, lower, upper, boundedBelow, boundedAbove }`, where a null bound
 *   means that direction is unbounded by the system.
 * - `witness` is a coordinate vector satisfying the system, or null.
 *
 * Rows with all-zero coefficients are constant checks: they are satisfied when
 * the limit is non-negative and make the system infeasible otherwise. Such rows
 * arise from readouts taken after a reset, which can no longer see the initial
 * state but must still agree with what the resets inject.
 */
export function solveBounds(halfspaces, width, options = {}) {
  if (!Number.isSafeInteger(width) || width < 1) throw new RangeError('invalid variable width');
  if (!Array.isArray(halfspaces)) throw new RangeError('invalid halfspace list');
  const epsilon = options.epsilon ?? DEFAULT_EPSILON;
  const feasibilityEpsilon = options.feasibilityEpsilon ?? DEFAULT_FEASIBILITY_EPSILON;
  const tuning = { epsilon, feasibilityEpsilon };

  const rows = scaleHalfspaces(halfspaces, width);
  if (rows === null) return { feasible: false, coordinates: null, witness: null };
  if (rows.length === 0) {
    const coordinates = [];
    for (let j = 0; j < width; j++) {
      coordinates.push({ index: j, lower: null, upper: null, boundedBelow: false, boundedAbove: false });
    }
    return { feasible: true, coordinates, witness: Array(width).fill(0) };
  }

  const coefficients = rows.map(row => row.coefficients);
  const limits = rows.map(row => row.limit);
  const feasibility = solveFree(coefficients, limits, Array(2 * width).fill(0), width, tuning);
  if (feasibility.status === 'infeasible') return { feasible: false, coordinates: null, witness: null };
  if (feasibility.status !== 'optimal') {
    throw new RangeError(`unexpected linear program status: ${feasibility.status}`);
  }

  const witness = Array(width).fill(0);
  for (let j = 0; j < width; j++) {
    witness[j] = feasibility.solution[j] - feasibility.solution[width + j];
  }

  const coordinates = [];
  for (let j = 0; j < width; j++) {
    const objective = Array(2 * width).fill(0);
    objective[j] = 1;
    objective[width + j] = -1;
    const maximum = solveFree(coefficients, limits, objective, width, tuning);
    const minimum = solveFree(coefficients, limits, objective.map(value => -value), width, tuning);
    if (maximum.status !== 'optimal' && maximum.status !== 'unbounded') {
      throw new RangeError(`unexpected linear program status: ${maximum.status}`);
    }
    if (minimum.status !== 'optimal' && minimum.status !== 'unbounded') {
      throw new RangeError(`unexpected linear program status: ${minimum.status}`);
    }
    let lower = minimum.status === 'optimal' ? -minimum.value : null;
    let upper = maximum.status === 'optimal' ? maximum.value : null;
    if (lower !== null && upper !== null && lower > upper) {
      if (lower - upper <= 100 * feasibilityEpsilon * Math.max(1, Math.abs(lower), Math.abs(upper))) {
        const middle = (lower + upper) / 2;
        lower = middle;
        upper = middle;
      } else {
        throw new RangeError('inconsistent coordinate bounds');
      }
    }
    coordinates.push({
      index: j,
      lower,
      upper,
      boundedBelow: lower !== null,
      boundedAbove: upper !== null,
    });
  }
  return { feasible: true, coordinates, witness };
}
