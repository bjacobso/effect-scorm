import { Context, Effect, Layer } from "effect";
import { Limits as Zip } from "effect-zip";
import { PackageError } from "./Diagnostic.js";

export interface Limits extends Partial<Zip.ZipLimits> {
  readonly maxManifestBytes?: number;
}
export const ManifestBytes = Context.Reference("effect-scorm/ManifestBytes", {
  defaultValue: () => 16 * 1024 * 1024,
});
export const layer = ({ maxManifestBytes, ...zip }: Limits) =>
  Layer.merge(
    Zip.ZipLimitsService.layer(zip),
    Layer.succeed(ManifestBytes, maxManifestBytes ?? ManifestBytes.defaultValue()),
  );
export const withLimits =
  (options: Limits) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.provide(self, layer(options));
export const checkManifest = (size: number) =>
  Effect.gen(function* () {
    const max = yield* ManifestBytes;
    if (size > max)
      return yield* new PackageError({
        path: "imsmanifest.xml",
        message: `Manifest exceeds ${max} bytes`,
      });
  });
