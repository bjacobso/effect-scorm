import { Context, FileSystem, Layer, Effect, Stream } from "effect";
import type { PlatformError } from "effect";
import { PackageError } from "./Diagnostic.js";
import { isPath } from "./Path.js";

export class AssetResolver extends Context.Service<
  AssetResolver,
  {
    readonly resolve: (
      path: string,
    ) => Stream.Stream<Uint8Array, PlatformError.PlatformError | PackageError>;
  }
>()("effect-scorm/AssetResolver") {}
export const layerFileSystem = (directory: string) =>
  Layer.effect(
    AssetResolver,
    Effect.map(FileSystem.FileSystem, (fs) =>
      AssetResolver.of({
        resolve: (path) =>
          isPath(path)
            ? fs.stream(directory + "/" + path)
            : Stream.fail(new PackageError({ message: "Invalid source path", path })),
      }),
    ),
  );
