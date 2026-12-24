import { assess, resume, followup, extract } from "./rubric.mjs";

const stage = document.querySelector("#stage");
const recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

let session;
let mic = null;
let shouldListen = false;
let restartTimer = null;
let utterance = null;

function stopVoice() {
  shouldListen = false;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (mic) {
    const old = mic;
    mic = null;
    old.onresult = old.onend = old.onerror = old.onspeechend = null;
    try {
      old.abort();
    } catch {
      // ignore
    }
  }
  utterance = null;
  window.speechSynthesis?.cancel();
}

function reset() {
  stopVoice();
  session = {
    demo: false,
    cvText: "",
    cvFileName: "",
    jdText: "",
    company: "",
    summary: null,
    questions: [],
    answers: [],
    turn: 0,
    retry: false,
    ended: null,
    latency: null,
  };
  resumeStep();
}

function el(tag, text, parent = stage) {
  const node = document.createElement(tag);
  if (text !== null) node.textContent = text;
  parent.append(node);
  return node;
}

function button(label, action, primary = false, parent = stage) {
  const b = el("button", label, parent);
  b.type = "button";
  b.onclick = action;
  if (primary) b.className = "primary";
  return b;
}

function heading(step, kicker, title) {
  stage.replaceChildren();
  document
    .querySelectorAll("#steps li")
    .forEach((li, i) =>
      i === step
        ? li.setAttribute("aria-current", "step")
        : li.removeAttribute("aria-current"),
    );
  el("small", kicker);
  el("h2", title);
}

function status(message) {
  const node = document.querySelector("#status");
  if (node) node.textContent = message;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () =>
      reject(reader.error || new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

function extractHighlights(cvText) {
  const lines = cvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const name = lines[0]?.slice(0, 80) || "Your résumé";
  const skillTokens = [
    "python",
    "javascript",
    "typescript",
    "react",
    "next.js",
    "node",
    "go",
    "java",
    "c++",
    "sql",
    "postgresql",
    "mysql",
    "mongodb",
    "redis",
    "kafka",
    "docker",
    "kubernetes",
    "aws",
    "gcp",
    "azure",
    "pytorch",
    "tensorflow",
    "graphql",
    "rest",
    "git",
    "ci/cd",
    "linux",
    "html",
    "css",
    "tailwind",
    "fastapi",
    "django",
    "flask",
  ];
  const lower = cvText.toLowerCase();
  const matchedSkills = skillTokens.filter((s) =>
    lower
      .split(/[^a-z0-9+#.]+/)
      .some((token) => token.replace(/\.$/, "") === s),
  );
  const projectLine = lines.find((l) =>
    /^(project|experience|work|built|led)\b/i.test(l),
  );
  return {
    name,
    lineCount: lines.length,
    charCount: cvText.length,
    skills: matchedSkills.slice(0, 12),
    project: projectLine
      ? projectLine.slice(0, 160)
      : (lines[1] || "").slice(0, 160),
  };
}

function extractJdKeywords(jdText) {
  const stop = new Set([
    "with",
    "that",
    "this",
    "from",
    "will",
    "have",
    "your",
    "about",
    "into",
    "they",
    "them",
    "their",
    "what",
    "when",
    "where",
    "which",
    "would",
    "should",
    "could",
    "experience",
    "strong",
    "skills",
    "team",
    "work",
    "role",
    "required",
    "preferred",
    "build",
    "using",
    "years",
    "year",
    "including",
    "ability",
    "knowledge",
    "looking",
  ]);
  const counts = new Map();
  for (const raw of jdText.toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) ||
    []) {
    if (stop.has(raw)) continue;
    counts.set(raw, (counts.get(raw) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([word]) => word);
}

function buildQuestions(cvSummary, jdText, company) {
  const target = company ? `at ${company}` : "for this role";
  const skillText = cvSummary.skills.length
    ? cvSummary.skills.slice(0, 4).join(", ")
    : "your core technical stack";
  const jdKeywords = extractJdKeywords(jdText);
  const focus =
    jdKeywords.slice(0, 3).join(", ") ||
    "the core requirements in the job description";
  return [
    `To start ${target}, walk me through a concrete project from your résumé (${cvSummary.project || "your most recent work"}). What problem did it solve, and what part did you personally own?`,
    `This job description emphasizes ${focus}. Using your experience with ${skillText}, how have you applied those skills in production or a real project, and what trade-off did you make?`,
    `Tell me about the hardest bug, performance bottleneck, or failure mode you encountered recently. How did you diagnose it and verify the fix worked?`,
  ];
}

function resumeStep() {
  heading(0, "01 / RÉSUMÉ", "Upload or paste your résumé");
  el(
    "p",
    "Upload a PDF/DOCX/TXT résumé or paste the text directly. We extract the content so you can verify it before adding the job description.",
  );

  const demo = button("Try Mira’s fictional résumé", () => {
    stopVoice();
    session.demo = true;
    session.cvText = resume;
    session.summary = extractHighlights(resume);
    session.company = "";
    session.jdText =
      "Junior software engineer • Build a JavaScript inventory dashboard, validate CSV imports and test SQLite database constraints.";
    jdStep();
  });
  demo.className = "demo";
  el("p", "Two questions · One retry · No personal data required").className =
    "hint";

  const fileLabel = el("label", "Upload résumé (PDF, DOCX, TXT, or MD)");
  const fileInput = el("input", null, fileLabel);
  fileInput.type = "file";
  fileInput.accept =
    ".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown";

  const textLabel = el("label", "Résumé content");
  const textarea = el("textarea", null, textLabel);
  textarea.rows = 8;
  textarea.placeholder = "Paste your résumé text here…";
  textarea.value = session.cvText;

  const note = el("p", "");
  note.id = "status";
  note.setAttribute("role", "status");

  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const current = session;
    const active = () =>
      current === session &&
      textarea.isConnected &&
      fileInput.files?.[0] === file;
    session.cvFileName = file.name;
    status(`Extracting text from ${file.name}…`);
    try {
      if (
        file.type === "text/plain" ||
        file.type === "text/markdown" ||
        /\.(txt|md)$/i.test(file.name)
      ) {
        const text = (await file.text()).trim();
        if (!active()) return;
        textarea.value = text;
        session.cvText = text;
        status(
          `Extracted ${text.length.toLocaleString()} characters from ${file.name}.`,
        );
        return;
      }
      const dataUrl = await fileToDataUrl(file);
      if (!active()) return;
      const res = await fetch("/api/cv/extract", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cv_url: dataUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!active()) return;
      if (!res.ok) {
        throw new Error(
          data.detail || data.error || "Could not extract text from PDF/DOCX.",
        );
      }
      const text = (data.text || "").trim();
      if (!text) {
        throw new Error(
          data.warnings?.[0] ||
            "No readable text found. Please paste your résumé text.",
        );
      }
      textarea.value = text;
      session.cvText = text;
      status(
        `Extracted ${text.length.toLocaleString()} characters from ${file.name}. Review below and continue.`,
      );
    } catch (err) {
      if (!active()) return;
      status(
        err?.message ||
          "Extraction failed. Start the agent API or paste your résumé text directly.",
      );
    }
  };

  button(
    "Continue to job description",
    () => {
      const text = textarea.value.trim();
      if (text.length < 30) {
        status(
          "Please upload a résumé or paste at least 30 characters of résumé content.",
        );
        textarea.focus();
        return;
      }
      session.demo = false;
      session.cvText = text;
      session.summary = extractHighlights(text);
      jdStep();
    },
    true,
  );
}

function jdStep() {
  heading(
    1,
    "02 / JOB DESCRIPTION",
    session.demo ? "Junior software engineer" : "Paste the job description",
  );
  const panel = el("div", null);
  panel.className = "panel";
  el(
    "strong",
    `Extracted résumé (${session.summary.charCount.toLocaleString()} chars)`,
    panel,
  );
  if (session.summary.skills.length) {
    el("p", `Detected skills: ${session.summary.skills.join(", ")}`, panel);
  }
  if (session.demo) {
    const project = extract(resume);
    el("strong", project.name, panel);
    el("p", project.summary, panel);
  }
  const raw = el("details", null, panel);
  el("summary", "View extracted résumé text", raw);
  el("pre", session.cvText, raw);

  const companyLabel = el("label", "Company (optional)");
  const companyInput = el("input", null, companyLabel);
  companyInput.type = "text";
  companyInput.placeholder = "Company name";
  companyLabel.hidden = session.demo;
  companyInput.value = session.company;

  const jdLabel = el("label", "Job description (JD)");
  const jdInput = el("textarea", null, jdLabel);
  jdInput.rows = session.demo ? 3 : 7;
  jdInput.readOnly = session.demo;
  jdInput.placeholder = "Paste the full job description here…";
  jdInput.value = session.jdText;

  const note = el("p", "");
  note.id = "status";
  note.setAttribute("role", "status");

  button("Back to résumé", () => {
    session.company = companyInput.value.trim();
    session.jdText = jdInput.value.trim();
    resumeStep();
  });

  button(
    "Start mock interview",
    () => {
      const jd = jdInput.value.trim();
      if (jd.length < 40) {
        status("Please paste at least 40 characters of the job description.");
        jdInput.focus();
        return;
      }
      session.company = companyInput.value.trim();
      session.jdText = jd;
      session.questions = session.demo
        ? [
            "Walk me through Campus Stockroom. What problem did the team face, and which part did you personally build?",
            "",
          ]
        : buildQuestions(session.summary, jd, session.company);
      session.answers = session.questions.map(() => []);
      session.turn = 0;
      session.retry = false;
      answerScreen();
      speak();
    },
    true,
  );
}

function speak() {
  const synth = window.speechSynthesis;
  const voice = synth
    ?.getVoices()
    .find((v) => v.localService && /^en/i.test(v.lang));
  if (!voice) {
    status(
      "English device voice unavailable. Read the question above and answer below.",
    );
    return;
  }
  stopVoice();
  const speech = new SpeechSynthesisUtterance(session.questions[session.turn]);
  utterance = speech;
  speech.voice = voice;
  speech.onstart = () => {
    if (
      utterance === speech &&
      session.turn === 1 &&
      !session.retry &&
      session.ended !== null &&
      session.latency === null
    ) {
      session.latency = performance.now() - session.ended;
    }
  };
  speech.onerror = () => {
    if (utterance === speech)
      status("Playback interrupted. You can replay or read the question.");
  };
  synth.speak(speech);
}

window.speechSynthesis?.getVoices();

function answerScreen() {
  const t = session.turn;
  const retry = session.retry;
  heading(
    retry ? 3 : 2,
    retry
      ? "04 / ONE RETRY"
      : `QUESTION 0${t + 1} / 0${session.questions.length}`,
    session.questions[t],
  );
  const play = button("Play question", speak);
  el(
    "p",
    "Check and edit your transcript before saving. Continuous dictation stays on across short pauses. Click Finish dictation when you are done speaking, or type your answer directly.",
  ).className = "hint";

  const label = el("label", "Answer transcript");
  const input = el("textarea", null, label);
  input.rows = 6;
  input.maxLength = 12000;
  input.placeholder = "Your answer…";
  input.value = retry ? session.answers[t][0]?.text || "" : "";

  const note = el("p", "");
  note.id = "status";
  note.setAttribute("role", "status");

  let endTime = null;
  let baseText = "";
  let sessionFinal = "";

  input.oninput = () => {
    if (!mic && !shouldListen) {
      endTime = null;
      baseText = input.value;
    }
  };

  function startListeningCycle() {
    if (!recognition || !shouldListen) return;
    const r = new recognition();
    r.lang = "en-US";
    r.interimResults = true;
    r.continuous = true;
    sessionFinal = "";

    r.onspeechend = () => {
      endTime = performance.now();
    };

    r.onresult = (e) => {
      if (mic !== r) return;
      let finalChunk = "";
      let interimChunk = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        const piece = res[0]?.transcript || "";
        if (res.isFinal) finalChunk += piece;
        else interimChunk += piece;
      }
      sessionFinal = finalChunk.trim();
      input.value = [baseText.trim(), sessionFinal, interimChunk.trim()]
        .filter(Boolean)
        .join(" ")
        .slice(0, 12000);
      status(
        interimChunk.trim()
          ? "Listening…"
          : "Listening (short pauses won’t stop recording)…",
      );
    };

    r.onerror = (e) => {
      if (mic !== r) return;
      if (e.error === "no-speech" || e.error === "aborted") return;
      if (
        e.error === "not-allowed" ||
        e.error === "service-not-allowed" ||
        e.error === "audio-capture"
      ) {
        shouldListen = false;
        mic = null;
        record.textContent = "Start dictation";
        confirm.disabled = false;
        play.disabled = false;
        status(
          `Dictation stopped (${e.error}). Allow mic access or type your answer.`,
        );
        return;
      }
      status(`Dictation hiccup (${e.error}) — resuming…`);
    };

    r.onend = () => {
      if (mic !== r) return;
      if (sessionFinal) {
        baseText = [baseText.trim(), sessionFinal].filter(Boolean).join(" ");
        sessionFinal = "";
      }
      mic = null;
      if (!shouldListen) {
        record.textContent = "Start dictation";
        confirm.disabled = false;
        play.disabled = false;
        status("Dictation stopped. Review your transcript before continuing.");
        return;
      }
      restartTimer = setTimeout(() => {
        if (shouldListen) startListeningCycle();
      }, 120);
    };

    mic = r;
    try {
      r.start();
      record.textContent = "Finish dictation";
      confirm.disabled = true;
      play.disabled = true;
      status("Listening… speak naturally, pauses won’t stop recording.");
    } catch {
      mic = null;
      if (shouldListen) {
        restartTimer = setTimeout(() => {
          if (shouldListen) startListeningCycle();
        }, 250);
      } else {
        status("Microphone unavailable. You can type your answer.");
      }
    }
  }

  const record = button("Start dictation", () => {
    if (shouldListen || mic) {
      shouldListen = false;
      if (restartTimer) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (mic) {
        try {
          mic.stop();
        } catch {
          mic = null;
        }
      }
      record.textContent = "Start dictation";
      confirm.disabled = false;
      play.disabled = false;
      return;
    }
    stopVoice();
    baseText = input.value.trim();
    shouldListen = true;
    startListeningCycle();
  });
  record.disabled = !recognition;
  if (!recognition)
    status("Dictation unavailable in this browser. Type your answer below.");

  const isLast = t + 1 >= session.questions.length;
  const confirm = button(
    retry
      ? "Confirm retry & compare"
      : isLast
        ? "Finish & review answers"
        : "Save & next question",
    () => {
      const text = input.value.trim();
      if (!text) {
        status("Add an answer first.");
        input.focus();
        return;
      }
      stopVoice();
      const context = session.demo
        ? undefined
        : {
            terms: [
              ...session.summary.skills,
              ...extractJdKeywords(session.jdText),
              ...extractJdKeywords(session.summary.project),
            ],
          };
      session.answers[t].push({ text, rows: assess(text, t, context) });
      if (session.demo && t === 0 && !retry) {
        session.questions[1] = followup(text, extract(resume).name);
      }
      if (!retry && !isLast) {
        session.ended = endTime;
        session.turn = t + 1;
        answerScreen();
        speak();
      } else {
        review();
      }
    },
    true,
  );
}

function review() {
  heading(3, "04 / PRACTICE FEEDBACK", "Review your answers");
  el(
    "p",
    "These practice scores count wording cues, not hiring potential. Compare your transcript with the advice and retry one answer.",
  );
  for (const [i, attempts] of session.answers.entries()) {
    el("small", `QUESTION 0${i + 1}`);
    el("h3", session.questions[i]);
    const list = el("div", null);
    list.className = "comparison";
    attempts.forEach(({ text, rows }, j) => {
      const card = el("article", null, list);
      el("strong", j ? "Retry" : "Original", card);
      el("blockquote", text, card);
      rows.forEach(({ label, score, step }) => {
        const line = el("div", null, card);
        line.className = "rubric";
        el("strong", `${label} · ${score}/2`, line);
        el("p", step, line);
      });
    });
    if (!session.retry) {
      button(
        `Retry answer ${i + 1}`,
        () => {
          session.turn = i;
          session.retry = true;
          answerScreen();
        },
        true,
      );
    }
  }
  button("Start new interview", reset);
}

document.querySelector("#clear").onclick = reset;
window.addEventListener("pagehide", stopVoice);
reset();
