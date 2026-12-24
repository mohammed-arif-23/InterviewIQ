"use client";

import * as React from "react";
import Link from "next/link";
import {
  Plus,
  FileText,
  UploadCloud,
  ArrowRight,
  Clock,
  CheckCircle2,
  Pencil,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { Eyebrow } from "@/components/ui/eyebrow";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";

const SAVED_CV_KEY = "interviewiq.saved_cv";
const MAX_CV_BYTES = 10 * 1024 * 1024;

export interface SessionSummary {
  session_id: string;
  status: string;
  created_at: string;
  company: string;
  role: string;
  candidate_name: string;
  question_count: number;
  answered_count: number;
  overall_score: number | null;
}

const STATUS_LABEL: Record<string, string> = {
  prep: "Preparing",
  ready: "Ready",
  complete: "Complete",
  no_answers: "Saved",
  rejected: "Needs input",
  error: "Error",
};

function formatDate(iso: string): string {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

export function HomeDashboard({
  initialSessions,
}: {
  initialSessions: SessionSummary[];
}) {
  const [sessions, setSessions] =
    React.useState<SessionSummary[]>(initialSessions);
  const [cvText, setCvText] = React.useState("");
  const [draftCv, setDraftCv] = React.useState("");
  const [editingCv, setEditingCv] = React.useState(false);
  const [extracting, setExtracting] = React.useState(false);
  const [cvMessage, setCvMessage] = React.useState<string | null>(null);
  const [cvError, setCvError] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SAVED_CV_KEY) ?? "";
      setCvText(saved);
      setDraftCv(saved);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    const hasPending = sessions.some((s) => s.status === "prep");
    if (!hasPending) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/sessions", { cache: "no-store" });
        if (!res.ok || !active) return;
        const data = (await res.json()) as SessionSummary[];
        if (active && Array.isArray(data)) setSessions(data);
      } catch {
        // Ignore transient poll errors.
      }
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [sessions]);

  function saveCv(text: string) {
    const clean = text.trim();
    setCvText(clean);
    setDraftCv(clean);
    setEditingCv(false);
    setCvError(null);
    try {
      if (clean) {
        window.localStorage.setItem(SAVED_CV_KEY, clean);
        setCvMessage("Saved locally — reused automatically when you create a new interview.");
      } else {
        window.localStorage.removeItem(SAVED_CV_KEY);
        setCvMessage(null);
      }
    } catch {
      setCvError("Could not save to browser storage.");
    }
  }

  async function handleFileUpload(file: File | null) {
    if (!file) return;
    setCvError(null);
    setCvMessage(null);
    if (file.size > MAX_CV_BYTES) {
      setCvError("File is too large (max 10 MB).");
      return;
    }
    setExtracting(true);
    try {
      let text = "";
      if (
        file.type === "text/plain" ||
        file.type === "text/markdown" ||
        /\.(txt|md)$/i.test(file.name)
      ) {
        text = (await file.text()).trim();
      } else {
        const dataUrl = await fileToDataUrl(file);
        const res = await fetch("/api/cv/extract", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cv_url: dataUrl }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          text?: string;
          warnings?: string[];
          error?: string;
          detail?: string;
        };
        if (!res.ok) {
          throw new Error(
            data.detail || data.error || "Could not extract resume text.",
          );
        }
        text = (data.text ?? "").trim();
        if (!text) {
          throw new Error(
            data.warnings?.[0] || "No readable text found in that file.",
          );
        }
      }
      saveCv(text);
      setCvMessage(
        `Extracted ${text.length.toLocaleString()} characters from ${file.name} and saved.`,
      );
    } catch (err) {
      setCvError(
        err instanceof Error ? err.message : "Could not read that file.",
      );
    } finally {
      setExtracting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const firstLine = cvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);

  return (
    <main className="mx-auto max-w-[960px] px-6 py-12">
      <header className="flex items-center justify-between gap-4">
        <div>
          <Eyebrow>Interview IQ</Eyebrow>
          <h1 className="serif mt-1 text-3xl text-ink">Your interviews</h1>
        </div>
        <Link href="/setup" className={cn(buttonClasses(), "gap-1.5")}>
          <Plus className="h-4 w-4" aria-hidden />
          Create
        </Link>
      </header>

      <section className="mt-8 rounded-2xl bg-[#214d40] p-6 text-white sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-[#deefb7]">Practice studio</p>
        <h2 className="serif mt-3 text-3xl">What did you personally build?</h2>
        <p className="mt-3 max-w-xl text-sm leading-6 text-white/90">
          Try two questions about a fictional student project. Check your transcript,
          get feedback on four criteria and compare a revised answer with your first attempt.
        </p>
        <a href="/classroom/index.html" className="mt-5 inline-flex items-center gap-2 rounded-full bg-[#deefb7] px-5 py-3 text-sm font-semibold text-[#193d31]">
          Open practice studio <ArrowRight className="h-4 w-4" aria-hidden />
        </a>
      </section>

      {/* My saved details */}
      <Card className="mt-8">
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-accent" aria-hidden />
              Saved résumé
            </CardTitle>
            <CardDescription>
              Your résumé is stored locally so you only paste a new job
              description when starting an interview.
            </CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
              className="hidden"
              onChange={(e) =>
                void handleFileUpload(e.target.files?.[0] ?? null)
              }
            />
            <Button
              type="button"
              variant="out"
              size="sm"
              disabled={extracting}
              onClick={() => fileRef.current?.click()}
            >
              {extracting ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <UploadCloud className="h-3.5 w-3.5" aria-hidden />
              )}
              <span className="ml-1.5">
                {cvText ? "Replace PDF" : "Upload PDF"}
              </span>
            </Button>
            {!editingCv && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraftCv(cvText);
                  setEditingCv(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden />
                <span className="ml-1.5">{cvText ? "Edit" : "Paste"}</span>
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="pb-6">
          {editingCv ? (
            <div className="flex flex-col gap-3">
              <Textarea
                rows={7}
                value={draftCv}
                onChange={(e) => setDraftCv(e.target.value)}
                placeholder="Paste your full résumé text here…"
                aria-label="Saved résumé content"
              />
              <div className="flex items-center justify-end gap-2">
                {cvText && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => saveCv("")}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    <span className="ml-1">Clear</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="out"
                  size="sm"
                  onClick={() => setEditingCv(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => saveCv(draftCv)}
                >
                  Save résumé
                </Button>
              </div>
            </div>
          ) : cvText ? (
            <div className="rounded-[10px] border border-line bg-paper px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[14px] font-medium text-ink">
                  {firstLine?.slice(0, 80) ?? "Saved résumé"}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-muted">
                  {cvText.length.toLocaleString()} chars
                </span>
              </div>
              <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-ink-soft">
                {cvText}
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-between gap-3 rounded-[10px] border border-dashed border-line px-4 py-6 text-center sm:flex-row sm:text-left">
              <p className="text-[13px] text-muted">
                No résumé saved yet. Upload a PDF/DOCX or paste your résumé to
                skip re-uploading next time.
              </p>
              <Link href="/setup" className={buttonClasses({ variant: "out", size: "sm" })}>
                Go to Create
              </Link>
            </div>
          )}

          {cvMessage && (
            <p
              className="mt-2 flex items-center gap-1.5 text-[12px] text-ok"
              role="status"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {cvMessage}
            </p>
          )}
          {cvError && (
            <p className="mt-2 text-[12px] text-accent" role="alert">
              {cvError}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Recents */}
      <section className="mt-10" aria-labelledby="recents-heading">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="recents-heading" className="serif text-2xl text-ink">
            Recents
          </h2>
          <span className="font-mono text-[11px] text-muted">
            {sessions.length} saved
          </span>
        </div>

        {sessions.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <Clock className="h-5 w-5 text-muted" aria-hidden />
              <p className="text-[14px] text-ink">No mock interviews yet</p>
              <p className="max-w-sm text-[13px] text-muted">
                Create your first interview by uploading your résumé and pasting
                a job description. Prepared interviews are saved here for
                instant access.
              </p>
              <Link href="/setup" className={cn(buttonClasses(), "mt-1 gap-1.5")}>
                <Plus className="h-4 w-4" aria-hidden />
                Create interview
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {sessions.map((s) => {
              const title =
                s.role || s.company
                  ? [s.role, s.company].filter(Boolean).join(" · ")
                  : "Mock interview";
              const canStart =
                s.status === "ready" ||
                (s.status === "no_answers" && s.question_count > 0);
              const isPrep = s.status === "prep";
              const isComplete = s.status === "complete";
              const primaryHref = canStart
                ? `/interview/${encodeURIComponent(s.session_id)}`
                : isComplete
                  ? `/report/${encodeURIComponent(s.session_id)}`
                  : `/session/${encodeURIComponent(s.session_id)}`;
              const primaryLabel = canStart
                ? "Start interview"
                : isComplete
                  ? "View report"
                  : isPrep
                    ? "View progress"
                    : "Open summary";

              return (
                <Card key={s.session_id} className="transition-colors hover:border-ink/40">
                  <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-[15px] font-medium text-ink">
                          {title}
                        </p>
                        <Badge variant="outline">
                          {isPrep && (
                            <Spinner className="mr-1 h-3 w-3 inline-block" />
                          )}
                          {STATUS_LABEL[s.status] ?? s.status}
                        </Badge>
                        {typeof s.overall_score === "number" && (
                          <Badge variant="outline">
                            {s.overall_score.toFixed(1)} / 5
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                        {s.question_count > 0 && (
                          <span>
                            {s.question_count} question
                            {s.question_count === 1 ? "" : "s"}
                          </span>
                        )}
                        {s.answered_count > 0 && (
                          <span>{s.answered_count} answered</span>
                        )}
                        {s.created_at && (
                          <span suppressHydrationWarning>
                            {formatDate(s.created_at)}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {canStart && (
                        <Link
                          href={`/session/${encodeURIComponent(s.session_id)}`}
                          className={buttonClasses({
                            variant: "out",
                            size: "sm",
                          })}
                        >
                          Summary
                        </Link>
                      )}
                      <Link
                        href={primaryHref}
                        className={cn(
                          buttonClasses({ size: "sm" }),
                          "gap-1.5",
                        )}
                      >
                        {primaryLabel}
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
