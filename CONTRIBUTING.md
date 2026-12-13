# Contributing to `@buffq/substack-mcp`

Thank you for contributing!

## Development Setup

Requires **Node.js >= 20**.

```bash
git clone https://github.com/buffq/substack-mcp.git
cd substack-mcp
npm install
npm test
```

Run the live smoke test against real public Substack JSON APIs:

```bash
npm run test:live
```

## Guidelines

- Keep runtime dependencies strictly minimal (`htmlparser2` + `zod` only).
- Use only official public unauthenticated Substack JSON endpoints — never introduce headless browsers, login cookies, or paywall bypasses.
- Never send `offset=0` to `/api/v1/archive` (always use 2026 cursor pagination via `nextCursor`).
- Maintain strict SSRF protection on every user-supplied URL and HTTP redirect target.
- Every new parser rule or feature must include deterministic offline unit tests in `tests/`.
- Run `npm test` before opening a pull request.
