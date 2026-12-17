import { Schema } from "effect";
import { Name } from "./Identifier.js";
import { Item } from "./Item.js";
export const Organization = Schema.Struct({
  identifier: Name,
  title: Schema.NonEmptyString,
  items: Schema.Array(Item),
});
export type Organization = typeof Organization.Type;
