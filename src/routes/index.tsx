import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  Youtube,
  Sparkles,
  Loader2,
  AlertCircle,
  Send,
  Trash2,
  MessageSquare,
  Zap,
  Brain,
  Clock,
  Copy,
  Check,
  Download,
  Printer,
  Sun,
  Moon,
  History,
  FileText,
  Layers,
  ListChecks,
  ScrollText,
  Globe,
  X,
} from "lucide-react";
import {
  summarizeVideo,
  chatAboutVideo,
  generateStudyMaterial,
} from "@/lib/youtube.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "TubeBrief — AI YouTube Summaries, Notes, Flashcards & Quizzes" },
      {
        name: "description",
        content:
          "Turn any YouTube video into a deep summary, study notes, flashcards, quizzes and a cheat sheet. Chat with the transcript. Export to PDF.",
      },
    ],
  }),
  component: Index,
});

/* ---------- markdown renderer ---------- */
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

/* ---------- helpers ---------- */
type ChatMsg = { role: "user" | "assistant"; content: string };
type StudyKind = "notes" | "flashcards" | "quiz" | "cheatsheet";
type Tab = "summary" | "notes" | "flashcards" | "quiz" | "cheatsheet" | "chat";

type HistoryItem = {
  id: string;
  url: string;
  title: string;
  channel: string;
  thumbnail?: string;
  summary: string;
  transcript: string;
  createdAt: number;
};

const HISTORY_KEY = "tubebrief.history.v1";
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
    body { font-family: ui-sans-serif, system-ui, sans-serif; color: #111; padding: 32px; line-height: 1.6; max-width: 780px; margin: 0 auto; }
    h1 { font-size: 28px; margin: 0 0 8px; }
    h2 { font-size: 22px; margin-top: 24px; color: #b91c1c; border-bottom: 1px solid #eee; padding-bottom: 4px; }
    h3 { font-size: 17px; margin-top: 18px; }
    p { margin: 8px 0; }
    ul { padding-left: 22px; }
    li { margin: 4px 0; }
    blockquote { border-left: 3px solid #b91c1c; padding-left: 12px; color: #444; font-style: italic; }
    code { background: #f3f4f6; padding: 1px 5px; border-radius: 4px; font-size: 0.9em; }
    .meta { color: #666; font-size: 13px; margin-bottom: 20px; }
    .card { border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px; margin: 10px 0; page-break-inside: avoid; }
    .q { font-weight: 600; }
    .a { color: #444; margin-top: 6px; }
  `;
  w.document.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>${styles}</style></head><body><h1>${title}</h1>${el.innerHTML}<script>window.onload=()=>{window.print();}</script></body></html>`,
  );
  w.document.close();
}

/* ---------- flashcard / quiz parsers ---------- */
type Flashcard = { q: string; a: string };
function parseFlashcards(text: string): Flashcard[] {
  return text
    .split(/^---+\s*$/m)
    .map((block) => {
      const q = block.match(/Q\s*[:.)]\s*([\s\S]*?)(?=\n\s*A\s*[:.)])/i)?.[1]?.trim();
      const a = block.match(/A\s*[:.)]\s*([\s\S]*?)$/i)?.[1]?.trim();
      return q && a ? { q, a } : null;
    })
    .filter(Boolean) as Flashcard[];
}

type QuizItem = {
  number: string;
  question: string;
  options: { letter: string; text: string }[];
  answer: string;
  explanation: string;
};
function parseQuiz(text: string): QuizItem[] {
  const blocks = text.split(/(?=^Q\d+\.)/m).filter((b) => /^Q\d+\./.test(b));
  return blocks.map((b) => {
    const numMatch = b.match(/^Q(\d+)\./);
    const number = numMatch?.[1] ?? "";
    const head = b.split(/\n[A-D]\)|^Answer:/m)[0];
    const question = head.replace(/^Q\d+\.\s*/, "").trim();
    const options = [...b.matchAll(/^([A-D])\)\s*(.+)$/gm)].map((m) => ({
      letter: m[1],
      text: m[2].trim(),
    }));
    const answer = b.match(/Answer:\s*(.+)/)?.[1]?.trim() ?? "";
    const explanation = b.match(/Explanation:\s*([\s\S]+?)(?=\n\s*Q\d+\.|$)/)?.[1]?.trim() ?? "";
    return { number, question, options, answer, explanation };
  });
}

/* ---------- copy button ---------- */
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

/* ============================================================ */
function Index() {
  const [url, setUrl] = useState("");
  const summarize = useServerFn(summarizeVideo);
  const chat = useServerFn(chatAboutVideo);
  const study = useServerFn(generateStudyMaterial);

  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const [displayedSummary, setDisplayedSummary] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);

  const [tab, setTab] = useState<Tab>("summary");
  const [study_, setStudy] = useState<Record<StudyKind, string>>({
    notes: "",
    flashcards: "",
    quiz: "",
    cheatsheet: "",
  });
  const [studyLoading, setStudyLoading] = useState<StudyKind | null>(null);
  const [studyError, setStudyError] = useState<string | null>(null);

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("dark");

  /* theme bootstrap */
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
      setStudy({ notes: "", flashcards: "", quiz: "", cheatsheet: "" });
      setStudyError(null);
      setTab("summary");
      const item: HistoryItem = {
        id: data.meta.id,
        url,
        title: data.meta.title,
        channel: data.meta.channel,
        thumbnail: data.meta.thumbnail,
        summary: data.summary,
        transcript: data.transcript,
        createdAt: Date.now(),
      };
      setHistory(saveHistoryItem(item));
    },
  });

  /* simulated streaming */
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
          transcript: mutation.data!.transcript,
          videoTitle: mutation.data!.meta.title,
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
    if (!q || chatMutation.isPending || !mutation.data?.transcript) return;
    const next: ChatMsg[] = [...chatMessages, { role: "user", content: q }];
    setChatMessages(next);
    setChatInput("");
    chatMutation.mutate(next);
  };

  const clearChat = () => {
    setChatMessages([]);
    chatMutation.reset();
  };

  /* generate study material on-demand */
  const ensureStudy = async (kind: StudyKind) => {
    if (!mutation.data?.transcript || study_[kind] || studyLoading) return;
    setStudyLoading(kind);
    setStudyError(null);
    try {
      const res = await study({
        data: {
          transcript: mutation.data.transcript,
          videoTitle: mutation.data.meta.title,
          kind,
        },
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
    if (t !== "summary" && t !== "chat") void ensureStudy(t as StudyKind);
  };

  // Hydrate previous summary from history (we keep it in local state)
  const [hydrated, setHydrated] = useState<{
    meta: { id: string; title: string; channel: string; thumbnail?: string };
    summary: string;
    transcript: string;
    hasTranscript: true;
  } | null>(null);

  const loadFromHistory = (h: HistoryItem) => {
    setUrl(h.url);
    mutation.reset();
    chatMutation.reset();
    setChatMessages([]);
    setStudy({ notes: "", flashcards: "", quiz: "", cheatsheet: "" });
    setShowHistory(false);
    setHydrated({
      meta: { id: h.id, title: h.title, channel: h.channel, thumbnail: h.thumbnail },
      summary: h.summary,
      transcript: h.transcript,
      hasTranscript: true,
    });
    setTab("summary");
    setIsStreaming(false);
    setDisplayedSummary(h.summary);
    requestAnimationFrame(() =>
      summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  const data = mutation.data ?? hydrated;

  /* derived */
  const flashcards = useMemo(
    () => (study_.flashcards ? parseFlashcards(study_.flashcards) : []),
    [study_.flashcards],
  );
  const quiz = useMemo(() => (study_.quiz ? parseQuiz(study_.quiz) : []), [study_.quiz]);

  /* download helpers */
  const slug = (data?.meta.title || "video").replace(/[^\w]+/g, "-").slice(0, 60);
  const downloadCurrent = () => {
    if (!data) return;
    let content = "";
    let suffix = "";
    if (tab === "summary") {
      content = `# ${data.meta.title}\n\nChannel: ${data.meta.channel}\n\n${data.summary}`;
      suffix = "summary";
    } else if (tab === "chat") {
      content = chatMessages
        .map((m) => `**${m.role.toUpperCase()}:**\n\n${m.content}\n\n---`)
        .join("\n\n");
      suffix = "chat";
    } else {
      content = study_[tab as StudyKind] || "";
      suffix = tab;
    }
    if (!content) return;
    downloadFile(`${slug}-${suffix}.md`, content);
  };

  const printCurrent = () => printArea("print-area", `${data?.meta.title} — ${tab}`);

  const tabs: { id: Tab; label: string; icon: any }[] = [
    { id: "summary", label: "Summary", icon: Sparkles },
    { id: "notes", label: "Notes", icon: FileText },
    { id: "flashcards", label: "Flashcards", icon: Layers },
    { id: "quiz", label: "Quiz", icon: ListChecks },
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

      {/* top bar */}
      <div className="relative z-10 mx-auto flex max-w-5xl items-center justify-between px-4 pt-5 no-print">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg text-white"
            style={{ backgroundImage: "var(--gradient-primary)" }}
          >
            <Youtube className="h-4 w-4" />
          </div>
          TubeBrief
        </div>
        <div className="flex items-center gap-1">
          <Link to="/">
            <Button variant="secondary" size="sm" className="gap-1.5">
              <Youtube className="h-4 w-4" /> Video
            </Button>
          </Link>
          <Link to="/article">
            <Button variant="ghost" size="sm" className="gap-1.5">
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
            <Youtube className="h-7 w-7" />
          </div>
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-border/60 bg-card/40 px-3 py-1 text-xs text-muted-foreground backdrop-blur">
            <Sparkles className="h-3 w-3 text-primary" />
            Summaries · Notes · Flashcards · Quizzes · Chat
          </div>
          <h1 className="text-balance text-4xl font-bold tracking-tight text-foreground sm:text-6xl">
            Study any{" "}
            <span
              className="bg-clip-text text-transparent"
              style={{ backgroundImage: "var(--gradient-primary)" }}
            >
              YouTube video
            </span>{" "}
            in minutes
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-balance text-base text-muted-foreground sm:text-lg">
            Generate deep summaries, study notes, flashcards, practice quizzes and cheat sheets —
            then chat with the transcript. Export everything to PDF.
          </p>
        </header>

        {/* search */}
        <div
          className="mt-10 rounded-2xl border border-border/50 p-2 backdrop-blur-xl no-print"
          style={{ backgroundImage: "var(--gradient-card)", boxShadow: "var(--shadow-elegant)" }}
        >
          <form onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row">
            <Input
              type="text"
              placeholder="Paste a YouTube link..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={mutation.isPending}
              className="h-12 flex-1 border-0 bg-transparent text-base shadow-none focus-visible:ring-0"
            />
            <Button
              type="submit"
              disabled={mutation.isPending || !url.trim()}
              className="h-12 border-0 px-6 font-semibold text-white shadow-md transition-transform hover:scale-[1.02]"
              style={{ backgroundImage: "var(--gradient-primary)" }}
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Analyzing
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 h-4 w-4" /> Summarize
                </>
              )}
            </Button>
          </form>
        </div>

        {!data && !mutation.isPending && (
          <div className="mt-8 grid gap-3 sm:grid-cols-3 no-print">
            {[
              { icon: Zap, t: "Deep summaries", d: "Structured TL;DR, breakdown & takeaways." },
              { icon: Brain, t: "Study toolkit", d: "Notes, flashcards, quizzes, cheat sheets." },
              { icon: Clock, t: "Save & export", d: "History, copy, download, print to PDF." },
            ].map(({ icon: Icon, t, d }) => (
              <div key={t} className="rounded-xl border border-border/50 bg-card/40 p-4 backdrop-blur">
                <Icon className="mb-2 h-5 w-5 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">{t}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{d}</p>
              </div>
            ))}
          </div>
        )}

        {mutation.isError && (
          <div className="mt-6 flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive backdrop-blur no-print">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <p>{(mutation.error as Error).message}</p>
          </div>
        )}

        {mutation.isPending && (
          <div className="mt-10 space-y-4 no-print">
            <div className="aspect-video w-full animate-pulse rounded-2xl bg-card/60" />
            <div className="h-4 w-3/4 animate-pulse rounded bg-card/60" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-card/60" />
            <p className="pt-2 text-center text-sm text-muted-foreground">
              Fetching transcript and crafting your summary…
            </p>
          </div>
        )}

        {data && (
          <article className="mt-12">
            {data.meta.thumbnail && (
              <div className="overflow-hidden rounded-2xl border border-border/50 shadow-[var(--shadow-elegant)] no-print">
                <img
                  src={data.meta.thumbnail}
                  alt={data.meta.title}
                  className="aspect-video w-full object-cover"
                />
              </div>
            )}
            <div className="mt-6 flex flex-wrap items-center gap-2 no-print">
              <Badge className="border-0 text-white" style={{ backgroundImage: "var(--gradient-primary)" }}>
                {data.meta.channel}
              </Badge>
              <Badge variant="outline" className="border-border/60">Transcript-based</Badge>
            </div>
            <h2 className="mt-3 text-3xl font-bold tracking-tight text-foreground">{data.meta.title}</h2>

            {/* tabs */}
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

            {/* action toolbar */}
            <div className="mt-4 flex flex-wrap items-center gap-2 no-print">
              <CopyButton
                text={
                  tab === "summary"
                    ? data.summary
                    : tab === "chat"
                      ? chatMessages.map((m) => `${m.role}: ${m.content}`).join("\n\n")
                      : study_[tab as StudyKind] || ""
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

            {/* content panels */}
            <div
              ref={summaryRef}
              id="print-area"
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
                  kind={tab as StudyKind}
                  loading={studyLoading === tab}
                  error={studyError}
                  raw={study_[tab as StudyKind]}
                  flashcards={flashcards}
                  quiz={quiz}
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
                  onClear={clearChat}
                  endRef={chatEndRef}
                />
              )}
            </div>
          </article>
        )}
      </main>

      {/* history drawer */}
      {showHistory && (
        <div className="fixed inset-0 z-50 no-print" onClick={() => setShowHistory(false)}>
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
          <aside
            onClick={(e) => e.stopPropagation()}
            className="absolute right-0 top-0 flex h-full w-full max-w-sm flex-col border-l border-border/60 bg-card shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-border/40 px-5 py-4">
              <h3 className="text-sm font-semibold">Saved summaries</h3>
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
                  className="group mb-2 flex gap-3 rounded-lg border border-border/50 bg-background/40 p-2.5 transition-colors hover:bg-accent/30"
                >
                  {h.thumbnail && (
                    <img src={h.thumbnail} alt="" className="h-14 w-24 flex-shrink-0 rounded object-cover" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-xs font-medium text-foreground">{h.title}</p>
                    <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{h.channel}</p>
                    <div className="mt-1.5 flex gap-1">
                      <button
                        onClick={() => loadFromHistory(h)}
                        className="text-[10px] font-medium text-primary hover:underline"
                      >
                        Open
                      </button>
                      <span className="text-[10px] text-muted-foreground">·</span>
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
                      <span className="text-[10px] text-muted-foreground">·</span>
                      <button
                        onClick={() => {
                          const next = history.filter((x) => !(x.id === h.id && x.createdAt === h.createdAt));
                          localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
                          setHistory(next);
                        }}
                        className="text-[10px] font-medium text-destructive hover:underline"
                      >
                        Delete
                      </button>
                    </div>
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

/* ---------- study panel ---------- */
function StudyPanel({
  kind,
  loading,
  error,
  raw,
  flashcards,
  quiz,
}: {
  kind: StudyKind;
  loading: boolean;
  error: string | null;
  raw: string;
  flashcards: Flashcard[];
  quiz: QuizItem[];
}) {
  if (loading) {
    return (
      <div className="flex flex-col items-center gap-3 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        Generating {kind}…
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
        <AlertCircle className="mt-0.5 h-4 w-4" /> {error}
      </div>
    );
  }
  if (!raw) return <p className="text-sm text-muted-foreground">Loading…</p>;

  if (kind === "flashcards") return <FlashcardsView cards={flashcards} />;
  if (kind === "quiz") return <QuizView items={quiz} />;
  return <div>{renderMarkdown(raw)}</div>;
}

function FlashcardsView({ cards }: { cards: Flashcard[] }) {
  const [flipped, setFlipped] = useState<Record<number, boolean>>({});
  if (!cards.length) return <p className="text-sm text-muted-foreground">No cards parsed.</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {cards.map((c, i) => {
        const isFlipped = flipped[i];
        return (
          <button
            key={i}
            type="button"
            onClick={() => setFlipped((f) => ({ ...f, [i]: !f[i] }))}
            className="card group flex min-h-[140px] flex-col rounded-xl border border-border/60 bg-background/40 p-4 text-left transition-all hover:border-primary/60"
          >
            <span className="text-[10px] font-semibold uppercase tracking-wide text-primary">
              {isFlipped ? "Answer" : "Question"} · #{i + 1}
            </span>
            <p className={`q mt-2 text-sm leading-relaxed ${isFlipped ? "a text-foreground/85" : "font-medium text-foreground"}`}>
              {isFlipped ? c.a : c.q}
            </p>
            <span className="mt-auto pt-3 text-[10px] text-muted-foreground group-hover:text-foreground/70">
              Click to {isFlipped ? "see question" : "reveal answer"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function QuizView({ items }: { items: QuizItem[] }) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  if (!items.length) return <p className="text-sm text-muted-foreground">No questions parsed.</p>;
  return (
    <div className="space-y-4">
      {items.map((q) => {
        const isRevealed = revealed[q.number];
        const userAns = picked[q.number];
        return (
          <div key={q.number} className="card rounded-xl border border-border/60 bg-background/40 p-4">
            <p className="text-sm font-semibold text-foreground">
              Q{q.number}. {q.question}
            </p>
            {q.options.length > 0 ? (
              <div className="mt-3 grid gap-1.5">
                {q.options.map((o) => {
                  const correct = isRevealed && o.letter === q.answer;
                  const wrong = isRevealed && userAns === o.letter && o.letter !== q.answer;
                  return (
                    <button
                      key={o.letter}
                      type="button"
                      onClick={() =>
                        setPicked((p) => ({ ...p, [q.number]: o.letter }))
                      }
                      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                        correct
                          ? "border-green-500/60 bg-green-500/10 text-foreground"
                          : wrong
                            ? "border-destructive/60 bg-destructive/10 text-foreground"
                            : userAns === o.letter
                              ? "border-primary/60 bg-primary/10"
                              : "border-border/50 hover:bg-accent/30"
                      }`}
                    >
                      <span className="font-bold">{o.letter})</span>
                      <span>{o.text}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="mt-2 text-xs italic text-muted-foreground">Short answer — try in your head, then reveal.</p>
            )}
            <div className="mt-3 flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => setRevealed((r) => ({ ...r, [q.number]: !r[q.number] }))}
              >
                {isRevealed ? "Hide answer" : "Show answer"}
              </Button>
              {isRevealed && q.options.length > 0 && (
                <span className="text-xs font-medium text-foreground/80">
                  Correct: <strong>{q.answer}</strong>
                </span>
              )}
            </div>
            {isRevealed && (
              <div className="mt-2 rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-foreground/85">
                {q.options.length === 0 && (
                  <p className="mb-1"><strong>Answer:</strong> {q.answer}</p>
                )}
                <p><strong>Why:</strong> {q.explanation}</p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------- chat panel ---------- */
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
        <p className="text-xs text-muted-foreground">Grounded in transcript · enriched with world knowledge</p>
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
                "Give me the main argument",
                "Explain the topic in more depth",
                "What background should I know?",
                "Summarise the ending",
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
