"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const port = Number(process.env.PORT || 8765);
const apiKey = process.env.OPENAI_API_KEY || process.env.AI_API_KEY || "";
const apiUrl = process.env.AI_API_URL || "https://api.openai.com/v1/chat/completions";
const model = process.env.AI_MODEL || "gpt-4o-mini";
const imageUrl = process.env.AI_IMAGE_URL || "https://api.openai.com/v1/images/generations";
const imageModel = process.env.AI_IMAGE_MODEL || "gpt-image-1";

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".mp4": "video/mp4",
  ".srt": "application/x-subrip; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg"
};

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 12000) {
        reject(new Error("Request is too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); } catch { reject(new Error("Invalid JSON")); }
    });
  });
}

async function handleImage(req, res) {
  if (!apiKey) {
    sendJson(res, 503, {
      configured: false,
      error: "No server-side AI API key is configured. Set OPENAI_API_KEY (or AI_API_KEY) and restart."
    });
    return;
  }

  let payload;
  try {
    payload = await readJson(req);
  } catch (error) {
    sendJson(res, 400, { error: error.message });
    return;
  }

  const prompt = typeof payload.prompt === "string" ? payload.prompt.trim() : "";
  const slot = typeof payload.slot === "string" ? payload.slot.trim().replace(/[^a-z0-9_-]/gi, "").slice(0, 40) : "";
  if (!prompt || prompt.length > 1000 || !slot) {
    sendJson(res, 400, { error: "A prompt and valid image slot are required." });
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const upstream = await fetch(imageUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: imageModel,
        prompt: `${prompt} Create as a polished editorial illustration. No text, labels, letters, or watermarks.`,
        n: 1,
        size: "1024x1024"
      }),
      signal: controller.signal
    });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      const detail = data?.error?.message || `The image provider returned HTTP ${upstream.status}.`;
      sendJson(res, 502, { error: detail });
      return;
    }

    const first = data?.data?.[0];
    if (!first) {
      sendJson(res, 502, { error: "The image provider returned no image." });
      return;
    }

    fs.mkdirSync(path.join(root, "generated-images"), { recursive: true });
    const file = path.join(root, "generated-images", `${slot}.png`);
    if (first.b64_json) {
      fs.writeFileSync(file, Buffer.from(first.b64_json, "base64"));
    } else if (first.url) {
      const imageResponse = await fetch(first.url);
      if (!imageResponse.ok) throw new Error("Could not download the generated image.");
      fs.writeFileSync(file, Buffer.from(await imageResponse.arrayBuffer()));
    } else {
      sendJson(res, 502, { error: "The image provider response format was not supported." });
      return;
    }

    sendJson(res, 200, {
      configured: true,
      url: `/generated-images/${slot}.png`,
      revisedPrompt: first.revised_prompt || prompt
    });
  } catch (error) {
    sendJson(res, 502, { error: error.name === "AbortError" ? "The image provider timed out." : "Could not generate or save the image." });
  } finally {
    clearTimeout(timeout);
  }
}

async function handleChat(req, res) {
  if (!apiKey) {
    sendJson(res, 503, {
      configured: false,
      error: "No server-side AI API key is configured. Set OPENAI_API_KEY (or AI_API_KEY) and restart."
    });
    return;
  }

  let payload;
  try {
    payload = await readJson(req);
  } catch (error) {
    sendJson(res, 400, { error: error.message });
    return;
  }

  const message = typeof payload.message === "string" ? payload.message.trim() : "";
  if (!message || message.length > 4000) {
    sendJson(res, 400, { error: "Message must be 1–4000 characters." });
    return;
  }

  const history = Array.isArray(payload.history)
    ? payload.history
        .filter(item => item && ["user", "assistant"].includes(item.role) && typeof item.content === "string")
        .slice(-12)
        .map(item => ({ role: item.role, content: item.content.slice(0, 4000) }))
    : [];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const upstream = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "system",
            content: "You are an educational AI tutor on a website. Explain artificial intelligence clearly and accurately for beginners. Be concise, use practical examples, distinguish AI, machine learning, deep learning, generative AI, LLMs, and agents, and encourage verification for factual or high-stakes information. Do not claim access to the user's private files or live web research."
          },
          ...history,
          { role: "user", content: message }
        ],
        temperature: 0.4
      }),
      signal: controller.signal
    });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      const detail = data?.error?.message || `The AI provider returned HTTP ${upstream.status}.`;
      sendJson(res, 502, { error: detail });
      return;
    }
    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      sendJson(res, 502, { error: "The AI provider returned no answer." });
      return;
    }
    sendJson(res, 200, { configured: true, answer: content });
  } catch (error) {
    sendJson(res, 502, { error: error.name === "AbortError" ? "The AI provider timed out." : "Could not reach the AI provider." });
  } finally {
    clearTimeout(timeout);
  }
}

function serveStatic(req, res) {
  const requestPath = decodeURIComponent(new URL(req.url, `http://${req.headers.host || "localhost"}`).pathname);
  const relative = requestPath === "/" ? "ai.html" : requestPath.replace(/^\/+/, "");
  const file = path.resolve(root, relative);
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.stat(file, (statError, stat) => {
    if (statError || !stat.isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const type = types[path.extname(file).toLowerCase()] || "application/octet-stream";
    const range = req.headers.range;
    if (range && stat.isFile() && type.startsWith("video/")) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
        res.writeHead(206, {
          "Content-Type": type,
          "Accept-Ranges": "bytes",
          "Content-Length": end - start + 1,
          "Content-Range": `bytes ${start}-${end}/${stat.size}`
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        fs.createReadStream(file, { start, end }).pipe(res);
        return;
      }
    }
    const headers = {
      "Content-Type": type,
      "Content-Length": stat.size,
      "Cache-Control": type.startsWith("video/") ? "public, max-age=3600" : "no-cache"
    };
    if (type.startsWith("video/")) headers["Accept-Ranges"] = "bytes";
    res.writeHead(200, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (req.method === "GET" && url.pathname === "/api/status") {
    sendJson(res, 200, {
      configured: Boolean(apiKey),
      model: apiKey ? model : null,
      imageConfigured: Boolean(apiKey),
      imageModel: apiKey ? imageModel : null
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/image") {
    handleImage(req, res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/chat") {
    handleChat(req, res);
    return;
  }
  if (req.method === "GET" || req.method === "HEAD") {
    serveStatic(req, res);
    return;
  }
  res.writeHead(405);
  res.end("Method not allowed");
});

server.listen(port, "127.0.0.1", () => {
  console.log(`AI learning website running at http://127.0.0.1:${port}`);
  console.log(apiKey ? `Live AI chat configured with model ${model}.` : "Live AI chat is not configured; the offline tutor remains available.");
});
