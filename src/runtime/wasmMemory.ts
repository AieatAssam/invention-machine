/**
 * WASM linear-memory accounting for a worker (M11).
 *
 * Rapier's wasm-bindgen glue keeps its `WebAssembly.Memory` private, and linear memory never
 * shrinks: once a simulation needed N MB, the worker keeps N MB until it is terminated. To decide
 * when to recycle a worker we need the real number, so `installWasmMemoryProbe()` wraps
 * `WebAssembly.instantiate` / `instantiateStreaming` (in the calling realm only — a worker's own
 * global scope) and remembers every exported `Memory` of the instances created afterwards.
 *
 * Purely observational: the wrapped functions forward their arguments unchanged and return the
 * original result, so instantiation (and therefore simulation) is bit-for-bit unaffected.
 */

const memories = new Set<WebAssembly.Memory>();
let installed = false;

function remember(instance: WebAssembly.Instance | undefined): void {
  if (!instance || typeof instance !== 'object') return;
  try {
    for (const v of Object.values(instance.exports)) if (v instanceof WebAssembly.Memory) memories.add(v);
  } catch { /* exports not enumerable — ignore */ }
}

function fromResult(r: unknown): void {
  if (r instanceof WebAssembly.Instance) remember(r);
  else if (r && typeof r === 'object' && 'instance' in r) remember((r as WebAssembly.WebAssemblyInstantiatedSource).instance);
}

/** Start tracking WASM memories created from now on (idempotent; no-op without WebAssembly). */
export function installWasmMemoryProbe(): void {
  if (installed || typeof WebAssembly === 'undefined') return;
  installed = true;
  const W = WebAssembly as unknown as Record<string, unknown>;
  const inst = WebAssembly.instantiate.bind(WebAssembly) as (...a: unknown[]) => Promise<unknown>;
  W.instantiate = (...args: unknown[]) => inst(...args).then((r) => { fromResult(r); return r; });
  if (typeof WebAssembly.instantiateStreaming === 'function') {
    const stream = WebAssembly.instantiateStreaming.bind(WebAssembly) as (...a: unknown[]) => Promise<unknown>;
    W.instantiateStreaming = (...args: unknown[]) => stream(...args).then((r) => { fromResult(r); return r; });
  }
}

/** Total bytes of linear memory of the tracked WASM instances (0 when nothing is tracked). */
export function wasmMemoryBytes(): number {
  let n = 0;
  for (const m of memories) { try { n += m.buffer.byteLength; } catch { /* detached */ } }
  return n;
}
