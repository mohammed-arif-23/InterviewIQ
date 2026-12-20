import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (
    !body ||
    typeof body !== "object" ||
    typeof (body as { text?: unknown }).text !== "string" ||
    !(body as { text: string }).text.trim()
  ) {
    return NextResponse.json({ error: "Text is required" }, { status: 400 });
  }

  try {
    const secret = serverEnv.internalApiSecret;
    const upstream = await fetch(`${serverEnv.agentApiUrl}/api/tts`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(secret ? { "x-internal-secret": secret } : {}),
      },
      body: JSON.stringify({
        text: (body as { text: string }).text,
        persona_id:
          typeof (body as { persona_id?: unknown }).persona_id === "string"
            ? (body as { persona_id: string }).persona_id
            : "recruiter",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    if (!upstream.ok) {
      return NextResponse.json(
        { error: "TTS synthesis unavailable" },
        { status: upstream.status },
      );
    }
    const audioBuffer = await upstream.arrayBuffer();
    return new Response(audioBuffer, {
      status: 200,
      headers: {
        "content-type": "audio/mpeg",
        "cache-control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Could not reach TTS service" },
      { status: 503 },
    );
  }
}
