// Gzip size budget for the published package files.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const budget = JSON.parse(readFileSync(join(root, "bundle-budget.json"), "utf8"));
let failed = false;
for (const [file, { max_gzip_bytes: max }] of Object.entries(budget)) {
  const raw = readFileSync(join(root, file));
  const gz = gzipSync(raw).length;
  const ok = gz <= max;
  console.log(`${ok ? "PASS" : "FAIL"} ${file}: gzip ${gz} / ${max} bytes`);
  if (!ok) failed = true;
}
if (failed) process.exit(1);
