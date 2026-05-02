# Earnings Sentiment Tracker

![Node.js](https://img.shields.io/badge/Node.js-22%2B-green?logo=node.js) ![MCP](https://img.shields.io/badge/MCP-stdio-blue) ![License](https://img.shields.io/badge/license-MIT-blue) ![Dashboard](https://img.shields.io/badge/dashboard-live%20SSE-purple)

A production-ready **MCP server + live dashboard** for real-time earnings news sentiment analysis. Feed it stock tickers → get keyword-scored sentiment cards pushed to a live dark dashboard via SSE.

---

### Demo 
https://www.youtube.com/watch?v=2BjwPEDuUcw

## How it works

```
Claude Desktop
     │  stdio
     ▼
mcp-server.mjs  ──[fetch_earnings_news]──▶  NewsAPI / Wikipedia fallback
     │          ──[manage_sentiment_log]──▶  data/sentiment_log.json
     │          ──[push_sentiment_dashboard]─▶  POST http://localhost:3001/update
                                                        │
                                               dashboard-server.mjs
                                               (Express + SSE)
                                                        │
                                               Browser @ localhost:3001
```

---

## Project structure

```
earnings-sentiment-tracker/
├── mcp-server.mjs          ← MCP server (3 tools, stdio transport)
├── dashboard-server.mjs    ← Express + SSE live dashboard (port 3001)
├── package.json
├── README.md
└── data/
    └── sentiment_log.json  ← auto-created on first write
```

---

## Three MCP tools

| Tool | What it does |
|------|-------------|
| `fetch_earnings_news` | Fetches headlines via NewsAPI (or Wikipedia stub if no key). Exact phrase matching per company ensures ticker-specific results. |
| `manage_sentiment_log` | Full CRUD + keyword heuristic scoring (`append` / `read` / `delete` / `stats`) persisted to a local JSON file. |
| `push_sentiment_dashboard` | HTTP POSTs a live card to the SSE dashboard. Returns connected client count. |

### Sentiment heuristic

Scores each article's `rawText` using **50+ financial keywords**:

- **Bullish:** beats, surge, record, raised, upgrade, rally, profit, outperform, boost, breakthrough, momentum, resilient, milestone…
- **Bearish:** misses, slump, cut, loss, decline, downgrade, underperform, weak, crash, plunge, headwinds, layoffs, shortfall…

`score = positive_hits / (positive_hits + negative_hits)` → above **0.6** = positive · below **0.4** = negative · else neutral.

---

## Dashboard

A fully self-contained dark UI served by Express — no build step.

- Dark `#0c0e14` theme with monospace typography
- Live SSE connection indicator (green dot = connected)
- Stats bar: tickers tracked · articles analysed · avg sentiment score · last updated
- Per-ticker cards with:
  - Bull / Neutral / Bear sentiment bar (CSS width %)
  - Article count badges
  - Top-5 headlines with colour-coded sentiment dots
  - Fetched-at timestamp + source link
- Slide-up + glow animation on new cards
- Clear button to wipe all cards

---

## Setup

### 1. Install dependencies

```bash
npm install
```

Requires **Node.js ≥ 18**.

### 2. (Optional) Get a free NewsAPI key

Register at <https://newsapi.org/register> — free for development. Without a key the server falls back to a Wikipedia stub so all three tools still work.

### 3. Start the dashboard

```bash
npm run start:dashboard
# → http://localhost:3001
```

Open <http://localhost:3001> in Chrome. You'll see the empty-state screen until data arrives.

### 4. Configure Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "earnings-sentiment-tracker": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/earnings-sentiment-tracker/mcp-server.mjs"],
      "env": {
        "NEWSAPI_KEY": "your_key_here"
      }
    }
  }
}
```

Restart Claude Desktop — the three tools will appear in the tool selector.

---

## Demo agent prompt

Paste into Claude Desktop to exercise all three tools end-to-end:

```
You are a financial research agent with access to three tools:
  • fetch_earnings_news     — fetches recent news headlines for a stock
  • manage_sentiment_log    — saves and queries a local sentiment database
  • push_sentiment_dashboard — pushes live cards to the Prefab UI dashboard

Do the following in order, using ALL THREE tools:

1. Use fetch_earnings_news to get the latest 10 news articles for each of these tickers:
   AAPL (Apple), NVDA (NVIDIA), and TSLA (Tesla).

2. For each ticker, use manage_sentiment_log (operation: "append") to score and
   persist the articles to the local sentiment log file.

3. Use manage_sentiment_log (operation: "stats") to retrieve aggregated sentiment
   stats for all three tickers.

4. For each ticker, use push_sentiment_dashboard to send the articles + stats as a
   live card to the Prefab dashboard at http://localhost:3001.

After completing all steps, summarise in 3–4 sentences which ticker has the most
bullish sentiment, which has the most bearish, and what the key headline themes are.
Confirm that all three cards are now visible on the dashboard.
```

---

## Earnings Sentiment vs. Stock Analyser

| Dimension | Stock Analyser | This MCP |
|-----------|---------------|----------|
| Input | Numbers (OHLCV, fundamentals) | Text (news headlines) |
| Method | Math / technical indicators | Keyword heuristics / NLP |
| Output | Buy/sell signals | Sentiment trend over time |
| Storage | Prices are external | Builds a local longitudinal log |
| Focus | Continuous market state | Earnings event windows |

Both signals are complementary — price data tells you *what* the stock is doing; sentiment tells you *why the narrative is shifting*.

---

## License

MIT
