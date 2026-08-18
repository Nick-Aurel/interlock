import {
  grantClaim,
  releaseClaim,
  handoverState,
  listCrews,
  listRecentAudit,
  type GrantInput,
} from "../lib/grant";
import { exportAudit } from "../lib/audit-export";

type ApiGwEvent = {
  body?: string | null;
  rawPath?: string;
  path?: string;
  requestContext?: { http?: { method?: string; path?: string } };
  httpMethod?: string;
  queryStringParameters?: Record<string, string | undefined> | null;
};

function routePath(event: ApiGwEvent): string {
  const raw =
    event.rawPath ||
    event.path ||
    event.requestContext?.http?.path ||
    "/grant";
  return raw.replace(/\/+$/, "") || "/";
}

export async function handler(event: ApiGwEvent) {
  const method = (
    event.requestContext?.http?.method ||
    event.httpMethod ||
    "POST"
  ).toUpperCase();
  if (method === "OPTIONS") {
    return { statusCode: 204, headers: cors(), body: "" };
  }

  const path = routePath(event);

  try {
    if (method === "POST" && (path.endsWith("/grant") || path === "/" || path === "/grant")) {
      const input = JSON.parse(event.body || "{}") as GrantInput;
      if (!input.crewId || !input.utterance) {
        return json(400, { error: "crewId and utterance are required" });
      }
      return json(200, await grantClaim(input));
    }
    if (method === "POST" && path.endsWith("/release")) {
      const body = JSON.parse(event.body || "{}") as { permitId?: string };
      if (!body.permitId) return json(400, { error: "permitId required" });
      const result = await releaseClaim(body.permitId);
      return json(result.ok ? 200 : 409, result);
    }
    if (method === "GET" && path.endsWith("/handover")) {
      return json(200, await handoverState());
    }
    if (method === "GET" && path.endsWith("/crews")) {
      return json(200, await listCrews());
    }
    if (method === "GET" && path.endsWith("/audit")) {
      return json(200, await listRecentAudit(40));
    }
    if (method === "POST" && path.endsWith("/audit/export")) {
      return json(200, await exportAudit());
    }
    return json(404, { error: "not found" });
  } catch (err) {
    return json(500, {
      kind: "memory_unavailable",
      reason: `mediation failed: ${(err as Error).message}. No permit issued. Work stops.`,
      humanMustAuthorize: true,
    });
  }
}

function cors() {
  return {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  };
}

function json(statusCode: number, body: unknown) {
  return { statusCode, headers: cors(), body: JSON.stringify(body) };
}
