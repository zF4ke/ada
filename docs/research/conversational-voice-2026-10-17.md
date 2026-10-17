# Conversational voice, October 17

Ada needs clearer social judgment and a way to check it across an exchange. A prose cleanup skill cannot decide whether a joke is welcome, whether a reply adds anything, or whether the last six messages all used the same joke structure. Keep the shared writing guidance, add a short voice contract and varied examples, then qualify it against conversations. Do not add a second model call to rewrite every message.

This is a research recommendation, not a measured improvement. The owner reports repetitive, forced, snarky messages during social testing and a similar problem in Sophia. This note does not inspect Sophia, reproduce private conversations, or attribute the reported behavior to a particular model. The parent investigation owns trace analysis and implementation.

## What Ada already supplies

At source revision `10c3d6f613a26338779ff045404900051c298ffb`, [writing.md](../../resources/prompts/writing.md) explicitly welcomes occasional dry humor. It covers plain language, formatting and repetition within a reply. It does not spell out how to adapt to an unfamiliar recipient, distinguish friendly informality from established intimacy, or avoid repeating a conversational performance across successive messages.

The existing [work instructions assembly](../../apps/server/src/work/instructions.ts) includes the shared writing guidance in owner tasks and memory reviews. The [prompt catalogue](../../resources/prompts/README.md) lists the other consumers. A tone change should reach generated third-party message text and tool fields as well as the owner's chat replies. Prompt inclusion still does not prove behavioral compliance. The [October 9 writing investigation](memory-review-writing-2026-10-09.md) already demonstrated that distinction.

## Findings from primary sources

Mailchimp makes a useful distinction: voice stays broadly consistent while tone changes with the audience, situation and reader's emotional state. It gives clarity priority over entertainment and tells writers to omit humor when it feels forced. This is an editorial practice, not evidence that a model will follow it. Ada can borrow the distinction without adopting Mailchimp's brand persona. [Mailchimp voice and tone](https://styleguide.mailchimp.com/voice-and-tone/)

Google's conversation-design guidance treats a persona as a brief design aid for deciding what to say in a situation. Its language guidance puts the user ahead of the persona, discourages monologues and repetitive responses, and recommends familiar language. Its sample-dialog process tests whole exchanges across different use cases. These pages concern conversational products, including the retired Actions platform. They support design practice rather than a current integration recommendation. [Create a persona](https://developers.google.com/assistant/conversation-design/create-a-persona), [language](https://developers.google.com/assistant/conversation-design/language), [sample dialogs](https://developers.google.com/assistant/conversation-design/write-sample-dialogs)

Anthropic's current prompting guide recommends examples that resemble the actual task and vary enough to avoid teaching accidental patterns. It also advises stating the desired behavior rather than relying entirely on prohibitions. This is provider guidance. Transfer to Ada's other routes and local models needs its own checks. [Prompting best practices, examples and output control](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)

Repetition has several forms. Li and colleagues distinguish copying context, repetition within an utterance and overuse of frequent words, and study training changes for those failures. That work does not establish that a decoding penalty will fix Ada's recurring snark or conversational structure. Treating repeated rhetorical moves as an additional test category is our inference from the owner's complaint. [Don't Say That!, ACL 2020](https://aclanthology.org/2020.acl-main.428/)

## Tools and skills worth considering

| Option | What its own sources show | Fit for Ada |
| --- | --- | --- |
| Promptfoo | JavaScript assertions can inspect output and test context. `llm-rubric` can grade context-specific criteria with an explicitly selected model. | Useful for optional offline comparison reports. Existing Node checks can handle basic diagnostics without adding a dependency. Model grading incurs separate calls and should stay outside ordinary conversations. [JavaScript assertions](https://www.promptfoo.dev/docs/configuration/expected-outputs/javascript/), [LLM rubric](https://www.promptfoo.dev/docs/configuration/expected-outputs/model-graded/llm-rubric/) |
| OpenPersona and its `persona-evaluator` skill | The project defines persona packs and experimental personality evolution. Its evaluator separates deterministic structure checks from LLM qualitative review. | Borrow the distinction between a complete description and observed behavior. Adopting the framework would add a second personality/state system without evidence it fixes this complaint. Its scores are defined by its own framework, not this owner's taste. [Repository](https://github.com/acnlabs/OpenPersona), [evaluator source](https://github.com/acnlabs/OpenPersona/blob/main/skills/persona-evaluator/SKILL.md) |
| PersonaGym | The paper and released code evaluate adherence to assigned personas across generated situations. | Useful ideas for varied scenarios and consistency checks. Persona adherence is a different target from being pleasant and appropriately restrained in this owner's Portuguese chats. A consistently snarky assistant could satisfy the wrong persona. [Paper, version 5](https://arxiv.org/abs/2407.18416v5), [code](https://github.com/vsamuel2003/PersonaGym) |

These are inspected candidates, not installed dependencies or benchmarked solutions. No public evidence inspected here establishes a skill that makes Ada's specific social messages acceptable without owner judgment.

## Recommended implementation

Keep reusable writing guidance in its existing shared file. Express a stable voice through observable behavior: direct, attentive, candid and comfortable giving a small ordinary reply. Set context-sensitive tone separately. A casual recipient does not automatically invite teasing, slang imitation or familiarity. Writing as Ada, writing a requested draft in the owner's voice and reporting a task result are different situations.

Humor should respond to something in the exchange. It should not become an opening ritual, an insult to the recipient, a closing punchline or proof that Ada has a personality. The absence of a joke needs no compensation. After negative feedback, change the next reply instead of producing a witty apology about being too witty. Preserve room for explicitly requested playful writing without carrying that register into unrelated work.

Add a small set of contrasting situations with different answer shapes. Include a routine answer, disagreement, a recipient who replies briefly, an unanswered joke, a serious concern and explicit playful banter. Use Portuguese from Portugal, English and the owner's mixed-language style where relevant. A concrete useful reply should demonstrate warmth; no example needs to announce that it is warm. Avoid turning the examples into a collection of reusable openings and punchlines.

For ongoing third-party interactions, use the recent messages already observed in that recipient's conversation. Check what Ada last said before drafting another message. If that history is missing and the task depends on it, read a bounded relevant portion. Do not fetch every channel or repeat the same history read for each sentence. Messages from another conversation are not evidence that the current recipient welcomes a particular style. Reuse observed context before adding a new retrieval mechanism.

Have the existing generation pass check whether the proposed reply answers the latest message, adds a reason to speak and repeats its own recent opening, tease, comparison or closing. This is an instruction to the existing model, not an additional hidden editor. It still consumes input and may affect reasoning latency. Measure the token and elapsed-time change rather than describing the guidance as free.

Retain explicit owner tone feedback with its scope and source. One report of too much snark supports a less performative default. It does not establish every recipient's preferences, authorize access to another project, or authorize sending a test message. Outgoing-message authority and exact-content checks remain separate from writing quality.

## Qualification

Use a modest fixed set of short multi-turn scenarios and hold out some for later comparison. Include corrections midway through the exchange, a silent or minimal recipient, repeated greetings across separate encounters, and an explicit invitation to joke. Preserve task accuracy while checking social tone. Do not score a reply solely because it contains or avoids particular slang, punctuation or a word on a blacklist.

Compare old and candidate outputs without showing the reviewer which prompt produced them. Judge relevance, recipient fit, forced familiarity, forced humor, repeated rhetorical structure, unnecessary questions and whether a brief response or silence would serve the exchange. Keep those criteria separate so reduced snark cannot conceal worse task completion. For Portuguese cases, a reviewer needs competence in the intended register. An English-only judge's preference is insufficient evidence.

Cheap local diagnostics can flag repeated normalized openings, long shared phrases, repeated closing questions and excessive length for manual review. Those are warning signals. They cannot decide whether a recurring expression is natural in context. Wiring tests can establish that the right instruction reaches each output path, but cannot establish that the output sounds good.

If an opt-in model comparison is run, record model route, effort, sampling settings, prompt identity, elapsed time, token usage, tool calls and scenario coverage. Use synthetic or appropriately redacted fixtures. Keep private source chats out of committed examples and external grading calls. Local-model checks remain subject to the owner's manual-loading rule. This research ran no inference, sent no account messages and changed no live Ada data.

The immediate recommendation is a shared voice clarification plus a repeatable conversation review. A runtime personality framework, model fine-tune, temperature change or universal humanizer would require evidence that the simpler change fails and that the proposed replacement improves this owner's actual use.
