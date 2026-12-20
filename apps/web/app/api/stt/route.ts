import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const audio = formData.get("audio");
    if (!(audio instanceof Blob) || audio.size === 0) {
      return NextResponse.json(
        { error: "No audio recording received." },
        { status: 400 },
      );
    }

    const upstreamForm = new FormData();
    upstreamForm.append(
      "audio",
      audio,
      audio instanceof File && audio.name ? audio.name : "recording.webm",
    );

    const secret = serverEnv.internalApiSecret;
    const upstream = await fetch(`${serverEnv.agentApiUrl}/api/stt`, {
      method: "POST",
      headers: {
        ...(secret ? { "x-internal-secret": secret } : {}),
      },
      body: upstreamForm,
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    const json = await upstream.json().catch(() => ({
      error: "Unexpected transcription response.",
    }));
    return NextResponse.json(json, { status: upstream.status });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not reach the transcription service.",
      },
      { status: 503 },
    );
  }
}
