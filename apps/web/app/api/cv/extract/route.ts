import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (
    !body ||
    typeof body !== "object" ||
    typeof (body as { cv_url?: unknown }).cv_url !== "string" ||
    !(body as { cv_url: string }).cv_url.trim()
  ) {
    return NextResponse.json(
      { error: "Provide a CV file data URL or text to extract." },
      { status: 400 },
    );
  }

  try {
    const secret = serverEnv.internalApiSecret;
    const upstream = await fetch(`${serverEnv.agentApiUrl}/api/cv/extract`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(secret ? { "x-internal-secret": secret } : {}),
      },
      body: JSON.stringify({ cv_url: (body as { cv_url: string }).cv_url }),
      cache: "no-store",
      signal: AbortSignal.timeout(45_000),
    });
    const json = await upstream.json().catch(() => ({
      error: "Unexpected response from extraction service.",
    }));
    return NextResponse.json(json, { status: upstream.status });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not reach the resume extraction service.",
      },
      { status: 503 },
    );
  }
}
