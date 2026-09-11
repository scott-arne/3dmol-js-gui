/**
 * Measurement graphics lifecycle.
 *
 * A measurement owns two viewer handles (a dashed cylinder and its label) that
 * are not part of any model, so nothing else in the app releases them. Every
 * path that hides, deletes, or clears a measurement goes through this module so
 * the handles and the state entry can never drift apart.
 */

import { getViewer, registerLabelRebuilder, scheduleRender } from './viewer.js';
import { getState, notifyStateChange, removeMeasurement } from './state.js';

const CYLINDER_RADIUS = 0.08;

/**
 * Draw the distance label at the midpoint of a measurement.
 *
 * @param {object} entry - Measurement entry carrying start, end, and distance.
 * @param {object} viewer - Viewer to draw into.
 * @returns {*} The new label handle.
 */
function addMeasurementLabel(entry, viewer) {
  const { start, end } = entry;
  return viewer.addLabel(`${entry.distance.toFixed(2)} Å`, {
    position: {
      x: (start.x + end.x) / 2,
      y: (start.y + end.y) / 2,
      z: (start.z + end.z) / 2,
    },
    backgroundOpacity: 0.6,
    fontSize: 12,
  });
}

/**
 * Draw the cylinder and label for a measurement entry and store the handles on
 * it.
 *
 * @param {object} entry - Measurement entry carrying start, end, and distance.
 * @param {object} [viewer] - Viewer to draw into; defaults to the app viewer.
 * @returns {object} The same entry, with shape and label set.
 */
export function createMeasurementGraphics(entry, viewer = getViewer()) {
  const { start, end } = entry;
  entry.shape = viewer.addCylinder({
    start,
    end,
    radius: CYLINDER_RADIUS,
    dashed: true,
    color: 'yellow',
    fromCap: 1,
    toCap: 1,
  });
  entry.label = addMeasurementLabel(entry, viewer);
  return entry;
}

/**
 * Release the viewer handles held by a measurement entry, if it still has any.
 *
 * The references are nulled rather than left in place: a hidden or deleted
 * measurement whose entry still pointed at a released handle would make a later
 * removal act on a stale object.
 *
 * @param {object} entry - Measurement entry to release.
 * @param {object} [viewer] - Viewer holding the handles; defaults to the app viewer.
 */
export function removeMeasurementGraphics(entry, viewer = getViewer()) {
  if (entry.shape) {
    viewer.removeShape(entry.shape);
    entry.shape = null;
  }
  if (entry.label) {
    viewer.removeLabel(entry.label);
    entry.label = null;
  }
}

/**
 * Show or hide a measurement.
 *
 * 3Dmol shapes and labels have no mutable visibility, so hiding removes the
 * graphics and showing recreates them from the stored centroids, the same
 * remove/recreate pattern the map service uses. The existing graphics are
 * always released first so a redundant show cannot orphan them.
 *
 * @param {string} name - Measurement name.
 * @param {boolean} visible - Desired visibility.
 * @returns {boolean} False when no measurement of that name exists.
 */
export function setMeasurementVisible(name, visible) {
  const entry = getState().measurements.get(name);
  if (!entry) return false;

  const viewer = getViewer();
  removeMeasurementGraphics(entry, viewer);
  entry.visible = !!visible;
  if (entry.visible) {
    createMeasurementGraphics(entry, viewer);
  }

  scheduleRender();
  notifyStateChange();
  return true;
}

/**
 * Delete a measurement and its graphics.
 *
 * @param {string} name - Measurement name.
 * @returns {boolean} False when no measurement of that name exists.
 */
export function deleteMeasurement(name) {
  const entry = getState().measurements.get(name);
  if (!entry) return false;

  removeMeasurementGraphics(entry);
  removeMeasurement(name);
  scheduleRender();
  return true;
}

/**
 * Release every measurement's graphics and empty the measurement map.
 *
 * Used by the scene clear path, which notifies listeners itself once all entry
 * types have been cleared.
 *
 * @param {object} [viewer] - Viewer holding the handles; defaults to the app viewer.
 * @returns {number} Number of measurements cleared.
 */
export function clearMeasurements(viewer = getViewer()) {
  const measurements = getState().measurements;
  const count = measurements.size;
  for (const entry of measurements.values()) {
    removeMeasurementGraphics(entry, viewer);
  }
  measurements.clear();
  return count;
}

// Registered on import rather than from an init step: every module that can
// create a measurement imports this one, so the hook is installed before any
// measurement can exist. Atom labeling and theme changes wipe every label in
// the viewer, which would otherwise leave visible measurements labelless and
// holding a dead handle.
registerLabelRebuilder(() => {
  const measurements = getState().measurements;
  if (measurements.size === 0) return;
  const viewer = getViewer();
  for (const entry of measurements.values()) {
    // The wipe already destroyed the old handle, so it is replaced rather than
    // removed. Hidden measurements have no label to restore.
    if (entry.visible !== false) {
      entry.label = addMeasurementLabel(entry, viewer);
    }
  }
});
