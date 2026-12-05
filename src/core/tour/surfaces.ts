import type { TourSurface } from './types';

/**
 * Surfaces (menus, sheets) the tour may need open. Shells register a
 * controller while mounted; the tour opens the one a step asks for and closes
 * it when the step ends. Tiny and dependency-free: shells import it eagerly.
 */
interface Controller { open(): void; close(): void }
const controllers = new Map<TourSurface, Controller>();

export function registerTourSurface(name: TourSurface, c: Controller): () => void {
  controllers.set(name, c);
  return () => { if (controllers.get(name) === c) controllers.delete(name); };
}

export function openTourSurface(name: TourSurface): boolean {
  const c = controllers.get(name);
  if (!c) return false;
  c.open();
  return true;
}

export function closeTourSurface(name: TourSurface): void {
  controllers.get(name)?.close();
}
