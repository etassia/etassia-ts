// API-level checks: error taxonomy, detection vocabulary, and determinism.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { render, detect, renderDim, UnportedError, EtassiaError } from "../dist/index.js";

const golden = process.env.ETASSIA_GOLDEN_DIR ?? fileURLToPath(new URL("../etassia-rs/golden", import.meta.url));
const manifest = JSON.parse(readFileSync(join(golden, "manifest.json"), "utf8"));

test("unrecognized sources are Unported on render and DiagramTypeError on detect", () => {
  assert.throws(() => render("not a diagram at all\n"), UnportedError);
  assert.throws(() => detect("not a diagram at all\n"), (e) =>
    e instanceof EtassiaError && e.errorClass === "DiagramTypeError");
});

test("detect returns a corpus type name or DiagramTypeError for every golden case", () => {
  const vocabulary = new Set(manifest.cases.map((c) => c.type));
  let detected = 0;
  for (const c of manifest.cases) {
    const source = readFileSync(join(golden, c.case), "utf8");
    try {
      assert.ok(vocabulary.has(detect(source)), `${c.case}: detected type outside vocabulary`);
      detected++;
    } catch (e) {
      assert.ok(
        e instanceof EtassiaError && e.errorClass === "DiagramTypeError",
        `${c.case}: unexpected detect failure ${e}`,
      );
    }
  }
  assert.ok(detected >= 20, `unexpectedly few detections: ${detected}`);
});

test("accessibility metadata and click links survive the wasm round trip", () => {
  const source = "graph LR\n  accTitle: Big decisions\n  accDescr: Flow chart\n  A --> B\n  click A \"https://example.com\" \"Tip\"\n";
  const svg = render(source);
  assert.ok(svg.includes('role="img"'), "role=img missing");
  assert.ok(svg.includes('aria-labelledby="chart-title"'), "aria-labelledby missing");
  assert.ok(svg.includes("<title id=\"chart-title\">Big decisions</title>"), "title missing");
  assert.ok(svg.includes("<desc id=\"chart-desc\">Flow chart</desc>"), "desc missing");
  assert.ok(svg.includes('<a href="https://example.com/" title="Tip">'), "anchor missing");
});

test("DIM rejects an unsupported version", () => {
  const doc = JSON.stringify({ dim: "9.9", notation: "generic", graph: { id: "root" } });
  assert.throws(() => renderDim(doc), (e) =>
    e instanceof EtassiaError && e.errorClass === "Unsupported");
});
