# Create images and voice files

Open **Settings > AI providers > Images and voice**, choose **Configure images and voice** and connect an API account. Then ask for an image, an edit, a transcript or generated speech.

## Configure the account

1. Enter the service's API base URL and its API key.
2. Enter explicit model IDs for the capabilities you need. Speech also needs a voice name accepted by that model.
3. Enable images and voice, then choose **Save**.

Leave a model field blank to disable that capability. The service must support the corresponding OpenAI-compatible image or audio endpoint. Ada does not silently choose a replacement model.

This API account is separate from the chat route. A Codex subscription does not establish paid image or voice API access. Requests may incur provider charges. **Configured** means the required fields and credential are present, not that Ada has tested the account or contacted its models.

Saved keys use the existing Windows credential protection and stay bound to their endpoint. Enter the key again when changing that endpoint. Hosts using environment setup can supply `ADA_MEDIA_API_KEY`; no new plaintext credential file is needed. Saving settings starts no local server or model.

## Ask for the result

| Result | What Ada uses and delivers |
| --- | --- |
| New image | A prompt, selected image model and a PNG file |
| Image edit | One to four verified PNG, JPEG or WebP workspace references, a prompt and a new PNG |
| Transcript | One verified WAV, MP3, M4A, MP4, FLAC, OGG or WebM file and a UTF-8 text file |
| Speech | Your text, selected speech model and voice, and a WAV file |

Inputs are limited to 20 MB combined per request. Speech text is limited to 4,096 characters. Import a local input into the task workspace before using its verified reference.

> Edit this image to remove the background. Keep the subject's shape and colors, inspect the PNG and attach the result.

> Transcribe this audio file, preserve what was actually said and send the text file.

Ada verifies response type, file structure and saved references before delivery. That does not prove an image matches the prompt or a transcript is accurate. Inspect the result for the requested goal. Generated speech should be identified as AI-generated.

## Recover without duplicate charges

Stop cancels the request and prevents publication of an unfinished result. It cannot undo work the provider already accepted. An interrupted request may have been processed even when no file arrived; Ada reports that uncertainty and does not automatically retry it.

These tools work with files. They do not record a microphone, autoplay speech, change audio devices or replace a live voice processor such as Vox. Check service errors and available account access before repeating a request.
