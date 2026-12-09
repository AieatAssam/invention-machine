/** Minimal typed event emitter. Listener errors are isolated (logged, never break the loop). */
export class Emitter<M extends object> {
  private listeners = new Map<keyof M, Set<(payload: never) => void>>();

  on<K extends keyof M>(type: K, cb: (payload: M[K]) => void): () => void {
    let set = this.listeners.get(type);
    if (!set) { set = new Set(); this.listeners.set(type, set); }
    set.add(cb as (payload: never) => void);
    return () => { set!.delete(cb as (payload: never) => void); };
  }

  emit<K extends keyof M>(type: K, payload: M[K]): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const cb of [...set]) {
      try { (cb as (p: M[K]) => void)(payload); } catch (e) {
        if (typeof console !== 'undefined') console.error(`[runtime] listener for "${String(type)}" threw`, e);
      }
    }
  }

  clear(): void { this.listeners.clear(); }
}
