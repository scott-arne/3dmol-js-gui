import pkg from '../package.json';

/**
 * Build the host API object and its event emitter.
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
      registry.execute(command, ctx);
      return { ok: true, output };
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      originalPrint.call(terminal, message, 'error');
      return { ok: false, output: [...output, message] };
    } finally {
      terminal.print = originalPrint;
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
    for (const [name, sel] of st.selections) now.set(name, sel.atomCount);
    for (const [name, count] of now) {
      if (!known.has(name) || known.get(name) !== count) emit('selection', { name, count });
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
