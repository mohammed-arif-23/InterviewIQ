import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  try {
    const secret = serverEnv.internalApiSecret;
    const upstream = await fetch(
      `${serverEnv.agentApiUrl}/api/interview/${encodeURIComponent(id)}/answer`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(secret ? { "x-internal-secret": secret } : {}),
        },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(90_000),
      },
    );
    const json = await upstream.json().catch(() => ({
      error: "Unexpected response from agent",
    }));
    return NextResponse.json(json, { status: upstream.status });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not reach the interview service.",
      },
      { status: 503 },
    );
  }
}
