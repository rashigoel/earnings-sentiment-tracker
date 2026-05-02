#!/usr/bin/env node
/**
 * Earnings Sentiment Tracker — Prefab Dashboard Server
 * Serves a dark SSE-powered live dashboard on port 3001.
 */

import express from "express";
import cors from "cors";

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json({ limit: "2mb" }));

// ─── In-memory state ──────────────────────────────────────────────────────────

/** @type {Map<string, object>} ticker → card payload */
const cardCache = new Map();

/** @type {Set<object>} active SSE response objects */
const sseClients = new Set();

// ─── SSE helpers ──────────────────────────────────────────────────────────────

function broadcast(event) {
  const msg = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of sseClients) {
    try { res.write(msg); } catch { sseClients.delete(res); }
  }
}

// ─── Routes ───────────────────────────────────────────────────────────────────

// GET /events — SSE stream
app.get("/events", (req, res) => {
  res.set({
    "Content-Type":  "text/event-stream",
    "Cache-Control": "no-cache",
    "Connection":    "keep-alive",
    "X-Accel-Buffering": "no"
  });
  res.flushHeaders();

  // Immediate snapshot of all cards
  res.write(`data: ${JSON.stringify({ type: "init", cards: [...cardCache.values()] })}\n\n`);

  sseClients.add(res);
  req.on("close", () => sseClients.delete(res));
});

// POST /update — receive a card payload from the MCP tool
app.post("/update", (req, res) => {
  const card = req.body;
  if (!card?.ticker) return res.status(400).json({ error: "ticker required" });

  cardCache.set(card.ticker, card);
  broadcast({ type: "card", card });

  res.json({ message: "ok", clients: sseClients.size, ticker: card.ticker });
});

// GET /data — JSON snapshot of all cards
app.get("/data", (_req, res) => {
  res.json([...cardCache.values()]);
});

// DELETE /clear — wipe cache and notify all clients
app.delete("/clear", (_req, res) => {
  cardCache.clear();
  broadcast({ type: "clear" });
  res.json({ message: "cleared" });
});

// GET / — the dashboard UI (fully self-contained HTML)
app.get("/", (_req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Earnings Sentiment</title>
<style>
  /* ── Reset & root ── */
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  :root {
    --bg:       #0c0e14;
    --surface:  #141720;
    --border:   #23283a;
    --text:     #e2e8f0;
    --muted:    #6b7280;
    --accent:   #6366f1;
    --green:    #22c55e;
    --red:      #ef4444;
    --yellow:   #eab308;
    --font-mono: 'JetBrains Mono', 'Fira Code', 'Cascadia Code', ui-monospace, monospace;
    --radius:   12px;
  }

  html, body { height: 100%; }

  body {
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 13px;
    line-height: 1.6;
    min-height: 100vh;
  }

  /* ── Header ── */
  header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 16px 24px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    position: sticky;
    top: 0;
    z-index: 100;
  }

  .logo {
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.5px;
    color: var(--text);
  }

  .logo span { color: var(--accent); }

  .dot {
    width: 9px; height: 9px;
    border-radius: 50%;
    background: var(--muted);
    transition: background .3s;
    flex-shrink: 0;
  }
  .dot.live { background: var(--green); box-shadow: 0 0 8px var(--green); }

  .conn-label { color: var(--muted); font-size: 11px; }

  header .spacer { flex: 1; }

  button#clear-btn {
    padding: 6px 14px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: 12px;
    cursor: pointer;
    transition: color .2s, border-color .2s;
  }
  button#clear-btn:hover { color: var(--red); border-color: var(--red); }

  /* ── Stats bar ── */
  #stats-bar {
    display: flex;
    gap: 0;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 0 24px;
    overflow-x: auto;
  }

  .stat-item {
    padding: 10px 20px;
    border-right: 1px solid var(--border);
    white-space: nowrap;
  }
  .stat-item:first-child { padding-left: 0; }
  .stat-item:last-child  { border-right: none; }

  .stat-label { color: var(--muted); font-size: 10px; text-transform: uppercase; letter-spacing: .08em; }
  .stat-value { color: var(--text); font-size: 18px; font-weight: 700; margin-top: 2px; }

  /* ── Main ── */
  main { padding: 24px; }

  /* ── Empty state ── */
  #empty-state {
    text-align: center;
    padding: 80px 24px;
    color: var(--muted);
  }
  #empty-state .icon { font-size: 48px; margin-bottom: 16px; opacity: .4; }
  #empty-state h2 { font-size: 16px; color: var(--text); margin-bottom: 8px; }
  #empty-state p  { font-size: 12px; max-width: 420px; margin: 0 auto 24px; line-height: 1.8; }

  .hint-box {
    display: inline-block;
    text-align: left;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px 20px;
    font-size: 11px;
    color: var(--text);
    max-width: 500px;
    line-height: 2;
  }
  .hint-box code { color: var(--accent); }

  /* ── Cards grid ── */
  #cards-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
    gap: 20px;
  }

  /* ── Card ── */
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 20px;
    animation: slideUp .35s ease both;
    transition: box-shadow .3s;
  }
  .card:hover { box-shadow: 0 0 24px rgba(99,102,241,.15); }

  @keyframes slideUp {
    from { opacity: 0; transform: translateY(20px); }
    to   { opacity: 1; transform: translateY(0); }
  }

  .card-header {
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin-bottom: 14px;
  }

  .ticker-badge {
    font-size: 15px;
    font-weight: 700;
    color: var(--accent);
    letter-spacing: .05em;
  }

  .company-name {
    font-size: 12px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* ── Sentiment bar ── */
  .sentiment-bar-wrap {
    margin-bottom: 14px;
  }

  .bar-labels {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    color: var(--muted);
    margin-bottom: 4px;
  }

  .bar-track {
    height: 8px;
    border-radius: 99px;
    background: var(--bg);
    overflow: hidden;
    display: flex;
  }

  .bar-bull   { background: var(--green); transition: width .5s ease; }
  .bar-bear   { background: var(--red);   transition: width .5s ease; }
  .bar-neutral{ background: var(--muted); transition: width .5s ease; }

  /* ── Badges ── */
  .badge-row {
    display: flex;
    gap: 8px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }

  .badge {
    padding: 2px 8px;
    border-radius: 99px;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: .04em;
  }
  .badge-bull    { background: rgba(34,197,94,.15);  color: var(--green); }
  .badge-neutral { background: rgba(107,114,128,.15); color: var(--muted); }
  .badge-bear    { background: rgba(239,68,68,.15);  color: var(--red);   }
  .badge-score   { background: rgba(99,102,241,.15); color: var(--accent); }

  /* ── Headlines ── */
  .headlines-label {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: .08em;
    color: var(--muted);
    margin-bottom: 8px;
  }

  .headlines-list {
    list-style: none;
    max-height: 160px;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--border) transparent;
  }

  .headline-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 5px 0;
    border-bottom: 1px solid var(--border);
    font-size: 11px;
  }
  .headline-item:last-child { border-bottom: none; }

  .h-dot {
    width: 7px; height: 7px;
    border-radius: 50%;
    margin-top: 4px;
    flex-shrink: 0;
  }
  .h-dot.positive { background: var(--green); }
  .h-dot.negative { background: var(--red); }
  .h-dot.neutral  { background: var(--muted); }

  .h-text { color: var(--text); line-height: 1.5; }

  /* ── Card footer ── */
  .card-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
    font-size: 10px;
    color: var(--muted);
  }

  .card-footer a { color: var(--accent); text-decoration: none; }
  .card-footer a:hover { text-decoration: underline; }

  /* ── Glow on new card ── */
  .card.new-glow {
    box-shadow: 0 0 32px rgba(99,102,241,.45);
    animation: slideUp .35s ease both, glowFade 1.5s ease 0.3s both;
  }

  @keyframes glowFade {
    from { box-shadow: 0 0 32px rgba(99,102,241,.45); }
    to   { box-shadow: none; }
  }
</style>
</head>
<body>

<header>
  <div class="logo">&#9679; Earnings <span>Sentiment</span></div>
  <div class="dot" id="conn-dot"></div>
  <span class="conn-label" id="conn-label">connecting…</span>
  <div class="spacer"></div>
  <button id="clear-btn">&#x2715; Clear</button>
</header>

<div id="stats-bar">
  <div class="stat-item">
    <div class="stat-label">Tickers tracked</div>
    <div class="stat-value" id="stat-tickers">0</div>
  </div>
  <div class="stat-item">
    <div class="stat-label">Articles analysed</div>
    <div class="stat-value" id="stat-articles">0</div>
  </div>
  <div class="stat-item">
    <div class="stat-label">Avg sentiment</div>
    <div class="stat-value" id="stat-avg">—</div>
  </div>
  <div class="stat-item">
    <div class="stat-label">Last updated</div>
    <div class="stat-value" id="stat-updated" style="font-size:12px;padding-top:4px;">—</div>
  </div>
</div>

<main>
  <div id="empty-state">
    <div class="icon">&#128202;</div>
    <h2>No sentiment data yet</h2>
    <p>Run the demo agent prompt in Claude Desktop to start pushing live cards.</p>
    <div class="hint-box">
      <strong>Quick start:</strong><br/>
      1. <code>npm run start:dashboard</code> (this server)<br/>
      2. Configure MCP server in Claude Desktop<br/>
      3. Paste the demo agent prompt from the README<br/>
      4. Watch cards appear here in real time &#8594;
    </div>
  </div>
  <div id="cards-grid"></div>
</main>

<script>
  // ── State ──────────────────────────────────────────────────────────────────
  const state = new Map(); // ticker → card

  // ── DOM refs ───────────────────────────────────────────────────────────────
  const dot       = document.getElementById('conn-dot');
  const connLabel = document.getElementById('conn-label');
  const emptyState = document.getElementById('empty-state');
  const grid      = document.getElementById('cards-grid');
  const statTickers  = document.getElementById('stat-tickers');
  const statArticles = document.getElementById('stat-articles');
  const statAvg      = document.getElementById('stat-avg');
  const statUpdated  = document.getElementById('stat-updated');
  const clearBtn  = document.getElementById('clear-btn');

  // ── Helpers ────────────────────────────────────────────────────────────────

  function fmtDate(iso) {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString(undefined, { dateStyle:'short', timeStyle:'short' }); }
    catch { return iso; }
  }

  function sentimentColor(s) {
    if (s === 'positive') return 'positive';
    if (s === 'negative') return 'negative';
    return 'neutral';
  }

  function pct(n) { return Math.round((n ?? 0) * 100); }

  // ── Render a single card ────────────────────────────────────────────────────

  function renderCard(card, isNew = false) {
    const { ticker, company, articles = [], stats = {}, pushed_at } = card;
    const bull     = pct(stats.bullRatio);
    const bear     = pct(stats.bearRatio);
    const neutral  = 100 - bull - bear;
    const avgScore = typeof stats.avgScore === 'number' ? stats.avgScore.toFixed(2) : '—';
    const top5     = [...articles].slice(0, 5);
    const firstUrl = articles.find(a => a.url)?.url ?? '#';

    const headlineItems = top5.map(a => \`
      <li class="headline-item">
        <span class="h-dot \${sentimentColor(a.sentiment)}"></span>
        <span class="h-text">\${escHtml(a.headline ?? '(no title)')}</span>
      </li>\`).join('');

    const cardHtml = \`
      <div class="card \${isNew ? 'new-glow' : ''}" id="card-\${ticker}">
        <div class="card-header">
          <span class="ticker-badge">\${escHtml(ticker)}</span>
          <span class="company-name">\${escHtml(company ?? '')}</span>
        </div>

        <div class="sentiment-bar-wrap">
          <div class="bar-labels">
            <span>&#9650; Bull \${bull}%</span>
            <span>&#9650;&#9660; Neutral \${neutral}%</span>
            <span>\${bear}% Bear &#9660;</span>
          </div>
          <div class="bar-track">
            <div class="bar-bull"    style="width:\${bull}%"></div>
            <div class="bar-neutral" style="width:\${neutral}%"></div>
            <div class="bar-bear"    style="width:\${bear}%"></div>
          </div>
        </div>

        <div class="badge-row">
          <span class="badge badge-bull">&#9650; \${stats.positive ?? 0} Bull</span>
          <span class="badge badge-neutral">&#9472; \${stats.neutral ?? 0} Neutral</span>
          <span class="badge badge-bear">&#9660; \${stats.negative ?? 0} Bear</span>
          <span class="badge badge-score">Score \${avgScore}</span>
        </div>

        <div class="headlines-label">Recent headlines</div>
        <ul class="headlines-list">\${headlineItems || '<li class="headline-item"><span class="h-text" style="color:var(--muted)">No headlines yet</span></li>'}</ul>

        <div class="card-footer">
          <span>Fetched \${fmtDate(pushed_at)}</span>
          <a href="\${firstUrl}" target="_blank" rel="noopener">&#8599; Source</a>
        </div>
      </div>\`;

    const existing = document.getElementById('card-' + ticker);
    if (existing) {
      existing.outerHTML = cardHtml;
    } else {
      grid.insertAdjacentHTML('afterbegin', cardHtml);
    }
  }

  function escHtml(s) {
    return String(s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;')
      .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // ── Update global stats bar ─────────────────────────────────────────────────

  function updateStats() {
    const cards = [...state.values()];
    const totalArticles = cards.reduce((s, c) => s + (c.articles?.length ?? 0), 0);
    const avgScores = cards
      .map(c => c.stats?.avgScore)
      .filter(v => typeof v === 'number');
    const overallAvg = avgScores.length
      ? (avgScores.reduce((a, b) => a + b, 0) / avgScores.length).toFixed(2)
      : '—';
    const lastPush = cards
      .map(c => c.pushed_at)
      .filter(Boolean)
      .sort()
      .at(-1);

    statTickers.textContent  = state.size;
    statArticles.textContent = totalArticles;
    statAvg.textContent      = overallAvg;
    statUpdated.textContent  = fmtDate(lastPush);

    emptyState.style.display = state.size === 0 ? 'block' : 'none';
  }

  // ── SSE connection ──────────────────────────────────────────────────────────

  let es;

  function connect() {
    if (es) { es.close(); }
    es = new EventSource('/events');

    es.onopen = () => {
      dot.classList.add('live');
      connLabel.textContent = 'live';
    };

    es.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }

      if (msg.type === 'init') {
        state.clear();
        grid.innerHTML = '';
        for (const card of msg.cards) {
          state.set(card.ticker, card);
          renderCard(card, false);
        }
      } else if (msg.type === 'card') {
        const isNew = !state.has(msg.card.ticker);
        state.set(msg.card.ticker, msg.card);
        renderCard(msg.card, isNew);
      } else if (msg.type === 'clear') {
        state.clear();
        grid.innerHTML = '';
      }
      updateStats();
    };

    es.onerror = () => {
      dot.classList.remove('live');
      connLabel.textContent = 'reconnecting…';
      setTimeout(connect, 3000);
    };
  }

  connect();

  // ── Clear button ───────────────────────────────────────────────────────────

  clearBtn.addEventListener('click', async () => {
    if (!confirm('Clear all cards?')) return;
    await fetch('/clear', { method: 'DELETE' });
  });
</script>
</body>
</html>`);
});

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`✓ Earnings Sentiment Dashboard running at http://localhost:${PORT}`);
  console.log(`  GET  /        → live dashboard`);
  console.log(`  GET  /events  → SSE stream`);
  console.log(`  POST /update  → push card (MCP tool)`);
  console.log(`  GET  /data    → JSON snapshot`);
  console.log(`  DEL  /clear   → wipe cache`);
});
