import { getNextIsosurfaceName, getNextSurfaceName } from './state.js';
import { getSelSpec, resolveSelection } from './commands/resolve-selection.js';
import { DEFAULT_INTERVAL_MS } from './commands/animation.js';

export function decodeInitMapData(op) {
  if (op.encoding === 'base64') {
    const binary = globalThis.atob(op.data || '');
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes.buffer;
  }

  return op.data || '';
}

export function resolveInitSceneSelection(selection) {
  if (typeof selection === 'string') {
    return getSelSpec(resolveSelection(selection));
  }
  return selection || {};
}

function requireService(service, label) {
  if (!service) {
    throw new Error(`${label} service is unavailable`);
  }
  return service;
}

/**
 * Read a payload field that has to name something for a command to act on.
 *
 * @param {*} value - The field's value.
 * @param {string} message - What the operation is missing, for the error.
 * @returns {string} The trimmed value.
 * @throws {Error} When the field is missing, not a string, or blank.
 */
function requireText(value, message) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(message);
  }
  return value.trim();
}

/**
 * Run one command line through the registry that serves the terminal.
 *
 * Initialization commands take the same path as typed ones, so their argument
 * checks, naming and error messages are the command's own and cannot drift
 * from what a user sees.
 *
 * @param {object} ctx - The operation context.
 * @param {string} input - The command line to run.
 * @returns {*} Whatever the command handler returns.
 * @throws {Error} When no registry was supplied, or the command fails.
 */
function runCommand(ctx, input) {
  if (!ctx.registry) {
    throw new Error('Command registry is unavailable');
  }
  return ctx.registry.execute(input, ctx.commandContext);
}

/**
 * Build the `animate` command line for an animate operation.
 *
 * The interval and the loop mode are positional, so a payload that sets only
 * the loop mode still needs an interval in front of it; anything the payload
 * leaves out is left to the command's own defaults.
 *
 * @param {object} op - The animate operation.
 * @returns {string} The command line.
 */
function animateCommand(op) {
  const entry = requireText(op.entry, 'animate operation needs an entry');
  const parts = [`animate ${entry}`];
  if (op.interval != null || op.loop != null) {
    parts.push(String(op.interval ?? DEFAULT_INTERVAL_MS));
  }
  if (op.loop != null) {
    parts.push(String(op.loop));
  }
  return parts.join(' ');
}

function getSurfaceName(op) {
  if (op.name) {
    return op.name;
  }
  const prefix = typeof op.selection === 'string' ? `${op.selection}_surface` : 'surface';
  return getNextSurfaceName(prefix);
}

/**
 * Apply one initialization operation that the caller did not handle itself.
 *
 * Scene operations use the services on the context; the command operations
 * (`label`, `distance`, `animate`) are run through `ctx.registry` with
 * `ctx.commandContext`, so they behave exactly like the typed commands.
 * Failures are thrown for the caller to report; they never stop the caller
 * from applying the operations that follow.
 *
 * @param {object} op - The operation from the initialization payload.
 * @param {object} ctx - Services and command wiring: `surfaceService`,
 *   `mapService`, `registry`, `commandContext`.
 * @returns {Promise<boolean>} Whether the operation was recognized.
 * @throws {Error} When the operation is malformed, a service it needs is
 *   missing, or the command it runs fails.
 */
export async function applyInitSceneOperation(op, ctx) {
  if (op.op === 'label') {
    const selection = requireText(op.selection, 'label operation needs a selection');
    const template = requireText(op.template, 'label operation needs a template');
    await runCommand(ctx, `label ${selection}, ${template}`);
    return true;
  }

  if (op.op === 'distance') {
    const a = requireText(op.a, 'distance operation needs a first selection');
    const b = requireText(op.b, 'distance operation needs a second selection');
    // A payload with no name leaves the name out of the command line, so the
    // command numbers the measurement itself.
    const name = op.name == null
      ? ''
      : `, ${requireText(op.name, 'distance operation name must be a non-empty string')}`;
    await runCommand(ctx, `distance ${a}, ${b}${name}`);
    return true;
  }

  if (op.op === 'animate') {
    await runCommand(ctx, animateCommand(op));
    return true;
  }

  if (op.op === 'add_surface') {
    const surfaceService = requireService(ctx.surfaceService, 'Surface');
    const selection = resolveInitSceneSelection(op.selection);
    const parentName = surfaceService.findSingleSurfaceParent(selection) || null;
    await surfaceService.createSurface({
      name: getSurfaceName(op, selection),
      selection,
      type: op.type || 'molecular',
      parentName,
      color: op.color || '#FFFFFF',
      opacity: op.opacity ?? 0.75,
      mode: op.mode || 'surface',
    });
    return true;
  }

  if (op.op === 'remove_surface') {
    const surfaceService = requireService(ctx.surfaceService, 'Surface');
    surfaceService.removeSurface(op.name);
    return true;
  }

  if (op.op === 'add_map') {
    const mapService = requireService(ctx.mapService, 'Map');
    mapService.createMap({
      name: op.name,
      data: decodeInitMapData(op),
      format: op.format,
      color: op.color || '#38BDF8',
      opacity: op.opacity ?? 1,
      showBoundingBox: op.showBoundingBox === true,
    });
    return true;
  }

  if (op.op === 'remove_map') {
    const mapService = requireService(ctx.mapService, 'Map');
    mapService.removeMap(op.name);
    return true;
  }

  if (op.op === 'add_isosurface') {
    const mapService = requireService(ctx.mapService, 'Map');
    const selection = op.selection == null ? null : resolveInitSceneSelection(op.selection);
    mapService.createIsosurface({
      name: op.name || getNextIsosurfaceName(),
      mapName: op.mapName,
      level: op.level,
      selection,
      buffer: op.buffer,
      carve: op.carve,
      representation: op.representation || 'mesh',
      color: op.color || '#0000FF',
      opacity: op.opacity ?? 0.75,
    });
    return true;
  }

  if (op.op === 'remove_isosurface') {
    const mapService = requireService(ctx.mapService, 'Map');
    mapService.removeIsosurface(op.name);
    return true;
  }

  return false;
}
