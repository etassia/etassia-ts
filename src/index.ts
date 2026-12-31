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
}

/**
 * Render with engine options. Unsupported option values throw
 * UnportedError so callers can fall back to the Ruby reference.
 */
export function renderWithOptions(source: string, options: RenderOptions): string {
  const w = wasm();
  const bytes = new TextEncoder().encode(source);
  const opts = new TextEncoder().encode(JSON.stringify(options));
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
  if (status === 0) return out;
  const e = JSON.parse(out) as { class: string; message: string; line: number; col: number };
  if (e.class === "Unported") throw new UnportedError(e.message);
  throw new EtassiaError(e.message, e.class, e.line, e.col);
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
