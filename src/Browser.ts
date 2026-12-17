import { Effect } from "effect";
import { Limits, type Reader } from "effect-zip";
import { PackageError } from "./Diagnostic.js";
import { open, type OpenCourse } from "./Scorm.js";
import { resolveHref, manifestName } from "./Package.js";
import { toHref } from "./Path.js";
import { first } from "./Sequencing.js";

export const openFile = (file: Blob, options?: Reader.OpenZipOptions) =>
  Effect.gen(function* () {
    const limits = yield* Limits.getLimits(options?.limits);
    yield* Limits.checkMaxBytes(file.size, limits);
    const bytes = yield* Effect.tryPromise({
      try: () => file.arrayBuffer(),
      catch: () => new PackageError({ path: "", message: "Could not read course file" }),
    });
    return yield* open(bytes, options);
  });
const types: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  xml: "application/xml",
  txt: "text/plain",
  svg: "image/svg+xml",
  png: "image/png",
  gif: "image/gif",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  vtt: "text/vtt",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  wasm: "application/wasm",
};
export const mediaType = (name: string) => {
  const ext = name.split(".").at(-1)!.toLowerCase();
  return Object.hasOwn(types, ext) ? types[ext]! : "application/octet-stream";
};
export const blob = (course: OpenCourse, href: string) =>
  Effect.gen(function* () {
    const name = yield* resolveHref(href);
    const bytes = yield* course.readFile(href);
    return new Blob([new Uint8Array(bytes)], { type: mediaType(name) });
  });
export const objectUrl = (course: OpenCourse, href: string) =>
  Effect.acquireRelease(
    Effect.map(blob(course, href), (value) => URL.createObjectURL(value)),
    (url) => Effect.sync(() => URL.revokeObjectURL(url)),
  );

function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : undefined;
}

/** Mount on a dedicated course origin. Script execution is disabled by default. */
export const mount = (
  course: OpenCourse,
  base: URL,
  options?: { readonly allowScripts?: boolean },
) =>
  Effect.gen(function* () {
    if (
      !/^https?:$/.test(base.protocol) ||
      !base.pathname.endsWith("/") ||
      base.search ||
      base.hash
    )
      return yield* new PackageError({
        message: "Expected an HTTP(S) directory URL",
        path: base.href,
      });
    const launch = yield* first(course.manifest);
    const urlFor = (href: string) =>
      Effect.map(
        resolveHref(href),
        (name) => new URL(toHref(name) + href.slice(href.split(/[?#]/)[0]!.length), root),
      );
    const root = base.href;
    const launchUrl = yield* urlFor(launch.href);
    const paths = new Set([
      manifestName,
      ...course.assets.filter((a) => !a.isDirectory).map((a) => a.name),
    ]);
    const handle = (request: Request) =>
      Effect.gen(function* () {
        if (!request.url.startsWith(root)) return new Response(null, { status: 404 });
        if (request.method !== "GET" && request.method !== "HEAD")
          return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
        if (
          request.headers.has("service-worker") ||
          String(request.destination) === "serviceworker"
        )
          return new Response(null, { status: 403 });
        const href = request.url.slice(root.length);
        const path = yield* Effect.option(resolveHref(href));
        if (path._tag === "None" || !paths.has(path.value))
          return new Response(null, { status: 404 });
        const data = yield* blob(course, href);
        const headers = new Headers({
          "Content-Type": data.type,
          "Accept-Ranges": "bytes",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
          "Content-Security-Policy": options?.allowScripts
            ? "worker-src 'none'; object-src 'none'"
            : "sandbox allow-same-origin; default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; media-src 'self'; font-src 'self'",
        });
        const range = request.headers.get("range");
        if (range && request.method === "GET") {
          const slice = byteRange(range, data.size);
          if (!slice)
            return new Response(null, {
              status: 416,
              headers: { "Content-Range": "bytes */" + data.size },
            });
          headers.set("Content-Range", `bytes ${slice.start}-${slice.end}/${data.size}`);
          headers.set("Content-Length", String(slice.end - slice.start + 1));
          return new Response(data.slice(slice.start, slice.end + 1), { status: 206, headers });
        }
        headers.set("Content-Length", String(data.size));
        return new Response(request.method === "HEAD" ? null : data, { headers });
      });
    return { launchUrl, urlFor, handle };
  });
