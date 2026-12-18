<img src="assets/logo.svg" width="64" alt="" />

# Interview IQ · Classroom studio

A two-question mock interview with a fictional résumé, evidence-seeking follow-up and one retry. Built on [DeepInterview](https://github.com/ngoanpv/DeepInterview). The fork adds a lightweight classroom client and makes it the web homepage.

## Run the classroom

From the repository root, run the following and open **http://localhost:8080**. No installation, account or model key is required.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory apps/web/public/classroom
```

1. Load Mira’s sample résumé, inspect the extracted Campus Stockroom project and select Junior software engineer.
2. Start the interview. Try “We built a dashboard that helps the lab track equipment.” Dictate or type, then correct and confirm the transcript.
3. Listen to the follow-up. For this fictional scenario, explain why a database constraint would catch duplicate imports even from two clients. Confirm the second transcript to open feedback.
4. Retry the opening answer. For example, “When a CSV was imported twice, we saw duplicate records. I chose a unique database constraint instead of a browser filter. I tested by importing the same file twice and verified that the row count remained unchanged.” Compare both attempts and their four rubric rows. Use Clear session before the next learner.

## Classroom checks

| Check | What to observe |
| --- | --- |
| Résumé grounding | Both questions name the extracted project. |
| Latest-answer grounding | Try a dashboard answer and then a duplicate-import answer in separate runs. Compare the quoted text and decision requested. |
| Room noise | Dictate the same sentence in quiet and ordinary classroom noise. Count incorrect, missing and extra words before correcting it. |
| Feedback | Locate a concrete revision for each criterion under its answer, then compare the original and retry. Rules are wording cues and can miss paraphrases. |
| Turnaround | The report uses browser speech-end and synthesis-start events. It includes learner review time. Typed turns and missing events display unavailable. |

The classroom uses in-memory state, deterministic rubric rules, optional browser dictation and device-local English voices. Dictation support and provider retention vary by browser. Clear session discards classroom data in the tab.

[Full-stack setup](docs/DEPLOY.md) · [Architecture](docs/ARCHITECTURE.md) · [Tiếng Việt](README.vi.md)
