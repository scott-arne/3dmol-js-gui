import pkg from '../package.json';

/**
 * Build the host API object and its event emitter.
 *
 * The returned API's `execute(command)` method returns `{ok, output, done?}`:
 * - `ok`: true if the command started (or completed for sync commands), false on synchronous error
 * - `output`: array of strings captured from terminal.print before execute() returned
 * - `done`: promise that resolves when an async command finishes (present only for async commands);
 *   output printed by the async handler after execute() returned goes to the terminal, not into `output`
 *
 * @param {object} deps
 * @param {object} deps.registry - command registry with execute(input, ctx)
 * @param {object} deps.ctx - command context passed to handlers
 * @param {object} deps.terminal - terminal with print(text, type)
 * @param {() => object} deps.getViewer - returns the 3Dmol viewer
 * @param {() => object} deps.getState - returns the application state
 * @param {(listener: Function) => void} deps.onStateChange - subscribe to state changes
 * @param {Promise<void>} deps.ready - resolves when initialisation finished
 * @returns {{api: object, emit: Function, atomInfo: Function}}
 */
export function createHostApi({ registry, ctx, terminal, getViewer, getState, onStateChange, ready }) {
  const listeners = new Map();

  function on(event, handler) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(handler);
    return () => listeners.get(event).delete(handler);
  }

  function emit(event, payload) {
    for (const handler of listeners.get(event) || []) {
      try {
        handler(payload);
      } catch (err) {
        console.error(`c3d "${event}" handler failed`, err);
      }
    }
  }

  function entryNameForModel(modelIndex) {
    for (const [name, obj] of getState().objects) {
      if (obj.modelIndex === modelIndex) return name;
    }
    return null;
  }

  function atomInfo(atom) {
    return {
      serial: atom.serial, atom: atom.atom, resn: atom.resn, resi: atom.resi, chain: atom.chain,
      elem: atom.elem, x: atom.x, y: atom.y, z: atom.z, entry: entryNameForModel(atom.model),
    };
  }

  function execute(command) {
    const output = [];
    const originalPrint = terminal.print;
    terminal.print = (text, type) => {
      output.push(String(text));
      originalPrint.call(terminal, text, type);
    };
    try {
      const result = registry.execute(command, ctx);
      terminal.print = originalPrint;

      // Async commands return a promise; capture rejections and print errors
      // to the terminal when they settle, but return immediately.
      if (result && typeof result.then === 'function') {
        const done = result.then(
          () => {},
          (err) => {
            const message = err && err.message ? err.message : String(err);
            originalPrint.call(terminal, message, 'error');
          }
        );
        return { ok: true, output, done };
      }

      return { ok: true, output };
    } catch (err) {
      terminal.print = originalPrint;
      const message = err && err.message ? err.message : String(err);
      originalPrint.call(terminal, message, 'error');
      return { ok: false, output: [...output, message] };
    }
  }

  function getStateNames() {
    const st = getState();
    return {
      objects: [...st.objects.keys()], selections: [...st.selections.keys()], surfaces: [...st.surfaces.keys()],
      maps: [...st.maps.keys()], isosurfaces: [...st.isosurfaces.keys()],
    };
  }

  function getSelection(name) {
    const sel = getState().selections.get(name);
    if (!sel) throw new Error(`Unknown selection "${name}"`);
    return getViewer().selectedAtoms(sel.spec).map(atomInfo);
  }

  let known = new Map();
  onStateChange((st) => {
    const now = new Map();
    // Track entry reference, count, and expression to detect all change types:
    // - addSelection creates new entry objects (reference inequality)
    // - pruneSelections mutates entry.spec and entry.atomCount in place (count inequality)
    // - in-place spec changes without count changes (expression inequality)
    for (const [name, sel] of st.selections) {
      const expr = sel.expression || JSON.stringify(sel.spec);
      now.set(name, { entry: sel, count: sel.atomCount, expr });
    }
    for (const [name, snapshot] of now) {
      const prev = known.get(name);
      if (!prev || prev.entry !== snapshot.entry || prev.count !== snapshot.count || prev.expr !== snapshot.expr) {
        emit('selection', { name, count: snapshot.count });
      }
    }
    for (const name of known.keys()) {
      if (!now.has(name)) emit('selection', { name, count: 0 });
    }
    known = now;
  });

  let viewTimer = null;
  const viewer = getViewer();
  if (viewer && typeof viewer.setViewChangeCallback === 'function') {
    viewer.setViewChangeCallback(() => {
      clearTimeout(viewTimer);
      viewTimer = setTimeout(() => emit('view', getViewer().getView()), 150);
    });
  }

  const api = {
    version: pkg.version,
    ready,
    execute,
    getView: () => getViewer().getView(),
    setView: (view) => { getViewer().setView(view); },
    getState: getStateNames,
    getSelection,
    pngDataUrl: () => getViewer().pngURI(),
    on,
  };
  ready.then(() => emit('ready'));
  return { api, emit, atomInfo };
}

/**
 * Install the host API on window.c3d.
 * @param {object} deps - see createHostApi
 * @returns {{api: object, emit: Function, atomInfo: Function}}
 */
export function installHostApi(deps) {
  const created = createHostApi(deps);
  window.c3d = created.api;
  return created;
}
