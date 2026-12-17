import { Effect } from "effect";
import { expect, it } from "vitest";
import { Asset, Browser, Cmi, Course, Runtime, Sco, Scorm } from "../src/index.js";

const run = Effect.runPromise;
const course = Course.make({
  identifier: "demo",
  title: "Demo",
  version: "1.2",
  items: [
    Sco.make({
      identifier: "page",
      title: "Page",
      launch: "dir/start%20here.html?x#top",
      assets: [
        Asset.text("dir/start here.html", "<p>Hello</p>"),
        Asset.text("dir/theme.css", "body{}"),
        Asset.bytes("media.mp4", new Uint8Array([1, 2, 3, 4])),
      ],
    }),
  ],
});
const load = async () =>
  run(Browser.openFile(new File([new Uint8Array(await run(Scorm.encode(course)))], "demo.zip")));
const base = new URL("https://courses.example.org/course/");

it("opens a File and serves a directory of relative assets with scripts disabled", async () => {
  const opened = await load();
  const { launchUrl, handle } = await run(Browser.mount(opened, base));
  expect(launchUrl.href).toBe(base + "dir/start%20here.html?x#top");
  const page = await run(handle(new Request(launchUrl)));
  expect(page.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  expect(await page.text()).toBe("<p>Hello</p>");
  const css = await run(handle(new Request(new URL("theme.css", launchUrl))));
  expect(css.headers.get("Content-Type")).toBe("text/css");
  expect(await css.text()).toBe("body{}");
  for (const path of [
    "absent",
    "../outside",
    "%2e%2e%2foutside",
    "https://other.example.org/course/media.mp4",
  ])
    expect((await run(handle(new Request(new URL(path, base))))).status).toBe(404);
  expect((await run(handle(new Request(launchUrl, { method: "POST" })))).status).toBe(405);
  expect(
    (await run(handle(new Request(launchUrl, { headers: { "service-worker": "script" } })))).status,
  ).toBe(403);
});

it("supports HEAD, byte ranges and scoped blob URLs", async () => {
  const opened = await load();
  const { handle } = await run(Browser.mount(opened, base));
  const url = new URL("media.mp4", base);
  const head = await run(handle(new Request(url, { method: "HEAD" })));
  expect(head.headers.get("content-length")).toBe("4");
  expect(head.body).toBeNull();
  const range = (value: string) => run(handle(new Request(url, { headers: { Range: value } })));
  const response = await range("bytes=1-2");
  expect(response.status).toBe(206);
  expect(response.headers.get("Content-Range")).toBe("bytes 1-2/4");
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([2, 3]);
  expect((await range("bytes=10-")).status).toBe(416);
  expect((await range("bytes=-1")).headers.get("Content-Range")).toBe("bytes 3-3/4");
  const objectUrl = await run(Effect.scoped(Browser.objectUrl(opened, "media.mp4")));
  await expect(fetch(objectUrl)).rejects.toThrow();
});

it("opens and terminates a 2004 session and decodes CMI values", async () => {
  const events: string[] = [];
  const layer = Runtime.layer({
    Initialize: () => {
      events.push("start");
      return "true";
    },
    Terminate: () => {
      events.push("stop");
      return "true";
    },
    GetValue: () => "0.5",
    SetValue: (k, v) => {
      events.push(k + "=" + v);
      return "true";
    },
    Commit: () => {
      events.push("commit");
      return "true";
    },
    GetLastError: () => "0",
  });
  const program = Runtime.session(
    Effect.gen(function* () {
      yield* Runtime.write("cmi.completion_status", Cmi.CompletionStatus, "completed");
      yield* Runtime.commit;
      return yield* Runtime.read("cmi.progress_measure", Cmi.Progress);
    }),
  );
  expect(await run(Effect.provide(program, layer))).toBe(0.5);
  expect(events).toEqual(["start", "cmi.completion_status=completed", "commit", "stop"]);
  expect(
    (
      await run(
        Effect.flip(Effect.provide(Runtime.write("cmi.progress_measure", Cmi.Progress, 2), layer)),
      )
    )._tag,
  ).toBe("SchemaError");
});

it("reports LMS errors and terminates a 1.2 session on failure", async () => {
  let closed = false;
  const layer = Runtime.layer({
    LMSInitialize: () => "true",
    LMSFinish: () => {
      closed = true;
      return "true";
    },
    LMSGetValue: () => "",
    LMSSetValue: () => "false",
    LMSCommit: () => "true",
    LMSGetLastError: () => "401",
  });
  expect(
    await run(
      Runtime.session(Runtime.getValue("unknown")).pipe(Effect.provide(layer), Effect.flip),
    ),
  ).toMatchObject({ _tag: "RuntimeError", code: "401" });
  expect(closed).toBe(true);
});

it("streams a fresh browser Blob each time the course is written", async () => {
  const source = new File(["Hello"], "extra.txt");
  const updated = Course.addAsset(course, Asset.fromBlob(source.name, source));
  for (let i = 0; i < 2; i++) {
    const result = await run(Scorm.open(await run(Scorm.encode(updated))));
    expect(await run(result.readText(source.name))).toBe("Hello");
  }
  expect(
    await run(Effect.flip(Browser.openFile(source, { limits: { maxBytes: 1 } }))),
  ).toMatchObject({ _tag: "ZipLimitError" });
});
