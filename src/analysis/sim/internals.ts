/**
 * The engine behind a Simulation, for the simulation's own modules only
 * (experiment.ts drives the clock and the devices' power through it).
 *
 * Simulation keeps its engine and sub-simulators private, so the
 * presentation reads state only through Simulation's methods. This module
 * is not in the facade (SIM_FACADE, test/architecture.test.mjs): ui/ and
 * app/ cannot import it.
 */
import type { Engine } from './engine';
import type { Simulation } from './simulation';

const engines = new WeakMap<Simulation, Engine>();

/** Called once by the Simulation's constructor. */
export function registerEngine(sim: Simulation, engine: Engine): void {
  engines.set(sim, engine);
}

/** The engine a Simulation runs on. */
export function engineOf(sim: Simulation): Engine {
  const e = engines.get(sim);
  if (!e) throw new Error('a Simulation without an engine');
  return e;
}
