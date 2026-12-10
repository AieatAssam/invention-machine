/**
 * WebGL feature detection without importing three.js (the 3D viewport is a lazily loaded chunk;
 * deciding whether to load it must not load it).
 */
let supportCache: boolean | null = null;

/** True when a WebGL (1 or 2) context can be created. Cached. */
export function webglSupported(): boolean {
  if (supportCache !== null) return supportCache;
  try {
    if (typeof document === 'undefined') return (supportCache = false);
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') || c.getContext('webgl')) as WebGLRenderingContext | null;
    supportCache = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { supportCache = false; }
  return supportCache;
}
