import { Schema } from "effect";
export const Version = Schema.Literals([
  "1.2",
  "2004 2nd Edition",
  "2004 3rd Edition",
  "2004 4th Edition",
]);
export type Version = typeof Version.Type;
const aliases = {
  "2004.2": "2004 2nd Edition",
  "2004.3": "2004 3rd Edition",
  "2004.4": "2004 4th Edition",
} as const;
export type Input = Version | keyof typeof aliases;
export const normalize = (v: Input): Version =>
  Object.hasOwn(aliases, v) ? aliases[v as keyof typeof aliases] : (v as Version);
