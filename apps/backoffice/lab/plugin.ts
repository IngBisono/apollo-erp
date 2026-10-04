import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { zonesPath } from "../src/api/zones-v1.ts";
import { createLabStore, LabError } from "./zones-store.ts";

async function readBody(request: IncomingMessage): Promise<unknown> {
  if (Number(request.headers["content-length"]) > 4096) {
    throw new LabError(413, "Solicitud demasiado grande.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4096) throw new LabError(413, "Solicitud demasiado grande.");
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new LabError(400, "JSON inválido.");
  }
}

export function labPlugin(): Plugin {
  const store = createLabStore();
  async function handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
    if (!request.url?.startsWith("/api/")) return next();
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const host = request.headers.host ?? "";
      if (
        !/^127\.0\.0\.1:\d+$/.test(host) ||
        !["127.0.0.1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "")
      ) {
        throw new LabError(403, "El laboratorio solo admite conexiones locales.");
      }
      // No CORS: reject browser requests from other origins, including DNS rebinding hosts.
      if (
        (request.headers.origin && request.headers.origin !== `http://${host}`) ||
        request.headers["x-apollo-lab"] !== "1"
      )
        throw new LabError(403, "Origen no permitido.");
      const url = new URL(request.url, `http://${host}`);
      const id = url.pathname.startsWith(`${zonesPath}/`)
        ? url.pathname.slice(zonesPath.length + 1)
        : undefined;
      if (url.pathname !== zonesPath && (!id || !/^[a-zA-Z0-9-]{1,64}$/.test(id)))
        throw new LabError(404, "Recurso no encontrado.");
      if (request.method === "GET" && !id) {
        response.end(JSON.stringify(store.list(Number(url.searchParams.get("page") ?? "1"))));
      } else if ((request.method === "POST" && !id) || (request.method === "PUT" && id)) {
        if (request.headers["content-type"] !== "application/json")
          throw new LabError(415, "Se requiere application/json.");
        const saved = store.save(await readBody(request), id);
        response.statusCode = id ? 200 : 201;
        response.end(JSON.stringify(saved));
      } else throw new LabError(405, "Método no permitido.");
    } catch (error) {
      response.statusCode = error instanceof LabError ? error.status : 500;
      response.end(
        JSON.stringify({
          error: {
            message:
              error instanceof LabError ? error.message : "No se pudo procesar la solicitud.",
          },
        }),
      );
    }
  }
  return {
    name: "apollo-local-laboratory",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void handle(req, res, next);
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        void handle(req, res, next);
      });
    },
  };
}
