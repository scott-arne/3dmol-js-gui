import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockViewer, installMock3Dmol } from './helpers/mock-3dmol.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(__dirname, 'fixtures/static-inline-init.html');

function getInitPayload(html) {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const payloadEl = document.getElementById('c3d-init-payload');
  return JSON.parse(payloadEl.textContent);
}

function installFixtureDom(html) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.innerHTML = parsed.body.innerHTML;
  window.__C3D_INIT__ = getInitPayload(html);
}

async function bootFixtureApp(customizePayload) {
  const html = readFileSync(fixturePath, 'utf8');
  const mockViewer = createMockViewer();

  installFixtureDom(html);
  if (customizePayload) customizePayload(window.__C3D_INIT__);
  installMock3Dmol(mockViewer);

  await import('../src/main.js');
  const state = await import('../src/state.js');

  return { mockViewer, ...state };
}

async function flushStateUpdates() {
  await Promise.resolve();
  await Promise.resolve();
}

function clickPopupItem(value) {
  document.querySelector(`[data-value="${value}"]`).click();
}

function runCommand(text) {
  const input = document.querySelector('.terminal-input');
  input.value = text;
  document.querySelector('.terminal-send').click();
}

function clickMenuItem(menuLabel, itemLabel) {
  const menu = Array.from(document.querySelectorAll('.menubar-item'))
    .find((el) => el.textContent.startsWith(menuLabel));
  menu.click();
  const item = Array.from(document.querySelectorAll('.menubar-dropdown-item'))
    .find((el) => el.textContent === itemLabel);
  item.click();
}

function clickFileMenuItem(label) {
  clickMenuItem('File', label);
}

function clickEntryAction(kind, name, button, value) {
  document.querySelector(`[data-kind="${kind}"][data-name="${name}"] [data-btn="${button}"]`).click();
  clickPopupItem(value);
}

function makeBounds() {
  return {
    min: { x: 0, y: 0, z: 0 },
    max: { x: 1, y: 1, z: 1 },
    center: { x: 0.5, y: 0.5, z: 0.5 },
    dimensions: { w: 1, h: 1, d: 1 },
  };
}

function installMockVolumeData(volumeData = createVolumeData()) {
  globalThis.$3Dmol.VolumeData = vi.fn(() => volumeData);
  return volumeData;
}

/** Multi-record SDF; the 3Dmol mock counts the $$$$ terminators as frames. */
function multiFrameSdf(frameCount) {
  return Array.from({ length: frameCount }, (_, i) => [
    `frame${i}`,
    '  mock',
    '',
    '  1  0  0  0  0  0            999 V2000',
    '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0',
    'M  END',
    '$$$$',
  ].join('\n')).join('\n');
}

function createVolumeData() {
  return {
    size: { x: 2, y: 2, z: 2 },
    matrix: {
      elements: [
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1,
      ],
    },
    data: new Float32Array([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]),
  };
}

describe('static offline smoke fixture', () => {
  beforeEach(() => {
    vi.resetModules();
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: vi.fn(() => null),
        setItem: vi.fn(),
      },
    });
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete window.__C3D_INIT__;
    delete globalThis.$3Dmol;
    delete globalThis.ResizeObserver;
    delete globalThis.localStorage;
    vi.restoreAllMocks();
  });

  it('initializes from inline molecule data without external URLs', () => {
    const html = readFileSync(fixturePath, 'utf8');
    const payload = getInitPayload(html);

    expect(html).toContain('window.__C3D_INIT__');
    expect(html).toContain('id="app"');
    expect(html).toContain('id="viewer-container"');
    expect(html).toContain('id="menubar-container"');
    expect(html).toContain('id="sidebar-container"');
    expect(html).toContain('id="terminal-container"');
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toContain('/demo/init.js');
    expect(html).not.toContain('fetch(');

    expect(payload.molecules).toEqual([
      {
        name: 'static-water',
        format: 'pdb',
        data: expect.stringContaining('HETATM'),
      },
    ]);
    expect(payload.molecules[0]).not.toHaveProperty('url');
    expect(payload.molecules[0]).not.toHaveProperty('source');
    expect(payload.molecules[0]).not.toHaveProperty('path');
  });

  it('boots the app from the fixture payload without fetches', async () => {
    const { mockViewer } = await bootFixtureApp();

    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockViewer.addModel).toHaveBeenCalledWith(
      expect.stringContaining('static-water'),
      'pdb',
      { keepH: true, assignBonds: true }
    );
    expect(mockViewer.zoomTo).toHaveBeenCalled();
    expect(mockViewer.render).toHaveBeenCalled();
  });

  it('accepts console as an initialization visibility alias', async () => {
    const html = readFileSync(fixturePath, 'utf8');
    const mockViewer = createMockViewer();

    installFixtureDom(html);
    window.__C3D_INIT__.ui = {
      sidebar: true,
      menubar: true,
      console: false,
    };
    installMock3Dmol(mockViewer);

    await import('../src/main.js');

    expect(document.getElementById('app').classList.contains('terminal-hidden')).toBe(true);
  });

  it('applies chrome and theme before the first model is loaded', async () => {
    // Molecule loading awaits arbitrary network I/O, so appearance applied after
    // it leaves an embedder showing the built-in defaults — full chrome, dark
    // theme, black canvas — for the whole download. Sampling the DOM from inside
    // addModel pins the ordering rather than the end state, which both orders
    // satisfy.
    const html = readFileSync(fixturePath, 'utf8');
    const mockViewer = createMockViewer();
    let atFirstModel = null;
    mockViewer.addModel.mockImplementation(() => {
      atFirstModel ??= {
        appClass: document.getElementById('app').className,
        theme: document.body.dataset.theme,
        background: mockViewer.setBackgroundColor.mock.calls.at(-1)?.[0],
      };
      return { getID: () => 0 };
    });

    installFixtureDom(html);
    window.__C3D_INIT__.theme = 'light';
    installMock3Dmol(mockViewer);

    await import('../src/main.js');

    expect(atFirstModel).not.toBeNull();
    expect(atFirstModel.appClass).toContain('sidebar-hidden');
    expect(atFirstModel.appClass).toContain('terminal-hidden');
    expect(atFirstModel.appClass).toContain('menubar-hidden');
    expect(atFirstModel.theme).toBe('light');
    expect(atFirstModel.background).toBe('#ffffff');
  });

  it('keeps the viewer row shrinkable so console input remains visible', () => {
    const css = readFileSync(resolve(__dirname, '../src/ui/styles.css'), 'utf8');

    expect(css).toContain('grid-template-rows: 28px minmax(0, 1fr) auto;');
    expect(css).toMatch(/\.viewer-container\s*{[^}]*min-height:\s*0;/s);
  });

  it('applies initialization remove_style operations', async () => {
    const html = readFileSync(fixturePath, 'utf8');
    const mockViewer = createMockViewer();
    mockViewer._addAtoms([
      {
        serial: 1,
        style: { cartoon: { color: 'red' }, stick: { radius: 0.25 } },
      },
    ]);

    installFixtureDom(html);
    window.__C3D_INIT__.operations = [
      { op: 'style', selection: null, style: { cartoon: { color: 'red' } } },
      { op: 'remove_style', selection: null, style: { cartoon: {} } },
    ];
    installMock3Dmol(mockViewer);

    await import('../src/main.js');

    expect(mockViewer.addStyle).toHaveBeenCalledWith(
      {},
      { cartoon: { color: 'red' } }
    );
    expect(mockViewer.setStyle).toHaveBeenCalledWith(
      { model: expect.any(Object) },
      { stick: { radius: 0.25 } }
    );
  });

  it('applies initialization remove_style everything to nonpolar hydrogens', async () => {
    const html = readFileSync(fixturePath, 'utf8');
    const mockViewer = createMockViewer();
    mockViewer._addAtoms([
      { serial: 1, elem: 'C', x: 0, y: 0, z: 0, style: { stick: {} } },
      { serial: 2, elem: 'H', x: 1, y: 0, z: 0, style: { stick: {} } },
    ]);

    installFixtureDom(html);
    window.__C3D_INIT__.operations = [
      {
        op: 'remove_style',
        selection: 'nonpolar_hydrogens',
        style: { everything: {} },
      },
    ];
    installMock3Dmol(mockViewer);

    await import('../src/main.js');

    expect(mockViewer.setStyle).toHaveBeenCalledWith(
      { serial: [2], model: expect.any(Object) },
      {}
    );
  });

  it('applies initialization surface add and remove operations in order', async () => {
    const html = readFileSync(fixturePath, 'utf8');
    const mockViewer = createMockViewer();

    installFixtureDom(html);
    window.__C3D_INIT__.molecules = [
      {
        name: 'complex',
        format: 'pdb',
        data: 'HETATM    1  C   LIG A   1       0.000   0.000   0.000  1.00  0.00           C',
      },
    ];
    window.__C3D_INIT__.operations = [
      {
        op: 'add_surface',
        selection: 'complex',
        name: 'complex_surface',
        type: 'molecular',
        color: '#FFFFFF',
        opacity: 0.75,
        mode: 'surface',
      },
      { op: 'remove_surface', name: 'complex_surface' },
    ];
    installMock3Dmol(mockViewer);

    const { getState } = await import('../src/state.js');
    await import('../src/main.js');

    expect(mockViewer.addSurface).toHaveBeenCalled();
    expect(mockViewer.removeSurface).toHaveBeenCalled();
    expect(getState().surfaces.has('complex_surface')).toBe(false);
  });

  it('applies initialization map, isosurface, and map removal operations in order', async () => {
    const html = readFileSync(fixturePath, 'utf8');
    const mockViewer = createMockViewer();
    const isoHandle = { id: 'iso' };
    mockViewer.addIsosurface.mockReturnValue(isoHandle);

    installFixtureDom(html);
    window.__C3D_INIT__.operations = [
      {
        op: 'add_map',
        name: 'density',
        format: 'ccp4',
        encoding: 'base64',
        data: 'AQIDBA==',
        color: '#38BDF8',
        opacity: 1,
        showBoundingBox: true,
      },
      {
        op: 'add_isosurface',
        name: 'mesh',
        mapName: 'density',
        level: null,
        representation: 'mesh',
        color: '#0000FF',
        opacity: 0.75,
      },
      { op: 'remove_map', name: 'density' },
    ];
    installMock3Dmol(mockViewer);
    installMockVolumeData();

    const { getState } = await import('../src/state.js');
    await import('../src/main.js');

    expect(globalThis.$3Dmol.VolumeData).toHaveBeenCalledWith(expect.any(ArrayBuffer), 'ccp4');
    expect(mockViewer.addIsosurface).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ color: '#0000FF', wireframe: true }),
    );
    expect(mockViewer.removeShape).toHaveBeenCalled();
    expect(getState().maps.has('density')).toBe(false);
    expect(getState().isosurfaces.has('mesh')).toBe(false);
  });

  it('group visibility toggles direct grouped surfaces', async () => {
    const { mockViewer, addSurfaceEntry, addGroup, getState } = await bootFixtureApp();

    addSurfaceEntry({
      name: 'direct_surface',
      selection: {},
      type: 'molecular',
      surfaceType: 'MS',
      parentName: null,
      handle: 101,
      pending: false,
      visible: true,
      parentVisible: true,
    });
    addGroup('surface_group', ['direct_surface']);
    await flushStateUpdates();
    mockViewer.setSurfaceMaterialStyle.mockClear();

    document
      .querySelector('.sidebar-group-header[data-name="surface_group"] .sidebar-zone-toggle')
      .click();

    expect(getState().surfaces.get('direct_surface').visible).toBe(false);
    expect(mockViewer.setSurfaceMaterialStyle).toHaveBeenCalledWith(
      101,
      { color: '#FFFFFF', opacity: 0, wireframe: false },
    );
  });

  it('group enable and disable actions update direct grouped surfaces', async () => {
    const { mockViewer, addSurfaceEntry, addGroup, getState } = await bootFixtureApp();

    addSurfaceEntry({
      name: 'direct_surface',
      selection: {},
      type: 'molecular',
      surfaceType: 'MS',
      parentName: null,
      handle: 102,
      pending: false,
      visible: true,
      parentVisible: true,
    });
    addGroup('surface_group', ['direct_surface']);
    await flushStateUpdates();
    mockViewer.setSurfaceMaterialStyle.mockClear();

    document.querySelector('.sidebar-group-header[data-name="surface_group"] [data-btn="A"]').click();
    clickPopupItem('disable_all');

    expect(getState().surfaces.get('direct_surface').visible).toBe(false);
    expect(mockViewer.setSurfaceMaterialStyle).toHaveBeenCalledWith(
      102,
      { color: '#FFFFFF', opacity: 0, wireframe: false },
    );

    mockViewer.setSurfaceMaterialStyle.mockClear();
    document.querySelector('.sidebar-group-header[data-name="surface_group"] [data-btn="A"]').click();
    clickPopupItem('enable_all');

    expect(getState().surfaces.get('direct_surface').visible).toBe(true);
    expect(mockViewer.setSurfaceMaterialStyle).toHaveBeenCalledWith(
      102,
      { color: '#FFFFFF', opacity: 0.75, wireframe: false },
    );
  });

  it('group deletion removes direct grouped surface viewer handles', async () => {
    const { mockViewer, addSurfaceEntry, addGroup, getState } = await bootFixtureApp();

    addSurfaceEntry({
      name: 'direct_surface',
      selection: {},
      type: 'molecular',
      surfaceType: 'MS',
      parentName: null,
      handle: 103,
      pending: false,
    });
    addGroup('surface_group', ['direct_surface']);
    await flushStateUpdates();

    document.querySelector('.sidebar-group-header[data-name="surface_group"] [data-btn="A"]').click();
    clickPopupItem('delete');

    expect(mockViewer.removeSurface).toHaveBeenCalledWith(103);
    expect(getState().surfaces.has('direct_surface')).toBe(false);
  });

  it('group visibility toggles grouped maps and child isosurfaces through viewer handles', async () => {
    const { mockViewer, addMapEntry, addIsosurfaceEntry, addGroup, getState } = await bootFixtureApp();
    const boxHandle = { kind: 'box' };
    const isoHandle = { kind: 'iso' };
    const volumeData = { kind: 'volume' };

    addMapEntry({
      name: 'density',
      format: 'ccp4',
      sourceFormat: 'ccp4',
      volumeData,
      bounds: makeBounds(),
      handles: [boxHandle],
    });
    addIsosurfaceEntry({
      name: 'mesh',
      mapName: 'density',
      level: 1,
      handle: isoHandle,
      visible: true,
      parentVisible: true,
    });
    addGroup('density_group', ['density']);
    await flushStateUpdates();
    mockViewer.removeShape.mockClear();
    mockViewer.addIsosurface.mockClear();

    document
      .querySelector('.sidebar-group-header[data-name="density_group"] .sidebar-zone-toggle')
      .click();

    expect(getState().maps.get('density').visible).toBe(false);
    expect(getState().isosurfaces.get('mesh').parentVisible).toBe(false);
    expect(mockViewer.removeShape).toHaveBeenCalledWith(boxHandle);
    expect(mockViewer.removeShape).toHaveBeenCalledWith(isoHandle);
    expect(mockViewer.addIsosurface).toHaveBeenCalledWith(
      volumeData,
      expect.objectContaining({ opacity: 0 }),
    );
  });

  it('group deletion removes grouped map and isosurface viewer handles', async () => {
    const { mockViewer, addMapEntry, addIsosurfaceEntry, addGroup, getState } = await bootFixtureApp();
    const boxHandle = { kind: 'box' };
    const isoHandle = { kind: 'iso' };

    addMapEntry({
      name: 'density',
      format: 'ccp4',
      sourceFormat: 'ccp4',
      volumeData: {},
      bounds: makeBounds(),
      handles: [boxHandle],
    });
    addIsosurfaceEntry({
      name: 'mesh',
      mapName: 'density',
      level: 1,
      handle: isoHandle,
    });
    addGroup('density_group', ['density']);
    await flushStateUpdates();
    mockViewer.removeShape.mockClear();

    document.querySelector('.sidebar-group-header[data-name="density_group"] [data-btn="A"]').click();
    clickPopupItem('delete');

    expect(mockViewer.removeShape).toHaveBeenCalledWith(boxHandle);
    expect(mockViewer.removeShape).toHaveBeenCalledWith(isoHandle);
    expect(getState().maps.has('density')).toBe(false);
    expect(getState().isosurfaces.has('mesh')).toBe(false);
  });

  it('object rename reparents child surfaces to the new object name', async () => {
    const { addSurfaceEntry, getState } = await bootFixtureApp();

    addSurfaceEntry({
      name: 'child_surface',
      selection: {},
      type: 'molecular',
      surfaceType: 'MS',
      parentName: 'static-water',
      handle: 104,
      pending: false,
    });
    await flushStateUpdates();

    document.querySelector('[data-kind="object"][data-name="static-water"] [data-btn="A"]').click();
    clickPopupItem('rename');
    document.querySelector('.modal-input').value = 'renamed-water';
    document.querySelector('.modal-btn').click();

    expect(getState().surfaces.get('child_surface').parentName).toBe('renamed-water');
  });

  it('selection Action menu creates a surface from the selection spec', async () => {
    const { mockViewer, addSelection, getState } = await bootFixtureApp();

    addSelection('ligand', 'ligand atoms', { resn: 'LIG' }, 3);
    await flushStateUpdates();

    document.querySelector('[data-kind="selection"][data-name="ligand"] [data-btn="A"]').click();
    expect(document.querySelector('[data-value="surface:sasa"]')).not.toBeNull();
    clickPopupItem('surface:sasa');
    await flushStateUpdates();

    const surface = getState().surfaces.get('surface_1');
    expect(surface).toMatchObject({
      name: 'surface_1',
      selection: { resn: 'LIG' },
      type: 'sasa',
      surfaceType: 'SAS',
      parentName: null,
    });
    expect(mockViewer.addSurface).toHaveBeenCalledWith(
      'SAS',
      expect.objectContaining({ opacity: 0.75, wireframe: false }),
      { resn: 'LIG' },
      { resn: 'LIG' },
    );
  });

  it('map action menu creates and recontours child isosurfaces', async () => {
    const { mockViewer, addMapEntry, getState } = await bootFixtureApp();

    addMapEntry({
      name: 'density',
      format: 'ccp4',
      sourceFormat: 'ccp4',
      volumeData: {},
      bounds: makeBounds(),
      handles: [],
    });
    await flushStateUpdates();

    document.querySelector('[data-kind="map"][data-name="density"] [data-btn="A"]').click();
    clickPopupItem('create_isosurface');
    await flushStateUpdates();

    const iso = getState().isosurfaces.get('isosurface_1');
    expect(iso).toMatchObject({
      name: 'isosurface_1',
      mapName: 'density',
      level: 1,
      representation: 'mesh',
    });
    expect(document.querySelector('[data-kind="isosurface"][data-name="isosurface_1"]')).not.toBeNull();
    expect(mockViewer.addIsosurface).toHaveBeenLastCalledWith(
      getState().maps.get('density').volumeData,
      expect.objectContaining({ isoval: 1, wireframe: true }),
    );

    vi.useFakeTimers();

    document.querySelector('[data-kind="isosurface"][data-name="isosurface_1"] [data-btn="A"]').click();
    clickPopupItem('contour');
    const contourInput = document.querySelector('.contour-level-input');
    expect(contourInput).not.toBeNull();
    contourInput.value = '0.42';
    contourInput.dispatchEvent(new Event('input', { bubbles: true }));
    vi.advanceTimersByTime(150);
    await flushStateUpdates();

    expect(getState().isosurfaces.get('isosurface_1').level).toBe(0.42);
    expect(mockViewer.addIsosurface).toHaveBeenLastCalledWith(
      getState().maps.get('density').volumeData,
      expect.objectContaining({ isoval: 0.42 }),
    );
  });

  it('map action menu focuses map bounds', async () => {
    const { mockViewer, addMapEntry } = await bootFixtureApp();

    addMapEntry({
      name: 'density',
      format: 'ccp4',
      sourceFormat: 'ccp4',
      volumeData: {},
      bounds: makeBounds(),
      handles: [],
    });
    await flushStateUpdates();

    document.querySelector('[data-kind="map"][data-name="density"] [data-btn="A"]').click();
    clickPopupItem('center');

    expect(mockViewer.setView).toHaveBeenLastCalledWith([
      -0.5, -0.5, -0.5, 0, 0, 0, 0, 1,
    ]);

    document.querySelector('[data-kind="map"][data-name="density"] [data-btn="A"]').click();
    clickPopupItem('zoom');

    const zoomView = mockViewer.setView.mock.calls.at(-1)[0];
    expect(zoomView.slice(0, 3)).toEqual([-0.5, -0.5, -0.5]);
    expect(zoomView[3]).not.toBe(0);
  });

  it('map action menu toggles the bounding box without hiding child isosurfaces', async () => {
    const { mockViewer, addMapEntry, addIsosurfaceEntry, getState } = await bootFixtureApp();

    addMapEntry({
      name: 'density',
      format: 'ccp4',
      sourceFormat: 'ccp4',
      volumeData: {},
      bounds: makeBounds(),
      handles: [],
    });
    addIsosurfaceEntry({
      name: 'isosurface_1',
      mapName: 'density',
      handle: { id: 'iso' },
      parentVisible: true,
    });
    await flushStateUpdates();

    document.querySelector('[data-kind="map"][data-name="density"] [data-btn="A"]').click();
    const item = document.querySelector('[data-value="show_bounding_box"]');
    expect(item.classList.contains('checked')).toBe(false);
    item.click();
    await flushStateUpdates();

    expect(getState().maps.get('density')).toMatchObject({
      showBoundingBox: true,
      visible: true,
    });
    expect(getState().isosurfaces.get('isosurface_1')).toMatchObject({
      parentVisible: true,
    });
    expect(mockViewer.addBox).toHaveBeenLastCalledWith(expect.objectContaining({
      center: makeBounds().center,
      wireframe: true,
    }));

    document.querySelector('[data-kind="map"][data-name="density"] [data-btn="A"]').click();
    expect(document.querySelector('[data-value="show_bounding_box"]').classList.contains('checked')).toBe(true);
  });

  it('terminal isosurface command uses the main map service context', async () => {
    const { mockViewer, addMapEntry, getState } = await bootFixtureApp();

    addMapEntry({
      name: 'density',
      format: 'ccp4',
      sourceFormat: 'ccp4',
      volumeData: {},
      bounds: makeBounds(),
      handles: [],
    });
    await flushStateUpdates();

    const input = document.querySelector('.terminal-input');
    input.value = 'isosurface command_iso, density, 2';
    document.querySelector('.terminal-send').click();
    await flushStateUpdates();

    expect(getState().isosurfaces.get('command_iso')).toMatchObject({
      name: 'command_iso',
      mapName: 'density',
      level: 2,
      representation: 'mesh',
    });
    expect(mockViewer.addIsosurface).toHaveBeenLastCalledWith(
      getState().maps.get('density').volumeData,
      expect.objectContaining({ isoval: 2, wireframe: true }),
    );
  });

  it('selection Action menu orients to the selection spec', async () => {
    const { mockViewer, addSelection } = await bootFixtureApp();

    addSelection('ligand', 'ligand atoms', { resn: 'LIG' }, 3);
    await flushStateUpdates();

    document.querySelector('[data-kind="selection"][data-name="ligand"] [data-btn="A"]').click();
    const orientItem = Array.from(
      document.querySelectorAll('.popup-menu-item'),
    ).find((el) => el.textContent === 'Orient');
    expect(orientItem).not.toBeUndefined();
    orientItem.click();

    expect(mockViewer.selectedAtoms).toHaveBeenCalledWith({ resn: 'LIG' });
    expect(mockViewer.zoomTo).toHaveBeenCalledWith({ resn: 'LIG' });
  });

  describe('distance measurements', () => {
    // The whole feature runs through the booted app: the command draws, the
    // sidebar renders from the same state the command wrote, and the row's own
    // controls drive the lifecycle. Simulating any of those steps in the test
    // would stop it from catching the wiring gaps this covers.
    async function bootWithAtoms() {
      const app = await bootFixtureApp();
      app.mockViewer._addAtoms([
        { serial: 1, resi: 1, chain: 'A', atom: 'O', elem: 'O', x: 0, y: 0, z: 0 },
        { serial: 2, resi: 2, chain: 'A', atom: 'O', elem: 'O', x: 0, y: 4, z: 0 },
      ]);
      await flushStateUpdates();
      return app;
    }

    async function addMeasurement(name) {
      runCommand(`distance resi 1, resi 2, ${name}`);
      await flushStateUpdates();
    }

    // refreshLabels only wipes the viewer when there is something tracked to
    // rebuild, so the theme-change cases need real atom labels first.
    async function addAtomLabels() {
      runCommand('label resi 1, elem');
      await flushStateUpdates();
    }

    it('shows the measurement in the live sidebar after the distance command', async () => {
      const { getState } = await bootWithAtoms();
      // The loaded structure populates entryTree, which is the branch of
      // refresh a real session renders through.
      expect(getState().entryTree.length).toBeGreaterThan(0);

      await addMeasurement('d1');

      expect(getState().measurements.get('d1').distance).toBeCloseTo(4);
      const row = document.querySelector('[data-kind="measurement"][data-name="d1"]');
      expect(row).not.toBeNull();
      expect(row.querySelector('.sidebar-object-name').textContent).toBe('d1 (4.00 Å)');
      expect(row.querySelector('.sidebar-btn[data-btn="A"]')).not.toBeNull();
      expect(document.querySelector('[data-kind="measurements-header"]')).not.toBeNull();
    });

    it('keeps the row and swaps the graphics when its visibility is clicked', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('d1');

      const row = document.querySelector('[data-kind="measurement"][data-name="d1"]');
      const drawn = getState().measurements.get('d1');
      const firstShape = drawn.shape;
      const firstLabel = drawn.label;
      mockViewer.removeShape.mockClear();
      mockViewer.removeLabel.mockClear();

      row.click();
      await flushStateUpdates();

      expect(document.querySelector('[data-kind="measurement"][data-name="d1"]')).toBe(row);
      expect(row.classList.contains('dimmed')).toBe(true);
      expect(mockViewer.removeShape).toHaveBeenCalledWith(firstShape);
      expect(mockViewer.removeLabel).toHaveBeenCalledWith(firstLabel);
      expect(getState().measurements.get('d1')).toMatchObject({
        visible: false,
        shape: null,
        label: null,
      });

      mockViewer.addCylinder.mockClear();
      mockViewer.addLabel.mockClear();

      row.click();
      await flushStateUpdates();

      const shown = getState().measurements.get('d1');
      expect(shown.visible).toBe(true);
      expect(shown.shape).not.toBe(firstShape);
      expect(shown.label).not.toBe(firstLabel);
      expect(mockViewer.addCylinder).toHaveBeenCalledWith(expect.objectContaining({
        start: shown.start,
        end: shown.end,
        dashed: true,
      }));
      expect(mockViewer.addLabel).toHaveBeenCalledWith(
        '4.00 Å',
        expect.objectContaining({ position: { x: 0, y: 2, z: 0 } }),
      );
      expect(document.querySelector('[data-kind="measurement"][data-name="d1"]')).toBe(row);
      expect(row.classList.contains('dimmed')).toBe(false);
    });

    it('deletes the row and its graphics exactly once from the row action menu', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('d1');
      const { shape, label } = getState().measurements.get('d1');
      mockViewer.removeShape.mockClear();
      mockViewer.removeLabel.mockClear();

      document.querySelector('[data-kind="measurement"][data-name="d1"] [data-btn="A"]').click();
      clickPopupItem('delete');
      await flushStateUpdates();

      expect(mockViewer.removeShape).toHaveBeenCalledTimes(1);
      expect(mockViewer.removeShape).toHaveBeenCalledWith(shape);
      expect(mockViewer.removeLabel).toHaveBeenCalledTimes(1);
      expect(mockViewer.removeLabel).toHaveBeenCalledWith(label);
      expect(getState().measurements.has('d1')).toBe(false);
      expect(document.querySelector('[data-kind="measurement"][data-name="d1"]')).toBeNull();
      expect(document.querySelector('[data-kind="measurements-header"]')).toBeNull();
    });

    it('removes a hidden measurement without touching released handles', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('d1');
      document.querySelector('[data-kind="measurement"][data-name="d1"]').click();
      await flushStateUpdates();
      mockViewer.removeShape.mockClear();
      mockViewer.removeLabel.mockClear();

      runCommand('remove d1');
      await flushStateUpdates();

      expect(mockViewer.removeShape).not.toHaveBeenCalled();
      expect(mockViewer.removeLabel).not.toHaveBeenCalled();
      expect(getState().measurements.has('d1')).toBe(false);
      expect(document.querySelector('[data-kind="measurement"][data-name="d1"]')).toBeNull();
    });

    it('the clear command drops visible and hidden measurements', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('shown');
      await addMeasurement('hidden');
      const shownShape = getState().measurements.get('shown').shape;
      const shownLabel = getState().measurements.get('shown').label;
      document.querySelector('[data-kind="measurement"][data-name="hidden"]').click();
      await flushStateUpdates();
      mockViewer.removeShape.mockClear();
      mockViewer.removeLabel.mockClear();

      runCommand('clear');
      await flushStateUpdates();

      expect(mockViewer.removeShape).toHaveBeenCalledTimes(1);
      expect(mockViewer.removeShape).toHaveBeenCalledWith(shownShape);
      expect(mockViewer.removeLabel).toHaveBeenCalledTimes(1);
      expect(mockViewer.removeLabel).toHaveBeenCalledWith(shownLabel);
      expect(getState().measurements.size).toBe(0);
      expect(document.querySelector('[data-kind="measurement"]')).toBeNull();
    });

    it('the File menu Clear drops visible and hidden measurements', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('shown');
      await addMeasurement('hidden');
      const shownShape = getState().measurements.get('shown').shape;
      document.querySelector('[data-kind="measurement"][data-name="hidden"]').click();
      await flushStateUpdates();
      mockViewer.removeShape.mockClear();

      clickFileMenuItem('Clear');
      await flushStateUpdates();

      expect(mockViewer.removeShape).toHaveBeenCalledTimes(1);
      expect(mockViewer.removeShape).toHaveBeenCalledWith(shownShape);
      expect(getState().measurements.size).toBe(0);
      expect(document.querySelector('[data-kind="measurement"]')).toBeNull();
    });

    // Every path below wipes the viewer's labels wholesale, which takes the
    // measurement labels with it even though nothing asked for that.
    it('a theme change rebuilds the label of a visible measurement', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('shown');
      await addMeasurement('hidden');
      document.querySelector('[data-kind="measurement"][data-name="hidden"]').click();
      await flushStateUpdates();
      await addAtomLabels();
      const staleLabel = getState().measurements.get('shown').label;
      mockViewer.addLabel.mockClear();

      clickMenuItem('Window', 'Light');
      await flushStateUpdates();

      const rebuilt = getState().measurements.get('shown').label;
      expect(rebuilt).not.toBe(staleLabel);
      expect(mockViewer.addLabel).toHaveBeenCalledWith(
        '4.00 Å',
        expect.objectContaining({ position: { x: 0, y: 2, z: 0 } }),
      );
      expect(getState().measurements.get('hidden').label).toBeNull();
    });

    it('unlabel rebuilds the label of a visible measurement', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('shown');
      await addMeasurement('hidden');
      document.querySelector('[data-kind="measurement"][data-name="hidden"]').click();
      await flushStateUpdates();
      await addAtomLabels();
      const staleLabel = getState().measurements.get('shown').label;
      mockViewer.addLabel.mockClear();

      runCommand('unlabel');
      await flushStateUpdates();

      const rebuilt = getState().measurements.get('shown').label;
      expect(rebuilt).not.toBe(staleLabel);
      // Only the measurement label comes back; the atom labels are gone for good.
      expect(mockViewer.addLabel).toHaveBeenCalledTimes(1);
      expect(mockViewer.addLabel).toHaveBeenCalledWith(
        '4.00 Å',
        expect.objectContaining({ position: { x: 0, y: 2, z: 0 } }),
      );
      expect(getState().measurements.get('hidden').label).toBeNull();
    });

    it('clearing atom labels from the sidebar rebuilds the measurement label', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('shown');
      await addAtomLabels();
      const staleLabel = getState().measurements.get('shown').label;
      mockViewer.addLabel.mockClear();

      clickEntryAction('object', 'static-water', 'L', 'clear');
      await flushStateUpdates();

      const rebuilt = getState().measurements.get('shown').label;
      expect(rebuilt).not.toBe(staleLabel);
      expect(mockViewer.addLabel).toHaveBeenCalledTimes(1);
      expect(mockViewer.addLabel).toHaveBeenCalledWith(
        '4.00 Å',
        expect.objectContaining({ position: { x: 0, y: 2, z: 0 } }),
      );
    });

    it('re-applying atom labels from the sidebar rebuilds the measurement label', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('shown');
      await addAtomLabels();
      const staleLabel = getState().measurements.get('shown').label;
      mockViewer.addLabel.mockClear();

      clickEntryAction('object', 'static-water', 'L', 'elem');
      await flushStateUpdates();

      const rebuilt = getState().measurements.get('shown').label;
      expect(rebuilt).not.toBe(staleLabel);
      expect(mockViewer.addLabel).toHaveBeenCalledWith(
        '4.00 Å',
        expect.objectContaining({ position: { x: 0, y: 2, z: 0 } }),
      );
    });

    it('hide and remove release the handles from the latest rebuild', async () => {
      const { mockViewer, getState } = await bootWithAtoms();
      await addMeasurement('d1');
      await addMeasurement('d2');
      await addAtomLabels();
      const staleOne = getState().measurements.get('d1').label;
      const staleTwo = getState().measurements.get('d2').label;

      clickMenuItem('Window', 'Light');
      await flushStateUpdates();

      const rebuiltOne = getState().measurements.get('d1').label;
      const rebuiltTwo = getState().measurements.get('d2').label;
      mockViewer.removeShape.mockClear();
      mockViewer.removeLabel.mockClear();

      document.querySelector('[data-kind="measurement"][data-name="d1"]').click();
      await flushStateUpdates();
      runCommand('remove d2');
      await flushStateUpdates();

      expect(mockViewer.removeLabel).toHaveBeenCalledTimes(2);
      expect(mockViewer.removeLabel).toHaveBeenCalledWith(rebuiltOne);
      expect(mockViewer.removeLabel).toHaveBeenCalledWith(rebuiltTwo);
      expect(mockViewer.removeLabel).not.toHaveBeenCalledWith(staleOne);
      expect(mockViewer.removeLabel).not.toHaveBeenCalledWith(staleTwo);
      expect(mockViewer.removeShape).toHaveBeenCalledTimes(2);
      expect(getState().measurements.get('d1').label).toBeNull();
      expect(getState().measurements.has('d2')).toBe(false);
    });
  });

  describe('embedder API', () => {
    it('attaches setObjectVisible and getObjectModel to the viewer instance', async () => {
      const { mockViewer } = await bootFixtureApp();

      expect(typeof mockViewer.setObjectVisible).toBe('function');
      expect(typeof mockViewer.getObjectModel).toBe('function');
    });

    it('getObjectModel returns the model instance or null', async () => {
      const { mockViewer, getState } = await bootFixtureApp();

      const model = mockViewer.getObjectModel('static-water');
      expect(model).toBe(getState().objects.get('static-water').model);
      expect(model).toHaveProperty('getID');

      const notFound = mockViewer.getObjectModel('no-such-object');
      expect(notFound).toBeNull();
    });

    it('setObjectVisible hides and shows the model, updates state, schedules render, and updates sidebar', async () => {
      const { mockViewer, getState } = await bootFixtureApp();
      await flushStateUpdates();

      const model = getState().objects.get('static-water').model;
      model.show = vi.fn();
      model.hide = vi.fn();
      mockViewer.render.mockClear();

      // Hide
      const hideResult = mockViewer.setObjectVisible('static-water', false);
      expect(hideResult).toBe(true);
      expect(model.hide).toHaveBeenCalledTimes(1);
      expect(getState().objects.get('static-water').visible).toBe(false);
      await flushStateUpdates();
      expect(mockViewer.render).toHaveBeenCalled();

      const sidebarRow = document.querySelector('[data-kind="object"][data-name="static-water"]');
      expect(sidebarRow.classList.contains('dimmed')).toBe(true);

      // Show
      model.hide.mockClear();
      mockViewer.render.mockClear();
      const showResult = mockViewer.setObjectVisible('static-water', true);
      expect(showResult).toBe(true);
      expect(model.show).toHaveBeenCalledTimes(1);
      expect(getState().objects.get('static-water').visible).toBe(true);
      await flushStateUpdates();
      expect(mockViewer.render).toHaveBeenCalled();

      expect(sidebarRow.classList.contains('dimmed')).toBe(false);
    });

    it('setObjectVisible returns false for non-existent objects and does not touch state', async () => {
      const { mockViewer, getState } = await bootFixtureApp();

      const model = getState().objects.get('static-water').model;
      model.show = vi.fn();
      model.hide = vi.fn();

      const result = mockViewer.setObjectVisible('no-such-object', true);
      expect(result).toBe(false);
      expect(model.show).not.toHaveBeenCalled();
      expect(model.hide).not.toHaveBeenCalled();
    });

    it('setObjectVisible propagates visibility to child surfaces', async () => {
      const { mockViewer, addSurfaceEntry, getState } = await bootFixtureApp();

      const model = getState().objects.get('static-water').model;
      model.show = vi.fn();
      model.hide = vi.fn();

      addSurfaceEntry({
        name: 'child_surface',
        selection: {},
        type: 'molecular',
        surfaceType: 'MS',
        parentName: 'static-water',
        handle: 201,
        pending: false,
        visible: true,
        parentVisible: true,
      });
      await flushStateUpdates();
      mockViewer.setSurfaceMaterialStyle.mockClear();

      mockViewer.setObjectVisible('static-water', false);
      await flushStateUpdates();

      expect(getState().surfaces.get('child_surface').parentVisible).toBe(false);
      expect(mockViewer.setSurfaceMaterialStyle).toHaveBeenCalledWith(
        201,
        { color: '#FFFFFF', opacity: 0, wireframe: false }
      );
    });

    it('setObjectVisible updates clickable models', async () => {
      const { mockViewer, getState } = await bootFixtureApp();
      await flushStateUpdates();
      mockViewer.setClickable.mockClear();

      const model = getState().objects.get('static-water').model;
      model.show = vi.fn();
      model.hide = vi.fn();

      // Hide - model should be removed from clickable set
      mockViewer.setObjectVisible('static-water', false);
      await flushStateUpdates();

      expect(mockViewer.setClickable).toHaveBeenCalledWith({}, false, expect.any(Function));
      expect(mockViewer.setClickable).toHaveBeenCalledWith(
        { model: -1 },
        true,
        expect.any(Function)
      );

      mockViewer.setClickable.mockClear();

      // Show - model should be added back to clickable set
      mockViewer.setObjectVisible('static-water', true);
      await flushStateUpdates();

      expect(mockViewer.setClickable).toHaveBeenCalledWith({}, false, expect.any(Function));
      expect(mockViewer.setClickable).toHaveBeenCalledWith(
        { model: [model] },
        true,
        expect.any(Function)
      );
    });

    it('installs window.c3d and resolves ready after boot', async () => {
      await bootFixtureApp();
      expect(window.c3d).toBeDefined();
      expect(typeof window.c3d.execute).toBe('function');
      await expect(window.c3d.ready).resolves.toBeUndefined();
    });
  });

  describe('initialization command operations', () => {
    // The label, distance and animate operations run the implementations behind
    // the typed commands, so they are exercised here through the booted app:
    // the payload's fields reach those implementations unparsed, and a failure
    // is reported the way the other initialization operations report theirs.

    /** @type {object|null} The animation module the booted app is using. */
    let animation = null;

    // Animations must never outlive a test. Boot awaits the loader, so the
    // animate operation starts a real interval that vi.useRealTimers() does not
    // clear; stopping it in a hook covers the tests that fail before their last
    // statement.
    afterEach(() => {
      if (animation) animation.stopAllAnimations();
      animation = null;
    });

    async function bootWithOperations(operations, customizePayload) {
      const html = readFileSync(fixturePath, 'utf8');
      const mockViewer = createMockViewer();
      // Atoms exist before boot so the operations resolve selections against
      // the same viewer the commands query.
      mockViewer._addAtoms([
        { serial: 1, resi: 1, chain: 'A', atom: 'O', resn: 'HOH', elem: 'O', x: 0, y: 0, z: 0 },
        { serial: 2, resi: 2, chain: 'A', atom: 'O', resn: 'HOH', elem: 'O', x: 0, y: 4, z: 0 },
      ]);

      installFixtureDom(html);
      if (customizePayload) customizePayload(window.__C3D_INIT__);
      window.__C3D_INIT__.operations = operations;
      installMock3Dmol(mockViewer);

      await import('../src/main.js');
      const state = await import('../src/state.js');
      // The instance main.js loaded, since the module registry is untouched
      // here, so the hook stops the timers an operation actually started.
      animation = await import('../src/commands/animation.js');
      await flushStateUpdates();

      return { mockViewer, ...state };
    }

    function terminalLines(type) {
      return Array.from(document.querySelectorAll(`.terminal-line.${type}`))
        .map((el) => el.textContent);
    }

    it('draws label and distance operations through the command implementations', async () => {
      const { mockViewer, getState } = await bootWithOperations([
        { op: 'label', selection: 'resi 1', template: '{resn}{resi} {elem}' },
        { op: 'distance', a: 'resi 1', b: 'resi 2', name: 'd1' },
        { op: 'distance', a: 'resi 1', b: 'resi 2', name: null },
      ]);

      expect(mockViewer.addLabel).toHaveBeenCalledWith(
        'HOH1 O',
        expect.objectContaining({ position: { x: 0, y: 0, z: 0 } }),
      );
      expect(getState().measurements.get('d1').distance).toBeCloseTo(4);
      // A null name is passed as no name at all, so the command numbers the
      // measurement itself.
      expect([...getState().measurements.keys()]).toEqual(['d1', 'distance1']);
      expect(document.querySelector('[data-kind="measurement"][data-name="distance1"]')).not.toBeNull();
    });

    it('keeps the commas of a label template and a measurement name', async () => {
      const { mockViewer, getState } = await bootWithOperations([
        { op: 'label', selection: 'resi 1', template: '{resn}{resi}, chain {chain}' },
        { op: 'distance', a: 'resi 1', b: 'resi 2', name: 'd1, alt' },
      ]);

      // Assembled into a command line, the template would have been cut at its
      // comma and the name truncated to "d1".
      expect(mockViewer.addLabel).toHaveBeenCalledWith(
        'HOH1, chain A',
        expect.objectContaining({ position: { x: 0, y: 0, z: 0 } }),
      );
      expect([...getState().measurements.keys()]).toEqual(['d1, alt']);
      expect(terminalLines('error')).toEqual([]);
    });

    it('runs the documented template line through the real selection parser', async () => {
      // The unit test for the split rule mocks resolveSelection, so the
      // README's example is run here against the grammar: the selection
      // language has no comma, and a multi-residue selection is the range
      // "resi 1-2".
      const { mockViewer } = await bootWithOperations([]);

      const result = window.c3d.execute('label resi 1-2, {resn}{resi}, chain {chain}');

      expect(result.ok).toBe(true);
      expect(mockViewer.addLabel).toHaveBeenCalledWith(
        'HOH1, chain A',
        expect.objectContaining({ position: { x: 0, y: 0, z: 0 } }),
      );
      expect(mockViewer.addLabel).toHaveBeenCalledWith(
        'HOH2, chain A',
        expect.objectContaining({ position: { x: 0, y: 4, z: 0 } }),
      );
      expect(terminalLines('error')).toEqual([]);
    });

    it('reports a failing operation and applies the operations after it', async () => {
      const { mockViewer, getState } = await bootWithOperations([
        { op: 'distance', a: 'resi 1', b: 'resi 404', name: 'd1' },
        { op: 'label', selection: 'resi 2', template: '{elem}{resi}' },
      ]);

      // The message is the command's own, reported the way the scene
      // operations report theirs.
      expect(terminalLines('error')).toEqual([
        'Initialization operation "distance" failed: No atoms match the selection "resi 404"',
      ]);
      expect(getState().measurements.has('d1')).toBe(false);
      expect(mockViewer.addLabel).toHaveBeenCalledWith('O2', expect.anything());
      expect(terminalLines('info')).toContain('Loaded 1 molecule(s) from initialization');
    });

    it('animates a frame entry the same initialization loaded', async () => {
      const { getState } = await bootWithOperations(
        [{ op: 'animate', entry: 'confs', interval: 50, loop: 'backAndForth' }],
        (payload) => {
          payload.molecules = [{ name: 'confs', format: 'sdf', frames: true, data: multiFrameSdf(3) }];
        },
      );

      // Operations run after every molecule is loaded; an animate operation
      // applied first would fail with Unknown entry instead.
      expect(getState().objects.get('confs').frames).toBe(3);
      expect(terminalLines('error').filter((text) => /Initialization operation/.test(text))).toEqual([]);
      // The command's own report, so it also pins the interval and loop mode
      // the payload asked for.
      expect(terminalLines('result')).toContain('Animating confs (50 ms, backAndForth)');
    });

    it('animates the entry the payload names, not the longer entry a command line would match', async () => {
      const { getState } = await bootWithOperations(
        [{ op: 'animate', entry: 'confs', interval: 50 }],
        (payload) => {
          payload.molecules = [
            { name: 'confs', format: 'sdf', frames: true, data: multiFrameSdf(3) },
            { name: 'confs 50', format: 'sdf', frames: true, data: multiFrameSdf(4) },
          ];
        },
      );

      // "animate confs 50" names the longer entry, so the command line form
      // animated the wrong one at the default interval.
      expect(terminalLines('result')).toContain('Animating confs (50 ms, forward)');
      const named = getState().objects.get('confs').model;
      const decoy = getState().objects.get('confs 50').model;
      // The interval is a real one, since boot cannot run on a fake clock.
      await new Promise((resolve) => setTimeout(resolve, 130));
      expect(named.setFrame.mock.calls.length).toBeGreaterThan(0);
      expect(decoy.setFrame).not.toHaveBeenCalled();
    });
  });

  describe('frame entries', () => {
    // The whole feature runs through the booted app: initialization loads the
    // frame entries, the terminal drives the registered commands, and the
    // removal paths are the ones the sidebar and the clear command take. A
    // registry assembled inside the test would not catch the wiring gaps.

    async function bootWithFrames() {
      const app = await bootFixtureApp((payload) => {
        payload.molecules = [
          { name: 'confs', format: 'sdf', frames: true, data: multiFrameSdf(3) },
          { name: 'poses', format: 'sdf', frames: true, data: multiFrameSdf(4) },
          { name: 'single', format: 'sdf', data: multiFrameSdf(1) },
        ];
      });
      await flushStateUpdates();
      const models = {
        confs: app.getState().objects.get('confs').model,
        poses: app.getState().objects.get('poses').model,
      };
      // Animations must never outlive a test; the fake clock replaces the real
      // one only after boot, which awaits the loader.
      vi.useFakeTimers();
      return { ...app, models };
    }

    it('loads frames entries through addModelsAsFrames and records their frame count', async () => {
      const { mockViewer, getState } = await bootFixtureApp((payload) => {
        payload.molecules = [
          { name: 'confs', format: 'sdf', frames: true, data: multiFrameSdf(3) },
          { name: 'single', format: 'sdf', data: multiFrameSdf(1) },
        ];
      });

      expect(mockViewer.addModelsAsFrames).toHaveBeenCalledTimes(1);
      expect(mockViewer.addModelsAsFrames).toHaveBeenCalledWith(
        expect.stringContaining('$$$$'),
        'sdf',
        { keepH: true, assignBonds: true },
      );
      expect(mockViewer.addModel).toHaveBeenCalledTimes(1);
      expect(getState().objects.get('confs').frames).toBe(3);
      // A model that was not loaded as frames reports 0 of them, which is what
      // the entry records; the animation commands treat 0 and 1 alike.
      expect(getState().objects.get('single').frames).toBe(0);
    });

    it('loads frames children and group members as frame entries', async () => {
      const { getState } = await bootFixtureApp((payload) => {
        payload.molecules = [
          {
            name: 'parent',
            format: 'sdf',
            frames: true,
            data: multiFrameSdf(2),
            children: [{ name: 'child', format: 'sdf', frames: true, data: multiFrameSdf(3) }],
          },
          {
            group: 'poses',
            entries: [{ name: 'member', format: 'sdf', frames: true, data: multiFrameSdf(4) }],
          },
        ];
      });
      await flushStateUpdates();

      expect(getState().objects.get('parent').frames).toBe(2);
      expect(getState().objects.get('child').frames).toBe(3);
      expect(getState().objects.get('member').frames).toBe(4);
    });

    it('loads every alternate location of the entries that set all_alt_locs', async () => {
      const { mockViewer } = await bootFixtureApp((payload) => {
        payload.molecules = [
          {
            name: 'parent',
            format: 'sdf',
            all_alt_locs: true,
            data: multiFrameSdf(1),
            children: [{ name: 'child', format: 'sdf', all_alt_locs: true, data: multiFrameSdf(2) }],
          },
          {
            group: 'poses',
            entries: [
              { name: 'member', format: 'sdf', all_alt_locs: true, frames: true, data: multiFrameSdf(3) },
            ],
          },
          { name: 'plain', format: 'sdf', data: multiFrameSdf(4) },
        ];
      });
      await flushStateUpdates();

      const every = { keepH: true, assignBonds: true, altLoc: '*' };
      expect(mockViewer.addModel.mock.calls).toEqual([
        [multiFrameSdf(1), 'sdf', every],
        [multiFrameSdf(2), 'sdf', every],
        [multiFrameSdf(4), 'sdf', { keepH: true, assignBonds: true }],
      ]);
      expect(mockViewer.addModelsAsFrames.mock.calls).toEqual([[multiFrameSdf(3), 'sdf', every]]);
    });

    it('animate drives only the named entry and animate stop halts every entry', async () => {
      const { mockViewer, models } = await bootWithFrames();

      runCommand('animate confs 50');
      vi.advanceTimersByTime(210);

      expect(models.confs.setFrame.mock.calls.map((c) => c[0])).toEqual([0, 1, 2, 0]);
      expect(models.poses.setFrame).not.toHaveBeenCalled();
      expect(mockViewer.render).toHaveBeenCalled();

      runCommand('animate poses 50');
      vi.advanceTimersByTime(100);
      expect(models.poses.setFrame.mock.calls.length).toBe(2);

      runCommand('animate stop');
      const stopped = {
        confs: models.confs.setFrame.mock.calls.length,
        poses: models.poses.setFrame.mock.calls.length,
      };
      vi.advanceTimersByTime(500);
      expect(models.confs.setFrame).toHaveBeenCalledTimes(stopped.confs);
      expect(models.poses.setFrame).toHaveBeenCalledTimes(stopped.poses);
    });

    it('frame shows one frame of the named entry and stops its animation', async () => {
      const { models } = await bootWithFrames();

      runCommand('animate confs 50');
      runCommand('animate poses 50');
      vi.advanceTimersByTime(110);
      runCommand('frame confs 2');

      expect(models.confs.setFrame).toHaveBeenLastCalledWith(2);
      models.confs.setFrame.mockClear();
      models.poses.setFrame.mockClear();
      vi.advanceTimersByTime(100);

      expect(models.confs.setFrame).not.toHaveBeenCalled();
      expect(models.poses.setFrame).toHaveBeenCalledTimes(2);

      runCommand('animate stop poses');
      models.poses.setFrame.mockClear();
      vi.advanceTimersByTime(100);
      expect(models.poses.setFrame).not.toHaveBeenCalled();
    });

    it('reports frame and animate errors through the terminal', async () => {
      await bootWithFrames();

      runCommand('animate single');
      runCommand('frame confs 9');

      const errors = Array.from(document.querySelectorAll('.terminal-line.error'))
        .map((el) => el.textContent);
      expect(errors.some((text) => /no frames/.test(text))).toBe(true);
      expect(errors.some((text) => /out of range 0-2/.test(text))).toBe(true);
    });

    it('deleting an animating entry stops its timer', async () => {
      const { models } = await bootWithFrames();

      runCommand('animate confs 50');
      runCommand('animate poses 50');
      expect(vi.getTimerCount()).toBe(2);
      vi.advanceTimersByTime(110);
      runCommand('delete confs');

      // Checked before any time is advanced: the delete path clears the interval
      // itself instead of leaving the stale-entry tick guard to find it later.
      expect(vi.getTimerCount()).toBe(1);
      models.confs.setFrame.mockClear();
      models.poses.setFrame.mockClear();
      vi.advanceTimersByTime(100);

      expect(models.confs.setFrame).not.toHaveBeenCalled();
      expect(models.poses.setFrame).toHaveBeenCalledTimes(2);

      runCommand('animate stop');
    });

    it('deleting an animating entry from the sidebar stops its timer', async () => {
      const { models } = await bootWithFrames();

      runCommand('animate confs 50');
      runCommand('animate poses 50');
      vi.advanceTimersByTime(110);
      clickEntryAction('object', 'confs', 'A', 'delete');

      expect(vi.getTimerCount()).toBe(1);
      models.confs.setFrame.mockClear();
      vi.advanceTimersByTime(200);
      expect(models.confs.setFrame).not.toHaveBeenCalled();

      runCommand('animate stop');
    });

    it('deleting a group from the sidebar stops the timers of its members', async () => {
      const app = await bootFixtureApp((payload) => {
        payload.molecules = [
          {
            group: 'poses',
            entries: [
              { name: 'poseA', format: 'sdf', frames: true, data: multiFrameSdf(3) },
              { name: 'poseB', format: 'sdf', frames: true, data: multiFrameSdf(4) },
            ],
          },
        ];
      });
      await flushStateUpdates();
      const models = {
        poseA: app.getState().objects.get('poseA').model,
        poseB: app.getState().objects.get('poseB').model,
      };
      vi.useFakeTimers();

      runCommand('animate poseA 50');
      runCommand('animate poseB 50');
      expect(vi.getTimerCount()).toBe(2);

      document.querySelector('.sidebar-group-header[data-name="poses"] [data-btn="A"]').click();
      clickPopupItem('delete');

      expect(vi.getTimerCount()).toBe(0);
      expect(app.getState().objects.size).toBe(0);
      models.poseA.setFrame.mockClear();
      models.poseB.setFrame.mockClear();
      vi.advanceTimersByTime(200);
      expect(models.poseA.setFrame).not.toHaveBeenCalled();
      expect(models.poseB.setFrame).not.toHaveBeenCalled();
    });

    // A hierarchy parent with a framed child: deleting the parent removes the
    // whole subtree from the sidebar, so every descendant has to leave the
    // scene with it or it becomes an unreachable model with a running timer.
    async function bootWithFramedChild() {
      const app = await bootFixtureApp((payload) => {
        payload.molecules = [
          {
            name: 'parent',
            format: 'sdf',
            data: multiFrameSdf(1),
            children: [
              { name: 'childA', format: 'sdf', frames: true, data: multiFrameSdf(3) },
              { name: 'childB', format: 'sdf', data: multiFrameSdf(1) },
            ],
          },
        ];
      });
      await flushStateUpdates();
      const models = {
        parent: app.getState().objects.get('parent').model,
        childA: app.getState().objects.get('childA').model,
        childB: app.getState().objects.get('childB').model,
      };
      vi.useFakeTimers();
      return { ...app, models };
    }

    function expectSubtreeGone(app) {
      const state = app.getState();
      for (const entryName of ['parent', 'childA', 'childB']) {
        expect(state.objects.has(entryName)).toBe(false);
        expect(app.findTreeNode(state.entryTree, entryName)).toBeNull();
      }
    }

    it('deleting a hierarchy parent from the sidebar removes its children and their timers', async () => {
      const app = await bootWithFramedChild();
      const { mockViewer, models } = app;
      mockViewer.removeModel.mockClear();

      runCommand('animate childA 50');
      expect(vi.getTimerCount()).toBe(1);

      clickEntryAction('object', 'parent', 'A', 'delete');

      // No fake time advanced: the delete itself clears the child's interval.
      expect(vi.getTimerCount()).toBe(0);
      expectSubtreeGone(app);
      expect(mockViewer.removeModel).toHaveBeenCalledTimes(3);
      for (const model of [models.parent, models.childA, models.childB]) {
        expect(mockViewer.removeModel).toHaveBeenCalledWith(model);
      }

      await flushStateUpdates();
      expect(document.querySelector('[data-kind="object"][data-name="parent"]')).toBeNull();
      expect(document.querySelector('[data-kind="object"][data-name="childA"]')).toBeNull();
      expect(document.querySelector('[data-kind="object"][data-name="childB"]')).toBeNull();

      models.childA.setFrame.mockClear();
      vi.advanceTimersByTime(200);
      expect(models.childA.setFrame).not.toHaveBeenCalled();
    });

    it('deleting the same hierarchy parent from the terminal removes the same entries', async () => {
      const app = await bootWithFramedChild();
      const { mockViewer, models } = app;
      mockViewer.removeModel.mockClear();

      runCommand('animate childA 50');
      expect(vi.getTimerCount()).toBe(1);

      runCommand('delete parent');

      expect(vi.getTimerCount()).toBe(0);
      expectSubtreeGone(app);
      expect(mockViewer.removeModel).toHaveBeenCalledTimes(3);
      models.childA.setFrame.mockClear();
      vi.advanceTimersByTime(200);
      expect(models.childA.setFrame).not.toHaveBeenCalled();
    });

    it('deleting a group whose member has an animated child stops the nested timer', async () => {
      const app = await bootWithFramedChild();
      const { mockViewer, models } = app;
      app.addGroup('poses', ['parent']);
      await flushStateUpdates();
      mockViewer.removeModel.mockClear();

      runCommand('animate childA 50');
      expect(vi.getTimerCount()).toBe(1);

      document.querySelector('.sidebar-group-header[data-name="poses"] [data-btn="A"]').click();
      clickPopupItem('delete');

      expect(vi.getTimerCount()).toBe(0);
      expectSubtreeGone(app);
      expect(mockViewer.removeModel).toHaveBeenCalledTimes(3);
      models.childA.setFrame.mockClear();
      vi.advanceTimersByTime(200);
      expect(models.childA.setFrame).not.toHaveBeenCalled();
    });

    it('the clear command stops every animation', async () => {
      const { getState, models } = await bootWithFrames();

      runCommand('animate confs 50');
      runCommand('animate poses 50');
      vi.advanceTimersByTime(110);
      runCommand('clear');

      expect(vi.getTimerCount()).toBe(0);
      expect(getState().objects.size).toBe(0);
      models.confs.setFrame.mockClear();
      models.poses.setFrame.mockClear();
      vi.advanceTimersByTime(200);

      expect(models.confs.setFrame).not.toHaveBeenCalled();
      expect(models.poses.setFrame).not.toHaveBeenCalled();
    });
  });
});
