import { Effect, FileSystem, Stream } from "effect";
import { AssetResolver } from "./AssetResolver.js";
import { PackageError } from "./Diagnostic.js";
export interface Asset<E = never, R = never> {
  readonly name: string;
  readonly data: Stream.Stream<Uint8Array, E, R>;
  readonly isDirectory?: boolean;
  readonly lastModified?: Date;
  readonly comment?: string;
  readonly unixMode?: number | undefined;
}
export const stream = <E, R>(name: string, data: Stream.Stream<Uint8Array, E, R>): Asset<E, R> => ({
  name,
  data,
});
export const bytes = (name: string, data: Uint8Array) => stream(name, Stream.make(data));
export const text = (name: string, data: string) => bytes(name, new TextEncoder().encode(data));
/** Open a fresh browser stream each time the asset is consumed. */
export const fromBlob = (name: string, source: Blob) =>
  stream(
    name,
    Stream.fromReadableStream({
      evaluate: () => source.stream(),
      onError: () => new PackageError({ path: name, message: "Could not read Blob" }),
    }),
  );
export const fromEffect = <E, R>(name: string, source: Effect.Effect<string | Uint8Array, E, R>) =>
  stream(
    name,
    Stream.fromEffect(
      Effect.map(source, (value) =>
        typeof value === "string" ? new TextEncoder().encode(value) : value,
      ),
    ),
  );
export const fromFile = (name: string, source = name) =>
  stream(name, Stream.unwrap(Effect.map(FileSystem.FileSystem, (fs) => fs.stream(source))));
export const resolve = (name: string, source = name) =>
  stream(name, Stream.unwrap(Effect.map(AssetResolver, (resolver) => resolver.resolve(source))));
