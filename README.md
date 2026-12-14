# AI Learning Website

This folder contains a self-contained educational AI website.

## Run

```bash
node server.js
```

Open `http://127.0.0.1:8765/`.

## Configure a live chatbot

Set a server-side API key and restart the server:

```bash
OPENAI_API_KEY="your-key" AI_MODEL="gpt-4o-mini" node server.js
```

Optional environment variables:

- `AI_API_URL`: OpenAI-compatible chat completions URL
- `AI_MODEL`: model name
- `AI_IMAGE_URL`: OpenAI-compatible image generations URL
- `AI_IMAGE_MODEL`: image model name
- `PORT`: HTTP port (default `8765`)

The key is only used by `server.js`. It is never served to the browser or placed in `ai.html`.

Without a key, `/api/status` reports `configured: false` and `ai.html` uses its local offline learning tutor.
