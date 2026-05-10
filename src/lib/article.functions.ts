import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const UrlSchema = z.object({ url: z.string().min(1).max(2000) });

function normalizeUrl(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  const withProto = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withProto);
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Extract main readable content via Jina AI Reader (https://r.jina.ai/),
 * which strips ads/nav/popups and returns clean markdown. Edge-compatible,
 * no API key required.
 */
async function extractArticle(url: string): Promise<{
  title: string;
  siteName: string;
  content: string;
  wordCount: number;
}> {
  const reader = `https://r.jina.ai/${url}`;
  const res = await fetch(reader, {
    headers: {
      Accept: "text/plain",
      "X-Return-Format": "markdown",
    },
  });
  if (!res.ok) {
    throw new Error(
      `Could not extract readable content (${res.status}). The site may block scrapers or require login.`,
    );
  }
  const raw = (await res.text()).trim();
  if (!raw || raw.length < 200) {
    throw new Error(
      "We couldn't find enough readable content on that page. Try a direct article URL.",
    );
  }

  // Jina prepends a small header: "Title: ...\nURL Source: ...\nMarkdown Content:\n..."
  let title = "";
  let siteName = "";
  let content = raw;
  const titleMatch = raw.match(/^Title:\s*(.+)$/m);
  if (titleMatch) title = titleMatch[1].trim();
  const sourceMatch = raw.match(/^URL Source:\s*(.+)$/m);
  if (sourceMatch) {
    try {
      siteName = new URL(sourceMatch[1].trim()).hostname.replace(/^www\./, "");
    } catch {}
  }
  const splitIdx = raw.indexOf("Markdown Content:");
  if (splitIdx >= 0) content = raw.slice(splitIdx + "Markdown Content:".length).trim();

  if (!title) title = siteName || "Untitled article";
  if (!siteName) {
    try {
      siteName = new URL(url).hostname.replace(/^www\./, "");
    } catch {}
  }

  const wordCount = content.split(/\s+/).filter(Boolean).length;
  if (wordCount < 80) {
    throw new Error("Extracted content is too short to summarize meaningfully.");
  }
  return { title, siteName, content, wordCount };
}

async function callOpenRouter(opts: {
  system: string;
  user: string;
  maxTokens?: number;
}): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY not configured");
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "openai/gpt-4o-mini",
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ],
      max_tokens: opts.maxTokens ?? 2500,
    }),
  });
  if (!res.ok) {
    if (res.status === 429) throw new Error("Rate limit reached. Please try again in a moment.");
    if (res.status === 402) throw new Error("OpenRouter credits exhausted.");
    throw new Error(`OpenRouter error (${res.status}): ${await res.text()}`);
  }
  const json = (await res.json()) as any;
  return json.choices?.[0]?.message?.content ?? "";
}

const SUMMARY_SYSTEM = `You are an expert reader producing rich, well-structured article summaries.
Use ONLY information actually present in the article — never invent facts.
Output clean markdown with these sections:

## TL;DR
3-4 punchy sentences capturing the essence.

## Concise Summary
A tight 2-paragraph summary (~150 words).

## Detailed Summary
4-6 paragraphs walking through the article's argument, evidence, and structure with concrete specifics.

## Key Takeaways
6-10 bullets, each 1-2 sentences with concrete details.

## Notable Quotes
2-4 short verbatim quotes (only if the article contains them).

## Why It Matters
2-3 sentences on implications or context.`;

export const summarizeArticle = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => UrlSchema.parse(d))
  .handler(async ({ data }) => {
    const url = normalizeUrl(data.url);
    if (!url) throw new Error("Please enter a valid URL.");

    const article = await extractArticle(url);
    const summary = await callOpenRouter({
      system: SUMMARY_SYSTEM,
      user: `Article title: ${article.title}\nSource: ${article.siteName}\n\nARTICLE CONTENT:\n${article.content.slice(0, 50000)}`,
      maxTokens: 3000,
    });
    return {
      meta: {
        url,
        title: article.title,
        siteName: article.siteName,
        wordCount: article.wordCount,
      },
      summary,
      content: article.content,
    };
  });

const ChatSchema = z.object({
  content: z.string().min(1).max(200000),
  title: z.string().max(500).optional(),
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

function selectChunks(text: string, question: string, maxChars = 12000): string {
  if (text.length <= maxChars) return text;
  const chunkSize = 1500;
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += chunkSize) chunks.push(text.slice(i, i + chunkSize));
  const terms = question.toLowerCase().split(/\W+/).filter((t) => t.length > 3);
  const scored = chunks.map((c, idx) => {
    const lc = c.toLowerCase();
    let score = 0;
    for (const t of terms) score += lc.split(t).length - 1;
    return { idx, c, score };
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const picked: { idx: number; c: string }[] = [];
  let total = 0;
  for (const s of scored) {
    if (total + s.c.length > maxChars) continue;
    picked.push(s);
    total += s.c.length;
  }
  picked.sort((a, b) => a.idx - b.idx);
  return picked.map((p) => p.c).join("\n...\n");
}

export const chatAboutArticle = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ChatSchema.parse(d))
  .handler(async ({ data }) => {
    const lastUser = [...data.messages].reverse().find((m) => m.role === "user");
    const question = lastUser?.content ?? "";
    const context = selectChunks(data.content, question);
    const system = `You are an insightful assistant for an online article. Two knowledge sources:

1. The article content (PRIMARY — always prioritize for anything about what the article says).
2. Your general world knowledge (SECONDARY — for background, definitions, related context).

Rules:
- Ground claims about the article in its actual text; quote short snippets when useful.
- You MAY enrich answers with relevant outside knowledge when it genuinely helps. Mark it ("For context," / "Beyond the article,").
- NEVER invent claims about the article. If asked something not in it, say so and provide accurate outside info.
- Format with markdown for readability.

${data.title ? `Article: ${data.title}\n\n` : ""}ARTICLE CONTENT:\n${context}`;

    const key = process.env.OPENROUTER_API_KEY;
    if (!key) throw new Error("OPENROUTER_API_KEY not configured");
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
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
    return { reply: json.choices?.[0]?.message?.content ?? "No response." };
  });

const StudySchema = z.object({
  content: z.string().min(1).max(200000),
  title: z.string().max(500).optional(),
  kind: z.enum(["notes", "takeaways", "cheatsheet"]),
});

const STUDY_PROMPTS: Record<string, string> = {
  notes: `Create comprehensive STUDY NOTES from the article. Clean markdown a student can revise from:
## Topic Overview
2-3 sentence framing.
## Key Concepts
6-10 ### sub-sections; each: 2-4 sentence explanation + bullet list of supporting facts.
## Definitions
Bullet list: **Term** — definition.
## Important Examples / Evidence
Bullets of concrete examples/data from the article.
## Summary
4-6 bullet recap.
Bold key terms. Ground in the article. No fluff.`,

  takeaways: `Extract the KEY TAKEAWAYS from the article. Output:
## Top Takeaways
8-12 numbered items, each one short title in **bold** + 1-2 sentence explanation grounded in the article.
## Action Items
3-6 bullets the reader should DO based on the article.
## In One Line
A single sentence capturing the article's core message.`,

  cheatsheet: `Create a one-page CHEAT SHEET from the article. Dense, scannable markdown:
# <Catchy short title>
## Core Idea
1-2 sentences.
## Must-Know Facts
8-12 ultra-short bullets (<15 words each).
## Key Terms
**Term** — 1-line meaning.
## Frameworks / Steps / Rules
Numbered or bulleted (only if relevant).
## Common Pitfalls
3-5 bullets.
## TL;DR
One sentence.
Maximize density.`,
};

export const generateArticleStudy = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => StudySchema.parse(d))
  .handler(async ({ data }) => {
    const system = STUDY_PROMPTS[data.kind];
    const user = `${data.title ? `Article: ${data.title}\n\n` : ""}ARTICLE CONTENT:\n${data.content.slice(0, 50000)}`;
    const content = await callOpenRouter({ system, user, maxTokens: 2800 });
    return { content };
  });
