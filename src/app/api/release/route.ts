import { releaseClaim } from "@/lib/grant";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const body = await req.json();
  const result = await releaseClaim(body.permitId);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
