import { auditJoin } from "@/lib/grant";
import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const permitId = url.searchParams.get("permitId");
  if (!permitId) {
    return NextResponse.json({ error: "permitId required" }, { status: 400 });
  }
  try {
    const rows = await auditJoin(permitId);
    return NextResponse.json(rows);
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 503 },
    );
  }
}
