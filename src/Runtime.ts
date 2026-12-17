import { Context, Data, Effect, Layer, Schema } from "effect";

export interface Api12 {
  LMSInitialize: (value: string) => string;
  LMSFinish: (value: string) => string;
  LMSGetValue: (key: string) => string;
  LMSSetValue: (key: string, value: string) => string;
  LMSCommit: (value: string) => string;
  LMSGetLastError: () => string;
}
export interface Api2004 {
  Initialize: (value: string) => string;
  Terminate: (value: string) => string;
  GetValue: (key: string) => string;
  SetValue: (key: string, value: string) => string;
  Commit: (value: string) => string;
  GetLastError: () => string;
}

export class RuntimeError extends Data.TaggedError("RuntimeError")<{
  readonly operation: string;
  readonly code: string;
  readonly cause?: unknown;
}> {}
export class Runtime extends Context.Service<Runtime, Api2004>()("effect-scorm/Runtime") {}
export const layer = (api: Api12 | Api2004) =>
  Layer.succeed(
    Runtime,
    "LMSInitialize" in api
      ? {
          Initialize: (s) => api.LMSInitialize(s),
          Terminate: (s) => api.LMSFinish(s),
          GetValue: (k) => api.LMSGetValue(k),
          SetValue: (k, v) => api.LMSSetValue(k, v),
          Commit: (s) => api.LMSCommit(s),
          GetLastError: () => api.LMSGetLastError(),
        }
      : api,
  );
const call = (operation: string, run: (api: Api2004) => string) =>
  Effect.flatMap(Runtime, (api) =>
    Effect.try({
      try: () => {
        const result = run(api);
        if (operation === "GetValue") {
          if (result !== "") return result;
          const code = api.GetLastError();
          if (code === "0") return result;
          throw new RuntimeError({ operation, code });
        }
        if (result !== "true") throw new RuntimeError({ operation, code: api.GetLastError() });
        return result;
      },
      catch: (cause) =>
        cause instanceof RuntimeError
          ? cause
          : new RuntimeError({ operation, code: "exception", cause }),
    }),
  );
export const initialize = Effect.asVoid(call("Initialize", (a) => a.Initialize("")));
export const terminate = Effect.asVoid(call("Terminate", (a) => a.Terminate("")));
export const commit = Effect.asVoid(call("Commit", (a) => a.Commit("")));
export const getValue = (key: string) => call("GetValue", (a) => a.GetValue(key));
export const setValue = (key: string, value: string) =>
  Effect.asVoid(call("SetValue", (a) => a.SetValue(key, value)));
export const read = <T>(key: string, codec: Schema.Codec<T, string>) =>
  Effect.flatMap(getValue(key), Schema.decodeEffect(codec));
export const write = <T>(key: string, codec: Schema.Codec<T, string>, value: NoInfer<T>) =>
  Effect.flatMap(Schema.encodeEffect(codec)(value), (s) => setValue(key, s));
export const session = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    initialize,
    () => program,
    () => terminate,
  );
