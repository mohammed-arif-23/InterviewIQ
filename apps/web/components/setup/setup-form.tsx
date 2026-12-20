"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { UploadCloud, FileText, X, CheckCircle2 } from "lucide-react";
import {
  LANGUAGES,
  type Language,
  type LanguageMode,
} from "@deepinterview/shared";
import { startSession } from "@/app/setup/actions";
import { PERSONAS, DEFAULT_PERSONA_ID } from "@/lib/personas";
import { useMessages } from "@/lib/i18n/client";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { DeviceCheck } from "@/components/setup/device-check";

// A small, friendly subset for the picker; full set still lives in LANGUAGES.
const LANGUAGE_LABELS: Partial<Record<Language, string>> = {
  en: "English",
  vi: "Tiếng Việt",
  es: "Español",
  zh: "中文",
  fr: "Français",
  de: "Deutsch",
  ja: "日本語",
};
const OFFERED: Language[] = (
  ["en", "vi", "es", "zh", "fr", "de", "ja"] as Language[]
).filter((l) => (LANGUAGES as readonly string[]).includes(l));

type Step = { key: string; label: string };

// Friendly client-side minimums. The backend is the real guard — these just
// block obviously-empty / garbage-short submits with a helpful nudge.
const MIN_JD_CHARS = 40;
const MIN_CV_CHARS = 30;
// Persist pasted resume text locally so returning users only paste a new JD.
const SAVED_CV_KEY = "interviewiq.saved_cv";
// Max CV file size. Matches the /api/upload ceiling; also keeps the no-R2
// data-URL fallback (base64 is ~+33%) under the Next server-action body limit.
const MAX_CV_BYTES = 10 * 1024 * 1024;

export function SetupForm({ r2Configured }: { r2Configured: boolean }) {
  const router = useRouter();
  const messages = useMessages();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [cvText, setCvText] = useState("");
  const [cvSaved, setCvSaved] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractNotice, setExtractNotice] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [jdText, setJdText] = useState("");
  const [company, setCompany] = useState("");
  const [primary, setPrimary] = useState<Language>("en");
  const [mixed, setMixed] = useState(false);
  const [personaId, setPersonaId] = useState(DEFAULT_PERSONA_ID);

  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Surface inline field errors once the user has interacted with a field (or
  // attempted submit) — not on first load. Decoupled from submit because the
  // submit button is disabled while invalid, so it never fires onSubmit.
  const [cvTouched, setCvTouched] = useState(false);
  const [jdTouched, setJdTouched] = useState(false);

  // Restore saved resume text on mount (client-only).
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SAVED_CV_KEY);
      if (saved && saved.trim().length > 0) {
        setCvText((prev) => (prev.trim().length > 0 ? prev : saved));
        setCvSaved(true);
      }
    } catch {
      // Ignore storage errors (private mode, quota).
    }
  }, []);

  function updateCvText(value: string) {
    setCvText(value);
    try {
      if (value.trim().length > 0) {
        window.localStorage.setItem(SAVED_CV_KEY, value);
        setCvSaved(true);
      } else {
        window.localStorage.removeItem(SAVED_CV_KEY);
        setCvSaved(false);
      }
    } catch {
      // Ignore storage errors.
    }
  }

  function clearSavedCv() {
    setCvText("");
    setCvSaved(false);
    try {
      window.localStorage.removeItem(SAVED_CV_KEY);
    } catch {
      // Ignore storage errors.
    }
  }

  // --- Client-side input validation (friendly; backend is the real guard) ---
  // CV is satisfied by a chosen file (length unknown synchronously) OR pasted
  // text of at least MIN_CV_CHARS. JD must be present + reasonably long.
  // Company is optional.
  const cvLen = cvText.trim().length;
  const jdLen = jdText.trim().length;
  const cvError = !file
    ? cvLen === 0
      ? t(messages, "setup.needCv")
      : cvLen < MIN_CV_CHARS
        ? `Add a bit more — your CV text looks too short (at least ${MIN_CV_CHARS} characters).`
        : null
    : file.size > MAX_CV_BYTES
      ? `That file is too large (max ${Math.floor(MAX_CV_BYTES / (1024 * 1024))} MB). Upload a smaller CV or paste the text.`
      : null;
  const jdError =
    jdLen === 0
      ? t(messages, "setup.needJd")
      : jdLen < MIN_JD_CHARS
        ? `Paste the full posting — this looks too short (at least ${MIN_JD_CHARS} characters).`
        : null;
  const canSubmit = !cvError && !jdError && !submitting && !extracting;

  const handleFileSelect = useCallback(
    async (selected: File | null) => {
      setExtractNotice(null);
      setExtractError(null);
      setFile(selected);
      if (!selected) return;
      if (selected.size > MAX_CV_BYTES) {
        setExtractError(
          `That file is too large (max ${Math.floor(MAX_CV_BYTES / (1024 * 1024))} MB). Upload a smaller file or paste the text.`,
        );
        return;
      }

      setExtracting(true);
      try {
        // Plain text / markdown can be read directly in the browser.
        if (
          selected.type === "text/plain" ||
          selected.type === "text/markdown" ||
          /\.(txt|md)$/i.test(selected.name)
        ) {
          const text = (await selected.text()).trim();
          if (text) {
            updateCvText(text);
            setExtractNotice(
              `Extracted ${text.length.toLocaleString()} characters from ${selected.name}. Review below before adding the JD.`,
            );
          } else {
            setExtractError("That file appears to be empty.");
          }
          return;
        }

        // PDF / DOCX: send raw bytes as data URL to the server extractor.
        const dataUrl = await fileToDataUrl(selected);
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
            data.detail ||
              data.error ||
              "Could not extract text from that file.",
          );
        }
        const extracted = (data.text ?? "").trim();
        if (extracted) {
          updateCvText(extracted);
          setExtractNotice(
            `Extracted ${extracted.length.toLocaleString()} characters from ${selected.name}. Review or edit below, then add the job description.`,
          );
          if (data.warnings?.length) {
            setExtractError(data.warnings.join(" "));
          }
        } else {
          setExtractError(
            data.warnings?.[0] ||
              "No readable text was found in that PDF/DOCX. Try pasting your resume text below.",
          );
        }
      } catch (err) {
        setExtractError(
          err instanceof Error
            ? err.message
            : "Could not extract text from that file. You can paste your resume text below.",
        );
      } finally {
        setExtracting(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const dropped = e.dataTransfer.files?.[0] ?? null;
      void handleFileSelect(dropped);
    },
    [handleFileSelect],
  );

  /**
   * Read a file as a base64 `data:` URL of its RAW bytes (no R2 configured).
   * The agent base64-decodes this and parses the real document (PDF/DOCX) —
   * unlike `file.text()`, which mangles binary formats into garbage.
   */
  function fileToDataUrl(f: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () =>
        reject(reader.error ?? new Error("Could not read file."));
      reader.readAsDataURL(f);
    });
  }

  /** Upload the chosen file to R2 (presign → PUT) and return its public URL. */
  async function uploadToR2(f: File): Promise<string> {
    const res = await fetch("/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        filename: f.name,
        content_type: f.type || "application/octet-stream",
        size: f.size,
      }),
    });
    if (!res.ok) throw new Error("Upload could not be prepared.");
    const { uploadUrl, publicUrl } = (await res.json()) as {
      uploadUrl: string;
      publicUrl: string;
    };
    const put = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "content-type": f.type || "application/octet-stream" },
      body: f,
    });
    if (!put.ok) throw new Error("File upload failed.");
    return publicUrl;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    // Client-side validation. CV can be a file OR pasted text; JD required +
    // min length; company is optional. Surface inline field errors and bail.
    if (cvError || jdError) {
      setCvTouched(true);
      setJdTouched(true);
      return;
    }

    setSubmitting(true);
    setActiveStep(0);

    try {
      // CV resolution: upload only when a file is chosen AND R2 is configured.
      // Otherwise pass the pasted text directly as cv_url — the prep pipeline
      // treats a non-URL cv_url as the document itself (offline-friendly).
      let cv_url: string;
      if (file && r2Configured) {
        cv_url = await uploadToR2(file);
      } else if (cvText.trim()) {
        cv_url = cvText.trim();
      } else if (file) {
        // File chosen but no storage — send the RAW bytes as a base64 data URL
        // so the agent can parse the real document (NOT file.text(), which
        // turns a PDF/DOCX into binary garbage).
        cv_url = await fileToDataUrl(file);
      } else {
        cv_url = "";
      }

      setActiveStep(1);
      const language_mode: LanguageMode = { primary, mixed };
      const result = await startSession({
        cv_url,
        jd_text: jdText.trim(),
        company: company.trim(),
        language_mode,
      });

      if (!result.ok) {
        // Required-auth distribution and the session expired mid-form →
        // sign back in, then return to setup.
        if (result.reason === "auth_required") {
          router.push("/login?next=/setup");
          return;
        }
        setError(result.error);
        setSubmitting(false);
        return;
      }

      setActiveStep(2);
      // Carry the chosen persona forward (PrepRequest has no persona field yet;
      // WP-2 will persist it server-side). Query param keeps P1 stateless.
      // Route to the prep screen — it polls the agent, shows the agents
      // working, then the "what we found" bento, then hands off to /interview.
      router.push(
        `/session/${result.session_id}${
          personaId ? `?persona=${encodeURIComponent(personaId)}` : ""
        }`,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t(messages, "common.error"),
      );
      setSubmitting(false);
    }
  }

  const steps: Step[] = [
    { key: "cv", label: t(messages, "setup.stepCv") },
    { key: "company", label: t(messages, "setup.stepCompany") },
    { key: "plan", label: t(messages, "setup.stepPlan") },
  ];

  if (submitting) {
    const researching = t(messages, "setup.researching").replace(
      "{company}",
      company.trim() || "the company",
    );
    return (
      <Card className="mt-8">
        <CardContent className="flex flex-col items-center gap-5 py-12 text-center">
          <Spinner className="h-6 w-6" />
          <p className="serif text-xl text-ink">{researching}</p>
          <ol className="flex flex-col gap-2 text-left">
            {steps.map((s, i) => (
              <li
                key={s.key}
                className={cn(
                  "flex items-center gap-2 text-[13px]",
                  i < activeStep
                    ? "text-ok"
                    : i === activeStep
                      ? "text-ink"
                      : "text-faint",
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    i < activeStep
                      ? "bg-ok"
                      : i === activeStep
                        ? "bg-accent"
                        : "bg-line",
                  )}
                />
                {s.label}
              </li>
            ))}
          </ol>
          {error && (
            <p className="text-[13px] text-ink-soft" role="alert">
              {error}
            </p>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-6">
      <div>
        <h1 className="serif text-3xl text-ink">
          {t(messages, "setup.title")}
        </h1>
        <p className="mt-2 text-ink-soft">{t(messages, "setup.subtitle")}</p>
      </div>

      {/* Step 1: Resume / CV */}
      <Card>
        <CardHeader>
          <CardTitle>1. {t(messages, "setup.cvLabel")}</CardTitle>
          <CardDescription>
            Upload a PDF/DOCX/TXT or paste your resume content. We extract the
            text immediately so you can verify it before adding the job
            description.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 pb-6">
          <div
            role="button"
            tabIndex={0}
            aria-label={t(messages, "setup.cvDrop")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-2 rounded-[10px] border border-dashed px-4 py-8 text-center transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2",
              dragging
                ? "border-accent bg-accent-soft"
                : "border-line hover:border-ink",
            )}
          >
            {file ? (
              <span className="flex items-center gap-2 text-[14px] text-ink">
                <FileText className="h-4 w-4 text-accent" aria-hidden />
                {file.name}
                <button
                  type="button"
                  aria-label="Remove file"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = "";
                  }}
                  className="text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </span>
            ) : (
              <>
                <UploadCloud className="h-5 w-5 text-muted" aria-hidden />
                <span className="text-[13px] text-muted">
                  {t(messages, "setup.cvDrop")}
                </span>
              </>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
              className="hidden"
              onChange={(e) => void handleFileSelect(e.target.files?.[0] ?? null)}
            />
          </div>

          {extracting && (
            <div
              className="flex items-center gap-2 rounded-[10px] border border-line bg-paper px-3 py-2 text-[13px] text-ink-soft"
              role="status"
            >
              <Spinner className="h-4 w-4" />
              Extracting text from {file?.name ?? "your resume"}…
            </div>
          )}
          {extractNotice && !extracting && (
            <div
              className="flex items-center gap-2 rounded-[10px] border border-ok/40 bg-paper px-3 py-2 text-[13px] text-ok"
              role="status"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
              <span>{extractNotice}</span>
            </div>
          )}
          {extractError && !extracting && (
            <p className="text-[13px] text-accent" role="alert">
              {extractError}
            </p>
          )}

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <Label htmlFor="cvText" className="mb-0">
                {t(messages, "setup.cvPasteLabel")}
              </Label>
              {cvSaved && (
                <div className="flex items-center gap-2 text-[12px] text-muted">
                  <span>Saved for next time</span>
                  <button
                    type="button"
                    onClick={clearSavedCv}
                    className="underline underline-offset-2 transition-colors hover:text-ink"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
            <Textarea
              id="cvText"
              rows={5}
              placeholder={t(messages, "setup.cvPasteHint")}
              value={cvText}
              onChange={(e) => updateCvText(e.target.value)}
              onBlur={() => setCvTouched(true)}
              aria-invalid={cvTouched && Boolean(cvError)}
            />
          </div>
          {cvTouched && cvError && (
            <p className="text-[13px] text-accent" role="alert">
              {cvError}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Step 2: JD */}
      <Card>
        <CardHeader>
          <CardTitle>2. {t(messages, "setup.jdLabel")}</CardTitle>
          <CardDescription>{t(messages, "setup.jdHint")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 pb-6">
          <Textarea
            rows={6}
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            onBlur={() => setJdTouched(true)}
            aria-label={t(messages, "setup.jdLabel")}
            aria-invalid={jdTouched && Boolean(jdError)}
          />
          {jdTouched && jdError && (
            <p className="text-[13px] text-accent" role="alert">
              {jdError}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Company */}
      <Card>
        <CardHeader>
          <CardTitle>{t(messages, "setup.companyLabel")}</CardTitle>
          <CardDescription>{t(messages, "setup.companyHint")}</CardDescription>
        </CardHeader>
        <CardContent className="pb-6">
          <Input
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Stripe (optional)"
            aria-label={t(messages, "setup.companyLabel")}
          />
        </CardContent>
      </Card>

      {/* Language mode */}
      <Card>
        <CardHeader>
          <CardTitle>{t(messages, "setup.languageLabel")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 pb-6">
          <div className="flex flex-wrap gap-2">
            {OFFERED.map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setPrimary(lang)}
                aria-pressed={primary === lang}
                className={cn(
                  "rounded-[10px] border px-3.5 py-2 text-[13px] transition-colors",
                  primary === lang
                    ? "border-accent bg-accent-soft text-accent"
                    : "border-line text-ink-soft hover:border-ink",
                )}
              >
                {LANGUAGE_LABELS[lang] ?? lang}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-[13px] text-ink-soft">
            <input
              type="checkbox"
              checked={mixed}
              onChange={(e) => setMixed(e.target.checked)}
              className="h-4 w-4 accent-[var(--color-accent)]"
            />
            {t(messages, "setup.languageMixed")}
          </label>
        </CardContent>
      </Card>

      {/* Persona */}
      <Card>
        <CardHeader>
          <CardTitle>{t(messages, "setup.personaLabel")}</CardTitle>
          <CardDescription>{t(messages, "setup.personaHint")}</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 pb-6 sm:grid-cols-3">
          {PERSONAS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPersonaId(p.id)}
              aria-pressed={personaId === p.id}
              className={cn(
                "flex flex-col gap-2 rounded-[10px] border p-3 text-left transition-colors",
                personaId === p.id
                  ? "border-accent bg-accent-soft"
                  : "border-line hover:border-ink",
              )}
            >
              <div
                className="aspect-[4/3] w-full rounded-md border border-line bg-paper bg-cover bg-center"
                style={{ backgroundImage: `url(${p.poster_url})` }}
                aria-hidden
              />
              <div>
                <p className="text-[14px] font-medium text-ink">{p.name}</p>
                <p className="text-[12px] leading-snug text-muted">{p.style}</p>
              </div>
            </button>
          ))}
        </CardContent>
      </Card>

      {/* Device check */}
      <Card>
        <CardHeader>
          <CardTitle>{t(messages, "setup.deviceLabel")}</CardTitle>
        </CardHeader>
        <CardContent className="pb-6">
          <DeviceCheck />
        </CardContent>
      </Card>

      {error && (
        <p className="text-[13px] text-ink-soft" role="alert">
          {error}
        </p>
      )}

      <Button
        type="submit"
        size="lg"
        className="self-start"
        disabled={!canSubmit}
        aria-disabled={!canSubmit}
      >
        {t(messages, "setup.start")}
      </Button>
    </form>
  );
}
