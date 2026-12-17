import { Schema } from "effect";

export const Name = Schema.String.check(Schema.isPattern(/^[\p{L}_][\p{L}\p{M}\p{N}_.-]*$/u));
export const Identifier = Name.pipe(Schema.brand("ScormIdentifier"));
export type Identifier = typeof Identifier.Type;
