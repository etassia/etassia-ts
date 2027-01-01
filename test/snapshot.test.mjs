import test from "node:test";
import assert from "node:assert/strict";
import { snapshotSvg, svgSha256, expectSvgSnapshot } from "../dist/snapshot.js";

const FLOWCHART = "flowchart TD\n  A[Start] --> B[End]\n";

test("snapshotSvg renders deterministic SVG bytes", () => {
  const a = snapshotSvg(FLOWCHART);
  const b = snapshotSvg(FLOWCHART);
  assert.equal(a, b);
  assert.equal(svgSha256(a), svgSha256(b));
  expectSvgSnapshot(a, b);
  assert.throws(() => expectSvgSnapshot(a, a + "x"), /snapshot mismatch/);
});
