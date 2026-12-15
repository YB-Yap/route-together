import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { validateDestination } from "./routing.js";

const port = 8080;
const placesFile = new URL("saved-places.json", import.meta.url);
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
const files = new Map([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/styles.css", ["styles.css", "text/css"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/routing.js", ["routing.js", "text/javascript"]],
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Minimal .env reader (KEY=value lines). Real environment variables win.
try {
  const lines = (await readFile(new URL(".env", import.meta.url), "utf8")).split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && !(match[1] in process.env)) process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
} catch (error) {
  if (error.code !== "ENOENT") console.error("Could not read .env:", error.message);
}

async function readPlaces() {
  let saved;
  try {
    saved = JSON.parse(await readFile(placesFile, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new HttpError(500, `Could not read saved-places.json: ${error.message}`);
  }
  if (!Array.isArray(saved)) throw new HttpError(500, "saved-places.json must contain a JSON array.");
  return saved.flatMap((place, index) => {
    try {
      return [validateDestination(place, index)];
    } catch (error) {
      console.warn(`Ignoring saved place ${index + 1}: ${error.message}`);
      return [];
    }
  });
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 10_000) throw new HttpError(413, "Request is too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

async function handleApi(request, response, path) {
  // Rejects other sites (and DNS-rebinding tricks) from reaching the key or the file.
  if (!allowedHosts.has(request.headers.host)) throw new HttpError(403, "Unexpected Host header.");
  if (request.headers.origin && request.headers.origin !== `http://${request.headers.host}`) {
    throw new HttpError(403, "Unexpected Origin header.");
  }
  if (path === "/api/config" && request.method === "GET") {
    return sendJson(response, 200, { apiKey: process.env.GOOGLE_MAPS_API_KEY?.trim() ?? "" });
  }
  if (path === "/api/places" && request.method === "GET") {
    return sendJson(response, 200, { places: await readPlaces() });
  }
  if (path === "/api/places" && request.method === "POST") {
    if (!request.headers["content-type"]?.startsWith("application/json")) {
      throw new HttpError(415, "Content-Type must be application/json.");
    }
    let place;
    try {
      place = validateDestination(await readJsonBody(request));
    } catch (error) {
      throw error instanceof HttpError ? error : new HttpError(400, error.message);
    }
    // Same name replaces the earlier entry, so a corrected address overwrites it.
    const places = (await readPlaces()).filter(saved => saved.name.toLowerCase() !== place.name.toLowerCase());
    places.push(place);
    places.sort((a, b) => a.name.localeCompare(b.name));
    await writeFile(placesFile, `${JSON.stringify(places, null, 2)}\n`);
    return sendJson(response, 200, { places });
  }
  throw new HttpError(404, "Not found");
}

const server = createServer(async (request, response) => {
  const path = request.url?.split("?")[0];
  if (path?.startsWith("/api/")) {
    try {
      await handleApi(request, response, path);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error("API error", error);
      sendJson(response, error.status ?? 500, { error: error.status ? error.message : "Server error." });
    }
    return;
  }
  const file = files.get(path);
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
  console.error("Could not start local server:", error.message);
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => {
  console.log(`Route Together: http://127.0.0.1:${port}`);
  console.log(process.env.GOOGLE_MAPS_API_KEY?.trim()
    ? "API key found in GOOGLE_MAPS_API_KEY; the key field will be pre-filled."
    : "No GOOGLE_MAPS_API_KEY set; the key field will be blank.");
  console.log("Saved places live in saved-places.json. Press Ctrl+C to stop.");
});
