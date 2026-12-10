/**
 * Engineering backplane: an analytic anti-aliased grid (minor / major / axis
 * lines) with a soft vignette that dissolves into the background.
 */
import * as THREE from 'three';
import { ENV } from '../palette';

const vert = /* glsl */ `
varying vec2 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xy;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const frag = /* glsl */ `
uniform vec3 uBg; uniform vec3 uBgTop; uniform vec3 uMinor; uniform vec3 uMajor; uniform vec3 uAxis;
uniform float uMinorStep; uniform float uMajorStep; uniform vec2 uCenter; uniform float uRadius; uniform float uFloorY;
varying vec2 vWorld;
float gridLine(vec2 p, float stepSize, float widthPx) {
  vec2 c = p / stepSize;
  vec2 fw = max(fwidth(c), vec2(1e-6));
  vec2 g = abs(fract(c - 0.5) - 0.5) / fw;
  float l = min(g.x, g.y);
  return 1.0 - smoothstep(widthPx * 0.5, widthPx * 0.5 + 1.0, l);
}
void main() {
  float d = length((vWorld - uCenter) / uRadius);
  float vign = smoothstep(1.25, 0.25, d);
  float sky = clamp((vWorld.y - uFloorY) / (uRadius * 1.5), 0.0, 1.0);
  vec3 col = mix(uBg, uBgTop, sky * 0.6) ;
  vec2 fwm = fwidth(vWorld / uMinorStep);
  float minorFade = 1.0 - smoothstep(0.12, 0.35, max(fwm.x, fwm.y));
  float minor = gridLine(vWorld, uMinorStep, 1.0) * minorFade;
  float major = gridLine(vWorld, uMajorStep, 1.2);
  vec2 fa = fwidth(vWorld);
  float axis = max(1.0 - smoothstep(0.75, 1.75, abs(vWorld.x) / fa.x), 1.0 - smoothstep(0.75, 1.75, abs(vWorld.y) / fa.y));
  col = mix(col, uMinor, minor * 0.9 * vign);
  col = mix(col, uMajor, major * vign);
  col = mix(col, uAxis, axis * 0.8 * vign);
  col = mix(uBg, col, 0.35 + 0.65 * vign);
  // nothing lives below the terrain floor: let the plate sink into darkness there
  col = mix(uBg, col, smoothstep(uFloorY - uRadius * 0.35, uFloorY, vWorld.y));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export function createBackplane(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const c = (s: string) => new THREE.Color(s);
  const mat = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: {
      uBg: { value: c(ENV.background) },
      uBgTop: { value: c(ENV.backgroundTop) },
      uMinor: { value: c(ENV.gridMinor) },
      uMajor: { value: c(ENV.gridMajor) },
      uAxis: { value: c(ENV.gridAxis) },
      uMinorStep: { value: 0.1 },
      uMajorStep: { value: 1 },
      uCenter: { value: new THREE.Vector2() },
      uRadius: { value: 10 },
      uFloorY: { value: 0 },
    },
    depthWrite: true,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.receiveShadow = true;
  mesh.name = 'backplane';
  return mesh;
}

/** Shadow catcher drawn over the backplane (shadow-only, multiplied). */
export function createShadowCatcher(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial> {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.45, depthWrite: false }));
  m.receiveShadow = true;
  m.renderOrder = 1;
  return m;
}

export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
