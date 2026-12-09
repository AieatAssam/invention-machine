/** Browser-only download helper (no-op outside a DOM). */
export const MIME = {
  json: 'application/json',
  svg: 'image/svg+xml',
  glb: 'model/gltf-binary',
  stl: 'model/stl',
  zip: 'application/zip',
  csv: 'text/csv;charset=utf-8',
  replay: 'application/octet-stream',
  snapshot: 'application/octet-stream',
} as const;

/** Trigger a file download. Returns false when no DOM is available. */
export function downloadFile(name: string, data: string | Uint8Array | Blob, mime = 'application/octet-stream'): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
  const blob = data instanceof Blob ? data : new Blob([typeof data === 'string' ? data : (data.slice() as Uint8Array<ArrayBuffer>)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = String(name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 120) || 'download';
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
