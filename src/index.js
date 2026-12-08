export { WorldRoom } from "./world-room.js";

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

const GLOBAL_ROOM_NAME = "sunday-global-world-v1";

export default {
  async fetch(request, env) {
    const startedAt = Date.now();
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket Upgrade", {
          status: 426,
          headers: SECURITY_HEADERS,
        });
      }
      const stub = env.WORLD_ROOM.getByName(GLOBAL_ROOM_NAME);
      const doUrl = new URL(request.url);
      doUrl.pathname = "/ws";
      return stub.fetch(new Request(doUrl.toString(), request));
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { ...SECURITY_HEADERS, Allow: "GET, HEAD" },
      });
    }

    let response;

    if (pathname === "/api/status") {
      const stub = env.WORLD_ROOM.getByName(GLOBAL_ROOM_NAME);
      const statusRes = await stub.fetch("https://world-room/status");
      const body = await statusRes.text();
      response = new Response(body, {
        status: statusRes.status,
        headers: {
          ...SECURITY_HEADERS,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    } else if (pathname === "/health") {
      response = Response.json(
        {
          status: "ok",
          project: "sunday",
          game: "World Builder (Browser Edition)",
          timestamp: new Date().toISOString(),
        },
        {
          status: 200,
          headers: { ...SECURITY_HEADERS, "Cache-Control": "no-store" },
        }
      );
    } else if (env.ASSETS) {
      response = await env.ASSETS.fetch(request);
    } else {
      response = new Response("Not Found", {
        status: 404,
        headers: { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    console.log(
      JSON.stringify({
        message: "request_handled",
        method: request.method,
        path: pathname,
        status: response.status,
        durationMs: Date.now() - startedAt,
      })
    );

    if (request.method === "HEAD") {
      return new Response(null, { status: response.status, headers: response.headers });
    }
    return response;
  },
};
