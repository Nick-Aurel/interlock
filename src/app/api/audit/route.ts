import { auditJoin, listRecentAudit } from "@/lib/grant";
import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const permitId = url.searchParams.get("permitId");
  try {
    const rows = permitId
      ? await auditJoin(permitId)
      : await listRecentAudit(40);
    return NextResponse.json(rows);
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 503 },
    );
  }
}
