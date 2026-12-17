import { Context, Effect, Schema, Stream } from "effect";
import { createZip, openZip, StreamAdapter } from "effect-zip";
import { expect, it, expectTypeOf } from "vitest";
import {
  Scorm,
  Course,
  Asset,
  Sco,
  Manifest,
  Limits,
  Validation,
  Sequencing,
  Identifier,
  Path,
  type Diagnostic,
} from "../src/index.js";

const run = Effect.runPromise;
const intro = Sco.make({
  identifier: "intro",
  title: "Intro",
  launch: "index.html?a=1#top",
  parameters: "?b=2",
  assets: [Asset.text("index.html", "Welcome")],
});
const course = Course.make({
  identifier: "test",
  title: "Example",
  version: "2004.4",
  items: [
    intro,
    Sco.make({
      identifier: "two",
      title: "Two",
      launch: "two.html",
      assets: [Asset.text("two.html", "Lesson two")],
    }),
  ],
});

it("builds multi-SCO courses and resolves launches in document order", async () => {
  const opened = await run(Scorm.open(await run(Scorm.encode(course))));
  expect((await run(Manifest.defaultOrganization(opened.manifest))).title).toBe("Example");
  expect((await run(Sequencing.linear(opened.manifest))).map((l) => l.href)).toEqual([
    "index.html?a=1&b=2#top",
    "two.html",
  ]);
  expect(await run(opened.readText("two.html"))).toBe("Lesson two");
  expect((await run(Scorm.inspect(await run(Scorm.encode(course))))).valid).toBe(true);
});

it("decodes domain, XML and package schemas both ways", async () => {
  const m = await run(Schema.decodeUnknownEffect(Manifest.Manifest)(course.manifest));
  const xml = await run(Schema.encodeEffect(Manifest.FromXml)(m));
  expect(await run(Schema.decodeEffect(Manifest.FromXml)(xml))).toEqual(m);
  const decoded = await run(Schema.decodeEffect(Scorm.FromBytes)(await run(Scorm.encode(course))));
  const bytes = await run(Schema.encodeEffect(Scorm.FromBytes)(decoded));
  expect((await run(Scorm.open(bytes))).manifest).toEqual(m);
  expect(Schema.is(Identifier.Identifier)("bad name")).toBe(false);
  expect(Schema.is(Path.PackagePath)("../root")).toBe(false);
  expect((await run(Effect.flip(Schema.decodeEffect(Manifest.FromXml)("<bad/>"))))._tag).toBe(
    "SchemaError",
  );
});

class Source extends Context.Service<Source, string>()("test/source") {}
it.each(["store", "deflate"] as const)(
  "propagates lazy source failures and services through %s",
  async (compression) => {
    let count = 0;
    const source = Effect.gen(function* () {
      count++;
      const value = yield* Source;
      if (!value) return yield* Effect.fail("unavailable" as const);
      return value;
    });
    const built = course.pipe(Course.addAsset(Asset.fromEffect("extra.txt", source)));
    const stream = Scorm.encodeStream(built, { compression });
    expectTypeOf(stream).toEqualTypeOf<
      Stream.Stream<Uint8Array, Diagnostic.ScormError | "unavailable", Source>
    >();
    const collect = StreamAdapter.collectBytes(stream);
    expect(count).toBe(0);
    expect(await run(Effect.flip(Effect.provideService(collect, Source, "")))).toBe("unavailable");
    const pkg = await run(Scorm.open(await run(Effect.provideService(collect, Source, "ok"))));
    expect(await run(pkg.readText("extra.txt"))).toBe("ok");
    expect(count).toBe(2);
  },
);

it("does not pull later assets when a consumer stops early", async () => {
  let reads = 0;
  const stream = course.pipe(
    Course.addAsset(
      Asset.stream(
        "lazy",
        Stream.fromEffect(
          Effect.sync(() => {
            reads++;
            return new Uint8Array();
          }),
        ),
      ),
    ),
    Scorm.encodeStream,
  );
  await run(stream.pipe(Stream.take(1), Stream.runDrain));
  expect(reads).toBe(0);
});

it("preserves extension XML, comments, binary data and unreferenced files on edits", async () => {
  const xml = (await run(Manifest.serializeManifest(course.manifest))).replace(
    "<metadata>",
    '<metadata><!--vendor--><ext:foo xmlns:ext="urn:foo" custom="1"/>',
  );
  const input = await run(
    createZip(
      [
        { name: "imsmanifest.xml", data: xml },
        { name: "index.html", data: "Old" },
        { name: "two.html", data: "Two" },
        { name: "unknown.bin", data: new Uint8Array([1, 255]) },
      ],
      { comment: "original" },
    ),
  );
  const opened = await run(Scorm.open(input));
  const roundtrip = await run(openZip(await run(Scorm.encode(opened))));
  expect(await run(roundtrip.readEntryText("imsmanifest.xml"))).toBe(xml);
  const edited = opened.pipe(
    Course.setTitle("New & better"),
    Course.addAsset(Asset.text("my file.css", "body{}")),
    Course.replaceAsset(Asset.text("index.html", "New")),
  );
  const bytes = await run(Scorm.encode(edited));
  const result = await run(Scorm.open(bytes));
  expect(result.manifest.organizations[0]?.title).toBe("New & better");
  expect(opened.manifest.organizations[0]?.title).toBe("Example");
  expect(result.manifest.resources[0]?.files).toContain("my%20file.css");
  expect(await run(result.readText("index.html"))).toBe("New");
  expect(await run(result.readFile("unknown.bin"))).toEqual(new Uint8Array([1, 255]));
  expect(await run(result.readText("imsmanifest.xml"))).toContain("<!--vendor-->");
  expect(await run(result.readText("imsmanifest.xml"))).toContain('custom="1"');
  expect(result.original?.comment).toBe("original");
});

it("inspects broken packages and collects independent diagnostics with positions", async () => {
  const xml = (await run(Manifest.serializeManifest(course.manifest)))
    .replace('identifierref="intro-resource"', 'identifierref="missing"')
    .replace("<resources>", "\n<resources>");
  const bytes = await run(createZip([{ name: "imsmanifest.xml", data: xml }]));
  const result = await run(Scorm.inspect(bytes));
  expect(result.valid).toBe(false);
  expect(result.diagnostics).toContainEqual(expect.objectContaining({ _tag: "UnknownResource" }));
  expect(result.diagnostics).toContainEqual(
    expect.objectContaining({
      _tag: "MissingResourceFile",
      path: "two.html",
      location: expect.objectContaining({ line: 2 }),
    }),
  );
  expect(
    (await run(Validation.combine(Validation.identifiers, Validation.dependencies)(course))).valid,
  ).toBe(true);
  expect((await run(Effect.flip(Scorm.open(bytes))))._tag).toBe("ManifestError");
});

it("enforces manifest limits on inspection, read and write", async () => {
  const bytes = await run(Scorm.encode(course));
  const limit = Limits.withLimits({ maxManifestBytes: 5 });
  expect((await run(Effect.flip(limit(Scorm.inspect(bytes)))))._tag).toBe("PackageError");
  expect((await run(Effect.flip(limit(Scorm.open(bytes)))))._tag).toBe("PackageError");
  expect((await run(Effect.flip(limit(Scorm.encode(course)))))._tag).toBe("PackageError");
});
