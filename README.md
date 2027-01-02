# etassia

The npm package `etassia` is the TypeScript binding for the Etassia diagram
engine: a Mermaid-syntax diagram source is rendered to SVG by the Rust runtime
(`crates/etassia-wasm` on the `wasm32-unknown-unknown` target), which ships
inside the package as WebAssembly. All rendering, including number formatting,
happens in Rust; JavaScript only moves bytes. The package is a single
platform-independent artifact, because the same `.wasm` binary serves every
operating system and processor architecture that Node.js 20 or newer supports.

## Install

```sh
npm install etassia
```

## Usage

```ts
import { render, detect, UnportedError, EtassiaError } from "etassia";

try {
  const svg = render("pie\n  \"a\": 1\n"); // SVG bytes, produced entirely by the Rust runtime
} catch (e) {
  if (e instanceof UnportedError) {
    // The runtime has no renderer for this diagram type; use the Ruby fallback.
  } else if (e instanceof EtassiaError) {
    // The source is invalid: errorClass, line and col describe the failure.
  }
}
```

`detect(source)` returns the diagram type name and throws `EtassiaError` when
the type is undetectable.

## Full API

```ts
import {
  render, renderWithOptions, renderDim, detect, version, versionTriple,
  EtassiaError, UnportedError,
} from "etassia";

render("flowchart TD\n  A --> B\n");
renderWithOptions("flowchart TD\n  A --> B\n", { theme: "dark" });
renderDim(dimDocumentJson);        // DIM 0.1 document → SVG
detect("pie\n  \"a\": 1\n");    // "pie"
version();                          // VersionTriple { document, layout_engine, renderer }
versionTriple();                    // alias of version()
```

`renderWithOptions` accepts `{ theme?, notation?, layout_engine?, today?, verbose?, metadata? }`
matching the Rust `RenderOptions` wire options. `metadata: true` embeds
`data-etassia-svg-sha256` and `data-etassia-version-triple` on the root SVG. `UnportedError` signals a
diagram type recognized by the engine but not ported to the Rust/wasm runtime;
`EtassiaError` carries `errorClass`, `line` and `col` for invalid input.

Framework wrappers can call the same functions from a Vite/Next/Vue build; the
package is platform-independent WebAssembly and needs no Node built-ins in the
browser. Run `node --test test/` after `npm run build` to execute the API, DIM,
options and golden-corpus parity suites.

## Engine pinning and releases

Every release of this package vendors the engine built from one exact
etassia-rs commit. The commit is recorded in `etassia-rs-version.txt` at the
repository root, and the `etassia-rs` git submodule is pinned to the same
commit. The ride ritual is that the package version and the pin move together
in one commit: an engine update is a version bump plus the new pin, and no
release ships a wasm binary whose provenance is not the recorded commit. At
build time, `scripts/build-wasm.mjs` reads the pin and fetches the engine
source for that commit from codeload.github.com into `tmp/engine`; a local
etassia-rs checkout is used instead when the `ETASSIA_ENGINE_DIR` environment
variable names it. The golden corpus that the tests and the smoke check render
against comes from the same submodule, so the corpus and the engine are pinned
together.

Releases are cut by pushing a tag of the form `etassia-ts-v<version>`, where
the version equals the `version` field of `package.json`, and the release
workflow fails when the two differ. Publication to npm uses Trusted Publishing
(OIDC), which signs the published tarball with provenance that npm verifies
against this repository and this workflow file.

## Development

```sh
npm ci
npm run build # fetches the pinned engine, builds crates/etassia-wasm, compiles src/ to dist/
npm test      # renders the whole golden corpus through the wasm build and byte-compares it with Ruby
```

`npm test` requires the `wasm32-unknown-unknown` Rust target; the build script
installs it through rustup when rustup is available. When `ETASSIA_ENGINE_DIR`
points at a local etassia-rs checkout, the build compiles that checkout instead
of the pin, which is the workflow for engine development.

## Benchmarks

```sh
npm run bench                     # markdown summary to stdout
node scripts/benchmark.mjs --json # machine-readable JSON
```

The harness starts a fresh Node process per engine and measures dynamic module
import, first render (including lazy wasm instantiation or Mermaid
initialisation), warm median/p95/mean over distinct flowchart sources
(`BENCH_SOURCES`, default 100, times `BENCH_ROUNDS`, default 5), a batch pass,
RSS and package artifact sizes. Mermaid is loaded from the pinned
`../etassia/node_modules/mermaid` dependency (13.0.0) by default; set
`ETASSIA_MERMAID_ENTRY=/path/to/mermaid.esm.mjs` to point at another checkout.
Timing code is in `scripts/benchmark.mjs`; results are a dated single-machine
snapshot, not a guarantee.

The installed tarball is smoked separately from the build: `npm pack` produces
the tarball, the tarball is installed into a clean project, and
`scripts/smoke_installed_npm.mjs` renders one golden case and compares the
result byte for byte with the Ruby-rendered reference.

```sh
mkdir -p pkg && npm pack --pack-destination pkg
# in a clean project, with the tarball and the two golden files copied in:
npm install --no-audit --no-fund ./etassia-*.tgz
node scripts/smoke_installed_npm.mjs \
  etassia-rs/golden/pie/pie_spec-0b1f3197.mmd \
  etassia-rs/golden/pie/pie_spec-0b1f3197.svg
```

## WebAssembly notes

The shipped `dist/etassia.wasm` is the raw cdylib output of
`crates/etassia-wasm`; the package does not run the wasm-bindgen command-line
tool and does not generate glue code. `src/index.ts` instantiates the module
directly and supplies the one import that the binary declares on the render
path, the `__wbg_getRandomValues_*` stub that fills the entropy request of the
getrandom dependency, which seeds hash generators; every other stub throws when
called, which keeps an unexpected import visible instead of silent. Rendering
allocates the source in linear memory, calls `etassia_render` or
`etassia_detect`, and reads the result back through the result pointer; the
source allocation is released even when the call fails.

## Snapshot helper and bundle budget

`etassia/snapshot` ships Vitest/Jest-friendly assertion helpers:

```ts
import { snapshotSvg, svgSha256, expectSvgSnapshot } from "etassia/snapshot";

const svg = snapshotSvg("flowchart TD\n  A --> B\n");
expectSvgSnapshot(svg, committedSvg); // byte-exact comparison with hash diagnostics
svgSha256(svg);                       // hex SHA-256
```

The wasm module is platform-independent, so the same source and version triple
produce identical bytes in Node, browsers and Web Workers. A worker only needs
to instantiate `dist/etassia.wasm` and call the same C ABI exports; the JS
wrapper moves bytes and does no rendering. `npm run budget` enforces gzip
budgets: measured 3,398,767 bytes for `etassia.wasm` (all Mermaid types plus
DIM), 2,034 bytes for `index.js` and 486 bytes for `snapshot.js`. Run
`npm run bench` for a dated snapshot against pinned Mermaid 13.0.0 deterministic
Node (module import, first render, warm median/p95/mean over distinct sources,
batch throughput, RSS and artifact sizes); each engine runs in a fresh child
process, and the report records host, runtime versions and date with every run.
Etassia keeps one platform-independent wasm module so byte parity cannot drift
between per-notation builds; per-notation splits remain an option if the budget
is raised by the owner.
