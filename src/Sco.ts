import type { Asset } from "./Asset.js";
export interface Sco<E = never, R = never> {
  readonly identifier: string;
  readonly title: string;
  readonly launch: string;
  readonly assets: readonly Asset<E, R>[];
  readonly parameters?: string;
}
export const make = <const S extends Sco<unknown, unknown>>(input: S): S => input;
