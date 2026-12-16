# substack-mcp

**Fast, zero-API-key pure-HTTP Substack Newsletters, Posts, Leaderboards, Search & Author Profiles CLI, ESM SDK, and Local Stdio MCP Server — with clean Markdown extraction.**

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-buffq-substack-mcp-5318c082/badge.svg)](https://www.tensorblock.co/mcp/servers/github-buffq-substack-mcp-5318c082)

[![npm version](https://img.shields.io/npm/v/%40buffq%2Fsubstack-mcp.svg)](https://www.npmjs.com/package/@buffq/substack-mcp)
[![CI](https://github.com/buffq/substack-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/buffq/substack-mcp/actions/workflows/ci.yml)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Zero Browser](https://img.shields.io/badge/runtime-pure--HTTP%20%7C%20zero%20browser-0ea5e9.svg)](#architecture)
[![Glama MCP Server](https://glama.ai/mcp/servers/buffq/substack-mcp/badges/score.svg)](https://glama.ai/mcp/servers/buffq/substack-mcp)

[English](./README.md) | [简体中文](./README_CN.md)

Read any **Substack newsletter** — both `*.substack.com` subdomains AND **custom domains** (`magazine.sebastianraschka.com`, `www.lennysnewsletter.com`, `newsletter.semianalysis.com`, `newsletter.pragmaticengineer.com`, `www.oneusefulthing.org`) — convert articles to **publication-grade Markdown + plain text + deduplicated outbound links** via streaming `htmlparser2`, explore all **35 official paid bestseller leaderboards**, search globally across posts & writers, and inspect writer subscriber profiles — **100% locally in < 2 seconds with zero API keys and zero headless browsers**.

---

## Architecture

```mermaid
flowchart LR
    U["AI Agent / Claude / Cursor / Antigravity / CLI / SDK"] --> M["Zero-Dep Stdio MCP Server & CLI"]
    M --> H["Pure-HTTP SubstackHttpClient (SSRF Guard · Retry/Backoff · Cursor Pagination)"]
    H --> A1["/api/v1/archive (2026 cursor pagination · custom domains)"]
    H --> A2["/api/v1/posts/{slug} & /comments"]
    H --> A3["/api/v1/category/leaderboard/{id}/paid & /categories"]
    H --> A4["/api/v1/top/search & /user/{handle}/public_profile"]
    A1 --> P["Streaming htmlparser2 Markdown & Outbound Links Engine"]
    A2 --> P
    A3 --> Z["Strict Zod Schemas (Post · Publication · Author · Comment)"]
    A4 --> Z
    P --> Z
    Z --> O["Validated JSON / Markdown / Table / MCP structuredContent"]
```

---

## Key Capabilities

- **Zero API Key, Zero Browser, 2 Runtime Dependencies (`htmlparser2` + `zod`)**: Runs in `< 100 MB` RAM with sub-second latency.
- **2026 Cursor Pagination & Custom Domain Parity**: Automatically handles Substack's 2026 cursor-based `/api/v1/archive?sort=new&limit=N&cursor=...` (avoiding the HTTP 400 `offset` pitfall) identically across `*.substack.com` and custom-domain newsletters.
- **Streaming `htmlparser2` Markdown Engine**: Converts `body_html` into crisp GitHub-flavored Markdown (`bodyMarkdown`), clean plain text (`bodyText`), estimated reading time (`readingTimeMinutes`), and deduplicated editorial `outboundLinks` — automatically stripping Substack subscribe widgets, image-zoom buttons, SVG icons, and `utm_*` tracking noise.
- **All 35 Official Substack Categories + Paid Leaderboards**: Instant offline category slug-to-ID resolution (`technology` -> `4`, `business` -> `62`, `finance` -> `153`, `us-politics` -> `76739`, `science` -> `134`, `climate` -> `15414`, etc.) and paginated paid bestseller leaderboards with subscriber-tier signals (`rankingDetail`, `freeSubscriberOrderOfMagnitude`, `bestsellerTier`).
- **Hardened SSRF Protection**: Strictly enforces HTTPS-only public domains, rejects `localhost`, IPv4/IPv6/decimal/hex literals, `.local`/`.internal`/cloud metadata hosts, and re-validates every HTTP redirect target.

---

## 5-Second Quickstart

Requires **Node.js >= 20**. No API keys, no cookies, no browser downloads.

```bash
# List all 35 official Substack categories (instant offline)
npx -y @buffq/substack-mcp categories

# Fetch top paid Technology newsletters with subscriber-tier signals
npx -y @buffq/substack-mcp leaderboard technology --limit 10

# Fetch latest posts from any custom-domain or *.substack.com newsletter
npx -y @buffq/substack-mcp posts magazine.sebastianraschka.com --limit 5
npx -y @buffq/substack-mcp posts www.lennysnewsletter.com --sort top --limit 5

# Extract a full Substack article as clean Markdown + outbound links
npx -y @buffq/substack-mcp post https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on --format markdown

# Global search across Substack posts and writers
npx -y @buffq/substack-mcp search "AI agents" --limit 10

# Inspect a writer's public profile & subscriber stats
npx -y @buffq/substack-mcp author semianalysis
```

Or install globally / locally:

```bash
npm install -g @buffq/substack-mcp
# or inside a Node.js project
npm install @buffq/substack-mcp
```

---

## Local MCP Server (Claude Desktop, Cursor, Windsurf, Antigravity)

`substack-mcp serve` runs a **zero-dependency JSON-RPC 2.0 stdio MCP server** (`2025-03-26` & `2024-11-05`) completely locally — **no API key needed**.

### Claude Desktop (`claude_desktop_config.json`) / Cursor (`.cursor/mcp.json`) / Antigravity

```json
{
  "mcpServers": {
    "substack": {
      "command": "npx",
      "args": ["-y", "@buffq/substack-mcp", "serve"]
    }
  }
}
```

### Exposed MCP Tools (5)

All 5 tools are read-only with strict JSON Schemas and MCP `annotations`:

| Tool | Description | Key Parameters |
|---|---|---|
| `get_publication_posts` | Fetch latest or top posts from any Substack (`*.substack.com` or custom domain) with optional full Markdown bodies & comments | `publication`, `sort`, `limit`, `audience`, `keywords`, `sinceDate`, `includeFullContent`, `includeComments` |
| `get_post_content` | Fetch a single Substack article by URL (or `publication` + `slug`) as clean Markdown, plain text, deduplicated outbound links & comments | `url`, `publication`, `slug`, `includeComments`, `maxComments`, `enrichAuthorProfile` |
| `get_category_leaderboard` | Fetch Substack paid bestseller leaderboard for any of the 35 categories with subscriber-tier signals & custom domains | `category`, `limit`, `page`, `enrichAuthorProfiles` |
| `search_substack` | Global search across Substack posts, newsletters, and writer profiles | `query`, `type` (`all\|posts\|profiles`), `limit`, `page`, `includeFullContent` |
| `get_author_profile` | Fetch a writer's public profile (subscriber counts, follower count, bestseller tier, recommendations, social links & primary publication) | `handle` |

---

## ESM SDK Usage

```javascript
import {
  getPublicationPosts,
  getPost,
  getPostComments,
  getLeaderboard,
  listCategories,
  searchSubstack,
  getAuthorProfile,
  parseSubstackHtml
} from '@buffq/substack-mcp';

// 1. Fetch latest posts from a custom-domain newsletter with full Markdown
const archive = await getPublicationPosts('magazine.sebastianraschka.com', {
  sort: 'new',
  limit: 5,
  includeFullContent: true
});
console.log(archive.posts[0].title, archive.posts[0].readingTimeMinutes, archive.posts[0].outboundLinks);

// 2. Read a single article as clean Markdown + outbound links + comments
const article = await getPost('https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on', {
  includeComments: true
});
console.log(article.bodyMarkdown);

// 3. Pull paid Technology bestseller leaderboard
const leaders = await getLeaderboard('technology', { limit: 25 });
console.log(leaders.publications.map((p) => `#${p.rank} ${p.name} (${p.freeSubscriberOrderOfMagnitude})`));

// 4. Global Substack search & author profile lookup
const found = await searchSubstack('semiconductors', { limit: 10 });
const author = await getAuthorProfile('semianalysis');
console.log(found.postCount, author.subscriberCountString, author.userLinks);
```

---

## Need Scheduled Cloud Monitoring, Bulk Datasets & Zero-Double-Billing Alerts?

`@buffq/substack-mcp` is built for fast local interactive CLI, SDK, and AI-agent workflows.

For **scheduled cloud monitoring across dozens of Substack newsletters, bulk leaderboard harvesting, n8n/Zapier automation, CSV/Excel dataset exports, and cross-run incremental deduplication** (so scheduled runs emit and bill only newly published posts at `$1.00 / 1,000 records` in 256 MB RAM):

👉 **Use our managed Apify Cloud Actor:** [ClearBid Data — Substack Newsletters, Posts & Leaderboards Scraper](https://apify.com/clearbid-data/substack-newsletters-posts-scraper)

---

## Development & Testing

```bash
npm install
npm test          # 100% offline deterministic unit + fixture + MCP protocol tests
npm run test:live # Live smoke test against public Substack JSON endpoints
```

## License

MIT © 2026 [buffq](https://github.com/buffq)
