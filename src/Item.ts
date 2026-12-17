import { Schema } from "effect";
import { Name } from "./Identifier.js";
import type { Policy } from "./Grading.js";
export interface Settings {
  readonly grading?: Policy;
  readonly launchData?: string;
  readonly primaryObjective?: string;
  readonly objectives?: readonly string[];
}
export interface Item extends Settings {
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
  launchData: Schema.optionalKey(Schema.String),
  primaryObjective: Schema.optionalKey(Schema.NonEmptyString),
  objectives: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  grading: Schema.optionalKey(
    Schema.Struct({
      masteryScore: Schema.optionalKey(
        Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
      ),
      passingScore: Schema.optionalKey(
        Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 })),
      ),
      completionThreshold: Schema.optionalKey(
        Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
      ),
    }),
  ),
  items: Schema.optionalKey(Schema.Array(Schema.suspend(() => Item))),
});
