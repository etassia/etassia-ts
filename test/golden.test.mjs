// Runs every golden case through the wasm build and byte-compares with golden/*.svg.
// The corpus is the etassia-rs submodule's golden/ directory (the submodule is
// pinned to the engine commit in etassia-rs-version.txt); ETASSIA_GOLDEN_DIR
// overrides it, which is how CI passes a workspace path.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { render, detect, UnportedError, EtassiaError } from "../dist/index.js";

const golden = process.env.ETASSIA_GOLDEN_DIR ?? fileURLToPath(new URL("../etassia-rs/golden", import.meta.url));
const manifest = JSON.parse(readFileSync(join(golden, "manifest.json"), "utf8"));
const sha = (b) => createHash("sha256").update(b).digest("hex");

// The fallback buckets that exist to prove the Ruby fallback path; every
// other corpus type is ported and must render byte-identically.
const FALLBACK_TYPES = new Set(["error", "unknown", "sankey"]);

test("golden corpus is byte-identical to Ruby", () => {
  const counts = {};
  const failures = [];
  for (const c of manifest.cases) {
    const src = readFileSync(join(golden, c.case));
    assert.equal(sha(src), c.source_sha256, `${c.case} source`);
    const want = readFileSync(join(golden, c.case.replace(/\.mmd$/, ".svg")));
    const e = (counts[c.type] ??= { match: 0, mismatch: 0, unported: 0 });
    try {
      const got = Buffer.from(render(src.toString("utf8")), "utf8");
      if (got.equals(want)) e.match++;
      else { e.mismatch++; failures.push(c.case); }
    } catch (err) {
      if (err instanceof UnportedError && FALLBACK_TYPES.has(c.type)) e.unported++;
      else { e.mismatch++; failures.push(`${c.case}: ${err.message}`); }
    }
  }
  console.log(JSON.stringify(counts, null, 1));
  const tot = Object.values(counts).reduce((a, c) => ({ match: a.match + c.match, mismatch: a.mismatch + c.mismatch, unported: a.unported + c.unported }), { match: 0, mismatch: 0, unported: 0 });
  console.log("TOTAL", JSON.stringify(tot), "cases", manifest.cases.length);
  assert.equal(tot.match + tot.mismatch + tot.unported, manifest.cases.length);
  assert.ok(tot.match >= 1800, `natively matched count dropped: ${tot.match}`);
  assert.deepEqual(failures, []);
});

test("unported cases surface as UnportedError", () => {
  const unported = manifest.cases.filter((c) => c.type === "error");
  assert.ok(unported.length > 0);
  let seen = 0;
  for (const c of unported) {
    try { render(readFileSync(join(golden, c.case), "utf8")); } catch (e) { if (e instanceof UnportedError) seen++; }
  }
  assert.ok(seen > 0, "expected at least one UnportedError from the error/ cases");
});

test("undetectable input throws EtassiaError", () => {
  assert.throws(() => detect("not a diagram at all"), EtassiaError);
});

test("detect names the diagram type", () => {
  assert.equal(detect('pie\n  "a": 1\n'), "pie");
});

test("repeated calls are stable", () => {
  const src = 'pie\n  "a": 1\n';
  assert.equal(render(src), render(src));
});
