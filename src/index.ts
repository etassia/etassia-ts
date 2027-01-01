import { readFileSync } from "node:fs";

/** Thrown when the Rust runtime has no renderer for this diagram type or construct; use the Ruby fallback. */
export class UnportedError extends Error {
  override name = "UnportedError";
}

/** Thrown when the source is invalid (parse error, undetectable type, bad encoding). */
export class EtassiaError extends Error {
  constructor(
    message: string,
    readonly errorClass: string,
    readonly line: number,
    readonly col: number,
  ) {
    super(message);
    this.name = "EtassiaError";
  }
}

interface Exports {
  memory: WebAssembly.Memory;
  etassia_alloc(len: number): number;
  etassia_dealloc(ptr: number, len: number): void;
  etassia_render(ptr: number, len: number): number;
  etassia_render_options(ptr: number, len: number, optsPtr: number, optsLen: number): number;
  etassia_version(): number;
  etassia_version_triple(): number;
  etassia_render_dim(ptr: number, len: number): number;
  etassia_detect(ptr: number, len: number): number;
  etassia_result_ptr(): number;
  etassia_result_len(): number;
}

// The wasm keeps wasm-bindgen import stubs from parsanol's getrandom dependency
// (hash seeding). In this unprocessed module getRandomValues receives a plain
// (ptr, len) pair into linear memory, so it is filled here; every other stub is
// unreachable on the render path and throws if called.
let memory: WebAssembly.Memory | undefined;
const imports = new Proxy({}, {
  get: (_t, mod: string) =>
    new Proxy({}, {
      get: (_u, name: string) => {
        if (name.startsWith("__wbg_getRandomValues_")) {
          return (ptr: number, len: number) => {
            globalThis.crypto.getRandomValues(new Uint8Array(memory!.buffer, ptr, len));
          };
        }
        return () => {
          throw new Error(`unexpected wasm import ${mod}.${name}`);
        };
      },
    }),
}) as WebAssembly.Imports;

let instance: Exports | undefined;

function wasm(): Exports {
  if (!instance) {
    instance = new WebAssembly.Instance(
      new WebAssembly.Module(readFileSync(new URL("./etassia.wasm", import.meta.url))),
      imports,
    ).exports as unknown as Exports;
    memory = instance.memory;
  }
  return instance;
}

function call(
  fn: "etassia_render" | "etassia_render_dim" | "etassia_detect",
  source: string,
): string {
  const w = wasm();
  const bytes = new TextEncoder().encode(source);
  const ptr = w.etassia_alloc(bytes.length);
  new Uint8Array(w.memory.buffer, ptr, bytes.length).set(bytes);
  let status: number;
  try {
    status = w[fn](ptr, bytes.length);
  } finally {
    w.etassia_dealloc(ptr, bytes.length);
  }
  const out = new TextDecoder().decode(
    new Uint8Array(w.memory.buffer, w.etassia_result_ptr(), w.etassia_result_len()),
  );
  if (status === 0) return out;
  const e = JSON.parse(out) as { class: string; message: string; line: number; col: number };
  if (e.class === "Unported") throw new UnportedError(e.message);
  throw new EtassiaError(e.message, e.class, e.line, e.col);
}

/**
 * Render a Mermaid diagram to SVG. The SVG is produced entirely by the Rust
 * runtime (no JS-side reformatting). Throws UnportedError when the Ruby
 * fallback must be used, EtassiaError for invalid input.
 */
export function render(source: string): string {
  return call("etassia_render", source);
}

export interface RenderOptions {
  notation?: string;
  theme?: string;
  layout_engine?: string;
  today?: string;
  verbose?: boolean;
  metadata?: boolean;
}

/**
 * Render with engine options. Unsupported option values throw
 * UnportedError so callers can fall back to the Ruby reference.
 */
export function renderWithOptions(source: string, options: RenderOptions): string {
  const w = wasm();
  const { metadata, ...engineOptions } = options;
  const bytes = new TextEncoder().encode(source);
  const opts = new TextEncoder().encode(JSON.stringify(engineOptions));
  const ptr = w.etassia_alloc(bytes.length);
  const optsPtr = w.etassia_alloc(opts.length);
  new Uint8Array(w.memory.buffer, ptr, bytes.length).set(bytes);
  new Uint8Array(w.memory.buffer, optsPtr, opts.length).set(opts);
  let status: number;
  try {
    status = w.etassia_render_options(ptr, bytes.length, optsPtr, opts.length);
  } finally {
    w.etassia_dealloc(ptr, bytes.length);
    w.etassia_dealloc(optsPtr, opts.length);
  }
  const out = new TextDecoder().decode(
    new Uint8Array(w.memory.buffer, w.etassia_result_ptr(), w.etassia_result_len()),
  );
  if (status === 0) return metadata ? injectMetadata(out, version()) : out;
  const e = JSON.parse(out) as { class: string; message: string; line: number; col: number };
  if (e.class === "Unported") throw new UnportedError(e.message);
  throw new EtassiaError(e.message, e.class, e.line, e.col);
}


function injectMetadata(svg: string, info: VersionTriple): string {
  const hash = sha256Hex(svg);
  const triple = escapeAttr(JSON.stringify(info));
  const attrs =
    ` data-etassia-svg-sha256="${hash}" data-etassia-version-triple="${triple}"`;
  const pos = svg.indexOf(">");
  return pos < 0 ? svg : `${svg.slice(0, pos)}${attrs}${svg.slice(pos)}`;
}

function escapeAttr(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4b,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const data = new Uint8Array(paddedLen);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, "0")).join("");
}

/** Detect the diagram type name of `source`. Throws EtassiaError when undetectable. */
export function detect(source: string): string {
  return call("etassia_detect", source);
}

/**
 * Render a DIM 0.1 document (JSON) to SVG. DIM is the Diagram Interchange
 * Model: a declarative graph a model tool emits (see etassia/docs
 * emitter-guide.md). Throws EtassiaError (class Unsupported) for a foreign
 * DIM version, EtassiaError otherwise for invalid documents.
 */
export function renderDim(source: string): string {
  return call("etassia_render_dim", source);
}

export interface VersionTriple {
  document: string;
  dim: string;
  dim_version: string;
  layout_engine: string;
  layout_engine_version: string;
  algorithm: string;
  renderer: string;
  renderer_version: string;
  runtime: string;
  triple: {
    document: string;
    layout_engine: { name: string; version: string; algorithm: string };
    renderer: { name: string; version: string; runtime: string };
  };
}

/** Report the DIM SPEC §4 version triple. */
export function version(): VersionTriple {
  const w = wasm();
  const status = w.etassia_version();
  const out = new TextDecoder().decode(
    new Uint8Array(w.memory.buffer, w.etassia_result_ptr(), w.etassia_result_len()),
  );
  if (status === 0) return JSON.parse(out) as VersionTriple;
  const e = JSON.parse(out) as { class: string; message: string; line: number; col: number };
  throw new EtassiaError(e.message, e.class, e.line, e.col);
}

export function versionTriple(): VersionTriple {
  return version();
}
