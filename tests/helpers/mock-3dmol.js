import { vi } from 'vitest';

/**
 * Create a mock $3Dmol viewer for testing.
 */
export function createMockViewer() {
  const atoms = [];
  let nextSurfaceId = 1;
  let nextShapeId = 1;
  let nextLabelId = 1;
  let view = [0, 0, 0, 0, 0, 0, 0, 1];

  return {
    // A GLModel that was not loaded as frames still answers getNumFrames, with
    // 0, so the mock reports the same rather than leaving the method off.
    addModel: vi.fn(() => ({ getID: () => 0, getNumFrames: () => 0 })),
    // Mirrors GLViewer.addModelsAsFrames: the models in the data become frames
    // of one model instead of separate models. The count follows the multi-model
    // terminators in the data so the fixture, not the mock, decides how many
    // frames an entry has.
    addModelsAsFrames: vi.fn((data) => {
      const frameCount = (String(data).match(/\$\$\$\$|ENDMDL/g) || []).length || 1;
      return {
        getID: () => 0,
        getNumFrames: () => frameCount,
        setFrame: vi.fn(() => Promise.resolve()),
      };
    }),
    removeModel: vi.fn(),
    addSurface: vi.fn(() => {
      const surfaceId = nextSurfaceId++;
      const promise = Promise.resolve({ surfid: surfaceId });
      promise.surfid = surfaceId;
      return promise;
    }),
    removeSurface: vi.fn(),
    setSurfaceMaterialStyle: vi.fn(),
    setStyle: vi.fn(),
    addStyle: vi.fn(),
    setClickable: vi.fn(),
    selectedAtoms: vi.fn(() => atoms),
    addSphere: vi.fn(() => ({})),
    addBox: vi.fn(() => ({})),
    addIsosurface: vi.fn(() => ({})),
    // Distinct handles per call: callers that recreate graphics can only be
    // checked for leaks if the new handle is distinguishable from the old one.
    addCylinder: vi.fn(() => ({ kind: 'cylinder', id: nextShapeId++ })),
    removeShape: vi.fn(),
    removeAllShapes: vi.fn(),
    addLabel: vi.fn(() => ({ kind: 'label', id: nextLabelId++ })),
    removeLabel: vi.fn(),
    removeAllLabels: vi.fn(),
    center: vi.fn(),
    zoomTo: vi.fn(),
    zoom: vi.fn(),
    getView: vi.fn(() => [...view]),
    setView: vi.fn((nextView) => {
      view = [...nextView];
    }),
    camera: { fov: 20 },
    CAMERA_Z: 150,
    config: {},
    adjustZoomToLimits: vi.fn((z) => z),
    rotate: vi.fn(),
    translate: vi.fn(),
    setSlab: vi.fn(),
    render: vi.fn(),
    resize: vi.fn(),
    pngURI: vi.fn(() => 'data:image/png;base64,fake'),
    getCanvas: vi.fn(() => ({
      width: 800, height: 600,
      toDataURL: vi.fn(() => 'data:image/png;base64,fake'),
    })),
    setBackgroundColor: vi.fn(),
    _atoms: atoms,
    _addAtoms(newAtoms) {
      atoms.push(...newAtoms);
      this.selectedAtoms.mockImplementation((sel) => {
        if (!sel || Object.keys(sel).length === 0) return [...atoms];
        return atoms.filter(a => {
          for (const [key, val] of Object.entries(sel)) {
            if (key === 'model') continue;
            if (Array.isArray(val)) { if (!val.includes(a[key])) return false; }
            else { if (a[key] !== val) return false; }
          }
          return true;
        });
      });
    },
  };
}

/**
 * Install the mock $3Dmol global.
 */
export function installMock3Dmol(mockViewer) {
  globalThis.$3Dmol = {
    createViewer: vi.fn(() => mockViewer),
  };
}
