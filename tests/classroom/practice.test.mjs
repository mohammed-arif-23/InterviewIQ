import test from "node:test";
import assert from "node:assert/strict";
import {
  assess,
  extract,
  followup,
  resume,
} from "../../apps/web/public/classroom/rubric.mjs";

test("fictional résumé supplies project name, summary and stack", () => {
  const project = extract(resume);
  assert.equal(project.name, "Campus Stockroom");
  assert.match(project.summary, /duplicate inventory/);
  assert.match(project.stack, /SQLite/);
});
test("follow-up uses the current transcript and project", () => {
  for (const [text, cue] of [
    ["We built a dashboard.", /dashboard decision/],
    ["We saw duplicates.", /enforce uniqueness/],
    ["We worked together.", /Pick one decision/],
  ]) {
    const question = followup(text, "Campus Stockroom");
    assert.ok(question.includes(text));
    assert.ok(question.includes("Campus Stockroom"));
    assert.match(question, cue);
  }
});
test("a supported revision improves the same four rubric scores", () => {
  const first = assess("We built a dashboard.", 0);
  const retry = assess(
    "When duplicate records appeared I chose a unique constraint instead of a browser filter. I tested a repeated CSV import and verified the count remained unchanged.",
    0,
  );
  assert.deepEqual(
    first.map((row) => row.label),
    ["Relevance", "Specificity", "Structure", "Technical detail"],
  );
  assert.deepEqual(
    first.map((row) => row.label),
    retry.map((row) => row.label),
  );
  for (const [i, row] of retry.entries()) {
    assert.ok(row.score > first[i].score);
    assert.ok(row.step.length > 20);
  }
});
test("a custom project uses its own technical context", () => {
  const context = { terms: ["react", "weather", "forecast"] };
  assert.equal(
    assess("I built a React weather forecast.", 0, context)[0].score,
    2,
  );
  assert.equal(
    assess("I built a stockroom dashboard.", 0, context)[0].score,
    0,
  );
  assert.equal(
    assess("I tested the fix for the latency bug.", 2, context)[0].score,
    2,
  );
});
