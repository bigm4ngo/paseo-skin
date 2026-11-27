// Loopback media server: streams skin files with HTTP byte ranges so a 400+ MB video loop plays
// and seeks smoothly. Binds 127.0.0.1 only, and every URL carries a random per-process token.
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extensionOf, MIME } from "../shared/skins";
import { skinFilePath } from "./library";

export interface MediaServer {
  base: string;
  close(): Promise<void>;
}

const CORS = {
  // CSS mask images are fetched in CORS mode; the token, not the origin, guards access.
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "range",
  "access-control-expose-headers": "content-length, content-range, accept-ranges",
  // Chrome's private/local network access preflight for pages served from a public origin.
  "access-control-allow-private-network": "true",
};

/** `bytes=a-b` → inclusive [start, end], or null when unsatisfiable. */
export function parseRange(header: string, size: number): [number, number] | null | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null || (match[1] === "" && match[2] === "")) return undefined;
  const start = match[1] === "" ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] === "" || match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  return start > end || start >= size ? null : [start, end];
}

async function serve(token: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === "OPTIONS") return void res.writeHead(204, CORS).end();
  if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405, CORS).end();
  let segments: string[];
  try {
    segments = new URL(req.url ?? "/", "http://127.0.0.1").pathname.split("/").slice(1).map(decodeURIComponent);
  } catch {
    return void res.writeHead(400, CORS).end();
  }
  if (segments.shift() !== token) return void res.writeHead(404, CORS).end();
  if (segments.length === 1 && segments[0] === "ping") return void res.writeHead(200, CORS).end("ok");

  // `skin/file…` or `collection/skin/file…`: try the two-level id first.
  for (const depth of [2, 1]) {
    if (segments.length <= depth) continue;
    const file = segments.slice(depth).join("/");
    const path = skinFilePath(segments.slice(0, depth).join("/"), file);
    const type = MIME[extensionOf(file)];
    if (path === null || type === undefined) continue;
    const info = await stat(path).catch(() => null);
    if (info === null || !info.isFile()) continue;

    const headers = { ...CORS, "content-type": type, "accept-ranges": "bytes", "cache-control": "no-cache", "x-content-type-options": "nosniff" };
    const range = req.headers.range === undefined ? undefined : parseRange(req.headers.range, info.size);
    if (range === null) return void res.writeHead(416, { ...headers, "content-range": `bytes */${info.size}` }).end();
    const [start, end] = range ?? [0, info.size - 1];
    res.writeHead(range === undefined ? 200 : 206, {
      ...headers,
      "content-length": String(info.size === 0 ? 0 : end - start + 1),
      ...(range === undefined ? {} : { "content-range": `bytes ${start}-${end}/${info.size}` }),
    });
    if (req.method === "HEAD" || info.size === 0) return void res.end();
    const stream = createReadStream(path, { start, end });
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
    return;
  }
  res.writeHead(404, CORS).end();
}

export function startMediaServer(): Promise<MediaServer> {
  const token = randomBytes(18).toString("hex");
  const server = createServer((req, res) => {
    serve(token, req, res).catch(() => res.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        base: `http://127.0.0.1:${port}/${token}`,
        close: () => new Promise<void>((done) => {
          server.closeAllConnections();
          server.close(() => done());
        }),
      });
    });
  });
}
