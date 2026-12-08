import type { GroupMark, Mark, SignalRef, Spec } from 'vega';
import { transitions as createTransitions } from './vega-transitions.js';

export interface TransitionStagger {
  scale: string;
  field: string;
  interval: number;
  by?: 'domain' | 'range' | 'value';
}

// Mirrors the easing families in vega-functions' easeFunctions export.
type EaseFamily = 'quad' | 'cubic' | 'poly' | 'sin' | 'exp' | 'circle' | 'bounce' | 'back' | 'elastic';
type EaseName = 'linear' | `${EaseFamily}${'' | 'In' | 'Out' | 'InOut'}`;

/** A Vega expression easing name, optionally written with the `ease` prefix. */
export type TransitionEase = EaseName | Capitalize<EaseName> | `ease${Capitalize<EaseName>}`;

export interface MarkTransition {
  duration?: number;
  delay?: number | SignalRef;
  stagger?: TransitionStagger;
  ease?: TransitionEase;
  colorSpace?: 'rgb' | 'hsl' | 'hsl-long' | 'lab' | 'hcl' | 'hcl-long' | 'cubehelix' | 'cubehelix-long';
  channels?: string[];
}

type TransitionFields<T extends Mark> =
  | { transition?: undefined }
  | {
      transition: MarkTransition;
      encode: T['encode'] & Required<Pick<NonNullable<T['encode']>, 'update'>>;
    };

type WithTransition<T extends Mark> = T extends Mark ? T & TransitionFields<T> : never;

interface VegaGroupMark extends Omit<GroupMark, 'marks'> {
  marks?: VegaMark[];
}

export type VegaMark =
  | WithTransition<Exclude<Mark, GroupMark>>
  | (VegaGroupMark & TransitionFields<GroupMark>);

export interface VegaSpec extends Omit<Spec, 'marks'> {
  marks?: VegaMark[];
}

export interface VegaViewLike {
  signal(name: string, value: unknown): { runAsync(): Promise<unknown> };
}

export interface TransitionController {
  /** Snapshot of the extended Vega specification supplied by the author. */
  readonly source: VegaSpec;
  /** Vega-compatible specification generated from `source`. */
  readonly spec: Spec;
  attach<T extends VegaViewLike>(view: T): this;
  replay(): Promise<unknown> | undefined;
  destroy(): void;
}

/**
 * Compiles an extended Vega specification containing mark-level `transition`
 * properties and returns the runtime controller needed to animate a Vega View.
 */
export function transitions(spec: VegaSpec): TransitionController {
  return createTransitions(spec);
}
