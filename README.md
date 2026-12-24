# 3Dmol.js GUI

A graphical interface for [3Dmol.js](https://3dmol.csb.pitt.edu/), providing an interactive molecular viewer with a command terminal, sidebar object manager, and an expressive selection language. Designed for structural biologists and computational chemists who want a desktop-style workflow in the browser.

## Getting Started

### Prerequisites

- Node.js 18+
- npm

### Install and Run

```bash
npm install
npm run dev
```

This opens a development server at `localhost:5173` with hot module replacement.

### Load a Structure

From the command terminal, fetch a structure from the RCSB PDB:

```
fetch 1ubq
```

Or use **File > Load...** to open a local structure or density file. Supported
inputs include PDB, SDF, MOL2, XYZ, CIF, PQR, GRO, CCP4/MAP/MRC density maps,
and CUBE files. CUBE files create both a molecule entry and a sibling map entry.

## Building

| Task | Command | Notes |
|------|---------|-------|
| Development | `npm run dev` | Starts Vite dev server with HMR |
| Production | `npm run build` | Outputs to `dist/`; PEG grammar compiled at build time |
| Preview | `npm run preview` | Serves the production build locally |
| Tests | `npm test` | Runs the test suite once |
| Verify | `npm run verify` | Runs the full test suite and production build |
| Test (watch) | `npm run test:watch` | Reruns tests on file changes |

The production build uses relative asset paths (`base: './'`), so the output can be served from any directory without path adjustments.

Structure loading is routed through a shared client-side loader. Existing static
paths remain the default: inline initialization data, local files, and public PDB
IDs work without a server. The loader also has an internal generic URL-backed
request shape for live-app integrations, while arbitrary remote URL loading stays
disabled unless runtime configuration enables it.

Live applications can opt into remote loading at initialization time:

```js
window.__C3D_INIT__ = {
  services: {
    remoteLoading: {
      allowArbitraryUrls: false,
      sources: [
        { name: "App Structures", baseUrl: "/api/c3d/structures/" },
        { name: "PDB Proxy", baseUrl: "/api/c3d/pdb/" },
      ],
    },
  },
};
```

Configured sources are available through `load_remote <source>, <path> [, name] [, format]`
and the File > Load dialog. Direct URL loading uses `load_url <name>, <format>, <url>`
and appears in the dialog only when `allowArbitraryUrls` is true.

### Frame Entries

An initialization molecule entry with `frames: true` loads multi-model data
(a trajectory or a conformer set) as a single entry whose models are frames,
instead of one entry showing every model at once:

```js
window.__C3D_INIT__ = {
  molecules: [
    { name: "confs", format: "sdf", data: multiConformerSdf, frames: true },
  ],
};
```

`frames: true` works for flat entries, hierarchy children, and group members.
The data has to hold more than one model; an entry whose data holds a single
model has nothing to step through, and `animate` and `frame` reject it.

A frame entry is stepped through with the `frame` command and played with the
`animate` command, which defaults to 100 ms per frame and the `forward`
direction. Each animated entry runs on its own timer, so several entries can
animate at once and `animate stop <entry>` halts just one of them.

Both commands take an entry name that contains spaces (`animate Design Unit
Pose 50`); the longest loaded entry name that matches the leading words wins,
and the words after it are the interval and direction. `stop` is reserved as
the first word of `animate`, so an entry literally named `stop` cannot be
started, only stopped by `animate stop stop`.

### Alternate Locations

From PDB data the viewer loads one location for each atom by default: atoms
without an alternate location indicator and those marked `A`. An initialization
molecule entry with `all_alt_locs: true` loads every alternate location:

```js
window.__C3D_INIT__ = {
  molecules: [
    { name: "structure", format: "pdb", data: pdbText, all_alt_locs: true },
  ],
};
```

`all_alt_locs: true` works for flat entries, hierarchy children, and group
members, and combines with `frames: true`.

The option has no effect on mmCIF data. 3Dmol's mmCIF parser ignores the
alternate location column, so it loads every location in either case and may
draw bonds between atoms of different locations.

### Embedder API

A page that hosts the GUI in an iframe can drive it through three calls on the
3Dmol viewer instance (attached by `initViewer` and `main.js`):

- `viewer.fitView(selection)` frames a selection inside the viewport with the GUI's own margin, where 3Dmol's `zoomTo` fits it flush to the edge.
- `viewer.setObjectVisible(name, visible)` shows or hides one loaded object by its sidebar name, through the same path the sidebar toggle takes, so state, surfaces, clickability, and the sidebar agree. Returns `false` when no object has that name.
- `viewer.getObjectModel(name)` returns the 3Dmol `GLModel` behind a loaded object, or `null`. Pass it as the `model` key of a selection to confine a style to that object.

Object names are the sidebar names: a requested name is trimmed before it is registered, and a name that collides with an existing object gets a `_2`, `_3`, ... suffix. A host that intends to look an object up should send trimmed, unique names.

## Host API

A page that embeds the GUI drives it through `window.c3d`, installed while the
bundle boots. The host reaches it through the frame's window object:

```js
const c3d = document.getElementById("viewer").contentWindow.c3d;
await c3d.ready;
c3d.execute("show cartoon, protein");
```

**Same origin only.** Reading `contentWindow.c3d` is a cross-origin access that
the browser blocks unless the embedded page and the host page share a scheme,
host, and port. There is no `postMessage` bridge, so a GUI served from another
origin cannot be driven this way; serve it from the host's own origin (a path,
a reverse proxy, or a `srcdoc`/blob frame that inherits the origin).

Initialization loads molecules asynchronously, so wait for `ready` before the
first call that assumes a loaded structure.

### Methods

| Member | Returns | Description |
|--------|---------|-------------|
| `version` | `string` | The package version this build was made from |
| `ready` | `Promise<void>` | Resolves once initialization has finished |
| `execute(command)` | `{ok, output, done?}` | Runs one command line, exactly as typed in the terminal |
| `getView()` | `number[]` | The current camera view vector |
| `setView(view)` | `undefined` | Restores a vector taken from `getView()` |
| `getState()` | `{objects, selections, surfaces, maps, isosurfaces}` | The names in each part of the state, as arrays of strings |
| `getSelection(name)` | `object[]` | The atoms of a named selection (`serial`, `atom`, `resn`, `resi`, `chain`, `elem`, `x`, `y`, `z`, `entry`); throws for an unknown name |
| `pngDataUrl()` | `string` | A PNG data URL of the current canvas |
| `on(event, handler)` | `() => void` | Subscribes to an event; the returned function unsubscribes |

`execute` does not throw. `ok` is false when the command failed straight away,
and the message is the last entry of `output`; `output` holds the terminal lines
the command printed before `execute` returned, and every line also reaches the
terminal itself.

Commands that do asynchronous work, such as `fetch`, `load_remote`, `load_url`,
`surface`, and `isosurface`, return before they finish. Those results carry a
`done` promise that resolves when the command settles, including when it fails
-- the error goes to the terminal rather than rejecting `done`. Lines printed
after `execute` returned are not in `output`, so read the state once `done` has
resolved:

```js
const { ok, output, done } = c3d.execute("fetch 1ubq");
if (done) await done;
console.log(c3d.getState().objects);
```

### Events

| Event | Payload | Fires when |
|-------|---------|------------|
| `ready` | none | Initialization has finished, once |
| `pick` | `{atom, modifiers}` | An atom is clicked; `atom` is the same shape `getSelection` returns and `modifiers` holds `shift`, `ctrl`, `alt`, `meta` |
| `view` | `number[]` | The camera has settled after a move (debounced 150 ms) |
| `selection` | `{name, count}` | A named selection is created or changed; a removed selection reports `count: 0` |

```js
const off = c3d.on("pick", ({ atom }) => console.log(atom.resn, atom.resi));
off();
```

A handler that throws is caught and logged; it does not stop the other handlers
for that event.

### Initialization Operations

`window.__C3D_INIT__.operations` is applied in order after every entry in
`molecules` has loaded, so an operation may name an entry from the same payload.

A failing operation does not always leave initialization running. `label`,
`distance`, `animate`, and the surface, map, and isosurface operations
(`add_surface`, `remove_surface`, `add_map`, `remove_map`, `add_isosurface`,
`remove_isosurface`) are each applied inside a catch: the failure is reported in
the terminal as `Initialization operation "<op>" failed: ...` and the operations
after it are still applied. `preset`, `style`, `remove_style`, and `color` are
applied inline without one, so a failure there stops initialization where it
happens: nothing is printed, the operations after it are skipped, and `ready`
never resolves.

Besides the styling and scene operations, three operations run the same
implementation as the commands of the same name, with the same defaults and
error messages:

| Operation | Fields | Equivalent command |
|-----------|--------|--------------------|
| `label` | `selection`, `template` | `label <selection>, <template>` |
| `distance` | `a`, `b`, optional `name` | `distance <a>, <b>[, <name>]`; a null or absent name lets the command number the measurement |
| `animate` | `entry`, optional `interval` (ms), optional `loop` (`forward`, `backward`, `backAndForth`) | `animate <entry> [interval] [loop]`; omitted fields keep the command's defaults of 100 ms and `forward` |

`animate` needs an entry loaded with `frames: true` (see [Frame Entries](#frame-entries)),
which is why operations run after the molecules and not before.

The fields are passed to that implementation as they are, never assembled into
a command line, so nothing re-splits them: a template or a measurement name may
contain commas, a selection may be the name of an entry or named selection that
contains one, and an entry name is matched in full rather than guessed at word
boundaries (an `animate` operation for `confs` is never taken as an entry called
`confs 50`).

```js
window.__C3D_INIT__ = {
  molecules: [
    { name: "receptor", format: "pdb", data: receptorPdb },
    { name: "confs", format: "sdf", data: multiConformerSdf, frames: true },
  ],
  operations: [
    { op: "preset", name: "sites" },
    { op: "label", selection: "resn LIG and elem N", template: "{resn}{resi} {atom}" },
    { op: "distance", a: "resi 41 and name OG", b: "resn LIG and name O2", name: "hbond" },
    { op: "animate", entry: "confs", interval: 50, loop: "backAndForth" },
  ],
};
```

## Commands

| Command | Usage | Description |
|---------|-------|-------------|
| fetch | `fetch <pdb_id>` | Fetch a structure from RCSB PDB |
| load | `load` | Open file picker for local structure files |
| select | `select <expression>` or `select <name>, <expression>` | Create `(sele)` or define a named selection |
| count_atoms | `count_atoms [selection]` | Count atoms matching a selection |
| get_model | `get_model [selection]` | Print summary info about a selection |
| surface | `surface <parent> [, <type>]` or `surface <name>, <selection> [, <type>]` | Create or replace a molecular or solvent-accessible surface |
| isosurface | `isosurface name, map [,level [,(selection) [,buffer [,carve [,representation]]]]]` | Create or replace an isosurface from a loaded density map |
| distance | `distance <selection A>, <selection B> [, <name>]` | Draw a dashed distance between the centroids of two selections |
| animate | `animate <entry> [interval_ms] [forward\|backward\|backAndForth]` or `animate stop [entry]` | Play the frames of a `frames: true` entry; stop halts one entry or all |
| frame | `frame <entry> <n>` | Show frame n (0-based) of a `frames: true` entry |
| show | `show <rep> [, selection]` | Show a representation |
| hide | `hide <rep> [, selection]` | Hide a representation |
| enable | `enable <object>` | Show a hidden object |
| disable | `disable <object>` | Hide an object without removing it |
| color | `color <color\|scheme> [, sel]` | Color atoms by name, hex, or scheme |
| set_color | `set_color <name>, <hex>` | Define a custom named color |
| bg_color | `bg_color <color>` | Set viewer background color |
| set | `set <setting>, <value>` | Change a viewer setting |
| cartoon_style | `cartoon_style <style> [, entry]` | Set cartoon rendering style |
| bfactor_spectrum | `bfactor_spectrum <min>, <max>` | Set B-factor coloring range |
| preset | `preset <style> [, selection]` | Apply a view preset |
| label | `label <selection>, <property>` or `label <selection>, <template>` | Add atom labels by property, or from a placeholder template |
| unlabel | `unlabel` | Remove all labels |
| zoom | `zoom [selection]` | Zoom to fit a selection |
| center | `center [selection]` | Center the view on a selection |
| orient | `orient [selection]` | Orient view to fit a selection |
| rotate | `rotate <axis>, <angle>` | Rotate the view |
| translate | `translate <x>, <y>` | Translate the view |
| clip | `clip <near>, <far>` | Set clipping planes |
| reset | `reset` | Reset the view |
| remove | `remove <selection>` | Remove atoms from the viewer |
| delete | `delete <name>` or `del <name>` | Delete an object, selection, group, surface, map, or isosurface |
| clear | `clear` | Clear all objects, selections, surfaces, maps, isosurfaces, labels, and highlights |
| set_name | `set_name <old>, <new>` | Rename an object, selection, group, surface, map, or isosurface |
| png | `png [filename]` | Export the view as PNG |
| help | `help [command]` | Show help for a command |

### Label Templates

A `label` argument that contains a brace is a template instead of a property
name. `{name}`, `{atom}`, `{resn}`, `{resi}`, `{chain}`, `{elem}`, and `{index}`
are replaced per atom and the text around them is kept as typed:

```
label resn LIG and elem N, {resn}{resi} {atom}
```

A template labels every atom in the selection, where the single-property forms
`resn`, `resi`, and `chain` label one atom per residue (the CA). An unknown
placeholder, or a brace that does not close, rejects the whole command and
draws no label.

The selection and the template are separated at the last comma before the first
`{`, so the template's literal text may contain commas of its own:

```
label resi 1-2, {resn}{resi}, chain {chain}
```

labels the atoms of both residues `ALA1, chain A` and `GLY2, chain A`. The comma
has to fall after the template's first placeholder: one before it is read as the
separator. The selection has no comma of its own to keep, because the selection
language joins values with `+` and ranges with `-` (`resn ALA+GLY`, `resi 1-2`);
the exception is a selection that is nothing but the name of an entry or a named
selection that itself contains a comma, which is looked up before the expression
is parsed. The property form, `label <selection>, <property>`, is still split at
the last comma.

## Density Maps

Density maps load as first-class sidebar entries with a map glyph. The parsed
volume data remains available for isosurface creation whether or not the map's
3D bounding box is shown. The map **A** menu includes **Show Bounding Box** for
toggling the bounds box, which is off by default. MAP and MRC files are treated
as CCP4-compatible density maps.

Use the map row **A** menu to create a default child isosurface at the map's
one-sigma contour level, or use the terminal for explicit names and contour
levels:

```
isosurface iso_auto, density_map
isosurface iso_1, density_map, 1.0
isosurface ligand_mesh, density_map, 2.0, ligand, 3
isosurface pocket_mesh, density_map, 1.5, "chain A, resn LIG", 3, 2, mesh
```

Isosurface rows are children of their parent map and default to blue mesh
representation. Their **A** menu includes **Contour...**, which opens a sigma
slider with editable sigma and raw-value inputs. The terminal
`isosurface name, map` form uses the raw value equivalent to `+1` sigma when no
level is provided. Explicit terminal levels remain raw values. Their **S** menu
switches between mesh and surface rendering and controls opacity. Selection
expressions containing commas must be quoted in the terminal command.

## Selection Language

Selections can be typed in the command terminal or used as arguments to commands like `show`, `hide`, `color`, and `select`.

### Keywords

| Keyword | Description |
|---------|-------------|
| `all` | All atoms |
| `none` | No atoms |
| `protein` | Protein atoms |
| `ligand` | Ligand atoms |
| `water` / `solvent` | Water molecules |
| `organic` | Organic molecules |
| `backbone` / `bb` | Backbone atoms |
| `sidechain` / `sc` | Side chain atoms |
| `metal` / `metals` | Metal atoms |
| `capping` / `caps` | Terminal capping groups (ACE, NME) |
| `helix` | Alpha helices |
| `sheet` | Beta sheets |
| `turn` | Turn regions |
| `loop` | Loop regions |
| `hydrogen` / `h.` | Hydrogen atoms |
| `heavy` | Non-hydrogen atoms |
| `polar_hydrogen` / `polarh` | Hydrogen atoms bonded to N, O, or S |
| `nonpolar_hydrogen` / `apolarh` | Hydrogen atoms bonded to C |

### Entry Reference

Use `entry` to scope a selection to a loaded object or group by name:

| Selector | Example | Description |
|----------|---------|-------------|
| `entry <name>` | `entry 5fqd-1` | All atoms in a loaded object |
| `entry <group>` | `entry LDDs` | All atoms in a group's members |
| `entry "name"` | `entry "my object"` | Quoted name (for names with spaces) |

Entry references can be combined with other keywords using `and`, `or`, `not`:

- `entry 5fqd-1 and ligand` -- ligand atoms from 5fqd-1 only
- `entry LDDs and protein` -- protein atoms from all objects in the LDDs group

Object and group names are also recognized without the `entry` keyword in
compound expressions (e.g., `5fqd-1 and ligand`).

### Property Selectors

| Selector | Example | Description |
|----------|---------|-------------|
| `name` | `name CA` | Atom name |
| `resn` | `resn ALA+GLY` | Residue name (`+` for OR) |
| `resi` | `resi 10-20` | Residue index (ranges, `>`, `<`) |
| `chain` | `chain A` | Chain identifier |
| `elem` | `elem C` | Element symbol |
| `index` | `index 1-100` | Atom index |

### Operators

| Operator | Example | Description |
|----------|---------|-------------|
| `and` | `protein and chain A` | Intersection |
| `or` | `helix or sheet` | Union |
| `not` | `not water` | Negation |
| `xor` | `chain A xor chain B` | Exclusive OR |
| `around <r>` | `ligand around 5` | Atoms within radius (angstroms) |
| `beyond <r>` | `ligand beyond 10` | Atoms beyond radius (angstroms) |
| `byres` | `byres ligand around 5` | Expand to full residues |
| `bychain` | `bychain resi 50` | Expand to full chains |

### Macro Syntax

Use the slash-separated macro format for quick selections:

```
//chain/resi/name
```

Examples:

- `//A/10/CA` -- atom CA in residue 10 of chain A
- `//A/10` -- all atoms in residue 10 of chain A
- `//A` -- all atoms in chain A

### Combining Expressions

```
select active_site, byres ligand around 5 and protein
show sticks, active_site
color green, active_site
label active_site, resn
```

## Project Structure

```
├── index.html              Entry point (loads 3Dmol.js from CDN)
├── package.json            Project metadata and scripts
├── vite.config.js          Vite build config with Peggy plugin
├── src/
│   ├── main.js             Application bootstrap and wiring
│   ├── actions.js          Shared color, label, show/hide, and view actions
│   ├── scene-clear.js      Shared viewer and state clearing helper
│   ├── viewer.js           3Dmol.js wrapper (init, load, select, highlight)
│   ├── state.js            Observable application state store
│   ├── maps.js             Density map and isosurface viewer service
│   ├── presets.js           View preset definitions
│   ├── commands/
│   │   ├── registry.js     Command parsing and registry
│   │   ├── resolve-selection.js  Selection string resolution
│   │   ├── camera.js       Camera/view commands
│   │   ├── display.js      Show/hide/enable/disable commands
│   │   ├── editing.js      Remove/delete/rename commands
│   │   ├── export.js       PNG export and help commands
│   │   ├── labeling.js     Label/unlabel commands
│   │   ├── loading.js      Fetch/load commands
│   │   ├── preset.js       Preset command
│   │   ├── selection.js    Select/count_atoms/get_model commands
│   │   ├── surface.js      Surface creation command
│   │   ├── isosurface.js   Density isosurface command
│   │   └── styling.js      Color/set/bg_color/cartoon_style commands
│   ├── parser/
│   │   ├── selection.pegjs PEG grammar for selection language
│   │   └── evaluator.js    AST evaluator for parsed selections
│   └── ui/
│       ├── styles.css      All CSS (dark + light themes)
│       ├── menubar.js      Menu bar with File/View/Select/Window menus
│       ├── sidebar.js      Object and selection manager panel
│       ├── terminal.js     Command terminal with history and completion
│       ├── context-menu.js Right-click context menu
│       ├── color-swatches.js Color picker palette and B-factor scheme
│       └── dialogs.js      Modal dialogs (quickstart, rename, file load)
└── tests/
    ├── parser.test.js      Selection language parser tests (76)
    ├── evaluator.test.js   AST evaluator tests (33)
    ├── commands.test.js    Command handler tests (8)
    ├── state.test.js       Application state tests (29)
    ├── actions.test.js     Shared action function tests (10)
    ├── integration.test.js Command registry integration tests (5)
    ├── helpers/
    │   └── mock-3dmol.js   3Dmol.js viewer mock for tests
    └── ui/
        └── terminal.test.js  Terminal component tests (5)
```

## Hosting and Deployment

### Static Hosting

The production build outputs a self-contained `dist/` folder that can be deployed to any static hosting provider:

```bash
npm run build
```

- **GitHub Pages** -- Push `dist/` to a `gh-pages` branch or use GitHub Actions to build and deploy automatically.
- **Netlify / Vercel** -- Connect the repository, set the build command to `npm run build`, and the publish directory to `dist`.
- **Any web server** -- Copy the contents of `dist/` to the document root.

### 3Dmol.js Dependency

3Dmol.js is loaded from the official CDN at runtime. No additional server-side dependencies are required.

To self-host the 3Dmol.js library instead, replace the CDN `<script>` tag in `index.html` with a path to your own hosted copy:

```html
<script src="/lib/3Dmol-min.js"></script>
```

### npm

1. Update the `repository` URL in `package.json` to point to your repository.
2. Authenticate with npm:
   ```bash
   npm login
   ```
3. Build and verify the package contents:
   ```bash
   npm run build
   npm pack --dry-run
   ```
4. Publish:
   ```bash
   npm publish
   ```

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
