# Models and connections

Choose a route you can use, then choose the model. Ada's task tools remain its own across providers.

## Connect once

Open **Settings** in the sidebar, then **AI providers** to see provider credentials together. You do not need to select each model to find its required key. Environment-based setup is available separately.

The model picker shows enabled routes, available price evidence and reasoning choices. A free route can be unavailable at its provider. An unavailable route does not authorize a silent paid fallback.

| Route | What you need |
| --- | --- |
| Codex subscription | A supported signed-in Codex installation on the server PC |
| OpenRouter or another API provider | Its configured account and usable model endpoint |
| Local model | An already running compatible server and a manually loaded model |

Sign-in and machine-protected keys stay on their PC. Pairing two servers does not transfer account access.

Image and voice creation use a separate API account under **AI providers > Images and voice**, with explicit model IDs and possible provider charges. A Codex chat subscription does not establish that API entitlement. See [Images and voice](media.md).

## Reasoning and context

Choose a supported reasoning tier above the model list. The compact selector shows only the selected route's supported levels; **Default** leaves that choice to the provider. Providers differ in what they expose. Ada shows supplied reasoning or summaries when available; it should not invent thinking steps.

Each model has its own context and output settings. Input planning reserves room for a response and protocol overhead. Compaction preserves exact evidence through retrieval references; it does not append the full chat forever.

A planning reserve is not an output ceiling. An explicitly configured model output limit remains a separate setting.

## Codex models and web search

The picker lists the models your signed-in Codex plan offers. If the selected model leaves the plan, Ada switches to another listed model you've enabled, or to Codex's default, on the same subscription.

**Codex web search** is on by default for Codex models. Codex can then search and read pages itself during a task, on your subscription. OpenAI's search service sees the task's context. Ada's Serper search stays available either way. Turn it off per model in the model picker.

## Prices and intelligence scores

Prices come from OpenRouter. Ada loads them in the background at startup and every few hours; **Refresh** reloads them now. Ada remembers the last published price for each model and shows it when a refresh fails or a provider stops publishing one. Before a paid request, Ada still checks the current price.

The **Index** column is the [Artificial Analysis](https://artificialanalysis.ai/) Intelligence Index. Add a free Artificial Analysis API key under **Settings > AI providers > Intelligence scores**. Ada fetches scores at most once a day and keeps the last list if a fetch fails. Without a key, Ada shows the scores OpenRouter reports, when it has them.

## Add an OpenRouter model

Open the model picker and choose **Add OpenRouter model**. Search the current OpenRouter catalog by name or ID, or paste an exact `provider/model-id`. Choosing a result adds and selects its route. The choice survives restart. Connect your OpenRouter account in **Settings > AI providers** to use it.

Catalog results show input and output prices per million tokens when available. Missing prices and scores stay unknown. Ada checks the model's actual endpoints, tool/image support and pricing before dispatch. A listed model may not support an Ada task. Verified free routes stop if zero pricing can no longer be confirmed; paid use needs a paid route.

## Local models

Load the model yourself in LM Studio. Ada must never load a model or start real local inference automatically, including during tests or qualification.

Discover the server and loaded model in local settings. When available, Ada reads the loaded context, capabilities and model metadata. A saved manual context value is a fallback, not a command to reload the model.

Disable just-in-time loading if you want to prevent unloaded models from being started by requests. Saving fields does not run a test. **Test model** is an explicit action that uses the saved configuration.

Keep settings for the exact endpoint and model. Returning to another model should restore its own configuration, not inherit unrelated limits.

## Cost and supporting calls

**Costs** shows recorded usage and known charges. Unknown pricing remains unknown. Subscription tokens are not converted into invented dollar amounts, and local zero provider billing excludes hardware and electricity.

Image inspection defaults to the task's route. Another route should have a concrete capability or quality reason, with available cost evidence. Separate supporting sessions must not disrupt the parent task.

Embeddings are optional and separately configured. They can incur calls and memory use. Lexical retrieval and basic note retention do not require them.

## When a provider fails

Ada should retain the specific failure, retry only when appropriate, and explain the reason and delay. Interrupted or invalid responses cannot execute tool proposals. Ask Ada to inspect the failed request when the visible error is insufficient.

## Settings layout

General, Memory, Local models, AI providers, Plugins and Sound share the same headings and controls. Settings opens on General. Category navigation sits beside the content in wider windows and becomes a grid in narrow windows. Boolean options use toggles. Memory search shows its provider and dimensions directly. Short tabs fit their content; longer tabs scroll.

Provider keys have one accessible field with an API key placeholder. A green tick beside **Connected** marks a configured connection. It does not establish that every model route is available.
