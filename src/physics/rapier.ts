/**
 * Rapier2D loader. `@dimforge/rapier2d-compat` embeds its WASM as base64, so
 * initialisation needs no network access and works in Node, browsers and Web
 * Workers alike. `initPhysics()` is idempotent and safe to call concurrently.
 */
import RAPIER from '@dimforge/rapier2d-compat';

export type Rapier = typeof RAPIER;

let ready = false;
let pending: Promise<void> | null = null;

export function initPhysics(): Promise<void> {
  if (ready) return Promise.resolve();
  if (!pending) {
    pending = (async () => {
      await RAPIER.init();
      ready = true;
    })();
    pending.catch(() => { pending = null; });
  }
  return pending;
}

export function physicsReady(): boolean { return ready; }

export function rapier(): Rapier {
  if (!ready) throw new Error('physics: call `await initPhysics()` before creating simulations');
  return RAPIER;
}
