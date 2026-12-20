import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const upstream = await fetch(`${serverEnv.agentApiUrl}/api/sessions`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const json = await upstream.json().catch(() => []);
    return NextResponse.json(json, { status: upstream.status });
  } catch {
    return NextResponse.json([], { status: 200 });
  }
}
