// Reproducible benchmark: Etassia wasm vs Mermaid 13 deterministic Node.
//
//   npm run bench
//   node scripts/benchmark.mjs --json > benchmark.json
//
// Each engine runs in a fresh child process so module import, first render,
// RSS and warm timings are isolated. Mermaid is loaded from the pinned
// etassia oracle dependency (`../etassia/node_modules/mermaid`) by default;
// override with ETASSIA_MERMAID_ENTRY=/path/to/mermaid.esm.mjs.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_MERMAID = resolve(root, "../etassia/node_modules/mermaid/dist/mermaid.esm.mjs");
const MERMAID_PACKAGE = resolve(root, "../etassia/node_modules/mermaid/package.json");
const SOURCE_COUNT = Number(process.env.BENCH_SOURCES ?? 100);
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 5);
const WARMUP_ROUNDS = 2;

// Every timed render uses a distinct source (different ids and labels) so a
// renderer-side cache hit cannot make repeated identical diagrams look fast.
function sourceAt(index) {
  return `flowchart TD
  A${index}[Start ${index}] --> B${index}{Decision ${index}}
  B${index} -->|Yes| C${index}[Process ${index}]
  B${index} -->|No| D${index}[Other ${index}]
  C${index} --> E${index}[End ${index}]
  D${index} --> E${index}
`;
}
const warmupSources = Array.from({ length: SOURCE_COUNT }, (_, i) => sourceAt(i));
const batchSources = Array.from({ length: SOURCE_COUNT }, (_, i) => sourceAt(10000 + i));

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return {
    samples: samples.length,
    mean_ms: mean,
    median_ms: at(0.5),
    p95_ms: at(0.95),
    min_ms: sorted[0],
    max_ms: sorted[sorted.length - 1],
  };
}

function round(value, digits = 4) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

async function worker(engine) {
  const mermaidConfig = {
    fontFamily: "Noto Sans",
    themeVariables: { fontFamily: "Noto Sans" },
    deterministic: true,
  };
  const tImport0 = performance.now();
  let renderFn;
  let version;
  if (engine === "etassia") {
    const mod = await import(pathToFileURL(join(root, "dist/index.js")).href);
    renderFn = (source) => mod.render(source);
    version = mod.version().renderer_version;
  } else if (engine === "mermaid") {
    const entry = process.env.ETASSIA_MERMAID_ENTRY || DEFAULT_MERMAID;
    const mod = await import(pathToFileURL(entry).href);
    const mermaid = mod.default;
    renderFn = async (source) =>
      (await mermaid.render("mermaid", source, { config: mermaidConfig, now: 0 })).svg;
    try {
      version = JSON.parse(readFileSync(MERMAID_PACKAGE, "utf8")).version;
    } catch {
      version = "unknown";
    }
  } else {
    throw new Error(`unknown worker engine: ${engine}`);
  }
  const importMs = performance.now() - tImport0;

  const tFirst0 = performance.now();
  const firstSvg = await renderFn(warmupSources[0]);
  const firstRenderMs = performance.now() - tFirst0;
  if (typeof firstSvg !== "string" || !firstSvg.startsWith("<svg")) {
    throw new Error(`${engine}: first render did not return SVG`);
  }
  const rssAfterFirstMb = process.memoryUsage().rss / (1024 * 1024);

  for (let r = 0; r < WARMUP_ROUNDS; r += 1) {
    for (let i = 0; i < SOURCE_COUNT; i += 1) await renderFn(sourceAt(100000 + r * SOURCE_COUNT + i));
  }
  const tBatch0 = performance.now();
  for (const source of batchSources) await renderFn(source);
  const batchMs = performance.now() - tBatch0;

  const samples = [];
  for (let r = 0; r < ROUNDS; r += 1) {
    for (let i = 0; i < SOURCE_COUNT; i += 1) {
      const source = sourceAt(200000 + r * SOURCE_COUNT + i);
      const t = performance.now();
      await renderFn(source);
      samples.push(performance.now() - t);
    }
  }
  const rssAfterWarmMb = process.memoryUsage().rss / (1024 * 1024);
  return {
    engine,
    version,
    import_ms: importMs,
    first_render_ms: firstRenderMs,
    rss_after_first_mb: rssAfterFirstMb,
    rss_after_warm_mb: rssAfterWarmMb,
    batch_ms: batchMs,
    batch_diagrams_per_sec: (batchSources.length * 1000) / batchMs,
    warm: stats(samples),
    warm_samples_ms: samples,
  };
}

function artifactSizes() {
  const files = ["dist/etassia.wasm", "dist/index.js", "dist/snapshot.js"];
  return Object.fromEntries(
    files.map((file) => {
      const raw = readFileSync(join(root, file));
      return [file, { bytes: raw.length, gzip_bytes: gzipSync(raw).length }];
    }),
  );
}

function runWorker(engine) {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--worker", engine], {
    cwd: root,
    encoding: "utf8",
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`${engine} worker failed:\n${result.stderr || result.stdout}`);
  }
  return JSON.parse(result.stdout);
}

function renderMarkdown(data) {
  const e = data.etassia;
  const m = data.mermaid;
  const row = (label, a, b) =>
    `| ${label} | ${a} | ${b} |`;
  const ms = (v) => `${round(v, 4)} ms`;
  const lines = [
    "# Etassia wasm vs Mermaid 13 — benchmark results",
    "",
    "Generated by `node scripts/benchmark.mjs`; committed snapshots are dated runs,",
    "not guarantees. Each engine runs in a fresh Node process over identical sources.",
    "",
    `- Date: ${data.environment.timestamp}`,
    `- Host: ${data.environment.cpu}, ${data.environment.platform} ${data.environment.kernel}`,
    `- Node: ${data.environment.node}`,
    `- Sources: ${data.sources} flowchart diagrams; warmup ${WARMUP_ROUNDS} rounds; ${ROUNDS} timed rounds`,
    `- Etassia: wasm engine ${e.version}; Mermaid: ${m.version} deterministic Node API`,
    "",
    "| Metric | Etassia (wasm) | Mermaid 13 (Node) |",
    "|---|---:|---:|",
    row("Module import", ms(e.import_ms), ms(m.import_ms)),
    row("First render (cold, incl. engine init)", ms(e.first_render_ms), ms(m.first_render_ms)),
    row("Warm median", ms(e.warm.median_ms), ms(m.warm.median_ms)),
    row("Warm p95", ms(e.warm.p95_ms), ms(m.warm.p95_ms)),
    row("Warm mean", ms(e.warm.mean_ms), ms(m.warm.mean_ms)),
    row("Batch one pass (100 diagrams)", ms(e.batch_ms), ms(m.batch_ms)),
    row("Batch throughput", `${round(e.batch_diagrams_per_sec, 1)} diagrams/s`, `${round(m.batch_diagrams_per_sec, 1)} diagrams/s`),
    row("RSS after first render", `${round(e.rss_after_first_mb, 1)} MB`, `${round(m.rss_after_first_mb, 1)} MB`),
    row("RSS after warm rounds", `${round(e.rss_after_warm_mb, 1)} MB`, `${round(m.rss_after_warm_mb, 1)} MB`),
    "",
    "## Package artifacts",
    "",
    "| File | Raw bytes | Gzip bytes |",
    "|---|---:|---:|",
    ...Object.entries(data.artifacts).map(
      ([file, size]) => `| \`${file}\` | ${size.bytes} | ${size.gzip_bytes} |`,
    ),
    "",
    "## Method",
    "",
    "- Timing uses `performance.now()` around synchronous/awaited `render` calls.",
    "- Import timing measures dynamic `import()` before any render; first render includes lazy wasm instantiation or Mermaid initialization.",
    "- RSS is `process.memoryUsage().rss` in each engine's own child process.",
    "- Mermaid is loaded from the pinned `etassia/node_modules/mermaid` package (13.0.0) with `deterministic: true`, `now: 0`, Noto Sans config, identical to the oracle configuration.",
    "",
  ];
  return lines.join("\n");
}

if (process.argv[2] === "--worker") {
  const output = await worker(process.argv[3]);
  process.stdout.write(JSON.stringify(output));
} else {
  const etassia = runWorker("etassia");
  const mermaid = runWorker("mermaid");
  delete etassia.warm_samples_ms;
  delete mermaid.warm_samples_ms;
  const data = {
    environment: {
      timestamp: new Date().toISOString(),
      cpu: cpus()[0]?.model ?? "unknown",
      platform: platform(),
      kernel: release(),
      node: process.version,
      total_memory_mb: round(totalmem() / (1024 * 1024), 0),
    },
    sources: SOURCE_COUNT,
    warmup_rounds: WARMUP_ROUNDS,
    timed_rounds: ROUNDS,
    etassia,
    mermaid,
    artifacts: artifactSizes(),
  };
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  } else {
    process.stdout.write(renderMarkdown(data));
  }
}
