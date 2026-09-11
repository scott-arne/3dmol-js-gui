import { parseArgs } from './registry.js';
import { resolveSelection } from './resolve-selection.js';
import { getViewer, scheduleRender } from '../viewer.js';
import { addMeasurement, getNextMeasurementName, getState } from '../state.js';
import { createMeasurementGraphics } from '../measurements.js';

function centroid(atoms) {
  const sum = atoms.reduce((acc, a) => ({ x: acc.x + a.x, y: acc.y + a.y, z: acc.z + a.z }), { x: 0, y: 0, z: 0 });
  return { x: sum.x / atoms.length, y: sum.y / atoms.length, z: sum.z / atoms.length };
}

/**
 * Resolve a selection expression to atoms.
 *
 * Results that already carry atoms are used as-is: converting them back to a
 * serial spec and re-querying the viewer would also pick up atoms that share
 * those serials in other models.
 */
function resolveAtoms(viewer, text) {
  const result = resolveSelection(text);
  if (result.spec) {
    return viewer.selectedAtoms(result.spec);
  }
  return result.atoms || [];
}

const DISTANCE_USAGE = 'distance <selection A>, <selection B> [, <name>]';

/**
 * Draw a dashed distance measurement between the centroids of two selections.
 *
 * This is the implementation behind the `distance` command. Its arguments are
 * already separated, so a caller that holds them separately — the
 * initialization payload above all — needs no command line, where parseArgs
 * would cut a selection or a name at its first comma.
 *
 * @param {string} selectionA - The first selection expression.
 * @param {string} selectionB - The second selection expression.
 * @param {?string} [name] - The measurement name; null or omitted numbers it.
 * @param {object} ctx - The command context, used to report the distance.
 * @returns {string} The name the measurement was stored under.
 * @throws {Error} When a selection is missing or empty, or the name is taken.
 */
export function measureDistance(selectionA, selectionB, name, ctx) {
  if (!selectionA || !selectionB) throw new Error(`Usage: ${DISTANCE_USAGE}`);
  const measurementName = name || getNextMeasurementName();
  // Reject before drawing: overwriting the entry would strand the previous
  // measurement's cylinder and label in the viewer with no way to remove them.
  if (getState().measurements.has(measurementName)) {
    throw new Error(`distance: measurement "${measurementName}" already exists; remove it first`);
  }
  const viewer = getViewer();
  const atomsA = resolveAtoms(viewer, selectionA);
  const atomsB = resolveAtoms(viewer, selectionB);
  if (!atomsA.length || !atomsB.length) throw new Error('distance: one of the selections is empty');
  const start = centroid(atomsA);
  const end = centroid(atomsB);
  const distance = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
  const entry = createMeasurementGraphics(
    { a: selectionA, b: selectionB, distance, start, end },
    viewer,
  );
  addMeasurement(measurementName, entry);
  scheduleRender();
  ctx.terminal.print(`Distance ${measurementName}: ${distance.toFixed(2)} Å`, 'result');
  return measurementName;
}

/**
 * Register the measurement commands (distance).
 * @param {object} registry
 */
export function registerMeasureCommands(registry) {
  registry.register('distance', {
    usage: DISTANCE_USAGE,
    help: 'Draw a dashed distance between the centroids of two selections.',
    handler: (args, ctx) => {
      const parts = parseArgs(args).map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) throw new Error(`Usage: ${DISTANCE_USAGE}`);
      measureDistance(parts[0], parts[1], parts[2] ?? null, ctx);
    },
  });
}
