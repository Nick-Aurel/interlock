import { handoverState } from "@/lib/grant";
import { NextResponse } from "next/server";

export async function GET() {
  try {
    const rows = await handoverState();
    return NextResponse.json(rows);
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 503 },
    );
  }
}
