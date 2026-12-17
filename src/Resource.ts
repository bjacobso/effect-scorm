import { Schema } from "effect";
import { Name } from "./Identifier.js";
export const ScormType = Schema.Literals(["sco", "asset"]);
export type ScormType = typeof ScormType.Type;
export const Resource = Schema.Struct({
  identifier: Name,
  scormType: ScormType,
  href: Schema.optionalKey(Schema.NonEmptyString),
  files: Schema.Array(Schema.NonEmptyString),
  dependencies: Schema.optionalKey(Schema.Array(Name)),
});
export type Resource = typeof Resource.Type;
