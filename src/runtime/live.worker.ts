/// <reference lib="webworker" />
/** Live simulation worker for the featured candidate (see liveHost.ts). */
import { createLiveWorkerHost } from './liveHost';
import { wrapScope } from './protocol';

createLiveWorkerHost(
  wrapScope(self as unknown as DedicatedWorkerGlobalScope),
  () => import('./deps.real').then((m) => m.realEvalDeps),
);
