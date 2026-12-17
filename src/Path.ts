import { PackageError } from "./Diagnostic.js";
import { Effect, Schema } from "effect";
export const isPath = (path: string) =>
  !path.includes("\\") &&
  !path.includes("\0") &&
  !/^[a-z][a-z0-9+.-]*:/i.test(path) &&
  path.split("/").every((part) => part !== "" && part !== ".." && part !== ".");
export const PackagePath = Schema.String.check(Schema.makeFilter(isPath)).pipe(
  Schema.brand("ScormPackagePath"),
);
export type PackagePath = typeof PackagePath.Type;
export const toHref = (name: string) => name.split("/").map(encodeURIComponent).join("/");
/** Resolve a local URI reference to a decoded ZIP entry name. */
export const resolveHref = (href: string) =>
  Effect.try({
    try: () => {
      const path = decodeURIComponent(href.split(/[?#]/)[0]!).replace(/^(?:\.\/)+/, "");
      return PackagePath.make(path);
    },
    catch: () => new PackageError({ path: href, message: "Invalid local package href: " + href }),
  });
