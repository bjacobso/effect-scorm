import { checkManifest } from "./Limits.js";
import { Effect, Stream } from "effect";
import { createZip, createZipStream, type Writer } from "effect-zip";
import { serializeManifest, type Manifest } from "./Manifest.js";
import { checkEntries, checkFiles, manifestName } from "./Package.js";

const prepare = <A extends Writer.ZipStreamEntryInput>(manifest: Manifest, entries: readonly A[]) =>
  Effect.gen(function* () {
    const data = yield* serializeManifest(manifest);
    yield* checkManifest(new TextEncoder().encode(data).length);
    const all = [{ name: manifestName, data }, ...entries];
    const files = yield* checkEntries(all);
    yield* checkFiles(manifest, files);
    return all;
  });

export const createScorm = (
  manifest: Manifest,
  entries: readonly Writer.ZipEntryInput[],
  options?: Writer.CreateZipOptions,
) => Effect.flatMap(prepare(manifest, entries), (all) => createZip(all, options));

export const createScormStream = (
  manifest: Manifest,
  entries: readonly Writer.ZipStreamEntryInput[],
  options?: Writer.CreateZipStreamOptions,
) => Stream.unwrap(Effect.map(prepare(manifest, entries), (all) => createZipStream(all, options)));
