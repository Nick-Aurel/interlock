import { exportAudit } from "@/lib/audit-export";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST() {
  try {
    const result = await exportAudit();
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 503 },
    );
  }
}
