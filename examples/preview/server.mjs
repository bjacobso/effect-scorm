import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { rolldown } from "rolldown";
async function bundleFile(name) {
  const bundle = await rolldown({ input: "examples/preview/" + name, platform: "browser" });
  const { output } = await bundle.generate({ format: "es", codeSplitting: false });
  await bundle.close();
  return output[0].code;
}
const worker = await bundleFile("worker.js");
const player = await bundleFile("player.js");
for (const port of [4178, 4179]) {
  const interactive = port === 4179;
  const html = await readFile(new URL(interactive ? "player.html" : "index.html", import.meta.url));
  const server = createServer((request, response) => {
    if (request.headers.host !== "127.0.0.1:" + port) {
      response.writeHead(403);
      response.end();
      return;
    }
    if (request.url === "/worker.js" || (interactive && request.url === "/player.js")) {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(request.url === "/worker.js" ? worker : player);
    } else if (request.url === "/") {
      response.writeHead(200, {
        "content-type": "text/html",
        "Content-Security-Policy": "frame-ancestors 'none'",
        "Cross-Origin-Opener-Policy": "same-origin",
      });
      response.end(html);
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  server.listen(port, "127.0.0.1", () =>
    console.log(
      (interactive ? "Trusted player" : "Static preview") + " at http://127.0.0.1:" + port,
    ),
  );
}
