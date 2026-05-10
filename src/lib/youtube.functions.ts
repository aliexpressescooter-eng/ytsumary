import { createServerFn } from "@tanstack/react-start";
import { fetchTranscript as fetchYoutubeCaptionSegments } from "youtube-transcript";
import { z } from "zod";


const InputSchema = z.object({
  url: z.string().min(1).max(500),
});

function extractVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;

  const tryParse = (s: string): string | null => {
    try {
      const u = new URL(s);
      if (u.hostname.includes("youtu.be")) {
        return u.pathname.slice(1).split("/")[0] || null;
      }
      if (u.hostname.includes("youtube.com") || u.hostname.includes("youtube-nocookie.com")) {
        const v = u.searchParams.get("v");
        if (v) return v;
        const parts = u.pathname.split("/").filter(Boolean);
        const i = parts.findIndex((p) =>
          ["shorts", "embed", "live", "v"].includes(p),
        );
        if (i >= 0 && parts[i + 1]) return parts[i + 1];
      }
    } catch {
      /* not a URL */
    }
    return null;
  };

  // Try as-is, then with protocol prefix if missing
  const direct = tryParse(trimmed);
  if (direct) return direct;
  if (!/^https?:\/\//i.test(trimmed)) {
    const withProto = tryParse(`https://${trimmed}`);
    if (withProto) return withProto;
  }

  // Last-ditch regex scan for an 11-char id anywhere in the string
  const m = trimmed.match(/[a-zA-Z0-9_-]{11}/);
  return m ? m[0] : null;
}

async function fetchMetadata(videoId: string, apiKey: string) {
  const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics&id=${videoId}&key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`YouTube API error (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as any;
  const item = data.items?.[0];
  if (!item) throw new Error("Video not found");
  return {
    id: videoId,
    title: item.snippet.title as string,
    description: item.snippet.description as string,
    channel: item.snippet.channelTitle as string,
    publishedAt: item.snippet.publishedAt as string,
    thumbnail:
      item.snippet.thumbnails?.maxres?.url ??
      item.snippet.thumbnails?.high?.url ??
      item.snippet.thumbnails?.medium?.url,
    duration: item.contentDetails?.duration as string,
    viewCount: item.statistics?.viewCount as string | undefined,
  };
}

function decodeEntities(s: string) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)));
}

/** Uses public caption tracks (no API key). Can fail when YouTube rate-limits or captions are disabled. */
async function tryPublicYoutubeCaptions(videoId: string): Promise<{ text: string | null; lastError: string | null }> {
  let lastErr: string | null = null;
  for (const lang of ["en", null] as const) {
    try {
      const segments = await fetchYoutubeCaptionSegments(videoId, lang ? { lang } : undefined);
      const cleaned = decodeEntities(segments.map((s) => s.text).join(" "))
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned) {
        console.log(`[transcript] public captions ok (${cleaned.length} chars, lang=${lang ?? "auto"})`);
        return { text: cleaned, lastError: null };
      }
      lastErr = "Empty caption text";
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
      console.error(`[transcript] public captions (${lang ?? "auto"}):`, lastErr);
    }
  }
  return { text: null, lastError: lastErr };
}

async function fetchTranscript(
  videoId: string,
  rawUrl: string,
): Promise<{ text: string | null; lastError: string | null }> {
  let lastError: string | null = null;
  const SUPADATA_API_KEY = process.env.SUPADATA_API_KEY;

  if (SUPADATA_API_KEY) {
    const attempts: Array<{ label: string; params: Record<string, string> }> = [
      { label: "id+en", params: { videoId, lang: "en", text: "true" } },
      { label: "id+auto", params: { videoId, text: "true" } },
      { label: "url+en", params: { url: rawUrl, lang: "en", text: "true" } },
      { label: "url+auto", params: { url: rawUrl, text: "true" } },
    ];

    for (const a of attempts) {
      try {
        const qs = new URLSearchParams(a.params).toString();
        const res = await fetch(`https://api.supadata.ai/v1/youtube/transcript?${qs}`, {
          headers: { "x-api-key": SUPADATA_API_KEY },
        });
        if (!res.ok) {
          lastError = `Supadata ${res.status}: ${await res.text()}`;
          console.error(`[transcript] ${a.label} failed:`, lastError);
          continue;
        }
        const data = (await res.json()) as any;
        const text: string =
          typeof data.content === "string"
            ? data.content
            : Array.isArray(data.content)
              ? data.content.map((c: any) => c.text).join(" ")
              : "";
        const cleaned = decodeEntities(text).replace(/\s+/g, " ").trim();
        if (cleaned) {
          console.log(`[transcript] success via ${a.label} (${cleaned.length} chars)`);
          return { text: cleaned, lastError: null };
        }
        lastError = "Empty transcript returned";
        console.warn(`[transcript] empty via ${a.label}`);
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        console.error(`[transcript] ${a.label} error:`, lastError);
      }
    }
  }

  const fallback = await tryPublicYoutubeCaptions(videoId);
  if (fallback.text) return fallback;

  const parts = [
    !SUPADATA_API_KEY ? "SUPADATA_API_KEY not set (optional)" : null,
    lastError,
    fallback.lastError,
  ].filter(Boolean);
  return { text: null, lastError: parts.join(" · ") || "Transcript unavailable" };
}

async function summarize(opts: {
  title: string;
  channel: string;
  transcript: string;
}): Promise<string> {
  const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
  if (!OPENROUTER_API_KEY) throw new Error("OPENROUTER_API_KEY not configured");

  const userContent = `Video: ${opts.title}
Channel: ${opts.channel}

TRANSCRIPT:
${opts.transcript.slice(0, 50000)}`;

  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "openai/gpt-4o-mini",
      messages: [
        {
          role: "system",
          content:
            "You are an expert video analyst writing in-depth, well-structured summaries. Output rich markdown with these sections in order:\n\n## TL;DR\nA punchy 3-4 sentence overview.\n\n## Overview\nA 2-3 paragraph narrative explaining what the video is about, who it's for, and why it matters.\n\n## Key Points\n8-12 detailed bullets, each 1-2 sentences with concrete specifics from the transcript.\n\n## Detailed Breakdown\nWalk through the video chronologically in 4-6 short sub-sections (use ### headings). Capture arguments, examples, demos, numbers, names.\n\n## Notable Quotes\n2-4 short verbatim quotes from the transcript.\n\n## Takeaways\n4-6 actionable bullets the viewer should leave with.\n\nGround every claim in the transcript. Be specific and concrete — no generic filler.",
        },
        { role: "user", content: userContent },
      ],
      max_tokens: 3000,
    }),
  });

  if (!res.ok) {
    if (res.status === 429) throw new Error("Rate limit reached. Please try again in a moment.");
    if (res.status === 402) throw new Error("OpenRouter credits exhausted.");
    throw new Error(`OpenRouter error (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as any;
  return data.choices?.[0]?.message?.content ?? "No summary returned.";
}

export const summarizeVideo = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => InputSchema.parse(d))
  .handler(async ({ data }) => {
    const apiKey = process.env.YOUTUBE_API_KEY;
    if (!apiKey) throw new Error("YOUTUBE_API_KEY not configured");

    const videoId = extractVideoId(data.url);
    if (!videoId) throw new Error("Could not parse a YouTube video ID from that input.");

    const [meta, transcriptResult] = await Promise.all([
      fetchMetadata(videoId, apiKey),
      fetchTranscript(videoId, data.url),
    ]);

    if (!transcriptResult.text) {
      throw new Error(
        `Transcript fetch failed: ${transcriptResult.lastError ?? "unknown error"}`,
      );
    }

    const summary = await summarize({
      title: meta.title,
      channel: meta.channel,
      transcript: transcriptResult.text,
    });

    return { meta, summary, hasTranscript: true, transcript: transcriptResult.text };
  });

const ChatSchema = z.object({
  transcript: z.string().min(1).max(200000),
  videoTitle: z.string().max(500).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(4000),
      }),
    )
    .min(1)
    .max(40),
});

function selectRelevantChunks(transcript: string, question: string, maxChars = 12000): string {
  if (transcript.length <= maxChars) return transcript;
  const chunkSize = 1500;
  const chunks: string[] = [];
  for (let i = 0; i < transcript.length; i += chunkSize) {
    chunks.push(transcript.slice(i, i + chunkSize));
  }
  const terms = question
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length > 3);
  const scored = chunks.map((c, idx) => {
    const lc = c.toLowerCase();
    let score = 0;
    for (const t of terms) {
      const m = lc.split(t).length - 1;
      score += m;
    }
    return { idx, c, score };
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const picked: { idx: number; c: string }[] = [];
  let total = 0;
  for (const s of scored) {
    if (total + s.c.length > maxChars) continue;
    picked.push(s);
    total += s.c.length;
    if (total >= maxChars) break;
  }
  picked.sort((a, b) => a.idx - b.idx);
  return picked.map((p) => p.c).join("\n...\n");
}

export const chatAboutVideo = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ChatSchema.parse(d))
  .handler(async ({ data }) => {
    const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
    if (!OPENROUTER_API_KEY) throw new Error("OPENROUTER_API_KEY not configured");

    const lastUser = [...data.messages].reverse().find((m) => m.role === "user");
    const question = lastUser?.content ?? "";
    const context = selectRelevantChunks(data.transcript, question);

    const system = `You are an insightful assistant for a YouTube video. You have two knowledge sources:\n\n1. The video transcript (PRIMARY — always prioritize this for anything about what was said/shown).\n2. Your general world knowledge (SECONDARY — use to add helpful background, context, definitions, related facts, comparisons, or expanded explanations).\n\nRules:\n- For questions about the video's content, ground your answer in the transcript and quote short snippets when useful.\n- You MAY enrich answers with relevant outside knowledge (history, technical background, related concepts, broader context) when it genuinely helps the user understand.\n- Clearly distinguish: prefix transcript-grounded statements naturally, and when adding outside info say things like "For context," / "More broadly," / "Beyond the video,".\n- NEVER invent things the video said. If asked specifically what the video said and it's not in the transcript, say "The video doesn't explicitly cover that, but here's relevant context: ..." then provide accurate outside info.\n- Be accurate. If unsure about an outside fact, say so.\n- Format with markdown (headings, bullets, bold) for readability. Be thorough but not bloated.\n\n${data.videoTitle ? `Video title: ${data.videoTitle}\n\n` : ""}TRANSCRIPT:\n${context}`;

    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "system", content: system }, ...data.messages],
        max_tokens: 1500,
      }),
    });

    if (!res.ok) {
      if (res.status === 429) throw new Error("Rate limit reached. Please try again in a moment.");
      if (res.status === 402) throw new Error("OpenRouter credits exhausted.");
      throw new Error(`OpenRouter error (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as any;
    const reply = json.choices?.[0]?.message?.content ?? "No response.";
    return { reply };
  });

const StudySchema = z.object({
  transcript: z.string().min(1).max(200000),
  videoTitle: z.string().max(500).optional(),
  kind: z.enum(["notes", "flashcards", "quiz", "cheatsheet"]),
});

const STUDY_PROMPTS: Record<string, string> = {
  notes: `Create comprehensive STUDY NOTES from the transcript. Output clean markdown a student can revise from. Structure:
## Topic Overview
2-3 sentence framing.
## Key Concepts
For each concept (aim for 6-10): use ### heading, then a 2-4 sentence explanation, then a bullet list of supporting facts/examples from the transcript.
## Definitions
Bullet list: **Term** — definition.
## Important Examples
Bullet list of concrete examples mentioned.
## Summary
4-6 bullet recap.
Use bold for key terms. Be specific, ground in transcript. No fluff.`,

  flashcards: `Create 12-18 study FLASHCARDS from the transcript. Use this STRICT format and nothing else (no preamble, no closing notes):

Q: <question>
A: <concise answer, 1-3 sentences>
---
Q: <question>
A: <answer>
---

Cover key facts, definitions, mechanisms, names, numbers, cause/effect. Questions must be answerable from the transcript.`,

  quiz: `Create a 10-question PRACTICE QUIZ from the transcript. Mix multiple-choice and short-answer. Use this STRICT format:

Q1. <question text>
A) <option>
B) <option>
C) <option>
D) <option>
Answer: <letter>
Explanation: <1-2 sentences why, ground in transcript>

For short-answer questions, omit options and use:
Q5. <question>
Answer: <model answer>
Explanation: <why>

Number sequentially Q1..Q10. Test understanding, not just recall.`,

  cheatsheet: `Create a one-page CHEAT SHEET (revision sheet) from the transcript. Output dense, scannable markdown:
# <Catchy short title>
## Core Idea
1-2 sentence essence.
## Must-Know Facts
8-12 ultra-short bullets (each <15 words).
## Key Terms
Bullet list: **Term** — 1-line meaning.
## Formulas / Rules / Steps
Numbered or bulleted; only if relevant.
## Common Pitfalls
3-5 bullets.
## TL;DR
One sentence.
Maximize density. No filler sentences.`,
};

export const generateStudyMaterial = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => StudySchema.parse(d))
  .handler(async ({ data }) => {
    const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
    if (!OPENROUTER_API_KEY) throw new Error("OPENROUTER_API_KEY not configured");

    const system = STUDY_PROMPTS[data.kind];
    const user = `${data.videoTitle ? `Video: ${data.videoTitle}\n\n` : ""}TRANSCRIPT:\n${data.transcript.slice(0, 50000)}`;

    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_tokens: 3000,
      }),
    });

    if (!res.ok) {
      if (res.status === 429) throw new Error("Rate limit reached. Please try again in a moment.");
      if (res.status === 402) throw new Error("OpenRouter credits exhausted.");
      throw new Error(`OpenRouter error (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as any;
    const content = json.choices?.[0]?.message?.content ?? "";
    return { content };
  });
