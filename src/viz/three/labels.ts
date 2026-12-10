/**
 * Screen-constant text labels as sprites. Textures are cached by
 * (text, colour, style) and shared. Sprite scale is recomputed from the
 * camera projection so labels keep a fixed pixel height in both the
 * orthographic and perspective views.
 */
import * as THREE from 'three';
import { FONT_MONO } from '../palette';

export interface LabelStyle { color: string; px: number; weight?: number; background?: string | null; border?: string | null; uppercase?: boolean }

interface TexEntry { tex: THREE.CanvasTexture; aspect: number; refs: number }

export class LabelFactory {
  private textures = new Map<string, TexEntry>();
  private materials = new Map<string, THREE.SpriteMaterial>();
  readonly sprites = new Set<THREE.Sprite>();

  make(text: string, style: LabelStyle, anchor: 'left' | 'center' | 'right' = 'left', vAnchor: 'bottom' | 'middle' | 'top' = 'bottom'): THREE.Sprite {
    const t = style.uppercase ? text.toUpperCase() : text;
    const key = `${t}|${style.color}|${style.px}|${style.weight ?? 500}|${style.background ?? ''}|${style.border ?? ''}`;
    let mat = this.materials.get(key);
    let entry = this.textures.get(key);
    if (!entry) {
      if (this.textures.size > 400) this.prune();
      entry = this.render(t, style);
      this.textures.set(key, entry);
    }
    if (!mat) {
      mat = new THREE.SpriteMaterial({ map: entry.tex, transparent: true, depthWrite: false, depthTest: false, sizeAttenuation: false, toneMapped: false });
      this.materials.set(key, mat);
    }
    const s = new THREE.Sprite(mat);
    s.center.set(anchor === 'left' ? 0 : anchor === 'right' ? 1 : 0.5, vAnchor === 'bottom' ? 0 : vAnchor === 'top' ? 1 : 0.5);
    s.renderOrder = 1000;
    s.userData.labelPx = style.px * 1.5; // texture includes padding
    s.userData.aspect = entry.aspect;
    this.sprites.add(s);
    return s;
  }

  /** Free textures/materials not used by any live sprite. */
  prune(): void {
    const live = new Set<THREE.Material>();
    for (const s of this.sprites) live.add(s.material);
    for (const [k, m] of this.materials) {
      if (live.has(m)) continue;
      m.dispose();
      this.materials.delete(k);
      const e = this.textures.get(k);
      if (e) { e.tex.dispose(); this.textures.delete(k); }
    }
  }

  release(s: THREE.Sprite): void { this.sprites.delete(s); s.removeFromParent(); }

  /** Re-scale every live sprite to a constant pixel size. */
  updateScales(camera: THREE.Camera, viewportHeightPx: number): void {
    const p5 = camera.projectionMatrix.elements[5];
    const k = 2 / (p5 * Math.max(1, viewportHeightPx));
    for (const s of this.sprites) {
      const h = s.userData.labelPx * k;
      s.scale.set(h * s.userData.aspect, h, 1);
    }
  }

  dispose(): void {
    for (const e of this.textures.values()) e.tex.dispose();
    for (const m of this.materials.values()) m.dispose();
    this.textures.clear(); this.materials.clear(); this.sprites.clear();
  }

  private render(text: string, style: LabelStyle): TexEntry {
    const scale = 2; // supersample for crisp text on hi-dpi
    const px = style.px * scale;
    const pad = Math.round(px * 0.25);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    const font = `${style.weight ?? 500} ${px}px ${FONT_MONO}`;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
    const h = Math.round(px * 1.5);
    canvas.width = Math.max(2, w); canvas.height = h;
    ctx.font = font;
    if (style.background) {
      ctx.fillStyle = style.background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    if (style.border) {
      ctx.strokeStyle = style.border; ctx.lineWidth = scale;
      ctx.strokeRect(scale / 2, scale / 2, canvas.width - scale, canvas.height - scale);
    }
    ctx.fillStyle = style.color;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, pad, h / 2 + px * 0.05);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    return { tex, aspect: canvas.width / canvas.height, refs: 0 };
  }
}
