// @vitest-environment jsdom
// registerServiceWorker: update flow across tabs (L4c). Uses a fake ServiceWorkerContainer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from './index';

class FakeContainer extends EventTarget {
  controller: object | null = null;
  registration: { waiting: { postMessage: ReturnType<typeof vi.fn> } | null; installing: null; addEventListener: () => void; update: () => Promise<void>; unregister: () => Promise<boolean> };
  constructor() {
    super();
    this.registration = { waiting: null, installing: null, addEventListener: () => undefined, update: async () => undefined, unregister: async () => true };
  }
  register = vi.fn(async () => this.registration);
}

let sw: FakeContainer;
let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  sw = new FakeContainer();
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  reload = vi.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('registerServiceWorker', () => {
  it('ignores the controllerchange of the very first install', async () => {
    const onControllerChange = vi.fn();
    await registerServiceWorker({ force: true, onControllerChange, checkOnVisible: false });
    sw.controller = {};
    sw.dispatchEvent(new Event('controllerchange'));
    expect(onControllerChange).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('asks OTHER tabs to reload when a new version takes control', async () => {
    sw.controller = {};
    const onControllerChange = vi.fn();
    await registerServiceWorker({ force: true, onControllerChange, checkOnVisible: false });
    sw.dispatchEvent(new Event('controllerchange'));
    expect(onControllerChange).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    onControllerChange.mock.calls[0][0]();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads the tab that applied the update, without prompting it', async () => {
    sw.controller = {};
    const waiting = { postMessage: vi.fn() };
    sw.registration.waiting = waiting;
    const onControllerChange = vi.fn();
    let apply: (() => void) | undefined;
    await registerServiceWorker({ force: true, onControllerChange, onUpdate: (a) => { apply = a; }, checkOnVisible: false });
    expect(apply).toBeTypeOf('function');
    apply!();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    sw.dispatchEvent(new Event('controllerchange'));
    sw.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onControllerChange).not.toHaveBeenCalled();
  });

  it('defaults to reloading other tabs when no handler is given', async () => {
    sw.controller = {};
    await registerServiceWorker({ force: true, checkOnVisible: false });
    sw.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
