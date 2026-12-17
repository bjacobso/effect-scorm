import { Context, Data, Effect, Layer, Schema } from "effect";
import * as Attempt from "./Attempt.js";

export class StoreError extends Data.TaggedError("StoreError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}
export interface Store {
  readonly load: (
    identity: Attempt.Identity,
  ) => Effect.Effect<Attempt.Attempt | undefined, StoreError>;
  readonly save: (attempt: Attempt.Attempt) => Effect.Effect<void, StoreError>;
}
export class AttemptStore extends Context.Service<AttemptStore, Store>()(
  "effect-scorm/AttemptStore",
) {}
export const layer = (store: Store) => Layer.succeed(AttemptStore, store);
export const makeMemory = (): Store => {
  const entries = new Map<string, Attempt.Attempt>();
  return {
    load: (id) => Effect.sync(() => structuredClone(entries.get(Attempt.key(id)))),
    save: (attempt) =>
      Effect.sync(() => {
        entries.set(Attempt.key(attempt.identity), structuredClone(attempt));
      }),
  };
};
export const memory = Layer.sync(AttemptStore, makeMemory);
/** Read saved retakes in the caller's order, skipping missing attempts. */
export const history = (identities: readonly Attempt.Identity[]) =>
  Effect.gen(function* () {
    const store = yield* AttemptStore;
    const entries = yield* Effect.forEach(identities, (id) => store.load(id));
    return entries.filter((a) => a !== undefined);
  });
const decode = Schema.decodeUnknownSync(Attempt.Attempt);
const failure = (cause: unknown) =>
  new StoreError({ message: "Could not access SCORM attempt", cause });
export const localStorage = (
  storage: { getItem(key: string): string | null; setItem(key: string, value: string): void },
  prefix = "effect-scorm:",
) =>
  layer({
    load: (id) =>
      Effect.try({
        try: () => {
          const data = storage.getItem(prefix + Attempt.key(id));
          return data === null ? undefined : decode(JSON.parse(data));
        },
        catch: failure,
      }),
    save: (attempt) =>
      Effect.try({
        try: () => storage.setItem(prefix + Attempt.key(attempt.identity), JSON.stringify(attempt)),
        catch: failure,
      }),
  });

/** Open one transaction per operation and wait for its completion before acknowledging writes. */
export const indexedDB = (
  factory: { open(name: string, version: number): unknown },
  name = "effect-scorm",
) => {
  const transact = (id: Attempt.Identity, attempt?: Attempt.Attempt) =>
    Effect.tryPromise({
      try: () =>
        new Promise<Attempt.Attempt | undefined>((resolve, reject) => {
          const open = factory.open(name, 1) as IDBOpenDBRequest;
          open.onupgradeneeded = () => open.result.createObjectStore("attempts");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            try {
              const tx = db.transaction("attempts", attempt ? "readwrite" : "readonly");
              const store = tx.objectStore("attempts");
              const request = attempt
                ? store.put(attempt, Attempt.key(id))
                : store.get(Attempt.key(id));
              tx.onabort = () => reject(tx.error);
              tx.oncomplete = () => {
                try {
                  resolve(
                    attempt || request.result === undefined ? undefined : decode(request.result),
                  );
                } catch (error) {
                  reject(error);
                }
              };
            } catch (error) {
              reject(error);
            } finally {
              db.close();
            }
          };
        }),
      catch: failure,
    });
  return layer({
    load: (id) => transact(id),
    save: (attempt) => Effect.asVoid(transact(attempt.identity, attempt)),
  });
};
