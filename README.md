<img src="assets/logo.svg" width="64" alt="Interview IQ" />

# Interview IQ

Practise an interview, edit the transcript and compare a revised answer with your first attempt. Interview IQ is a classroom adaptation of DeepInterview.

[Tiếng Việt](README.vi.md) · [Full application setup](docs/DEPLOY.md) · [Architecture](docs/ARCHITECTURE.md)

## Start a practice session

On the dashboard, choose **Open practice studio**. To run the studio separately, use Python 3 from the repository root and open [localhost:8080](http://localhost:8080).

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory apps/web/public/classroom
```

| Mode | How it works |
| --- | --- |
| Fictional résumé | Choose **Try Mira’s fictional résumé** to practise for a junior software engineer role. Explain your contribution to Campus Stockroom and answer a follow-up based on your wording. |
| Your own résumé | Paste a résumé and job description. Answer three questions about project ownership, a role-specific trade-off and a failure you diagnosed. |

Before saving each answer, check the transcript and correct any recognition errors. After the last question, choose one answer to retry. Both versions stay visible for comparison.

## What the feedback measures

Each answer gets four practice scores from 0 to 2. The studio checks for wording cues. It can miss paraphrases and cannot verify what you actually did.

| Criterion | What to look for |
| --- | --- |
| Relevance | Does the answer address this question and the project or role? |
| Specificity | Which part did you personally implement? |
| Structure | Can the listener follow the problem, action and result? |
| Technical detail | What alternative did you consider and how did you test the choice? |

For Mira’s fictional scenario, start with “We built a dashboard.” In the retry, describe the duplicate import, why a database constraint works across clients and what happened when the same CSV was imported twice. Use only evidence you can support in a real interview.

## Privacy and runtime

The standalone studio needs no account or model key. Typed answers, pasted text and TXT or Markdown files stay in tab memory. PDF and DOCX extraction requires the full app and sends the file to the configured agent service. Optional dictation may send speech to the browser’s recognition provider. Question playback uses an available local English voice.

**Clear session** resets the studio tab. It does not delete provider records or the separate dashboard’s saved résumé and interviews. Use the fictional example on a shared device.

Run `node --test tests/classroom/*.mjs` to check the sample project, follow-up and feedback rules.

## Credits

Interview IQ builds on [DeepInterview](https://github.com/ngoanpv/DeepInterview) by Pham Van Ngoan and contributors. This fork adds the Interview IQ classroom studio, fictional résumé exercise and answer-by-answer practice feedback. See the [Apache 2.0 license](LICENSE) and [original notice](NOTICE).
