# effect-scorm

Read, author, inspect and preview SCORM 1.2 and SCORM 2004 content packages
with Effect v4. The library builds on Effect XML channels and
[effect-zip](https://github.com/bjacobso/effect-zip). All library entry points
work without Node imports.

## Try a ZIP in your browser

Run `pnpm install --frozen-lockfile` and `pnpm preview` in this checkout.
Open [the local preview](http://127.0.0.1:4178), choose a ZIP and pick a lesson.
The [example](examples/preview) keeps one course in service worker memory.
Reopen the ZIP if the browser stops the worker. Course scripts are disabled,
so lessons that depend on JavaScript may appear blank.

## Install

```sh
pnpm add effect-scorm effect@^4.2.0
```

## Author a course

```ts
import { Effect } from "effect"
import { Asset, Course, Sco, Scorm } from "effect-scorm"

const course = Course.make({
  identifier: "fundamentals",
  title: "Effect Fundamentals",
  version: "2004.4",
  items: [
    Sco.make({
      identifier: "intro",
      title: "Introduction",
      launch: "lesson/index.html",
      assets: [
        Asset.text("lesson/index.html", '<link rel="stylesheet" href="style.css"><h1>Hello</h1>'),
        Asset.text("lesson/style.css", "h1 { color: teal }")
      ]
    })
  ]
})

const bytes = await Effect.runPromise(Scorm.encode(course))
```

Each SCO becomes an item and a resource in the default organization.
Asset names are decoded ZIP paths. Launch references are relative URIs
and may include a query and fragment. Use `Path.toHref` to encode a filename.
The writer owns `imsmanifest.xml`. Names must be unique across the archive.

| Source | Behavior |
| --- | --- |
| `Asset.text(name, string)`, `Asset.bytes(name, bytes)` | In-memory content |
| `Asset.fromBlob(name, file)` | Open a fresh stream from a browser File or Blob |
| `Asset.fromEffect(name, effect)` | Compute text or bytes on demand |
| `Asset.stream(name, stream)` | Pull byte chunks as the writer consumes them |
| `Asset.fromFile(name, source)` | Read through Effect FileSystem |
| `Asset.resolve(name)` | Resolve with an AssetResolver service, such as `AssetResolver.layerFileSystem("./content")` |

`Scorm.encodeStream(course)` carries asset errors and service requirements
through to the consumer. Pipe it to `Stream.run(fs.sink("course.zip"))` to
write incrementally. The default uses stored entries. Pass
`{ compression: "deflate" }` to compress. Configure ZIP budgets explicitly
for large courses. `Scorm.encode` collects the result in memory.

## Read and edit

```ts
import { Effect } from "effect"
import { Asset, Course, Manifest, Scorm } from "effect-scorm"

export const edit = (bytes: Uint8Array) => Effect.gen(function* () {
  const course = yield* Scorm.open(bytes)
  const organization = yield* Manifest.defaultOrganization(course.manifest)
  yield* Effect.log(organization.title)

  const updated = course.pipe(
    Course.setTitle("Updated Course"),
    Course.addAsset(Asset.text("theme.css", "body { margin: 0 }"))
  )
  return yield* Scorm.encode(updated)
})
```

Read bytes with `course.readFile(href)` and UTF-8 text with
`course.readText(href)`. Opening a package takes the complete ZIP in memory.
The reader decompresses individual files on demand.

- `Course.setTitle` edits the default organization's title.
- `Course.addAsset` appends a file to the first SCO resource, or the first
  resource if there are no SCOs. Respect any inherited directory `xml:base`.
- `Course.replaceAsset` replaces matching entries by name. An absent name
  leaves the asset list unchanged.
- Unchanged manifests retain their original bytes. Title and file edits replay
  the source XML, retaining vendor elements, comments and sequencing extensions.
  Formatting and ZIP compression may change. Unreferenced files are retained.

## Browser integration

```ts
import { Effect } from "effect"
import { Browser, Sequencing } from "effect-scorm"

export const load = (file: File, base: URL) => Effect.gen(function* () {
  const course = yield* Browser.openFile(file)
  const lessons = yield* Sequencing.linear(course.manifest)
  const { launchUrl, urlFor, handle } = yield* Browser.mount(course, base)
  return { lessons, launchUrl, urlFor, handle }
})
```

Use an HTTP(S) directory URL ending in a slash. Register the returned
`handle(request)` for that directory in a service worker or server before
loading `launchUrl` in a frame. The handler serves relative resources, MIME
types, HEAD and single byte ranges. Range requests decompress the whole entry.
Use `urlFor(lesson.href)` to navigate. For a single image or download,
`Browser.blob` returns a Blob and `Browser.objectUrl` creates a scoped URL
in a window, revoked on scope exit.

The browser renders the course's HTML. The [SCORM player](https://scorm.com/scorm-explained/technical-scorm/run-time/)
selects a launch page, manages navigation between SCOs and provides
`API` (1.2) or `API_1484_11` (2004) in a parent or opener window.
`Sequencing.linear` lists launches in document order and combines item parameters
with resource URLs. It does not evaluate 2004 sequencing or rollup rules.

**Treat course scripts as application code.** The mount defaults to a static
preview policy. Only opt into `{ allowScripts: true }` on a dedicated,
isolated course origin with no privileged cookies or application access.
Keep the player API shim on that origin so the SCO can reach it. See
[MDN's iframe sandbox guidance](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe#sandbox).
Never inject untrusted HTML or open an untrusted HTML Blob in the app origin.

## Runtime client

Inside a SCO, supply the LMS API object to the runtime layer.
`Runtime.session` initializes a session and terminates it on success,
failure or interruption. Commit explicitly. The adapter calls an existing
LMS and does not implement a persistence backend.

```ts
import { Effect } from "effect"
import { Cmi, Runtime } from "effect-scorm"

export const complete = (api: Runtime.Api2004) =>
  Runtime.session(Effect.gen(function* () {
    yield* Runtime.write("cmi.completion_status", Cmi.CompletionStatus, "completed")
    yield* Runtime.commit
  })).pipe(Effect.provide(Runtime.layer(api)))
```

Use `Runtime.read` and `Runtime.write` with the common field codecs in
`Cmi.legacy` and `Cmi.modern`, or use `getValue` and `setValue` for string
fields. The [runtime reference](https://scorm.com/scorm-explained/technical-scorm/run-time/run-time-reference/)
lists version-specific field names.

## Inspection and limits

```ts
import { Effect } from "effect"
import { Limits, Scorm, Validation } from "effect-scorm"

export const inspect = (bytes: Uint8Array) =>
  Scorm.inspect(bytes).pipe(
    Limits.withLimits({ maxEntries: 1000, maxManifestBytes: 4 * 1024 * 1024 })
  )

export const check = Validation.combine(
  Validation.identifiers, Validation.resourceReferences,
  Validation.dependencies, Validation.launchFiles, Validation.scorm2004
)
```

`Scorm.inspect` returns a report with `valid` and accumulated `diagnostics`,
including XML positions when available. Structural parsing failures produce
a manifest diagnostic. ZIP failures and resource limits stay in the Effect
error channel. Apply `check(course)` to run selected rules without reading assets.
`Course.validate` and `Scorm.open` fail on the first invalid reference or file.

Use `Limits.layer` with `Stream.provide` for streaming operations. The default
manifest budget is 16 MiB, in addition to Effect XML and effect-zip limits.

## Schemas and lower-level APIs

- `Schema.decodeUnknownEffect(Manifest.Manifest)` checks the domain shape.
  `Identifier.Identifier` and `Path.PackagePath` provide branded primitives.
- `Manifest.FromXml` and `Scorm.FromBytes` work with `Schema.decodeEffect`
  and `Schema.encodeEffect`. Schema operations report schema issues. The
  direct APIs retain domain, XML and ZIP errors.
- `singleSco`, `parseManifest`, `serializeManifest`, `validate`, `resolveHref`,
  `openScorm`, `createScorm` and `createScormStream` remain available.
  Use these for nested items, multiple organizations, shared resources,
  dependencies and access to the underlying archive. Serializing a plain
  manifest only emits modeled fields.
- Supported versions are `1.2`, `2004 2nd Edition`, `2004 3rd Edition` and
  `2004 4th Edition`. Course.make also accepts `2004.2`, `2004.3` and `2004.4`.
  The parser expects ADL SCORM metadata, standard namespaces and local web
  content. External launch URLs and parent traversal are unsupported.
  Structural checks do not certify LMS conformance. XSD files are not bundled.

## Development

Node 22.12+ and pnpm 10.20. Run `pnpm check` for build, types, formatting,
lint and Vitest. See [consumer tests](test/consumer.test.ts) and
[browser tests](test/browser.test.ts).

## Releases

Run `pnpm changeset` with each user-facing change and commit the generated
Markdown file. Choose a patch for fixes or a minor for new features.
On pushes to main, [Release](.github/workflows/release.yml) runs the checks
and opens or updates a **Version Packages** pull request. Review the version
and changelog, then merge to publish to npm and create a GitHub release.
The workflow uses npm trusted publishing from `bjacobso/effect-scorm`
through `release.yml`.

## License

MIT
