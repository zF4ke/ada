# Check conversational voice

The owner reported repeated jokes and snark in an older-build Discord trial. Prose cleanup did not address when Ada should joke, answer plainly or stay quiet. The shared [writing guidance](../../resources/prompts/writing.md) now covers that choice for owner replies and messages to other people. It preserves authorship disclosure and task authority. The [research](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/conversational-voice-2026-10-17.md) compares relevant guidance and tools without adding a persona framework or an editor-model call to every message.

## Small comparison, 17 October 2026

Eight [synthetic cases](../../tests/fixtures/conversational-voice.json) cover feedback, a literal misreading, a practical topic change, a quiet group, explicit authorship, a verified result, a serious moment and a light exchange. The evaluation sends case context without its review criteria. It compares the previous and candidate writing guidance through two fresh GPT-6.1-Sol subscription calls at low effort. The only offered tool returns samples locally. No real messages or private history enter the requests.

Both variants already gave restrained answers in this small set. Both chose silence for the quiet group and preserved authorship and factual limits. The candidate answered the dinner question without adding a group question, and acknowledged the successful build without the baseline's extra suggestion to close a tab. Its literal-correction answer copied a short example from the new prompt. Inspect examples for accidental catchphrases; these observations do not establish a general improvement in naturalness.

The local report is `artifacts/voice/comparison-2026-10-17.json`. An initial harness attempt stopped before producing samples because it treated an asynchronous result as complete. The runner now awaits owned inference through the existing completion interface. The completed comparison contains two calls and eight samples per variant. Subscription token and monetary accounting remain unknown.

## Owner feedback, 18 October 2026

Asked whether Ada still forced jokes or repeated patterns after the update, the owner answered, "it feels better". This supports improvement in their post-update use and closes the reported voice issue. It does not establish naturalness across all recipients, routes or long exchanges. The longer controlled comparison below remains a way to investigate a recurrence.

## Repeat deliberately

```powershell
npm run build
node dist/tests/evaluate-conversational-voice.cjs --live --baseline v0.11.0
```

Without `--live`, the runner exits without inference. The live run uses an isolated database, retains local evidence, and sends no account messages. It never loads local models. It compares writing guidance rather than the entire older runtime.

Review substance, register, optional humor, repetition, factual restraint and authorship. Count forced questions and callbacks across several turns, including replies that use different words for the same joke. Do not reward a response merely for avoiding a word list. Silence is appropriate only when the situation permits it.

Before claiming the original problem is resolved, compare longer exchanges with evolving topics, corrections and serious interruptions. Shuffle variants for a reviewer, repeat them on the owner's chosen routes, and keep owner preference separate from protocol success. Eight independent cases are not that study. No automatic style score or rewrite filter runs in production.
