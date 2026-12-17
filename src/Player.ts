import { Data, Effect, Option, PubSub, Schema, Stream } from "effect";
import * as Attempt from "./Attempt.js";
import { AttemptStore, StoreError, type Store } from "./AttemptStore.js";
import { validPolicy, type Policy } from "./Grading.js";
import * as Host from "./Host.js";
import { validate, type Manifest } from "./Manifest.js";
import { linear, type Launch } from "./Sequencing.js";

export class PlayerError extends Data.TaggedError("PlayerError")<{ readonly message: string }> {}
export interface Options {
  readonly course: { readonly manifest: Manifest };
  readonly learner: Attempt.Learner;
  readonly attemptId?: string;
  /** Supply a revision-specific key when a publisher reuses manifest IDs. */
  readonly courseId?: string;
  readonly attempt?: Attempt.Attempt;
  readonly store?: Store;
  readonly policy?: Policy;
  readonly journalLimit?: number;
  readonly comments?: readonly string[];
  readonly now?: () => number;
}
export type Event = (
  | Host.Event
  | { readonly _tag: "LessonLaunched"; readonly launch: Launch }
  | { readonly _tag: "Saved"; readonly revision: number }
  | { readonly _tag: "SaveFailed"; readonly error: StoreError }
) & { readonly itemId: string; readonly at: number; readonly attemptId: string };

export const make = (options: Options) =>
  Effect.gen(function* () {
    const manifest = yield* validate(options.course.manifest);
    const launches = yield* linear(manifest);
    if (!launches.length) return yield* new PlayerError({ message: "No launchable lessons" });
    const store = options.store ?? Option.getOrUndefined(yield* Effect.serviceOption(AttemptStore));
    const now = options.now ?? Date.now;
    const identity = {
      courseId: options.courseId ?? manifest.identifier,
      learnerId: options.learner.id,
      attemptId: options.attemptId ?? options.attempt?.identity.attemptId ?? "1",
      version: manifest.version,
    };
    const limit = options.journalLimit ?? 512;
    if (
      !Schema.is(Attempt.Identity)(identity) ||
      !Number.isSafeInteger(limit) ||
      limit < 0 ||
      !validPolicy(options.policy ?? {})
    )
      return yield* new PlayerError({ message: "Invalid identity, policy or journal limit" });
    const loaded =
      options.attempt ??
      (store ? yield* store.load(identity) : undefined) ??
      Attempt.empty(identity, launches[0]!.item.identifier);
    const ids = new Set(launches.map((l) => l.item.identifier));
    if (
      !Schema.is(Attempt.Attempt)(loaded) ||
      Attempt.key(loaded.identity) !== Attempt.key(identity) ||
      !ids.has(loaded.current) ||
      loaded.lessons.some((l) => !ids.has(l.itemId)) ||
      new Set(loaded.lessons.map((l) => l.itemId)).size !== loaded.lessons.length
    )
      return yield* new PlayerError({
        message: "Attempt does not match the learner, course, version or lesson IDs",
      });
    const saved = structuredClone(loaded);
    const lessons = new Map(saved.lessons.map((l) => [l.itemId, l]));
    const journal = saved.journal.slice(Math.max(0, saved.journal.length - limit));
    let revision = saved.revision;
    let index = launches.findIndex((l) => l.item.identifier === saved.current);
    let host: Host.Host;
    let closed = false;
    const current = () => launches[index]!;
    const bus = yield* PubSub.sliding<Event>(256);
    const publish = (
      event:
        | Host.Event
        | { _tag: "LessonLaunched"; launch: Launch }
        | { _tag: "Saved"; revision: number }
        | { _tag: "SaveFailed"; error: StoreError },
      itemId = current().item.identifier,
    ) => {
      const at = now();
      if (event._tag !== "Saved" && event._tag !== "SaveFailed") {
        revision++;
        if (limit > 0) {
          journal.push({
            sequence: revision,
            at,
            itemId,
            event: event._tag,
            ...(event._tag === "ValueChanged" && { key: event.key, value: event.value }),
          });
          if (journal.length > limit) journal.shift();
        }
      }
      PubSub.publishUnsafe(bus, { ...event, at, itemId, attemptId: identity.attemptId });
    };
    function record() {
      if (host.state !== "ready") lessons.set(current().item.identifier, host.snapshot());
    }
    function capture(): Attempt.Attempt {
      record();
      return structuredClone({
        identity,
        current: current().item.identifier,
        lessons: [...lessons.values()],
        journal,
        revision,
      });
    }
    // Coalesce pending saves while a remote write is running. An older write can
    // never finish after a newer one from this player.
    let pending: Attempt.Attempt | undefined;
    let writing: Promise<void> | undefined;
    let failure: StoreError | undefined;
    async function drain(destination: Store) {
      while (pending) {
        const attempt = pending;
        pending = undefined;
        try {
          await Effect.runPromise(destination.save(attempt));
          failure = undefined;
          publish({ _tag: "Saved", revision: attempt.revision }, attempt.current);
        } catch (cause) {
          failure = new StoreError({ message: "Attempt save failed", cause });
          publish({ _tag: "SaveFailed", error: failure }, attempt.current);
        }
      }
      writing = undefined;
    }
    function enqueue() {
      if (!store) return;
      pending = capture();
      if (!writing) writing = Promise.resolve().then(() => drain(store));
    }
    const flush = Effect.gen(function* () {
      while (writing) {
        const running = writing;
        yield* Effect.promise(() => running);
      }
      if (failure) return yield* failure;
    });
    const save = Effect.suspend(() => {
      enqueue();
      return flush;
    });
    let generation = 0;
    const start = () => {
      const token = ++generation;
      const launch = current();
      const item = launch.item;
      const resource = manifest.resources.find((r) => r.identifier === launch.resource)!;
      const policy = { ...item.grading, ...options.policy };
      host = Host.make({
        itemId: item.identifier,
        objectives: [
          ...(item.primaryObjective ? [item.primaryObjective] : []),
          ...(item.objectives ?? []),
        ],
        learner: options.learner,
        legacy: manifest.version === "1.2",
        policy,
        restored: lessons.get(item.identifier),
        previous: index > 0,
        next: index + 1 < launches.length,
        ...(item.launchData !== undefined && { launchData: item.launchData }),
        ...(options.comments && { comments: options.comments }),
        emit: (event) => {
          if (closed || generation !== token) return;
          publish(event);
          if (event._tag === "CommitRequested" || event._tag === "SessionTerminated") enqueue();
        },
      });
      publish({ _tag: "LessonLaunched", launch });
      return resource.scormType === "sco";
    };
    let tracked = start();
    const launch = (target: number | string) =>
      Effect.gen(function* () {
        const next =
          typeof target === "number"
            ? target
            : launches.findIndex((l) => l.item.identifier === target);
        if (closed || !Number.isInteger(next) || !launches[next])
          return yield* new PlayerError({ message: "Closed player or unknown lesson: " + target });
        host.suspend();
        record();
        index = next;
        tracked = start();
        enqueue();
        return current();
      });
    const close = Effect.suspend(() => {
      if (!closed) {
        host.suspend();
        closed = true;
        enqueue();
      }
      return flush.pipe(Effect.ensuring(PubSub.shutdown(bus)));
    });
    return {
      launches,
      identity: { ...identity },
      get current() {
        return current();
      },
      get index() {
        return index;
      },
      get api() {
        return tracked && !closed ? host.api : undefined;
      },
      get state() {
        return closed ? ("closed" as const) : host.state;
      },
      events: Stream.fromPubSub(bus),
      snapshot: Effect.sync(capture),
      lesson: Effect.sync(() => Attempt.details(host.snapshot())),
      launch,
      next: Effect.suspend(() => launch(index + 1)),
      previous: Effect.suspend(() => launch(index - 1)),
      save,
      flush,
      close,
    };
  });
export type Player = Effect.Success<ReturnType<typeof make>>;
