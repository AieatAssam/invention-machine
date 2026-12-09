import { createContext, useContext, type ReactNode } from 'react';
import type { LabServices } from './LabServices';
import type { ServicesState } from './resolve';
import type { Renderers } from '../viewport/types';
import { canvas2DMiniRenderer, createCanvas2DViewport } from '../viewport/canvas2d';

const ServicesCtx = createContext<ServicesState>({ state: 'loading' });

export function ServicesProvider({ value, children }: { value: ServicesState; children: ReactNode }) {
  return <ServicesCtx.Provider value={value}>{children}</ServicesCtx.Provider>;
}
export function useServicesState(): ServicesState { return useContext(ServicesCtx); }
export function useServices(): LabServices | null {
  const s = useContext(ServicesCtx);
  return s.state === 'ready' ? s.services : null;
}

const RenderersCtx = createContext<Required<Renderers>>({ main: createCanvas2DViewport, mini: canvas2DMiniRenderer });
export function RenderersProvider({ value, children }: { value?: Renderers; children: ReactNode }) {
  return (
    <RenderersCtx.Provider value={{ main: value?.main ?? createCanvas2DViewport, mini: value?.mini ?? canvas2DMiniRenderer }}>
      {children}
    </RenderersCtx.Provider>
  );
}
export function useRenderers(): Required<Renderers> { return useContext(RenderersCtx); }
