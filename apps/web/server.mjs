/**
 * LoveFace Web (demo) — статический SPA + прокси к API.
 *
 * Почему прокси: браузер пользователя не находится в песочнице, поэтому
 * клиент не может обращаться к localhost:3000. Все запросы идут на тот же
 * origin (`/api/...`), а сервер перекладывает их на API.
 *
 * Запуск: API_TARGET=http://127.0.0.1:3000 PORT=8080 node server.mjs
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = resolve(fileURLToPath(new URL(".", import.meta.url)));
const PUBLIC_DIR = join(__dirname, "public");
const PORT = Number(process.env.PORT ?? 8080);
const API_TARGET = process.env.API_TARGET ?? "http://127.0.0.1:3000";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

/** Прокси запроса к API: сохраняем путь, метод, тело и заголовки авторизации. */
async function proxy(req, res) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    // host/connection относятся к нашему серверу, а не к API.
    if (["host", "connection", "content-length", "accept-encoding"].includes(key)) continue;
    headers[key] = Array.isArray(value) ? value.join(", ") : value;
  }
  if (body.length) headers["content-length"] = String(body.length);

  let upstream;
  try {
    upstream = await fetch(`${API_TARGET}${req.url}`, {
      method: req.method,
      headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
      redirect: "manual",
    });
  } catch (error) {
    res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        success: false,
        error: { code: "BAD_GATEWAY", message: `API недоступен: ${error.message}` },
      }),
    );
    return;
  }

  const outHeaders = {};
  upstream.headers.forEach((value, key) => {
    if (["content-encoding", "transfer-encoding", "connection"].includes(key)) return;
    outHeaders[key] = value;
  });
  res.writeHead(upstream.status, outHeaders);
  res.end(Buffer.from(await upstream.arrayBuffer()));
}

async function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";
  const filePath = normalize(join(PUBLIC_DIR, pathname));
  // Защита от выхода за пределы каталога public/.
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("not a file");
    const content = await readFile(filePath);
    res.writeHead(200, {
      "content-type": MIME[extname(filePath)] ?? "application/octet-stream",
      "cache-control": "no-cache",
    });
    res.end(content);
  } catch {
    // SPA-фолбэк: любой неизвестный путь отдаёт index.html.
    try {
      const html = await readFile(join(PUBLIC_DIR, "index.html"));
      res.writeHead(200, { "content-type": MIME[".html"] });
      res.end(html);
    } catch {
      res.writeHead(404).end("Not found");
    }
  }
}

const server = createServer(async (req, res) => {
  try {
    if (req.url.startsWith("/api/")) return await proxy(req, res);
    if (req.url === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    return await serveStatic(req, res);
  } catch (error) {
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end(`Internal error: ${error.message}`);
  }
});

server.listen(PORT, "0.0.0.0", () => {
  // eslint-disable-next-line no-console
  console.log(`LoveFace web on http://0.0.0.0:${PORT} → API ${API_TARGET}`);
});
