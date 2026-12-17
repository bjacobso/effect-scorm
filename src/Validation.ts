import { Effect, Schema, Stream } from "effect";
import { Xml } from "effect/encoding";
import { openZip, type Reader } from "effect-zip";
import type { Diagnostic, Location } from "./Diagnostic.js";
import { Name } from "./Identifier.js";
import { parseDocument, type Manifest, type Item } from "./Manifest.js";
import { checkManifest } from "./Limits.js";
import { manifestName, resolveHref } from "./Package.js";
import { isPath } from "./Path.js";

export interface Input {
  readonly manifest: Manifest;
  readonly assets: readonly { readonly name: string; readonly isDirectory?: boolean }[];
}
export interface Report {
  readonly valid: boolean;
  readonly diagnostics: readonly Diagnostic[];
}
export type Rule<E = never, R = never> = (
  course: Input,
) => Effect.Effect<readonly Diagnostic[], E, R>;
const report = (diagnostics: readonly Diagnostic[]): Report => ({
  valid: !diagnostics.some((d) => d.severity === "error"),
  diagnostics,
});
export const combine =
  <E = never, R = never>(...rules: readonly Rule<E, R>[]) =>
  (course: Input) =>
    Effect.map(
      Effect.forEach(rules, (rule) => rule(course)),
      (groups) => report(groups.flat()),
    );
function* items(manifest: Manifest): Generator<Item> {
  const queue = manifest.organizations.flatMap((o) => o.items);
  for (const item of queue) {
    yield item;
    if (item.items) for (const child of item.items) queue.push(child);
  }
}
export const identifiers: Rule = ({ manifest }) =>
  Effect.sync(() => {
    const diagnostics: Diagnostic[] = [];
    const seen = new Set<string>();
    for (const { identifier } of [
      manifest,
      ...manifest.organizations,
      ...manifest.resources,
      ...items(manifest),
    ]) {
      if (!Schema.is(Name)(identifier))
        diagnostics.push({
          _tag: "InvalidIdentifier",
          severity: "error",
          identifier,
          message: "Invalid identifier: " + identifier,
        });
      if (seen.has(identifier))
        diagnostics.push({
          _tag: "DuplicateIdentifier",
          severity: "error",
          identifier,
          message: "Duplicate identifier: " + identifier,
        });
      seen.add(identifier);
    }
    return diagnostics;
  });
export const resourceReferences: Rule = ({ manifest }) =>
  Effect.sync(() => {
    const diagnostics: Diagnostic[] = [];
    if (!manifest.organizations.some((o) => o.identifier === manifest.defaultOrganization))
      diagnostics.push({
        _tag: "UnknownOrganization",
        severity: "error",
        message: "Unknown default organization: " + manifest.defaultOrganization,
      });
    for (const o of manifest.organizations)
      if (!o.items.length || !o.title.trim())
        diagnostics.push({
          _tag: "InvalidActivity",
          severity: "error",
          identifier: o.identifier,
          message: "Organization needs a title and items",
        });
    const refs = new Set(manifest.resources.filter((r) => r.href).map((r) => r.identifier));
    for (const item of items(manifest)) {
      if (!item.title.trim() || (!item.identifierref && !item.items?.length))
        diagnostics.push({
          _tag: "InvalidActivity",
          severity: "error",
          identifier: item.identifier,
          message: "Expected a title and a reference or children",
        });
      if (item.identifierref !== undefined && !refs.has(item.identifierref))
        diagnostics.push({
          _tag: "UnknownResource",
          severity: "error",
          identifier: item.identifier,
          resource: item.identifierref,
          message: "Unknown or unlaunchable resource: " + item.identifierref,
        });
    }
    return diagnostics;
  });
export const dependencies: Rule = ({ manifest }) =>
  Effect.sync(() => {
    const ids = new Set(manifest.resources.map((r) => r.identifier));
    const diagnostics: Diagnostic[] = [];
    for (const r of manifest.resources)
      for (const dep of r.dependencies ?? [])
        if (!ids.has(dep))
          diagnostics.push({
            _tag: "MissingDependency",
            severity: "error",
            resource: r.identifier,
            message: "Missing dependency: " + dep,
          });
    return diagnostics;
  });
export const launchFiles: Rule = ({ manifest, assets }) =>
  Effect.gen(function* () {
    const diagnostics: Diagnostic[] = [];
    const files = new Set([manifestName]);
    const names = new Set(files);
    for (const asset of assets) {
      const name = asset.isDirectory ? asset.name.replace(/\/$/, "") : asset.name;
      if (!isPath(name))
        diagnostics.push({
          _tag: "InvalidPath",
          severity: "error",
          path: name,
          message: "Invalid entry name: " + name,
        });
      if (names.has(name))
        diagnostics.push({
          _tag: "DuplicateEntry",
          severity: "error",
          path: asset.name,
          message: "Duplicate entry: " + asset.name,
        });
      names.add(name);
      if (!asset.isDirectory) files.add(name);
    }
    for (const r of manifest.resources) {
      if (r.scormType === "sco" && !r.href)
        diagnostics.push({
          _tag: "InvalidResource",
          severity: "error",
          resource: r.identifier,
          message: "SCO needs a launch href",
        });
      for (const href of new Set(r.href ? [r.href, ...r.files] : r.files)) {
        const path = yield* Effect.option(resolveHref(href));
        if (path._tag === "None")
          diagnostics.push({
            _tag: "InvalidPath",
            severity: "error",
            resource: r.identifier,
            path: href,
            message: "Invalid path: " + href,
          });
        else if (!files.has(path.value))
          diagnostics.push({
            _tag: "MissingResourceFile",
            severity: "error",
            resource: r.identifier,
            path: path.value,
            message: "Missing resource file: " + path.value,
          });
      }
    }
    return diagnostics;
  });
export const scorm2004: Rule = ({ manifest }) =>
  Effect.sync(() => {
    const diagnostics: Diagnostic[] = [];
    if (manifest.version !== "1.2")
      for (const item of items(manifest))
        if (item.items?.length && item.identifierref)
          diagnostics.push({
            _tag: "InvalidActivity",
            severity: "error",
            identifier: item.identifier,
            message: "A SCORM 2004 cluster cannot reference a resource",
          });
    return diagnostics;
  });
export const all = combine(identifiers, resourceReferences, dependencies, launchFiles, scorm2004);
export const inspect = (bytes: Uint8Array | ArrayBuffer, options?: Reader.OpenZipOptions) =>
  Effect.gen(function* () {
    const archive = yield* openZip(bytes, options);
    const entry = archive.getEntry(manifestName);
    if (!entry || entry.isDirectory)
      return report([
        {
          _tag: "InvalidManifest",
          severity: "error",
          message: "Missing root manifest",
          path: manifestName,
        },
      ]);
    yield* checkManifest(entry.uncompressedSize);
    const xml = yield* archive.readEntry(manifestName);
    yield* checkManifest(xml.byteLength);
    const parsed = yield* Effect.result(parseDocument(xml));
    if (parsed._tag === "Failure") {
      const e = parsed.failure;
      return report([
        {
          _tag: "InvalidManifest",
          severity: "error",
          message: e.message,
          ...(e._tag === "XmlError" &&
            e.line &&
            e.column && { location: { line: e.line, column: e.column } }),
        },
      ]);
    }
    const result = yield* all({
      manifest: parsed.success.manifest,
      assets: archive.entries.filter((e) => e !== entry),
    });
    if (result.valid) return result;
    const positions = new Map<string, Location>();
    yield* Stream.make(xml).pipe(
      Stream.pipeThroughChannel(Xml.decode({ positions: true, maxDepth: 160 })),
      Stream.runForEach((event) =>
        Effect.sync(() => {
          if (
            event._tag === "StartElement" &&
            event.attributes.identifier &&
            event.line &&
            event.column
          )
            positions.set(event.attributes.identifier, { line: event.line, column: event.column });
        }),
      ),
    );
    return report(
      result.diagnostics.map((d) => {
        const location = positions.get(d.identifier ?? d.resource ?? "");
        return location ? { ...d, location } : d;
      }),
    );
  });
