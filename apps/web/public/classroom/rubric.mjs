export const resume = `Mira Sen · fictional student
B.Tech, Information Technology
Project: Campus Stockroom
Summary: A dashboard for tracking lab equipment. A CSV import could create duplicate inventory records. The team compared database constraints with filtering in the browser.
Stack: JavaScript, SQLite, CSV`;

export function extract(text) {
  const field = (key) =>
    text
      .split("\n")
      .find((line) => line.startsWith(key + ": "))
      ?.slice(key.length + 2);
  return {
    name: field("Project"),
    summary: field("Summary"),
    stack: field("Stack"),
  };
}

const topics = [
  [
    "duplicate|uniqu|constraint|deduplic",
    "preventing duplicate records",
    "Why enforce uniqueness there, and which repeated import would demonstrate that the fix works?",
  ],
  [
    "csv|import|upload",
    "the import flow",
    "Which validation did you choose at import time, and what input did you use to test it?",
  ],
  [
    "interface|dashboard|screen|filter",
    "the dashboard",
    "Which dashboard decision was yours, what alternative did you consider, and how did you check its effect?",
  ],
  [
    "sql|database|schema",
    "the database",
    "Which schema decision did you make, and what test would expose its downside?",
  ],
];
export function followup(answer, project) {
  const match = topics.find(([pattern]) =>
    new RegExp(pattern, "i").test(answer),
  );
  const excerpt = answer.trim().split(/\s+/).slice(0, 14).join(" ");
  return `In ${project}, you said “${excerpt}”. ${match?.[2] ?? "Pick one decision behind that description. What did you choose, and what evidence supports it?"}`;
}

export function assess(answer, turn, context) {
  const has = (re) => re.test(answer);
  const tokens = new Set(
    answer.toLowerCase().match(/[a-z0-9]+(?:[.][a-z0-9]+)*[+#]*/g) || [],
  );
  const matched =
    context?.terms.filter((term) =>
      tokens.has(term.toLowerCase().replace(/[.,]$/, "")),
    ) || [];
  const project = context
    ? turn === 2
      ? has(/bug|error|fail|latency|debug|bottleneck|fix/i)
      : matched.length > 0
    : has(
        /stockroom|dashboard|equipment|inventory|duplicate|record|import|csv|sqlite|constraint|database/i,
      );
  const decision = has(
    /chose|decided|selected|because|instead|prefer|trade.off/i,
  );
  const own = has(
    /\bI (built|implemented|wrote|tested|fixed|designed|added|chose|created|compared|changed)\b/i,
  );
  const detail = context
    ? new Set(matched).size > 1 ||
      has(/\d+|test case|benchmark|log[s]?\b|trace/i)
    : has(/duplicate|constraint|query|index|test case|repeated|csv|import/i);
  const situation = has(/when|problem|faced|duplicate|before|needed/i);
  const result = has(
    /result|confirmed|verified|prevented|passed|remained|dropped|reduced/i,
  );
  const check = has(/test|verified|ran|checked|compared/i);
  const row = (label, first, second, step, deepen) => ({
    label,
    score: Number(first) + Number(second),
    step: first && second ? deepen : step,
  });
  const guidance =
    context && turn === 2
      ? "Name the failure, show how you isolated the cause and describe the check that verified your fix."
      : context && turn === 1
        ? "Connect a skill from the job description to a real decision and explain the trade-off."
        : "Connect the project to the question and name the decision or contribution it asks for.";
  return [
    row(
      "Relevance",
      project,
      project && (turn === 0 ? own : turn === 2 ? check : decision),
      guidance,
      "Keep the sentence that directly answers the question at the start.",
    ),
    row(
      "Specificity",
      own,
      detail && own,
      "Name the part you built and one concrete input or failure you handled.",
      "Give one input that shows exactly what your contribution changed.",
    ),
    row(
      "Structure",
      situation && own,
      result && check,
      "Describe the initial problem, your action, then an observed result.",
      "Put your test and its observed result together in the closing sentence.",
    ),
    row(
      "Technical detail",
      decision,
      detail && check && decision,
      "Compare your choice with one alternative and describe a test that distinguishes them.",
      "Explain one limitation your chosen approach still has.",
    ),
  ];
}
