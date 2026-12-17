import { checkManifest } from "./Limits.js";
import { Effect } from "effect";
import { openZip, type Reader } from "effect-zip";
import { parseManifest, type Manifest } from "./Manifest.js";
import { checkEntries, checkFiles, manifestName, resolveHref } from "./Package.js";

export interface ScormPackage {
  readonly manifest: Manifest;
  readonly xml: Uint8Array;
  readonly archive: Reader.ZipArchive;
  readonly readFile: (href: string) => ReturnType<typeof readFile>;
}
const readFile = (archive: Reader.ZipArchive, href: string) =>
  Effect.flatMap(resolveHref(href), archive.readEntry);

export const openScorm = (bytes: Uint8Array | ArrayBuffer, options?: Reader.OpenZipOptions) =>
  Effect.gen(function* () {
    const archive = yield* openZip(bytes, options);
    const files = yield* checkEntries(archive.entries);
    yield* checkManifest(archive.getEntry(manifestName)!.uncompressedSize);
    const xml = yield* archive.readEntry(manifestName);
    yield* checkManifest(xml.byteLength);
    const manifest = yield* parseManifest(xml);
    yield* checkFiles(manifest, files);
    return {
      manifest,
      xml,
      archive,
      readFile: (href: string) => readFile(archive, href),
    };
  });
