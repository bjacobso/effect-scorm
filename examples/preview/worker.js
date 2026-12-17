import { Effect } from "effect";
import { Browser, Sequencing } from "effect-scorm";

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// One in-memory course per preview server. No uploads or persistent storage.
let mounted;
self.addEventListener("message", (event) => {
  const port = event.ports[0];
  if (!port || !(event.data instanceof File)) return;
  const base = new URL("/courses/" + crypto.randomUUID() + "/", self.location.origin);
  const load = Effect.gen(function* () {
    const course = yield* Browser.openFile(event.data);
    const launches = yield* Sequencing.linear(course.manifest);
    mounted = yield* Browser.mount(course, base, { allowScripts: self.location.port === "4179" });
    return yield* Effect.forEach(launches, ({ item, href }) =>
      Effect.map(mounted.urlFor(href), (url) => ({ title: item.title, url: url.href })),
    );
  });
  event.waitUntil(
    Effect.runPromise(load).then(
      (items) => port.postMessage({ items, base: base.href }),
      (error) => port.postMessage({ error: String(error) }),
    ),
  );
});
self.addEventListener("fetch", (event) => {
  if (!event.request.url.startsWith(self.location.origin + "/courses/")) return;
  event.respondWith(
    mounted
      ? Effect.runPromise(mounted.handle(event.request)).catch(
          () => new Response(null, { status: 500 }),
        )
      : new Response("Reopen the ZIP to restart preview.", { status: 410 }),
  );
});
