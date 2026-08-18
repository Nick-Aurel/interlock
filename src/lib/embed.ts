import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { EMBEDDING_DIM, localEmbed } from "./local-embed";

export class MemoryUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemoryUnavailableError";
  }
}

export type ParsedRequest = {
  intent: "isolate" | "release" | "unknown";
  notes: string;
};

const PARSE_SYSTEM = `You extract isolation INTENT from a field crew utterance.
Return JSON only with exactly these keys: {"intent":"isolate"|"release"|"unknown","notes":string}

Rules:
- Do not name, guess, emit, or recommend asset IDs, asset codes, UUIDs, or equipment identifiers.
- Do not resolve nicknames to equipment. Alias resolution is not your job.
- notes may describe the kind of work in plain language. Never a specific asset key.
- If the utterance is not a clear isolate or release request, intent is unknown.`;

function allowLocal(): boolean {
  return process.env.INTERLOCK_LOCAL_EMBED === "1";
}

function client(): BedrockRuntimeClient {
  return new BedrockRuntimeClient({
    region: process.env.AWS_REGION || "us-east-1",
    maxAttempts: 1,
    ...(process.env.BEDROCK_ENDPOINT
      ? { endpoint: process.env.BEDROCK_ENDPOINT }
      : {}),
  });
}

/**
 * Keep only intent + notes. Asset IDs, codes, and any extra model fields
 * are dropped so the LLM cannot choose what the mutex keys on.
 */
export function parsedFromModel(raw: unknown): ParsedRequest {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const intent =
    obj.intent === "isolate" || obj.intent === "release" ? obj.intent : "unknown";
  return { intent, notes: String(obj.notes ?? "") };
}

export async function embedText(text: string): Promise<number[]> {
  if (allowLocal()) {
    return localEmbed(text);
  }

  const modelId =
    process.env.BEDROCK_EMBEDDING_MODEL || "amazon.titan-embed-text-v2:0";

  try {
    const res = await client().send(
      new InvokeModelCommand({
        modelId,
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify({
          inputText: text,
          dimensions: EMBEDDING_DIM,
          normalize: true,
        }),
      }),
    );
    const payload = JSON.parse(new TextDecoder().decode(res.body));
    const embedding: number[] | undefined = payload.embedding;
    if (!embedding || embedding.length !== EMBEDDING_DIM) {
      throw new MemoryUnavailableError(
        "embedding service returned an unexpected vector",
      );
    }
    return embedding;
  } catch (err) {
    if (err instanceof MemoryUnavailableError) throw err;
    throw new MemoryUnavailableError(
      `embedding service unavailable: ${(err as Error).message}`,
    );
  }
}

export async function parseUtterance(text: string): Promise<ParsedRequest> {
  if (allowLocal()) {
    const lower = text.toLowerCase();
    const intent = /releas|clear lock|remove lock/.test(lower)
      ? "release"
      : /isolat|lock|hold|tag/.test(lower)
        ? "isolate"
        : "unknown";
    return parsedFromModel({ intent, notes: "local parser" });
  }

  const modelId =
    process.env.BEDROCK_PARSE_MODEL ||
    "anthropic.claude-sonnet-4-20250514-v1:0";

  try {
    const res = await client().send(
      new InvokeModelCommand({
        modelId,
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify({
          anthropic_version: "bedrock-2023-05-31",
          max_tokens: 256,
          system: PARSE_SYSTEM,
          messages: [
            {
              role: "user",
              content: `Utterance: ${text}`,
            },
          ],
        }),
      }),
    );
    const payload = JSON.parse(new TextDecoder().decode(res.body));
    const raw =
      payload.content?.[0]?.text || payload.outputText || payload.completion;
    const json = JSON.parse(String(raw).replace(/```json|```/g, "").trim());
    return parsedFromModel(json);
  } catch (err) {
    if (err instanceof MemoryUnavailableError) throw err;
    throw new MemoryUnavailableError(
      `request parser unavailable: ${(err as Error).message}`,
    );
  }
}
