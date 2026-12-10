/**
 * Renderer-preference probe for the viewport notice (L10). The preference itself is owned by
 * services/vizRenderers.ts (Settings and the viewport 2D/3D toggle write it under this key, and the
 * `?renderer=` URL parameter overrides it); this module only reads it, so the Lab does not have to
 * import the WebGL renderer to explain a fallback.
 */
const PREF_KEY = 'im.renderer';
const THREE_D = new Set(['low', 'medium', 'high']);

/** The pinned renderer preference ('2d' | 'low' | 'medium' | 'high'), or null for automatic. */
export function pinnedRendererPreference(): string | null {
  let v: string | null = null;
  try { v = new URLSearchParams(location.search).get('renderer') ?? localStorage.getItem(PREF_KEY); } catch { /* private mode */ }
  return v === '2d' || (v !== null && THREE_D.has(v)) ? v : null;
}

/** True when the user pinned a 3D renderer but this browser has no WebGL (so the 2D drawing is shown). */
export function pinned3dWithoutWebGL(webgl: boolean): boolean {
  const p = pinnedRendererPreference();
  return !webgl && p !== null && THREE_D.has(p);
}
