# Changelog

All notable changes to `@buffq/substack-mcp` will be documented in this file.

## [1.0.0] - 2026-12-12

### Added
- Pure-HTTP Substack ESM SDK covering all 7 official unauthenticated public JSON endpoints: categories, paid leaderboards, 2026 cursor-paginated archives (both `*.substack.com` and custom domains), full post details, threaded comments, global top search, and author public profiles.
- Streaming `htmlparser2` HTML-to-Markdown & plain-text converter with Substack UI widget stripping, deduplicated editorial `outboundLinks` extraction, and reading time estimation.
- Strict SSRF URL validator rejecting non-HTTPS schemes, localhost, IPv4/IPv6 literals, internal/metadata hosts, and unsafe redirect targets.
- Strict Zod schemas (`SubstackPostSchema`, `SubstackPublicationSchema`, `SubstackAuthorProfileSchema`, `SubstackCommentSchema`, `CategorySchema`).
- Zero-dependency JSON-RPC 2.0 stdio MCP server (`2025-03-26` & `2024-11-05`) exposing 5 read-only tools: `get_publication_posts`, `get_post_content`, `get_category_leaderboard`, `search_substack`, `get_author_profile`.
- Full-featured CLI (`posts`, `post`, `leaderboard`, `categories`, `search`, `author`, `serve`) with `table`, `json`, and `markdown` output formats.
- Curated live-verified publication presets (`ai_tech`, `finance_macro`, `vc_startups`, `engineering`) and bundled 35 official Substack categories.
- Comprehensive 100% offline deterministic test suite + live network smoke verification.
