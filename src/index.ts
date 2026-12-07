import { transitions as createTransitions } from './vega-transitions.js';

export type VegaSpec = Record<string, unknown>;

export interface VegaViewLike {
  signal(name: string, value: unknown): { runAsync(): Promise<unknown> };
}

export interface TransitionController {
  /** Snapshot of the extended Vega specification supplied by the author. */
  readonly source: VegaSpec;
  /** Vega-compatible specification generated from `source`. */
  readonly spec: VegaSpec;
  attach<T extends VegaViewLike>(view: T): this;
  replay(): Promise<unknown> | undefined;
  destroy(): void;
}

/**
 * Compiles an extended Vega specification containing mark-level `transition`
 * properties and returns the runtime controller needed to animate a Vega View.
 */
export function transitions(spec: VegaSpec): TransitionController {
  return createTransitions(spec) as unknown as TransitionController;
}
