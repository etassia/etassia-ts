// Render options through the wasm engine: built-in themes, notation, and
// Unported fallback for options the native engine cannot reproduce.
import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { render, renderWithOptions, UnportedError, EtassiaError, version, versionTriple } from "../dist/index.js";

const FLOWCHART = "flowchart TD\n  A[Start] --> B[End]\n";
const PLANTUML = "@startuml\nAlice -> Bob : hello\n@enduml\n";

test("theme option uses the built-in dark theme", () => {
  const svg = renderWithOptions(FLOWCHART, { theme: "dark" });
  assert.ok(svg.includes('fill="#2d2d30"'), "dark background missing");
});

test("plantuml notation renders natively", () => {
  assert.ok(renderWithOptions(PLANTUML, { notation: "plantuml" }).startsWith("<svg"));
});

test("unsupported layout_engine raises UnportedError", () => {
  assert.throws(() => renderWithOptions(FLOWCHART, { layout_engine: "elk" }), UnportedError);
});

test("unknown theme raises UnportedError", () => {
  assert.throws(() => renderWithOptions(FLOWCHART, { theme: "does-not-exist" }), UnportedError);
});

test("invalid option value raises EtassiaError", () => {
  assert.throws(
    () => renderWithOptions(FLOWCHART, { verbose: "not-a-bool" }),
    (e) => e instanceof EtassiaError && e.errorClass === "InvalidArgument",
  );
});


test("version reports the documented triple", () => {
  const info = version();
  assert.equal(info.document, "0.2");
  assert.equal(info.layout_engine, "elkr");
  assert.equal(info.algorithm, "layered");
  assert.equal(info.renderer, "etassia");
  assert.equal(info.triple.layout_engine.name, "elkr");
  assert.deepEqual(versionTriple(), info);
});


test("dot notation renders a Graphviz source", () => {
  const svg = render('digraph G {\n  A [label="Start"];\n  A -> B;\n}\n');
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("Start"));
});


test("metadata option injects SVG SHA-256 and version triple", () => {
  const plain = render(FLOWCHART);
  const svg = renderWithOptions(FLOWCHART, { metadata: true });
  const hash = createHash("sha256").update(plain).digest("hex");
  assert.ok(!plain.includes("data-etassia-svg-sha256"));
  assert.ok(svg.includes(`data-etassia-svg-sha256="${hash}"`));
  assert.ok(svg.includes("data-etassia-version-triple="));
});
