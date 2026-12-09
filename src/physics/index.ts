/** Physics module: Rapier2D world build, createSimulation, integrity monitor, probe, frames. */
export { initPhysics, physicsReady } from './rapier';
export { createSimulation, PhysicsSimulation, type SimulationOptions } from './simulation';
export { PHYSICS_INFO } from './info';
export { partGeometry, camProps, polygonProps, convexHull, type PartGeometry, type MassProps } from './shapes';
