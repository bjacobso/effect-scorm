import type { ScormError } from "./Diagnostic.js";
import { Effect, Schema, Stream } from "effect";
import {
  createZipStream,
  Diagnostic as Zip,
  StreamAdapter,
  type Reader,
  type Writer,
} from "effect-zip";
import { Course, validate } from "./Course.js";
import { getter } from "./Codec.js";
import { render } from "./Document.js";
import { checkManifest } from "./Limits.js";
import { manifestName } from "./Package.js";
import { openScorm } from "./Reader.js";
export { inspect } from "./Validation.js";

export const open = (bytes: Uint8Array | ArrayBuffer, options?: Reader.OpenZipOptions) =>
  Effect.gen(function* () {
    const { archive, manifest, xml } = yield* openScorm(bytes, options);
    const assets = archive.entries
      .filter((e) => e.name !== manifestName)
      .map((e) => ({
        name: e.name,
        data: e.isDirectory ? Stream.empty : Stream.fromEffect(archive.readEntry(e.name)),
        isDirectory: e.isDirectory,
        lastModified: e.lastModified,
        comment: e.comment,
        unixMode: e.unixMode,
      }));
    return new Course(manifest, assets, { manifest, xml, comment: archive.comment });
  });

export const encodeStream = <E, R>(course: Course<E, R>, options?: Writer.CreateZipStreamOptions) =>
  Stream.unwrap(
    Effect.gen(function* () {
      yield* validate(course);
      const xml = yield* render(course.manifest, course.original);
      yield* checkManifest(xml.byteLength);
      const context = yield* Effect.context<R>();
      // effect-zip accepts only ZIP errors. A per-run class keeps the original failure
      // recoverable across its optional web compression stream.
      class AssetFailure extends Zip.ZipCompressionError {
        constructor(readonly error: E) {
          super({ message: "Asset source failed", cause: error });
        }
      }
      const entries = course.assets.map(({ data, ...entry }) => ({
        ...entry,
        data: data.pipe(
          Stream.provideContext(context),
          Stream.mapError((e) => new AssetFailure(e)),
        ),
      }));
      return createZipStream([{ name: manifestName, data: xml }, ...entries], {
        compression: "store",
        comment: course.original?.comment,
        ...options,
      }).pipe(
        Stream.mapError((error): E | ScormError =>
          error instanceof AssetFailure ? error.error : error,
        ),
      );
    }),
  );

export const encode = <E, R>(course: Course<E, R>, options?: Writer.CreateZipStreamOptions) =>
  StreamAdapter.collectBytes(encodeStream(course, options), options?.limits?.maxBytes);
export type OpenCourse = Effect.Success<ReturnType<typeof open>>;
export const FromBytes = Schema.Uint8Array.pipe(
  Schema.decodeTo(
    Schema.declare<OpenCourse>((input): input is OpenCourse => input instanceof Course),
    {
      decode: getter((bytes: Uint8Array) => open(bytes)),
      encode: getter((course: OpenCourse) => encode(course)),
    },
  ),
);
