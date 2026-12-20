import { serverEnv } from "@/lib/env";
import {
  HomeDashboard,
  type SessionSummary,
} from "@/components/home/home-dashboard";

export const dynamic = "force-dynamic";

async function loadRecentSessions(): Promise<SessionSummary[]> {
  try {
    const res = await fetch(`${serverEnv.agentApiUrl}/api/sessions`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? (data as SessionSummary[]) : [];
  } catch {
    return [];
  }
}

export default async function Home() {
  const initialSessions = await loadRecentSessions();
  return <HomeDashboard initialSessions={initialSessions} />;
}
