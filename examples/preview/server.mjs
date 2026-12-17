import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { rolldown } from "rolldown";

const bundle = await rolldown({ input: "examples/preview/worker.js", platform: "browser" });
const { output } = await bundle.generate({ format: "es", codeSplitting: false });
await bundle.close();
const html = await readFile(new URL("index.html", import.meta.url));
const server = createServer((request, response) => {
  if (request.url === "/worker.js") {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(output[0].code);
  } else if (request.url === "/") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(html);
  } else {
    response.writeHead(404);
    response.end();
  }
});
server.listen(4178, "127.0.0.1", () => console.log("Preview at http://127.0.0.1:4178"));
