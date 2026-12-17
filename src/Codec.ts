import { Effect, SchemaGetter, SchemaIssue } from "effect";
export const getter = <A, B, E extends { readonly message: string }>(
  f: (a: A) => Effect.Effect<B, E>,
) =>
  SchemaGetter.transformEffect<B, A>((a) =>
    Effect.mapError(f(a), (err) => new SchemaIssue.InvalidValue({ message: err.message })),
  );
