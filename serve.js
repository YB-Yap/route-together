import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const files = new Map([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/styles.css", ["styles.css", "text/css"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/routing.js", ["routing.js", "text/javascript"]],
]);

const server = createServer(async (request, response) => {
  const file = files.get(request.url?.split("?")[0]);
  if (!file || !["GET", "HEAD"].includes(request.method)) {
    response.writeHead(404).end("Not found");
    return;
  }
  try {
    const body = await readFile(new URL(file[0], import.meta.url));
    response.writeHead(200, { "Content-Type": `${file[1]}; charset=utf-8`, "Cache-Control": "no-store" });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch (error) {
    console.error("Could not serve static file", error);
    response.writeHead(500).end("Could not serve file");
  }
});
server.on("error", error => {
  console.error("Could not start local static server:", error.message);
  process.exitCode = 1;
});
server.listen(8080, "127.0.0.1", () => {
  console.log("Route Together: http://127.0.0.1:8080");
  console.log("Static files only. Press Ctrl+C to stop.");
});
