#!/usr/bin/env node
/**
 * Earnings Sentiment Tracker — MCP Server
 * Tools: fetch_earnings_news | manage_sentiment_log | push_sentiment_dashboard
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, "data");
const SENTIMENT_LOG = join(DATA_DIR, "sentiment_log.json");
const NEWSAPI_BASE = "https://newsapi.org/v2/everything";
const DASHBOARD_URL = "http://localhost:3001/update";

// ─── Filesystem helpers ───────────────────────────────────────────────────────

async function ensureDataDir() {
  if (!existsSync(DATA_DIR)) await mkdir(DATA_DIR, { recursive: true });
}

async function loadLog() {
  await ensureDataDir();
  if (!existsSync(SENTIMENT_LOG)) return {};
  try {
    return JSON.parse(await readFile(SENTIMENT_LOG, "utf-8"));
  } catch {
    return {};
  }
}

async function saveLog(data) {
  await ensureDataDir();
  await writeFile(SENTIMENT_LOG, JSON.stringify(data, null, 2), "utf-8");
}

// ─── Sentiment heuristic ──────────────────────────────────────────────────────
// 40+ financial keywords split into positive/negative buckets

const POSITIVE_WORDS = [
  "beats", "beat", "exceeds", "exceeded", "surge", "surged", "surging",
  "record", "raised", "upgrade", "upgraded", "outperform", "rally", "rallied",
  "growth", "gain", "gains", "profit", "profits", "bullish", "positive",
  "strong", "stronger", "boost", "boosted", "expansion", "expanding",
  "increase", "increased", "revenue", "revenues", "upside", "breakthrough",
  "momentum", "soars", "soar", "soaring", "excellent", "outstanding",
  "impressive", "accelerating", "record-breaking", "blowout", "smashed",
  "topped", "ahead", "robust", "resilient", "outpaced", "milestone"
];

const NEGATIVE_WORDS = [
  "misses", "missed", "miss", "slump", "slumped", "slumping", "cut", "cuts",
  "loss", "losses", "decline", "declined", "declining", "downgrade",
  "downgraded", "underperform", "bearish", "negative", "weak", "weaker",
  "contraction", "contracting", "fall", "falling", "drop", "dropped",
  "disappointing", "disappointed", "warning", "warnings", "layoffs",
  "deficit", "debt", "below", "concerns", "risk", "risks", "slowdown",
  "slowing", "crash", "tumble", "tumbles", "plunge", "plunges", "headwind",
  "headwinds", "uncertainty", "volatile", "volatility", "shortfall",
  "writedown", "impairment", "lawsuit", "recall", "scandal"
];

function scoreText(text) {
  const lower = (text ?? "").toLowerCase();
  let pos = 0;
  let neg = 0;
  for (const w of POSITIVE_WORDS) if (lower.includes(w)) pos++;
  for (const w of NEGATIVE_WORDS) if (lower.includes(w)) neg++;
  const total = pos + neg;
  if (total === 0) return { sentiment: "neutral", score: 0.5 };
  const score = parseFloat((pos / total).toFixed(3));
  const sentiment = score > 0.6 ? "positive" : score < 0.4 ? "negative" : "neutral";
  return { sentiment, score };
}

// ─── Wikipedia fallback ───────────────────────────────────────────────────────

async function fetchWikipediaSummary(company) {
  try {
    const normalized = company.replace(/\s+/g, "_");
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(normalized)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const d = await res.json();
    return {
      headline: `Wikipedia: ${d.title}`,
      source: "Wikipedia",
      publishedAt: new Date().toISOString(),
      url: d.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${normalized}`,
      rawText: d.extract ?? ""
    };
  } catch {
    return null;
  }
}

// ─── Server setup ─────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "earnings-sentiment-tracker",
  version: "1.0.0"
});

// ─── Tool 1: fetch_earnings_news ──────────────────────────────────────────────

server.tool(
  "fetch_earnings_news",
  [
    "Fetch recent news headlines and summaries for a given stock ticker.",
    "Uses NewsAPI (set NEWSAPI_KEY env var) or falls back to a Wikipedia stub.",
    "Returns a JSON array of { headline, source, publishedAt, url, rawText }."
  ].join(" "),
  {
    ticker:  z.string().describe("Stock ticker symbol, e.g. AAPL"),
    company: z.string().describe("Company name, e.g. Apple"),
    limit:   z.number().int().min(1).max(50).default(10).describe("Max articles to return")
  },
  async ({ ticker, company, limit }) => {
    try {
      const apiKey = process.env.NEWSAPI_KEY;
      let articles = [];

      if (apiKey) {
        // Exact phrase match on company name ensures ticker-specific results.
        // Fetch 3x and deduplicate so we reliably hit the requested limit.
        const from = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
        const params = new URLSearchParams({
          q:        `"${company}" AND (earnings OR stock OR revenue OR quarterly)`,
          sortBy:   "relevancy",
          language: "en",
          pageSize: String(Math.min(limit * 3, 100)),
          from,
          apiKey
        });
        const res = await fetch(`${NEWSAPI_BASE}?${params}`, {
          signal: AbortSignal.timeout(12000)
        });
        if (!res.ok) throw new Error(`NewsAPI ${res.status}: ${res.statusText}`);
        const body = await res.json();
        if (body.status === "error") throw new Error(`NewsAPI: ${body.message}`);

        const seen = new Set();
        articles = (body.articles ?? [])
          .filter(a => {
            if (!a.url || seen.has(a.url)) return false;
            seen.add(a.url);
            return true;
          })
          .slice(0, limit)
          .map(a => ({
            headline:    a.title        ?? "(no title)",
            source:      a.source?.name ?? "Unknown",
            publishedAt: a.publishedAt  ?? new Date().toISOString(),
            url:         a.url          ?? "",
            rawText:     [a.title, a.description, a.content].filter(Boolean).join(" ")
          }));
      } else {
        // Fallback: Wikipedia + stub
        const wiki = await fetchWikipediaSummary(company);
        if (wiki) articles.push(wiki);
        articles.push({
          headline:    `[STUB] No NEWSAPI_KEY set — register at https://newsapi.org/register`,
          source:      "Stub",
          publishedAt: new Date().toISOString(),
          url:         "https://newsapi.org/register",
          rawText:     `Stub placeholder for ${company} (${ticker}). Set the NEWSAPI_KEY environment variable to get live news.`
        });
      }

      return { content: [{ type: "text", text: JSON.stringify(articles, null, 2) }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error fetching news: ${err.message}` }] };
    }
  }
);

// ─── Tool 2: manage_sentiment_log ─────────────────────────────────────────────

server.tool(
  "manage_sentiment_log",
  [
    "Full CRUD on ./data/sentiment_log.json.",
    "append: score each article with a keyword heuristic and persist them.",
    "read: return entries for a ticker (or all tickers).",
    "delete: remove all entries for a ticker.",
    "stats: aggregated stats per ticker (total, avgScore, bullRatio, etc.)."
  ].join(" "),
  {
    operation: z.enum(["append", "read", "delete", "stats"])
                .describe("CRUD operation"),
    ticker:    z.string().optional()
                .describe("Ticker symbol — required for append/delete, optional for read/stats"),
    data:      z.string().optional()
                .describe("JSON string of articles array — required for append")
  },
  async ({ operation, ticker, data }) => {
    try {
      const log = await loadLog();

      // ── append ──
      if (operation === "append") {
        if (!ticker) return { content: [{ type: "text", text: "ticker required for append" }] };
        if (!data)   return { content: [{ type: "text", text: "data required for append" }] };

        let articles;
        try { articles = JSON.parse(data); }
        catch { return { content: [{ type: "text", text: "data must be valid JSON array" }] }; }

        const scored = articles.map(a => ({
          ...a,
          ...scoreText((a.rawText ?? "") + " " + (a.headline ?? "")),
          scoredAt: new Date().toISOString()
        }));

        if (!Array.isArray(log[ticker])) log[ticker] = [];
        log[ticker].push(...scored);
        await saveLog(log);

        return { content: [{ type: "text", text: JSON.stringify({ appended: scored.length, ticker, entries: scored }, null, 2) }] };
      }

      // ── read ──
      if (operation === "read") {
        const result = ticker ? (log[ticker] ?? []) : log;
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }

      // ── delete ──
      if (operation === "delete") {
        if (!ticker) return { content: [{ type: "text", text: "ticker required for delete" }] };
        const had = ticker in log;
        delete log[ticker];
        await saveLog(log);
        return { content: [{ type: "text", text: `${had ? "Deleted" : "No entries found for"} ${ticker}` }] };
      }

      // ── stats ──
      if (operation === "stats") {
        const targets = ticker ? [ticker] : Object.keys(log);
        const stats = {};

        for (const t of targets) {
          const entries = log[t] ?? [];
          if (entries.length === 0) {
            stats[t] = { total: 0, avgScore: 0, bullRatio: 0, bearRatio: 0, neutralRatio: 0,
                         positive: 0, negative: 0, neutral: 0, mostRecentDate: null };
            continue;
          }
          const pos = entries.filter(e => e.sentiment === "positive").length;
          const neg = entries.filter(e => e.sentiment === "negative").length;
          const neu = entries.filter(e => e.sentiment === "neutral").length;
          const avg = entries.reduce((s, e) => s + (typeof e.score === "number" ? e.score : 0.5), 0) / entries.length;
          const dates = entries.map(e => e.publishedAt ?? e.scoredAt).filter(Boolean).sort();

          stats[t] = {
            total:        entries.length,
            avgScore:     parseFloat(avg.toFixed(3)),
            bullRatio:    parseFloat((pos / entries.length).toFixed(3)),
            bearRatio:    parseFloat((neg / entries.length).toFixed(3)),
            neutralRatio: parseFloat((neu / entries.length).toFixed(3)),
            positive:     pos,
            negative:     neg,
            neutral:      neu,
            mostRecentDate: dates.at(-1) ?? null
          };
        }
        return { content: [{ type: "text", text: JSON.stringify(stats, null, 2) }] };
      }

      return { content: [{ type: "text", text: `Unknown operation: ${operation}` }] };
    } catch (err) {
      return { content: [{ type: "text", text: `Error managing sentiment log: ${err.message}` }] };
    }
  }
);

// ─── Tool 3: push_sentiment_dashboard ────────────────────────────────────────

server.tool(
  "push_sentiment_dashboard",
  [
    "HTTP POST a live card to the Prefab UI dashboard at http://localhost:3001/update.",
    "Payload: ticker, company, articles (JSON string), stats (JSON string).",
    "Returns HTTP status and number of connected SSE clients."
  ].join(" "),
  {
    ticker:   z.string().describe("Stock ticker symbol"),
    company:  z.string().describe("Company name"),
    articles: z.string().describe("JSON string of scored articles array"),
    stats:    z.string().describe("JSON string of aggregated sentiment stats for this ticker")
  },
  async ({ ticker, company, articles, stats }) => {
    try {
      let parsedArticles, parsedStats;
      try {
        parsedArticles = JSON.parse(articles);
        parsedStats    = JSON.parse(stats);
      } catch {
        return { content: [{ type: "text", text: "articles and stats must be valid JSON strings" }] };
      }

      const payload = {
        ticker,
        company,
        articles:  parsedArticles,
        stats:     parsedStats,
        pushed_at: new Date().toISOString()
      };

      const res = await fetch(DASHBOARD_URL, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify(payload),
        signal:  AbortSignal.timeout(8000)
      });

      if (!res.ok) throw new Error(`Dashboard responded ${res.status}: ${res.statusText}`);
      const body = await res.json();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({ status: res.status, clients: body.clients, message: body.message }, null, 2)
        }]
      };
    } catch (err) {
      return { content: [{ type: "text", text: `Error pushing to dashboard: ${err.message}` }] };
    }
  }
);

// ─── Connect ──────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
