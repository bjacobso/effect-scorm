import { isPath, resolveHref } from "./Path.js";
export { resolveHref };
import { Effect } from "effect";
import { PackageError } from "./Diagnostic.js";
import type { Manifest } from "./Manifest.js";

export const manifestName = "imsmanifest.xml";

const failure = (path: string, message: string) =>
  new PackageError({ path, message: message + ": " + path });
export const checkEntries = (
  entries: readonly { readonly name: string; readonly isDirectory?: boolean | undefined }[],
) =>
  Effect.gen(function* () {
    const files = new Set<string>();
    const names = new Set<string>();
    for (const entry of entries) {
      const name = entry.isDirectory ? entry.name.replace(/\/$/, "") : entry.name;
      if (!isPath(name)) return yield* failure(name, "Invalid entry name");
      if (names.has(name)) return yield* failure(name, "Duplicate entry");
      names.add(name);
      if (!entry.isDirectory) files.add(name);
    }
    if (!files.has(manifestName)) return yield* failure(manifestName, "Missing root manifest");
    return files;
  });

export const checkFiles = (manifest: Manifest, files: ReadonlySet<string>) =>
  Effect.gen(function* () {
    for (const resource of manifest.resources) {
      for (const href of resource.href ? [resource.href, ...resource.files] : resource.files) {
        const path = yield* resolveHref(href);
        if (!files.has(path)) return yield* failure(path, "Missing resource file");
      }
    }
  });
