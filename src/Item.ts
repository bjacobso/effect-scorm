import { Schema } from "effect";
import { Name } from "./Identifier.js";
export interface Item {
  readonly identifier: string;
  readonly title: string;
  readonly identifierref?: string;
  readonly parameters?: string;
  readonly items?: readonly Item[];
}
export const Item: Schema.Codec<Item> = Schema.Struct({
  identifier: Name,
  title: Schema.NonEmptyString,
  identifierref: Schema.optionalKey(Name),
  parameters: Schema.optionalKey(Schema.String),
  items: Schema.optionalKey(Schema.Array(Schema.suspend(() => Item))),
});
