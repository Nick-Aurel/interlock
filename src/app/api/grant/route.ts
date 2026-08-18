import { grantClaim } from "@/lib/grant";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const decision = await grantClaim({
      crewId: body.crewId,
      utterance: body.utterance,
    });
    return NextResponse.json(decision);
  } catch (err) {
    return NextResponse.json(
      {
        kind: "memory_unavailable",
        permitId: null,
        reason: `${(err as Error).message}. No permit issued. Work stops.`,
        implicatedAssetIds: [],
        implicatedAssets: [],
        aliases: [],
        precedents: [],
        humanMustAuthorize: true,
      },
      { status: 503 },
    );
  }
}
