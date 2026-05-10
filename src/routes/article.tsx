import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactElement } from "react";
import {
  Sparkles,
  Loader2,
  AlertCircle,
  Send,
  Trash2,
  MessageSquare,
  Copy,
  Check,
  Download,
  Printer,
  Sun,
  Moon,
  History,
  FileText,
  ListChecks,
  ScrollText,
  Globe,
  Link as LinkIcon,
  X,
  Youtube,
} from "lucide-react";
import {
  summarizeArticle,
  chatAboutArticle,
  generateArticleStudy,
} from "@/lib/article.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/article")({
  head: () => ({
    meta: [
      { title: "Article Summarizer — Notes, Takeaways & Chat" },
      {
        name: "description",
        content:
          "Paste any article or website URL to get clean summaries, study notes, key takeaways, cheat sheets, and chat with the content.",
      },
    ],
  }),
  component: ArticlePage,
});

/* ---------- markdown renderer (mirrors index.tsx) ---------- */
function renderMarkdown(md: string) {
  const lines = md.split("\n");
  const out: ReactElement[] = [];
  let listBuf: string[] = [];
  const flush = () => {
    if (listBuf.length) {
      out.push(
        <ul key={`ul-${out.length}`} className="my-3 ml-5 list-disc space-y-1.5 text-foreground/90">
          {listBuf.map((l, i) => (
            <li key={i} dangerouslySetInnerHTML={{ __html: inline(l) }} />
          ))}
        </ul>,
      );
      listBuf = [];
    }
  };
  const inline = (s: string) =>
    s
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.+?)\*/g, "<em>$1</em>")
      .replace(/`(.+?)`/g, '<code class="rounded bg-muted px-1.5 py-0.5 text-xs">$1</code>');
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (/^#{1,6}\s/.test(line)) {
      flush();
      const level = line.match(/^#+/)![0].length;
      const text = line.replace(/^#+\s/, "");
      const cls =
        level === 1
          ? "mt-6 text-2xl font-bold text-foreground"
          : level === 2
            ? "mt-6 mb-2 text-xl font-bold tracking-tight bg-gradient-to-r from-primary to-[oklch(0.62_0.24_295)] bg-clip-text text-transparent"
            : "mt-4 text-base font-semibold text-foreground";
      out.push(<h3 key={idx} className={cls} dangerouslySetInnerHTML={{ __html: inline(text) }} />);
    } else if (/^[-*]\s+/.test(line)) {
      listBuf.push(line.replace(/^[-*]\s+/, ""));
    } else if (/^>\s+/.test(line)) {
      flush();
      out.push(
        <blockquote
          key={idx}
          className="my-3 border-l-2 border-primary/60 pl-4 italic text-foreground/80"
          dangerouslySetInnerHTML={{ __html: inline(line.replace(/^>\s+/, "")) }}
        />,
      );
    } else if (line === "") {
      flush();
    } else {
      flush();
      out.push(
        <p
          key={idx}
          className="my-2 leading-relaxed text-foreground/85"
          dangerouslySetInnerHTML={{ __html: inline(line) }}
        />,
      );
    }
  });
  flush();
  return out;
}

type ChatMsg = { role: "user" | "assistant"; content: string };
type Kind = "notes" | "takeaways" | "cheatsheet";
type Tab = "summary" | "notes" | "takeaways" | "cheatsheet" | "chat";

type HistoryItem = {
  id: string;
  url: string;
  title: string;
  siteName: string;
  summary: string;
  content: string;
  wordCount: number;
  createdAt: number;
};

const HISTORY_KEY = "tubebrief.article-history.v1";
const THEME_KEY = "tubebrief.theme";

function loadHistory(): HistoryItem[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
  } catch {
    return [];
  }
}
function saveHistoryItem(item: HistoryItem) {
  const cur = loadHistory().filter((h) => h.id !== item.id);
  const next = [item, ...cur].slice(0, 30);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  return next;
}

function downloadFile(filename: string, content: string, mime = "text/markdown") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
function printArea(elementId: string, title: string) {
  const el = document.getElementById(elementId);
  if (!el) return;
  const w = window.open("", "_blank", "width=900,height=1200");
  if (!w) return;
  const styles = `
    body { font-family: ui-sans-serif, system-ui, sans-serif; color:#111; padding:32px; line-height:1.6; max-width:780px; margin:0 auto; }
    h1 { font-size:28px; margin:0 0 8px; }
    h2 { font-size:22px; margin-top:24px; color:#b91c1c; border-bottom:1px solid #eee; padding-bottom:4px; }
    h3 { font-size:17px; margin-top:18px; }
    p { margin:8px 0; } ul { padding-left:22px; } li { margin:4px 0; }
    blockquote { border-left:3px solid #b91c1c; padding-left:12px; color:#444; font-style:italic; }
    code { background:#f3f4f6; padding:1px 5px; border-radius:4px; font-size:.9em; }
  `;
  w.document.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>${styles}</style></head><body><h1>${title}</h1>${el.innerHTML}<script>window.onload=()=>window.print();</script></body></html>`,
  );
  w.document.close();
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 gap-1.5 no-print"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {}
      }}
    >
      {done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {done ? "Copied" : label}
    </Button>
  );
}

function ArticlePage() {
  const [url, setUrl] = useState("");
  const summarize = useServerFn(summarizeArticle);
  const chat = useServerFn(chatAboutArticle);
  const study = useServerFn(generateArticleStudy);

  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const [displayedSummary, setDisplayedSummary] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);

  const [tab, setTab] = useState<Tab>("summary");
  const [study_, setStudy] = useState<Record<Kind, string>>({
    notes: "",
    takeaways: "",
    cheatsheet: "",
  });
  const [studyLoading, setStudyLoading] = useState<Kind | null>(null);
  const [studyError, setStudyError] = useState<string | null>(null);

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("dark");

  useEffect(() => {
    const saved = (localStorage.getItem(THEME_KEY) as "light" | "dark") || "dark";
    setTheme(saved);
    document.documentElement.classList.toggle("light", saved === "light");
    setHistory(loadHistory());
  }, []);
  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("light", next === "light");
    localStorage.setItem(THEME_KEY, next);
  };

  const mutation = useMutation({
    mutationFn: (u: string) => summarize({ data: { url: u } }),
    onSuccess: (data) => {
      setChatMessages([]);
      setDisplayedSummary("");
      setIsStreaming(true);
      setStudy({ notes: "", takeaways: "", cheatsheet: "" });
      setStudyError(null);
      setTab("summary");
      const item: HistoryItem = {
        id: data.meta.url,
        url: data.meta.url,
        title: data.meta.title,
        siteName: data.meta.siteName,
        summary: data.summary,
        content: data.content,
        wordCount: data.meta.wordCount,
        createdAt: Date.now(),
      };
      setHistory(saveHistoryItem(item));
    },
  });

  useEffect(() => {
    if (!mutation.data?.summary) return;
    const full = mutation.data.summary;
    setDisplayedSummary("");
    setIsStreaming(true);
    requestAnimationFrame(() =>
      summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
    let i = 0;
    const step = Math.max(2, Math.ceil(full.length / 600));
    const id = window.setInterval(() => {
      i = Math.min(full.length, i + step);
      setDisplayedSummary(full.slice(0, i));
      if (i >= full.length) {
        window.clearInterval(id);
        setIsStreaming(false);
        requestAnimationFrame(() =>
          summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
        );
      }
    }, 16);
    return () => window.clearInterval(id);
  }, [mutation.data?.summary]);

  const chatMutation = useMutation({
    mutationFn: (msgs: ChatMsg[]) =>
      chat({
        data: {
          content: mutation.data!.content,
          title: mutation.data!.meta.title,
          messages: msgs,
        },
      }),
    onSuccess: (res) =>
      setChatMessages((prev) => [...prev, { role: "assistant", content: res.reply }]),
  });

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages, chatMutation.isPending]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    mutation.mutate(url.trim());
  };

  const onChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = chatInput.trim();
    if (!q || chatMutation.isPending || !mutation.data?.content) return;
    const next: ChatMsg[] = [...chatMessages, { role: "user", content: q }];
    setChatMessages(next);
    setChatInput("");
    chatMutation.mutate(next);
  };

  const ensureStudy = async (kind: Kind) => {
    if (!mutation.data?.content || study_[kind] || studyLoading) return;
    setStudyLoading(kind);
    setStudyError(null);
    try {
      const res = await study({
        data: { content: mutation.data.content, title: mutation.data.meta.title, kind },
      });
      setStudy((s) => ({ ...s, [kind]: res.content }));
    } catch (e) {
      setStudyError(e instanceof Error ? e.message : "Failed to generate.");
    } finally {
      setStudyLoading(null);
    }
  };

  const switchTab = (t: Tab) => {
    setTab(t);
    if (t !== "summary" && t !== "chat") void ensureStudy(t as Kind);
  };

  const [hydrated, setHydrated] = useState<{
    meta: { url: string; title: string; siteName: string; wordCount: number };
    summary: string;
    content: string;
  } | null>(null);

  const loadFromHistory = (h: HistoryItem) => {
    setUrl(h.url);
    mutation.reset();
    chatMutation.reset();
    setChatMessages([]);
    setStudy({ notes: "", takeaways: "", cheatsheet: "" });
    setShowHistory(false);
    setHydrated({
      meta: { url: h.url, title: h.title, siteName: h.siteName, wordCount: h.wordCount },
      summary: h.summary,
      content: h.content,
    });
    setTab("summary");
    setIsStreaming(false);
    setDisplayedSummary(h.summary);
    requestAnimationFrame(() =>
      summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  const data = mutation.data ?? hydrated;

  const slug = (data?.meta.title || "article").replace(/[^\w]+/g, "-").slice(0, 60);
  const downloadCurrent = () => {
    if (!data) return;
    let content = "";
    let suffix = "";
    if (tab === "summary") {
      content = `# ${data.meta.title}\n\nSource: ${data.meta.siteName}\nURL: ${data.meta.url}\n\n${data.summary}`;
      suffix = "summary";
    } else if (tab === "chat") {
      content = chatMessages
        .map((m) => `**${m.role.toUpperCase()}:**\n\n${m.content}\n\n---`)
        .join("\n\n");
      suffix = "chat";
    } else {
      content = study_[tab as Kind] || "";
      suffix = tab;
    }
    if (!content) return;
    downloadFile(`${slug}-${suffix}.md`, content);
  };
  const printCurrent = () => printArea("article-print-area", `${data?.meta.title} — ${tab}`);

  const tabs: { id: Tab; label: string; icon: any }[] = [
    { id: "summary", label: "Summary", icon: Sparkles },
    { id: "notes", label: "Notes", icon: FileText },
    { id: "takeaways", label: "Takeaways", icon: ListChecks },
    { id: "cheatsheet", label: "Cheat Sheet", icon: ScrollText },
    { id: "chat", label: "Chat", icon: MessageSquare },
  ];

  return (
    <div
      className="relative min-h-screen overflow-hidden bg-background"
      style={{ backgroundImage: "var(--gradient-hero)" }}
    >
      <div className="pointer-events-none absolute -top-24 left-1/2 h-[500px] w-[500px] -translate-x-1/2 rounded-full bg-primary/20 blur-3xl no-print" />
      <div className="pointer-events-none absolute bottom-0 right-0 h-[400px] w-[400px] rounded-full bg-[oklch(0.62_0.24_295)]/15 blur-3xl no-print" />

      <div className="relative z-10 mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 pt-5 no-print">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg text-white"
            style={{ backgroundImage: "var(--gradient-primary)" }}
          >
            <Globe className="h-4 w-4" />
          </div>
          TubeBrief
        </div>
        <div className="flex items-center gap-1">
          <Link to="/">
            <Button variant="ghost" size="sm" className="gap-1.5">
              <Youtube className="h-4 w-4" /> Video
            </Button>
          </Link>
          <Link to="/article">
            <Button variant="secondary" size="sm" className="gap-1.5">
              <Globe className="h-4 w-4" /> Article
            </Button>
          </Link>
          <Button variant="outline" size="sm" onClick={() => setShowHistory(true)} className="gap-1.5">
            <History className="h-4 w-4" /> History
          </Button>
          <Button variant="outline" size="icon" onClick={toggleTheme} aria-label="Toggle theme">
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      <main className="relative mx-auto max-w-4xl px-4 pb-24 pt-8">
        <header className="text-center no-print">
          <div
            className="mx-auto mb-6 inline-flex h-14 w-14 items-center justify-center rounded-2xl text-white shadow-[var(--shadow-glow)]"
            style={{ backgroundImage: "var(--gradient-primary)" }}
          >
            <Globe className="h-7 w-7" />
          </div>
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-border/60 bg-card/40 px-3 py-1 text-xs text-muted-foreground backdrop-blur">
            <Sparkles className="h-3 w-3 text-primary" />
            Articles · Notes · Takeaways · Cheat Sheets · Chat
          </div>
          <h1 className="text-balance text-4xl font-bold tracking-tight text-foreground sm:text-6xl">
            Summarize any{" "}
            <span
              className="bg-clip-text text-transparent"
              style={{ backgroundImage: "var(--gradient-primary)" }}
            >
              article or website
            </span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-balance text-base text-muted-foreground sm:text-lg">
            Paste a URL — we extract the readable content (no ads, no nav, no popups) and generate
            crisp summaries, notes, takeaways and a cheat sheet. Then chat with the article.
          </p>
        </header>

        <div
          className="mt-10 rounded-2xl border border-border/50 p-2 backdrop-blur-xl no-print"
          style={{ backgroundImage: "var(--gradient-card)", boxShadow: "var(--shadow-elegant)" }}
        >
          <form onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <LinkIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Paste an article or website URL…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={mutation.isPending}
                className="h-12 w-full border-0 bg-transparent pl-9 text-base shadow-none focus-visible:ring-0"
              />
            </div>
            <Button
              type="submit"
              disabled={mutation.isPending || !url.trim()}
              className="h-12 border-0 px-6 font-semibold text-white shadow-md transition-transform hover:scale-[1.02]"
              style={{ backgroundImage: "var(--gradient-primary)" }}
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Reading
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 h-4 w-4" /> Summarize
                </>
              )}
            </Button>
          </form>
        </div>

        {mutation.isError && (
          <div className="mt-6 flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive backdrop-blur no-print">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <p>{(mutation.error as Error).message}</p>
          </div>
        )}

        {mutation.isPending && (
          <div className="mt-10 space-y-4 no-print">
            <div className="h-6 w-1/2 animate-pulse rounded bg-card/60" />
            <div className="h-4 w-3/4 animate-pulse rounded bg-card/60" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-card/60" />
            <p className="pt-2 text-center text-sm text-muted-foreground">
              Extracting clean content and crafting your summary…
            </p>
          </div>
        )}

        {data && (
          <article className="mt-12">
            <div className="flex flex-wrap items-center gap-2 no-print">
              <Badge className="border-0 text-white" style={{ backgroundImage: "var(--gradient-primary)" }}>
                {data.meta.siteName}
              </Badge>
              <Badge variant="outline" className="border-border/60">
                {data.meta.wordCount.toLocaleString()} words
              </Badge>
              <a
                href={data.meta.url}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-muted-foreground underline-offset-2 hover:underline"
              >
                Open original ↗
              </a>
            </div>
            <h2 className="mt-3 text-3xl font-bold tracking-tight text-foreground">
              {data.meta.title}
            </h2>

            <div className="mt-8 flex flex-wrap gap-1.5 no-print">
              {tabs.map((t) => {
                const Icon = t.icon;
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => switchTab(t.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all ${
                      active
                        ? "border-transparent text-white shadow-md"
                        : "border-border/60 bg-card/40 text-foreground/70 hover:bg-card/70 hover:text-foreground"
                    }`}
                    style={active ? { backgroundImage: "var(--gradient-primary)" } : undefined}
                  >
                    <Icon className="h-3.5 w-3.5" /> {t.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2 no-print">
              <CopyButton
                text={
                  tab === "summary"
                    ? data.summary
                    : tab === "chat"
                      ? chatMessages.map((m) => `${m.role}: ${m.content}`).join("\n\n")
                      : study_[tab as Kind] || ""
                }
                label="Copy"
              />
              <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={downloadCurrent}>
                <Download className="h-3.5 w-3.5" /> Download .md
              </Button>
              <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={printCurrent}>
                <Printer className="h-3.5 w-3.5" /> Save as PDF
              </Button>
            </div>

            <div
              ref={summaryRef}
              id="article-print-area"
              className="mt-4 scroll-mt-6 rounded-2xl border border-border/50 p-6 backdrop-blur-xl sm:p-10"
              style={{ backgroundImage: "var(--gradient-card)", boxShadow: "var(--shadow-elegant)" }}
            >
              {tab === "summary" && (
                <>
                  {renderMarkdown(displayedSummary || data.summary)}
                  {isStreaming && (
                    <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-pulse bg-primary align-middle" />
                  )}
                </>
              )}

              {tab !== "summary" && tab !== "chat" && (
                <StudyPanel
                  kind={tab as Kind}
                  loading={studyLoading === tab}
                  error={studyError}
                  raw={study_[tab as Kind]}
                />
              )}

              {tab === "chat" && (
                <ChatPanel
                  messages={chatMessages}
                  pending={chatMutation.isPending}
                  error={chatMutation.error as Error | null}
                  input={chatInput}
                  setInput={setChatInput}
                  onSubmit={onChatSubmit}
                  onClear={() => {
                    setChatMessages([]);
                    chatMutation.reset();
                  }}
                  endRef={chatEndRef}
                />
              )}
            </div>
          </article>
        )}
      </main>

      {showHistory && (
        <div className="fixed inset-0 z-50 no-print" onClick={() => setShowHistory(false)}>
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
          <aside
            onClick={(e) => e.stopPropagation()}
            className="absolute right-0 top-0 flex h-full w-full max-w-sm flex-col border-l border-border/60 bg-card shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border/40 px-5 py-4">
              <h3 className="text-sm font-semibold">Saved articles</h3>
              <Button variant="ghost" size="icon" onClick={() => setShowHistory(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {history.length === 0 && (
                <p className="p-6 text-center text-sm text-muted-foreground">No history yet.</p>
              )}
              {history.map((h) => (
                <div
                  key={h.id + h.createdAt}
                  className="group mb-2 flex flex-col gap-1 rounded-lg border border-border/50 bg-background/40 p-2.5 transition-colors hover:bg-accent/30"
                >
                  <p className="line-clamp-2 text-xs font-medium text-foreground">{h.title}</p>
                  <p className="truncate text-[10px] text-muted-foreground">{h.siteName}</p>
                  <div className="mt-1 flex gap-2">
                    <button
                      onClick={() => loadFromHistory(h)}
                      className="text-[10px] font-medium text-primary hover:underline"
                    >
                      Open
                    </button>
                    <button
                      onClick={() =>
                        downloadFile(
                          `${h.title.replace(/[^\w]+/g, "-").slice(0, 60)}-summary.md`,
                          `# ${h.title}\n\n${h.summary}`,
                        )
                      }
                      className="text-[10px] font-medium text-primary hover:underline"
                    >
                      Download
                    </button>
                    <button
                      onClick={() => {
                        const next = history.filter(
                          (x) => !(x.id === h.id && x.createdAt === h.createdAt),
                        );
                        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
                        setHistory(next);
                      }}
                      className="text-[10px] font-medium text-destructive hover:underline"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function StudyPanel({
  kind,
  loading,
  error,
  raw,
}: {
  kind: Kind;
  loading: boolean;
  error: string | null;
  raw: string;
}) {
  if (loading)
    return (
      <div className="flex flex-col items-center gap-3 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        Generating {kind}…
      </div>
    );
  if (error)
    return (
      <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
        <AlertCircle className="mt-0.5 h-4 w-4" /> {error}
      </div>
    );
  if (!raw) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return <div>{renderMarkdown(raw)}</div>;
}

function ChatPanel({
  messages,
  pending,
  error,
  input,
  setInput,
  onSubmit,
  onClear,
  endRef,
}: {
  messages: ChatMsg[];
  pending: boolean;
  error: Error | null;
  input: string;
  setInput: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClear: () => void;
  endRef: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div>
      <div className="flex items-center justify-between pb-3">
        <p className="text-xs text-muted-foreground">
          Grounded in the article · enriched with world knowledge
        </p>
        {messages.length > 0 && (
          <Button variant="ghost" size="sm" onClick={onClear} className="h-8 gap-1.5">
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </Button>
        )}
      </div>

      <div className="max-h-[520px] space-y-4 overflow-y-auto pr-1">
        {messages.length === 0 && !pending && (
          <div className="space-y-3 text-sm text-muted-foreground">
            <p>Try one of these:</p>
            <div className="flex flex-wrap gap-2">
              {[
                "What's the main argument?",
                "Explain this in simpler terms",
                "What evidence is used?",
                "Give me 5 study questions",
              ].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setInput(s)}
                  className="rounded-full border border-border/60 bg-background/40 px-3 py-1.5 text-xs text-foreground/80 backdrop-blur transition-all hover:border-primary/60 hover:bg-primary/10 hover:text-foreground"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div
              className={
                m.role === "user"
                  ? "max-w-[85%] rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm leading-relaxed text-white shadow-md"
                  : "group max-w-[90%] rounded-2xl rounded-tl-sm border border-border/40 bg-background/40 px-4 py-3 text-sm leading-relaxed text-foreground backdrop-blur"
              }
              style={m.role === "user" ? { backgroundImage: "var(--gradient-primary)" } : undefined}
            >
              {m.role === "assistant" ? (
                <>
                  <div className="space-y-1">{renderMarkdown(m.content)}</div>
                  <div className="mt-2 flex justify-end no-print">
                    <CopyButton text={m.content} label="Copy reply" />
                  </div>
                </>
              ) : (
                m.content
              )}
            </div>
          </div>
        ))}

        {pending && (
          <div className="flex justify-start">
            <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-sm border border-border/40 bg-background/40 px-4 py-3 backdrop-blur">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.3s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.15s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary" />
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5" /> {error.message}
          </div>
        )}

        <div ref={endRef} />
      </div>

      <form onSubmit={onSubmit} className="mt-4 flex gap-2 no-print">
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask a question…"
          disabled={pending}
          className="h-11 flex-1 border-border/50 bg-background/50"
        />
        <Button
          type="submit"
          disabled={pending || !input.trim()}
          className="h-11 border-0 text-white"
          size="icon"
          style={{ backgroundImage: "var(--gradient-primary)" }}
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </form>
    </div>
  );
}
