"use client";

/**
 * <TextFallback> — answer input with reliable local-Whisper voice recording.
 *
 * Uses `MediaRecorder` (`getUserMedia`) + `POST /api/stt` (faster-whisper) instead
 * of browser `SpeechRecognition`. That means:
 *  - Works in every browser (no Google Speech API "network" errors).
 *  - Never cuts off or pauses at brief gaps in speech.
 *  - Records continuously until you click Stop, then appends accurate
 *    punctuated transcript text into the multi-line answer box.
 */

import * as React from "react";
import { Mic, Square, SendHorizontal } from "lucide-react";
import { cn } from "@/lib/cn";
import { useMessages } from "@/lib/i18n/client";
import { t } from "@/lib/i18n";
import { Spinner } from "@/components/ui/spinner";

export interface TextFallbackProps {
  onSend: (text: string) => void;
  onDictationStart?: () => void;
  disabled?: boolean;
  className?: string;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function TextFallback({
  onSend,
  onDictationStart,
  disabled = false,
  className,
}: TextFallbackProps) {
  const [value, setValue] = React.useState("");
  const [recording, setRecording] = React.useState(false);
  const [transcribing, setTranscribing] = React.useState(false);
  const [elapsedSec, setElapsedSec] = React.useState(0);
  const [micStatus, setMicStatus] = React.useState<string | null>(null);
  const [micError, setMicError] = React.useState<string | null>(null);
  const messages = useMessages();

  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const timerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);

  const cleanupMedia = React.useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
  }, []);

  React.useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      cleanupMedia();
    };
  }, [cleanupMedia]);

  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 136)}px`;
  }, [value]);

  async function transcribeBlob(blob: Blob, mimeType: string) {
    if (blob.size < 2000) {
      setMicError("Recording was too short. Hold and speak a full sentence, then click Stop.");
      setMicStatus(null);
      return;
    }
    setTranscribing(true);
    setMicError(null);
    setMicStatus("Transcribing your answer…");
    try {
      const ext = mimeType.includes("mp4")
        ? "mp4"
        : mimeType.includes("ogg")
          ? "ogg"
          : "webm";
      const form = new FormData();
      form.append("audio", blob, `answer.${ext}`);
      const res = await fetch("/api/stt", {
        method: "POST",
        body: form,
      });
      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        detail?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(
          data.detail || data.error || "Could not transcribe your recording.",
        );
      }
      const transcript = (data.text ?? "").trim();
      if (!transcript) {
        setMicError(
          "Could not hear clear speech. Move closer to your mic and try again.",
        );
        setMicStatus(null);
        return;
      }
      setValue((prev) =>
        [prev.trim(), transcript].filter(Boolean).join(" ").trim(),
      );
      setMicStatus("Transcribed — review or click Send.");
      textareaRef.current?.focus();
    } catch (err) {
      setMicError(
        err instanceof Error
          ? err.message
          : "Transcription failed. You can type your answer.",
      );
      setMicStatus(null);
    } finally {
      setTranscribing(false);
    }
  }

  async function startRecording() {
    if (disabled || transcribing || recording) return;
    onDictationStart?.();
    setMicError(null);
    setMicStatus("Requesting microphone…");

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMicError("Audio recording is not supported in this browser.");
      setMicStatus(null);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];

      const preferredTypes = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg;codecs=opus",
      ];
      const mimeType =
        preferredTypes.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: finalMime });
        chunksRef.current = [];
        cleanupMedia();
        setRecording(false);
        void transcribeBlob(blob, finalMime);
      };

      recorderRef.current = recorder;
      recorder.start();
      setElapsedSec(0);
      setRecording(true);
      setMicStatus("Recording — speak freely, pauses won’t stop it. Click Stop when done.");
      timerRef.current = setInterval(() => {
        setElapsedSec((s) => s + 1);
      }, 1000);
    } catch (err) {
      cleanupMedia();
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setMicError(
          "Microphone permission denied. Allow mic access in your browser bar or type your answer.",
        );
      } else {
        setMicError(
          "No usable microphone found. Check your audio input device or type your answer.",
        );
      }
      setMicStatus(null);
    }
  }

  function stopRecording() {
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        cleanupMedia();
        setRecording(false);
      }
    } else {
      cleanupMedia();
      setRecording(false);
    }
  }

  function toggleRecording() {
    if (recording) stopRecording();
    else void startRecording();
  }

  function submitCurrent() {
    const text = value.trim();
    if (!text || disabled || recording || transcribing) return;
    onSend(text);
    setValue("");
    setMicStatus(null);
    setMicError(null);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    submitCurrent();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitCurrent();
    }
  }

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <form
        onSubmit={submit}
        className="flex items-end gap-2"
        aria-label={t(messages, "interview.typeAnswerLabel")}
      >
        <label htmlFor="di-text-fallback" className="sr-only">
          {t(messages, "interview.typeAnswer")}
        </label>
        <textarea
          ref={textareaRef}
          id="di-text-fallback"
          rows={1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          placeholder={
            disabled
              ? t(messages, "interview.typePlaceholderOffline")
              : recording
                ? `Recording ${formatDuration(elapsedSec)}… click Stop when done`
                : transcribing
                  ? "Transcribing your answer…"
                  : t(messages, "interview.typePlaceholder")
          }
          autoComplete="off"
          className={cn(
            "min-h-[42px] max-h-[136px] min-w-0 flex-1 resize-none rounded-2xl border border-line bg-paper/85 px-4 py-2.5",
            "text-[14px] leading-snug text-ink placeholder:text-faint backdrop-blur-sm",
            "transition-colors duration-150",
            "focus-visible:outline-none focus-visible:border-ink",
            recording && "border-accent ring-1 ring-accent/30",
            "disabled:opacity-50",
          )}
        />
        <button
          type="button"
          onClick={toggleRecording}
          disabled={disabled || transcribing}
          aria-pressed={recording}
          aria-label={recording ? "Stop recording" : "Record voice answer"}
          title={
            recording
              ? "Stop recording & transcribe"
              : "Record answer (local Whisper — pauses never cut off)"
          }
          className={cn(
            "inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full border px-3 transition-colors duration-150",
            recording
              ? "border-accent bg-accent text-white"
              : "border-line bg-paper/85 text-ink hover:border-ink",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
            "disabled:opacity-40 disabled:pointer-events-none",
          )}
        >
          {transcribing ? (
            <Spinner className="h-4 w-4" />
          ) : recording ? (
            <>
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden />
              <span className="font-mono text-[11px]">
                {formatDuration(elapsedSec)}
              </span>
            </>
          ) : (
            <Mic className="h-[18px] w-[18px]" aria-hidden />
          )}
        </button>
        <button
          type="submit"
          disabled={disabled || recording || transcribing || value.trim().length === 0}
          aria-label={t(messages, "interview.sendAnswer")}
          className={cn(
            "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
            "bg-ink text-white transition-colors duration-150 hover:bg-ink-soft",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
            "disabled:opacity-40 disabled:pointer-events-none",
          )}
        >
          <SendHorizontal className="h-[18px] w-[18px]" aria-hidden />
        </button>
      </form>
      {micError && (
        <p className="px-3 text-[12px] text-accent" role="alert">
          {micError}
        </p>
      )}
      {!micError && micStatus && (
        <p
          className="flex items-center gap-2 px-3 text-[12px] text-muted"
          role="status"
        >
          {recording && (
            <span
              className="inline-block h-2 w-2 rounded-full bg-accent animate-pulse"
              aria-hidden
            />
          )}
          <span>{micStatus}</span>
        </p>
      )}
    </div>
  );
}
