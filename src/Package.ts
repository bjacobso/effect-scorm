import { Effect } from "effect";
import { PackageError } from "./Diagnostic.js";
import type { Manifest } from "./Manifest.js";

export const manifestName = "imsmanifest.xml";

const failure = (path: string, message: string) =>
  new PackageError({ path, message: message + ": " + path });
const unsafe = (path: string) =>
  path.includes("\\") ||
  path.includes("\0") ||
  /^[a-z][a-z0-9+.-]*:/i.test(path) ||
  path.split("/").some((part) => !part || part === ".." || part === ".");

/** Resolve a local URI reference to a decoded ZIP entry name. */
export const resolveHref = (href: string) =>
  Effect.try({
    try: () => {
      const path = decodeURIComponent(href.split(/[?#]/)[0]!).replace(/^(?:\.\/)+/, "");
      if (unsafe(path)) throw failure(href, "Expected local package path");
      return path;
    },
    catch: () => failure(href, "Invalid local package href"),
  });

export const checkEntries = (
  entries: readonly { readonly name: string; readonly isDirectory?: boolean | undefined }[],
) =>
  Effect.gen(function* () {
    const files = new Set<string>();
    const names = new Set<string>();
    for (const entry of entries) {
      const name = entry.isDirectory ? entry.name.replace(/\/$/, "") : entry.name;
      if (unsafe(name)) return yield* failure(name, "Invalid entry name");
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
