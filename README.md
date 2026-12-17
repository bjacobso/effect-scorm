# effect-scorm

Read and create SCORM 1.2 and SCORM 2004 content packages with Effect v4.
The library models organizations, nested items, SCOs, assets and resource dependencies
directly in TypeScript. Effect's XML channels handle XML and
[effect-zip](https://github.com/bjacobso/effect-zip) handles ZIP archives.
The core uses web APIs and has no Node imports.

## Quickstart

Before the first npm release, run `pnpm install && pnpm build && pnpm pack` in this
checkout. Install the resulting tarball and Effect in your application with
`pnpm add ./effect-scorm-0.0.0.tgz effect@^4.2.0`.

```ts
import { Effect } from "effect";
import { createScorm, openScorm, singleSco } from "effect-scorm";

const course = singleSco({
  identifier: "intro",
  title: "Introduction",
  version: "2004 4th Edition",
  href: "lesson/index.html",
  files: ["lesson/style.css"],
});

const program = Effect.gen(function* () {
  const bytes = yield* createScorm(course, [
    { name: "lesson/index.html", data: '<link rel="stylesheet" href="style.css"><h1>Hello</h1>' },
    { name: "lesson/style.css", data: "h1 { color: teal }" },
  ], { compression: "deflate" });

  const pkg = yield* openScorm(bytes);
  const html = yield* pkg.readFile("lesson/index.html");
  return { bytes, manifest: pkg.manifest, html: new TextDecoder().decode(html) };
});

const result = await Effect.runPromise(program);
```

The HTML above is static. Supply your own LMS runtime calls if the course needs
to report completion or scores.

## Primitives

| API | Behavior |
| --- | --- |
| `singleSco` | Build one organization, item and SCO. The launch file is added automatically. |
| `parseManifest` / `serializeManifest` | Convert XML text or UTF-8 bytes to a typed manifest and write XML text. |
| `validate` | Check identifiers, default organization, item references and dependencies. |
| `resolveHref` | Convert a local URI to a ZIP name. For example, `unit%201.html?a=1#top` becomes `unit 1.html`. |
| `openScorm` | Read a ZIP, validate the root manifest and check referenced paths. Read file bytes on demand through `readFile` or access the underlying `archive`. |
| `createScorm` / `createScormStream` | Add the root manifest and return an Effect of ZIP bytes or a pull-driven Stream. The streaming writer also accepts streamed file contents. |

For multiple SCOs, construct a `Manifest` from `effect-scorm/Manifest`.
Set the organization's identifier as `defaultOrganization`, point leaf items at
resources with `identifierref`, and list shared asset resource identifiers in
`dependencies`. See [the nested course test](test/scorm.test.ts) for an XML example.

The package functions forward ZIP options, including `limits`, to effect-zip.
Failures include `ManifestError`, `PackageError`, `XmlError` and the original
ZIP errors. Use `Diagnostic.ScormError` for the combined error type.

## Scope

- Supports local web content with ADL SCORM metadata, standard namespaces and
  schema versions `1.2`, `2004 2nd Edition`, `2004 3rd Edition` and `2004 4th Edition`.
  Directory-style `xml:base` values are folded into resource and file paths.
- ZIP names must be unique. Supply relative file paths without parent traversal.
  External URLs are unsupported. The writer owns `imsmanifest.xml`.
- The model covers core packaging. Reserializing drops unmodeled XML such as
  sequencing rules, extension metadata and vendor attributes. Read the original
  with `pkg.archive.readEntryText("imsmanifest.xml")` when those details matter.
- No XSD files are bundled. Validation is structural and does not certify LMS
  conformance. The library does not execute course content.

## Development

Use Node 22.12+ and pnpm 10.20. Run `pnpm install --frozen-lockfile` and
`pnpm check` to build, typecheck, lint, check formatting and run Vitest.

## License

MIT
