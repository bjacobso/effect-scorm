import { Effect, Stream } from "effect";
import { createZip, StreamAdapter } from "effect-zip";
import { it, expect } from "vitest";
import {
  createScorm,
  createScormStream,
  openScorm,
  parseManifest,
  serializeManifest,
  singleSco,
  validate,
  resolveHref,
  type Manifest,
} from "../src/index.js";

const run = Effect.runPromise;
const course = singleSco({
  identifier: "demo",
  title: "Café <A> & B",
  version: "1.2",
  href: "start%20here.html?a=1&b=2#go",
  files: ["data.bin"],
});
const entries = [
  { name: "start here.html", data: "hello" },
  { name: "data.bin", data: new Uint8Array([0, 255, 1]) },
];
const failure = <A, E>(effect: Effect.Effect<A, E>) => run(Effect.flip(effect));

it.each(["1.2", "2004 2nd Edition", "2004 3rd Edition", "2004 4th Edition"] as const)(
  "writes and opens %s",
  async (version) => {
    const manifest = { ...course, version };
    const pkg = await run(
      openScorm(await run(createScorm(manifest, entries, { compression: "deflate" }))),
    );
    const xml = await run(pkg.archive.readEntryText("imsmanifest.xml"));
    expect(xml).toContain(version === "1.2" ? 'adlcp:scormtype="sco"' : 'adlcp:scormType="sco"');
    expect(xml).toContain("&amp;");
    expect(pkg.manifest).toEqual(manifest);
    expect(new TextDecoder().decode(await run(pkg.readFile(manifest.resources[0]!.href!)))).toBe(
      "hello",
    );
    expect(await run(pkg.readFile("data.bin"))).toEqual(entries[1]!.data);
  },
);

it("streams a course with streamed content", async () => {
  const bytes = await run(
    StreamAdapter.collectBytes(
      createScormStream(course, [
        entries[0]!,
        { name: "data.bin", data: Stream.make(new Uint8Array([3]), new Uint8Array([4])) },
      ]),
    ),
  );
  const pkg = await run(openScorm(bytes));
  expect(await run(pkg.readFile("data.bin"))).toEqual(new Uint8Array([3, 4]));
});

it("reads independent XML with alternate prefixes, nested items, directory bases and dependencies", async () => {
  const xml = `<manifest xmlns="http://www.imsglobal.org/xsd/imscp_v1p1" identifier="course">
 <metadata><schema>ADL SCORM</schema><schemaversion>2004 3rd Edition</schemaversion></metadata>
 <organizations default="org"><organization identifier="org"><title>Course</title>
 <item identifier="unit"><title>Unit</title><item identifier="page" identifierref="r" parameters="?id=1"><title>Page</title></item></item>
 </organization></organizations>
 <resources xml:base="src/" xmlns:a="http://www.adlnet.org/xsd/adlcp_v1p3">
 <resource type="webcontent" identifier="r" a:scormType="sco" xml:base="pages/" href="index.html"><file href="index.html"/><dependency identifierref="shared"/></resource>
 <resource type="webcontent" identifier="shared" a:scormType="asset"><file href="main.css"/></resource>
 </resources></manifest>`;
  const m = await run(parseManifest(xml));
  expect(m.resources[0]).toMatchObject({ href: "src/pages/index.html", dependencies: ["shared"] });
  expect(m.organizations[0]?.items[0]?.items?.[0]?.parameters).toBe("?id=1");
  expect(await run(parseManifest(await run(serializeManifest(m))))).toEqual(m);
  expect(await failure(parseManifest(xml.replace("adlcp_v1p3", "wrong")))).toMatchObject({
    _tag: "ManifestError",
  });
});

it("fails with typed XML and model errors", async () => {
  expect(await failure(parseManifest("<manifest>"))).toMatchObject({ _tag: "XmlError" });
  const invalid: Manifest.Manifest[] = [
    { ...course, defaultOrganization: "missing" },
    { ...course, resources: [] },
    { ...course, resources: [...course.resources, ...course.resources] },
    { ...course, resources: [{ ...course.resources[0]!, dependencies: ["missing"] }] },
  ];
  for (const m of invalid)
    expect(await failure(validate(m))).toMatchObject({ _tag: "ManifestError" });
});

it.each(["../a", "%2e%2e/a", "/a", "a\\b", "https://example.org", "C:/a", "%ZZ", "%00"])(
  "rejects %s",
  async (href) => {
    expect(await failure(resolveHref(href))).toMatchObject({ _tag: "PackageError" });
  },
);

it("requires the root manifest and all referenced files on both paths", async () => {
  const data = await run(serializeManifest(course));
  const manifest = { name: "imsmanifest.xml", data };
  expect(
    await failure(openScorm(await run(createZip([{ name: "nested/imsmanifest.xml", data }])))),
  ).toMatchObject({ _tag: "PackageError", path: manifest.name });
  expect(await failure(openScorm(await run(createZip([manifest, entries[0]!]))))).toMatchObject({
    _tag: "PackageError",
    path: "data.bin",
  });
  expect(await failure(createScorm(course, []))).toMatchObject({
    _tag: "PackageError",
    path: "start here.html",
  });
  expect(await failure(createScorm(course, [...entries, manifest]))).toMatchObject({
    _tag: "PackageError",
    path: manifest.name,
  });
  expect(await failure(createScorm(course, [...entries, ...entries]))).toMatchObject({
    _tag: "PackageError",
  });
});

it("forwards ZIP limits", async () => {
  const bytes = await run(createScorm(course, entries));
  expect(await failure(openScorm(bytes, { limits: { maxEntries: 1 } }))).toMatchObject({
    _tag: "ZipLimitError",
  });
});
