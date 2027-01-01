// Snapshot assertion helpers for Vitest/Jest users of the Node binding.
import { createHash } from "node:crypto";
import { render, renderWithOptions, type RenderOptions } from "./index.js";

/** Render `source` and return the SVG string for snapshot comparison. */
export function snapshotSvg(source: string, options?: RenderOptions): string {
  return options ? renderWithOptions(source, options) : render(source);
}

/** Hex SHA-256 of SVG bytes. */
export function svgSha256(svg: string): string {
  return createHash("sha256").update(svg, "utf8").digest("hex");
}

/**
 * Assert that `svg` matches `expected` byte-for-byte; throws with a compact
 * diff summary. Drop-in inside a Vitest/Jest test or a node:test function.
 */
export function expectSvgSnapshot(svg: string, expected: string): void {
  if (svg === expected) return;
  const actualHash = svgSha256(svg);
  const expectedHash = svgSha256(expected);
  throw new Error(
    `SVG snapshot mismatch (expected sha256 ${expectedHash}, got ${actualHash})`,
  );
}
