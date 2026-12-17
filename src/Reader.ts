import { Effect } from "effect";
import { openZip, type Reader } from "effect-zip";
import { parseManifest, type Manifest } from "./Manifest.js";
import { checkEntries, checkFiles, manifestName, resolveHref } from "./Package.js";

export interface ScormPackage {
  readonly manifest: Manifest;
  readonly archive: Reader.ZipArchive;
  readonly readFile: (href: string) => ReturnType<typeof readFile>;
}
const readFile = (archive: Reader.ZipArchive, href: string) =>
  Effect.flatMap(resolveHref(href), archive.readEntry);

export const openScorm = (bytes: Uint8Array | ArrayBuffer, options?: Reader.OpenZipOptions) =>
  Effect.gen(function* () {
    const archive = yield* openZip(bytes, options);
    const files = yield* checkEntries(archive.entries);
    const manifest = yield* parseManifest(yield* archive.readEntry(manifestName));
    yield* checkFiles(manifest, files);
    return {
      manifest,
      archive,
      readFile: (href: string) => readFile(archive, href),
    } satisfies ScormPackage;
  });
