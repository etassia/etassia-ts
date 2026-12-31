// Render options through the wasm engine: built-in themes, notation, and
// Unported fallback for options the native engine cannot reproduce.
import test from "node:test";
import assert from "node:assert/strict";
import { renderWithOptions, UnportedError, EtassiaError } from "../dist/index.js";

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
