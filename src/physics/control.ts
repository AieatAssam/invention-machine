/**
 * Controllers: bounded, deterministic signal generators evaluated once per
 * fixed step. Every output is clamped to [-1, 1]. Sensor values are supplied
 * by the simulation in a Float64Array.
 */
import type { ControllerGene } from '../core/types/genome';
import { GENOME_LIMITS } from '../core/types/genome';
import { clamp, finite } from './shapes';

const num = (v: unknown, d = 0) => (finite(v) ? v : d);
const c1 = (v: number) => (v > 1 ? 1 : v < -1 ? -1 : v !== v ? 0 : v);

/** Compiled controller. `inputs` reference sensors (>=0) or controllers (encoded as -(index+1)). */
export type CompiledController =
  | { kind: 'constant'; value: number }
  | { kind: 'oscillator'; wave: 0 | 1 | 2; amplitude: number; omega: number; phase: number; offset: number }
  | { kind: 'neuron'; inputs: Int32Array; weights: Float64Array; bias: number; tau: number }
  | { kind: 'threshold'; input: number; threshold: number; hysteresis: number; low: number; high: number }
  | { kind: 'sequence'; ends: Float64Array; values: Float64Array; total: number; loop: boolean };

export function compileControllers(genes: ControllerGene[], sensorIndex: Map<string, number>): { compiled: CompiledController[]; index: Map<string, number> } {
  const index = new Map<string, number>();
  const list = genes.slice(0, GENOME_LIMITS.maxControllers);
  list.forEach((g, i) => { if (g && typeof g.id === 'string' && !index.has(g.id)) index.set(g.id, i); });
  const ref = (id: unknown): number => {
    if (typeof id !== 'string') return Number.NaN;
    const s = sensorIndex.get(id); if (s !== undefined) return s;
    const c = index.get(id); if (c !== undefined) return -(c + 1);
    return Number.NaN;
  };
  const compiled: CompiledController[] = list.map((g): CompiledController => {
    switch (g?.kind) {
      case 'constant': return { kind: 'constant', value: c1(num(g.value)) };
      case 'oscillator': return {
        kind: 'oscillator', wave: g.waveform === 'square' ? 1 : g.waveform === 'triangle' ? 2 : 0,
        amplitude: clamp(num(g.amplitude), -2, 2), omega: 2 * Math.PI * clamp(num(g.frequency), 0, GENOME_LIMITS.maxFrequency),
        phase: num(g.phase), offset: clamp(num(g.offset), -2, 2),
      };
      case 'neuron': {
        const ins = (Array.isArray(g.inputs) ? g.inputs : []).slice(0, GENOME_LIMITS.maxNeuronInputs).map((i) => ({ r: ref(i?.sensor), w: clamp(num(i?.weight), -100, 100) })).filter((i) => !Number.isNaN(i.r));
        return { kind: 'neuron', inputs: Int32Array.from(ins.map((i) => i.r)), weights: Float64Array.from(ins.map((i) => i.w)), bias: clamp(num(g.bias), -100, 100), tau: Math.max(0, num(g.tau)) };
      }
      case 'threshold': {
        const r = ref(g.sensor);
        return { kind: 'threshold', input: Number.isNaN(r) ? 1 << 30 : r, threshold: num(g.threshold), hysteresis: Math.abs(num(g.hysteresis)), low: c1(num(g.low)), high: c1(num(g.high)) };
      }
      case 'sequence': {
        const steps = (Array.isArray(g.steps) ? g.steps : []).slice(0, GENOME_LIMITS.maxSequenceSteps);
        const ends = new Float64Array(steps.length), values = new Float64Array(steps.length);
        let t = 0;
        steps.forEach((s, i) => { t += clamp(num(s?.duration), 0, 600); ends[i] = t; values[i] = c1(num(s?.value)); });
        return { kind: 'sequence', ends, values, total: t, loop: !!g.loop };
      }
      default: return { kind: 'constant', value: 0 };
    }
  });
  return { compiled, index };
}

/** Evaluate all controllers in order at scored time t. `state` holds previous outputs / internal state. */
export function evalControllers(cs: CompiledController[], t: number, dt: number, sensors: Float64Array, out: Float64Array, latch: Uint8Array): void {
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    let v = 0;
    switch (c.kind) {
      case 'constant': v = c.value; break;
      case 'oscillator': {
        const s = Math.sin(c.omega * t + c.phase);
        const w = c.wave === 0 ? s : c.wave === 1 ? (s >= 0 ? 1 : -1) : (2 / Math.PI) * Math.asin(s);
        v = c.offset + c.amplitude * w;
        break;
      }
      case 'neuron': {
        let a = c.bias;
        for (let k = 0; k < c.inputs.length; k++) {
          const r = c.inputs[k];
          a += c.weights[k] * (r >= 0 ? (r < sensors.length ? sensors[r] : 0) : out[-r - 1]);
        }
        const target = Math.tanh(a);
        v = c.tau > 1e-6 ? out[i] + (target - out[i]) * (1 - Math.exp(-dt / c.tau)) : target;
        break;
      }
      case 'threshold': {
        const r = c.input;
        const s = r >= 0 ? (r < sensors.length ? sensors[r] : 0) : out[-r - 1];
        if (latch[i]) { if (s < c.threshold - c.hysteresis) latch[i] = 0; } else if (s > c.threshold + c.hysteresis) latch[i] = 1;
        v = latch[i] ? c.high : c.low;
        break;
      }
      case 'sequence': {
        if (c.ends.length === 0 || c.total <= 0) { v = c.values.length ? c.values[0] : 0; break; }
        let tt = t < 0 ? 0 : t;
        if (c.loop) tt = tt % c.total; else if (tt >= c.total) { v = c.values[c.values.length - 1]; break; }
        let k = 0; while (k < c.ends.length - 1 && tt >= c.ends[k]) k++;
        v = c.values[k];
        break;
      }
    }
    out[i] = c1(v);
  }
}
