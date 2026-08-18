import { listCrews } from "@/lib/grant";
import { NextResponse } from "next/server";

export async function GET() {
  try {
    const crews = await listCrews();
    return NextResponse.json(crews);
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 503 },
    );
  }
}
