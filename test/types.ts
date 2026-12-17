import { Effect, Context, Stream } from "effect";
import { Asset, Course, Sco, Scorm, type Diagnostic } from "../src/index.js";
import { expectTypeOf } from "vitest";
class Db extends Context.Service<Db, string>()("demo/db") {}
class CDN extends Context.Service<CDN, Uint8Array>()("demo/cdn") {}
const course = Course.make({
  identifier: "demo",
  title: "Demo",
  version: "2004.4",
  items: [
    Sco.make({
      identifier: "lesson",
      title: "Lesson",
      launch: "index.html",
      assets: [
        Asset.fromEffect(
          "index.html",
          Effect.flatMap(Db, (s) => (s ? Effect.succeed(s) : Effect.fail("db" as const))),
        ),
        Asset.stream(
          "media.mp4",
          Stream.fromEffect(
            Effect.flatMap(CDN, (b) =>
              b.length ? Effect.succeed(b) : Effect.fail("cdn" as const),
            ),
          ),
        ),
      ],
    }),
  ],
});
expectTypeOf(Scorm.encodeStream(course)).toEqualTypeOf<
  Stream.Stream<Uint8Array, Diagnostic.ScormError | "db" | "cdn", Db | CDN>
>();
