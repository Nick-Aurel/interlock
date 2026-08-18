import { grantClaim, type GrantInput } from "../lib/grant";

type ApiGwEvent = {
  body?: string | null;
  requestContext?: { http?: { method?: string } };
  httpMethod?: string;
};

export async function handler(event: ApiGwEvent) {
  const method = event.requestContext?.http?.method || event.httpMethod || "POST";
  if (method === "OPTIONS") {
    return {
      statusCode: 204,
      headers: cors(),
      body: "",
    };
  }
  if (method !== "POST") {
    return json(405, { error: "POST only" });
  }
  try {
    const input = JSON.parse(event.body || "{}") as GrantInput;
    if (!input.crewId || !input.utterance) {
      return json(400, { error: "crewId and utterance are required" });
    }
    const decision = await grantClaim(input);
    return json(200, decision);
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
  };
}

function json(statusCode: number, body: unknown) {
  return { statusCode, headers: cors(), body: JSON.stringify(body) };
}
