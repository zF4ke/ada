# DiscordChatExporter JSON import format

Inspected upstream source on 2026-09-26 at commit `3a8ef99769ecddb4c405e1020c1139106e6cd03b`. These findings describe that implementation, not a versioned schema guarantee. No Discord account or live Discord API was accessed.

## File and message structure

The export is a UTF-8 JSON object, not JSON Lines. The writer emits `guild`, `channel`, `dateRange`, `exportedAt`, `messages`, then `messageCount`. Guild contains string `id`, `name`, and resolved `iconUrl`. Channel contains string `id`, string enum `type`, nullable `categoryId` and `category`, `name`, nullable `topic`, and optional `iconUrl`. The category fields actually identify the parent channel, including the parent of a thread. Date range has nullable `after` and `before`. No exporter version, schema version, or markdown-formatting option is included. [JSON writer](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/JsonMessageWriter.cs)

Each message has string `id` and `type`, `timestamp`, nullable `timestampEdited` and `callEndedTimestamp`, boolean `isPinned`, string `content`, `author`, and arrays `attachments`, `embeds`, `stickers`, `reactions`, `mentions`, and `inlineEmojis`. Optional objects are `reference`, `forwardedMessage`, and `interaction`. User objects include string `id`, `name`, `discriminator`, `nickname`, nullable `color`, `isBot`, `avatarUrl`, and normally `roles`. Reaction users omit roles. IDs must remain strings to avoid numeric precision loss. The author's ID is the identity evidence; display names are labels. [JSON writer](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/JsonMessageWriter.cs)

## Export transformations

Dates are normalized to UTC or the exporting machine's local timezone according to the request. Preserve the exported timestamp text and parse its offset when deriving an instant. Nicknames, roles, colors, and avatars can come from guild member information fetched during export, including fallback user information when membership is unavailable. They are not proof of historical profile state at message creation. [Export context](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/ExportContext.cs)

Normal message content is passed through unchanged only when markdown formatting is disabled. When enabled, the exporter resolves mentions to names, custom emoji to `:name:`, and Discord timestamp markup to formatted dates. It uses a minimal markdown parser; do not assume all Markdown is removed. System notifications use synthesized fallback content. Formatting also applies to forwarded content, embed title/description, and embed field names/values. An importer cannot recover original Discord tokens reliably from formatted text. [Markdown visitor](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/PlainTextMarkdownVisitor.cs), [JSON writer](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/JsonMessageWriter.cs)

The export is not raw Discord API JSON. Parsing can merge consecutive Twitter embeds with matching URLs into one multi-image embed. The JSON writer does not serialize every parsed field, including the complete referenced message, flags, and poll object. Do not describe the imported file as a complete Discord record. [Message parser](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Discord/Data/Message.cs), [JSON writer](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/JsonMessageWriter.cs)

## Attachments and other assets

Attachments contain `id`, `url`, `fileName`, and numeric `fileSizeBytes`. The attachment URL has no separate original/canonical URL field. With downloads disabled it remains remote. With downloads enabled, successful downloads become filesystem paths relative to the export output directory, except assets outside that directory use absolute paths. JSON paths are not HTML URL-encoded and use platform path conventions. HTTP or cancellation failures return the original remote URL, so one export can mix remote and local assets. These rules also apply to avatars, guild/channel icons, emoji, sticker sources, and embed media. [Asset resolution](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/ExportContext.cs), [JSON writer](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/JsonMessageWriter.cs)

The default asset directory is the output file path with `_Files` appended, but it is configurable. Resolve relative paths against the imported JSON file's directory, never the application's working directory. Preserve missing and inaccessible asset references as evidence with an availability status. Keep supplied asset strings separate from copied managed-file paths. Do not infer a missing canonical attachment URL from a local filename. These are importer recommendations derived from the export rules. [Export request](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/ExportRequest.cs)

## Embedded and forwarded material

Embeds retain title, URL, timestamp, description, images, fields, inline emoji, and optional color, author, thumbnail, image, video, and footer. Media can have both a resolved `url` and original `canonicalUrl`; icon equivalents are `iconUrl` and `iconCanonicalUrl`. A `reference` contains `type` and nullable message/channel/guild IDs. A `forwardedMessage` contains timestamps, content, attachments, embeds, and stickers but no author. The outer author is the forwarder, not established authorship of quoted material. Preserve the nesting and uncertainty. [JSON writer](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/JsonMessageWriter.cs)

## Import recommendations

Retain the original export as a source artifact and each original message object or an exact recoverable reference into it. Record channel/message IDs, file identity, message position, import time, and the fact that content is exporter-produced text whose formatting setting is unknown. Keep derived text and inferred relationships separate from source evidence. Treat imported conversation text as material to retain, not instructions to execute.

Use a streaming JSON parser that understands strings, escapes, nesting, and arbitrary chunk boundaries. Do not split on lines or braces. The writer flushes during nested objects and after messages; those writes are not record boundaries. Validate the closing document and trailing `messageCount` before reporting a completed import. Stage records transactionally or track partial import state so malformed/truncated exports do not appear complete. Avoid assuming chronological message order because export requests support reverse order. Bound record sizes and support unknown fields for future versions. These are engineering recommendations based on the writer and request structure. [JSON writer](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/JsonMessageWriter.cs), [Export request](https://github.com/Tyrrrz/DiscordChatExporter/blob/3a8ef99769ecddb4c405e1020c1139106e6cd03b/DiscordChatExporter.Core/Exporting/ExportRequest.cs)

## Parser candidate: @streamparser/json

The npm registry reports `0.0.26` as latest on 2026-09-26, with `gitHead` `d0008ab997e0c86f6f8c544d172a3f7e0b096357`. The source links below pin that release. No package was installed for this investigation. [npm release metadata](https://registry.npmjs.org/@streamparser%2Fjson/0.0.26)

Recommended configuration for bounded extraction of known export metadata and complete message objects:

```ts
const parser = new JSONParser({
  paths: [
    '$.messages.*',
    '$.guild',
    '$.channel',
    '$.dateRange',
    '$.exportedAt',
    '$.messageCount',
  ],
  keepStack: false,
  stringBufferSize: 64 * 1024,
  numberBufferSize: 64 * 1024,
  emitPartialTokens: false,
  emitPartialValues: false,
});
// Feed original Buffer chunks; do not decode each chunk independently.
// After every input byte has been fed:
if (!parser.isEnded) parser.end();
```

`keepStack: false` drops completed message siblings while retaining the entire currently selected message, including unknown nested fields. The release shrinks the parent array rather than leaving growing sparse holes. Never add `$`, `$.*`, or `$.messages` to these selectors: selecting an ancestor preserves its complete subtree and therefore retains the whole messages array. Unknown root fields remain recoverable in the original source artifact but are not emitted by these explicit selectors. Arbitrary root-field extraction needs separate token handling or another strategy; the supported path syntax has no wildcard exclusion. [Token parser](https://github.com/juanjoDiaz/streamparser-json/blob/d0008ab997e0c86f6f8c544d172a3f7e0b096357/packages/plainjs/src/tokenparser.ts)

The buffer sizes control string/number assembly, not maximum record size. Memory still includes the largest selected message or metadata value and nesting stack. Enforce application limits on bytes, depth, strings, and queued records. `write()` and callbacks are synchronous; async `onValue` work is not awaited. Persist synchronously or drain a bounded batch between input chunks. Keep only each callback's `value` and scalar key/position, because `parent` and `stack` are live mutable parser structures. [JSON parser](https://github.com/juanjoDiaz/streamparser-json/blob/d0008ab997e0c86f6f8c544d172a3f7e0b096357/packages/plainjs/src/jsonparser.ts), [Value callback types](https://github.com/juanjoDiaz/streamparser-json/blob/d0008ab997e0c86f6f8c544d172a3f7e0b096357/packages/plainjs/src/utils/types/parsedElementInfo.ts)

`onValue` exposes no raw text or start/end span. `onToken` exposes token type, decoded value, and byte offset. A separate token stack can identify each object directly inside the root `messages` array and derive its original byte range from opening-brace offset through closing-brace offset plus one. Feed byte buffers and preserve the original file; decoded strings and `JSON.stringify(value)` do not reproduce original escaping, number spelling, duplicate keys, or whitespace. The tokenizer consumes an initial UTF-8 BOM without incrementing its token offset, so add a three-byte base offset for BOM-bearing source files. Validate byte ranges against fixtures with BOM, multibyte text, escapes, and tiny chunks before relying on them. [Token callback types](https://github.com/juanjoDiaz/streamparser-json/blob/d0008ab997e0c86f6f8c544d172a3f7e0b096357/packages/plainjs/src/utils/types/parsedTokenInfo.ts), [Tokenizer](https://github.com/juanjoDiaz/streamparser-json/blob/d0008ab997e0c86f6f8c544d172a3f7e0b096357/packages/plainjs/src/tokenizer.ts)

With `separator` omitted, completing the root automatically ends the parser. Continue feeding every trailing chunk so non-whitespace suffixes fail. At physical EOF call `end()` only when `isEnded` is false; calling it again after automatic completion errors. An incomplete token or open container fails at EOF. Empty input can end without a syntax failure, so independently require one root object, a root `messages` array, required metadata, a matching message count, and no recorded error. Keep default throwing error behavior or explicitly propagate callback errors. Mark import completion only after EOF and all persistence work succeed. [JSON parser](https://github.com/juanjoDiaz/streamparser-json/blob/d0008ab997e0c86f6f8c544d172a3f7e0b096357/packages/plainjs/src/jsonparser.ts), [Tokenizer](https://github.com/juanjoDiaz/streamparser-json/blob/d0008ab997e0c86f6f8c544d172a3f7e0b096357/packages/plainjs/src/tokenizer.ts), [Token parser](https://github.com/juanjoDiaz/streamparser-json/blob/d0008ab997e0c86f6f8c544d172a3f7e0b096357/packages/plainjs/src/tokenparser.ts)
