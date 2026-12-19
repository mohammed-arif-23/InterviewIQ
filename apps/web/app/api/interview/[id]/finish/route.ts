import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));

  try {
    const secret = serverEnv.internalApiSecret;
    const upstream = await fetch(
      `${serverEnv.agentApiUrl}/api/interview/${encodeURIComponent(id)}/finish`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(secret ? { "x-internal-secret": secret } : {}),
        },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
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
