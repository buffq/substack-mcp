#!/usr/bin/env node
/**
 * `substack-mcp` — Zero-Dependency Stdio MCP Server (JSON-RPC 2.0)
 *
 * Implements Model Context Protocol over stdio (protocol 2025-03-26 & 2024-11-05).
 * Runs 100% locally via pure HTTP against official public Substack JSON APIs
 * (both `*.substack.com` and custom domains) — ZERO API key, ZERO headless browser.
 */

import {
  getAuthorProfile,
  getLeaderboard,
  getPost,
  getPublicationPosts,
  searchSubstack
} from '../index.js';

export const SERVER_INFO = {
  name: 'substack-mcp',
  version: '1.0.0'
};

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

export const MCP_TOOLS = [
  {
    name: 'get_publication_posts',
    description:
      'Fetch latest or top posts from any Substack newsletter (supports `*.substack.com` subdomains AND custom domains like `magazine.sebastianraschka.com`, `www.lennysnewsletter.com`, `newsletter.semianalysis.com`, `newsletter.pragmaticengineer.com`). Uses 2026 cursor pagination, supports audience/keyword/date filters, and optionally hydrates full clean Markdown bodies, deduplicated outbound links, and top comments.',
    inputSchema: {
      type: 'object',
      required: ['publication'],
      properties: {
        publication: {
          type: 'string',
          description:
            'Substack publication subdomain, custom domain, or HTTPS URL (e.g. "magazine.sebastianraschka.com", "www.lennysnewsletter.com", "garymarcus.substack.com", or "semianalysis").'
        },
        sort: {
          type: 'string',
          enum: ['new', 'top'],
          default: 'new',
          description: 'Sort order: "new" (newest first) or "top" (most popular).'
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 15,
          description: 'Maximum number of posts to return (default 15, max 100).'
        },
        audience: {
          type: 'string',
          enum: ['all', 'everyone', 'only_paid', 'founding'],
          default: 'all',
          description: 'Optional paywall/audience filter ("all", "everyone" for free posts, "only_paid", or "founding").'
        },
        keywords: {
          type: 'string',
          description: 'Optional space/comma-separated keyword filter matched against title, subtitle, tags, and body.'
        },
        sinceDate: {
          type: 'string',
          description: 'Optional ISO-8601 date cutoff (e.g. "2026-01-01"); only return posts published on or after this date.'
        },
        includeFullContent: {
          type: 'boolean',
          default: false,
          description: 'When true, fetches full post detail for each item and converts HTML to clean Markdown (`bodyMarkdown`), plain text (`bodyText`), and deduplicated `outboundLinks`.'
        },
        includeComments: {
          type: 'boolean',
          default: false,
          description: 'When true, attaches normalized top reader comments to each post.'
        },
        maxCommentsPerPost: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          default: 10,
          description: 'Maximum comments to include per post when `includeComments` is true (default 10).'
        },
        maxMarkdownLength: {
          type: 'integer',
          minimum: 0,
          maximum: 50000,
          default: 6000,
          description: 'Optional character limit for `bodyMarkdown` per post to keep context compact (default 6000; pass 0 for full untruncated article).'
        }
      }
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true
    }
  },
  {
    name: 'get_post_content',
    description:
      'Fetch a single Substack article by full URL (or `publication` + `slug`) and extract its full clean Markdown (`bodyMarkdown`), plain text (`bodyText`), deduplicated editorial `outboundLinks`, word count, reading time, engagement metrics (reactions, comments, restacks), author bylines, tags, podcast audio URL, and optional top comments.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description:
            'Full HTTPS Substack post URL (e.g. "https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on"). Provide either `url` OR both `publication` and `slug`.'
        },
        publication: {
          type: 'string',
          description: 'Optional publication domain/subdomain when passing `slug` instead of `url`.'
        },
        slug: {
          type: 'string',
          description: 'Optional post slug (the segment after `/p/`) when passing `publication` instead of `url`.'
        },
        includeComments: {
          type: 'boolean',
          default: false,
          description: 'When true, fetches and flattens top reader comments for this post.'
        },
        maxComments: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 20,
          description: 'Maximum reader comments to return when `includeComments` is true (default 20).'
        },
        enrichAuthorProfile: {
          type: 'boolean',
          default: false,
          description: 'When true, also fetches the primary author public profile (subscriber counts & social links).'
        },
        maxMarkdownLength: {
          type: 'integer',
          minimum: 0,
          maximum: 100000,
          default: 0,
          description: 'Optional max character length for `bodyMarkdown` (0 = full untruncated Markdown).'
        }
      }
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: 'get_category_leaderboard',
    description:
      'Fetch Substack official paid bestseller leaderboards across any of the 35 categories (e.g. "technology", "business", "finance", "us-politics", "culture", "science", "climate", "news", "crypto") or numeric category IDs. Returns ranked publications with custom domains, subscriber tier signals (`rankingDetail`, `freeSubscriberOrderOfMagnitude`), bestseller tier badges, author handles, and optional full author profile enrichment.',
    inputSchema: {
      type: 'object',
      required: ['category'],
      properties: {
        category: {
          type: 'string',
          description:
            'Substack category slug (e.g. "technology", "finance", "business", "us-politics", "science", "climate", "culture", "news") or numeric category ID (e.g. "4").'
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 25,
          description: 'Maximum ranked publications to return (default 25, max 100).'
        },
        page: {
          type: 'integer',
          minimum: 0,
          maximum: 20,
          default: 0,
          description: 'Zero-based starting leaderboard page (default 0).'
        },
        enrichAuthorProfiles: {
          type: 'boolean',
          default: false,
          description: 'When true, enriches each ranked publication with the author public profile (exact subscriber counts & social links).'
        }
      }
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true
    }
  },
  {
    name: 'search_substack',
    description:
      'Run a global search across Substack posts, newsletters, and writer profiles using Substack public top-search JSON API. Optionally hydrates full clean Markdown bodies for matched posts.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: {
          type: 'string',
          description: 'Search query (e.g. "AI agents", "semiconductors", "product management", "macroeconomics").'
        },
        type: {
          type: 'string',
          enum: ['all', 'posts', 'profiles'],
          default: 'all',
          description: 'Filter search output to "all" (posts + writer profiles), "posts", or "profiles".'
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          default: 15,
          description: 'Maximum results per entity group to return (default 15, max 50).'
        },
        page: {
          type: 'integer',
          minimum: 0,
          maximum: 10,
          default: 0,
          description: 'Zero-based starting page index (default 0).'
        },
        includeFullContent: {
          type: 'boolean',
          default: false,
          description: 'When true, fetches full post Markdown content and outbound links for each matched post.'
        },
        maxMarkdownLength: {
          type: 'integer',
          minimum: 0,
          maximum: 50000,
          default: 4000,
          description: 'Optional character limit per post body when `includeFullContent` is true (default 4000).'
        }
      }
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true
    }
  },
  {
    name: 'get_author_profile',
    description:
      'Fetch a Substack writer public profile by handle (e.g. "lennyrachitsky", "semianalysis", "rasbt", "garymarcus"). Returns subscriber counts, free subscriber tier, follower count, bestseller badge tier, recommendations count, verified social links (X/Twitter, LinkedIn, GitHub, website), and primary publication details.',
    inputSchema: {
      type: 'object',
      required: ['handle'],
      properties: {
        handle: {
          type: 'string',
          description: 'Substack author handle with or without leading "@" (e.g. "semianalysis", "@lennyrachitsky").'
        }
      }
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  }
];

function okToolResult(payload) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload
  };
}

function errorToolResult(message) {
  return {
    isError: true,
    content: [{ type: 'text', text: message }]
  };
}

/**
 * Execute one MCP tool call. Accepts optional dependency overrides for deterministic offline tests.
 *
 * @param {string} name
 * @param {object} [args]
 * @param {object} [deps]
 */
export async function handleToolCall(name, args = {}, deps = {}) {
  const safeArgs = args && typeof args === 'object' ? args : {};
  const postsFn = deps.getPublicationPosts ?? getPublicationPosts;
  const postFn = deps.getPost ?? getPost;
  const leaderboardFn = deps.getLeaderboard ?? getLeaderboard;
  const searchFn = deps.searchSubstack ?? searchSubstack;
  const authorFn = deps.getAuthorProfile ?? getAuthorProfile;

  if (name === 'get_publication_posts') {
    if (!safeArgs.publication || typeof safeArgs.publication !== 'string') {
      return errorToolResult(
        'Missing required argument: publication (e.g. "magazine.sebastianraschka.com", "www.lennysnewsletter.com", or "garymarcus.substack.com")'
      );
    }
    const result = await postsFn(safeArgs.publication, {
      sort: safeArgs.sort ?? 'new',
      limit: Math.min(100, Math.max(1, Number(safeArgs.limit ?? 15))),
      audience: safeArgs.audience ?? 'all',
      keywords: safeArgs.keywords ?? '',
      sinceDate: safeArgs.sinceDate ?? null,
      includeFullContent: safeArgs.includeFullContent === true,
      includeComments: safeArgs.includeComments === true,
      maxCommentsPerPost: Math.min(50, Math.max(1, Number(safeArgs.maxCommentsPerPost ?? 10))),
      maxMarkdownLength:
        safeArgs.maxMarkdownLength !== undefined ? Math.max(0, Number(safeArgs.maxMarkdownLength)) : 6000
    });
    return okToolResult(result);
  }

  if (name === 'get_post_content') {
    const target = safeArgs.url
      ? String(safeArgs.url)
      : safeArgs.publication && safeArgs.slug
        ? { publication: String(safeArgs.publication), slug: String(safeArgs.slug) }
        : null;
    if (!target) {
      return errorToolResult(
        'Missing required argument: pass either `url` (full Substack post URL) OR both `publication` and `slug`'
      );
    }
    const post = await postFn(target, {
      includeComments: safeArgs.includeComments === true,
      maxCommentsPerPost: Math.min(100, Math.max(1, Number(safeArgs.maxComments ?? 20))),
      enrichAuthorProfile: safeArgs.enrichAuthorProfile === true,
      maxMarkdownLength:
        safeArgs.maxMarkdownLength !== undefined ? Math.max(0, Number(safeArgs.maxMarkdownLength)) : 0
    });
    return okToolResult(post);
  }

  if (name === 'get_category_leaderboard') {
    if (safeArgs.category === undefined || safeArgs.category === null || String(safeArgs.category).trim() === '') {
      return errorToolResult(
        'Missing required argument: category (e.g. "technology", "finance", "business", "science", or numeric ID like "4")'
      );
    }
    const limit = Math.min(100, Math.max(1, Number(safeArgs.limit ?? 25)));
    const result = await leaderboardFn(safeArgs.category, {
      page: Math.max(0, Number(safeArgs.page ?? 0)),
      maxPages: Math.ceil(limit / 25),
      limit,
      enrichAuthorProfiles: safeArgs.enrichAuthorProfiles === true
    });
    return okToolResult(result);
  }

  if (name === 'search_substack') {
    if (!safeArgs.query || typeof safeArgs.query !== 'string' || !safeArgs.query.trim()) {
      return errorToolResult('Missing required argument: query (non-empty search string)');
    }
    const result = await searchFn(safeArgs.query, {
      type: safeArgs.type ?? 'all',
      limit: Math.min(50, Math.max(1, Number(safeArgs.limit ?? 15))),
      page: Math.max(0, Number(safeArgs.page ?? 0)),
      includeFullContent: safeArgs.includeFullContent === true,
      maxMarkdownLength:
        safeArgs.maxMarkdownLength !== undefined ? Math.max(0, Number(safeArgs.maxMarkdownLength)) : 4000
    });
    return okToolResult(result);
  }

  if (name === 'get_author_profile') {
    if (!safeArgs.handle || typeof safeArgs.handle !== 'string' || !safeArgs.handle.trim()) {
      return errorToolResult('Missing required argument: handle (e.g. "semianalysis" or "lennyrachitsky")');
    }
    const profile = await authorFn(safeArgs.handle);
    return okToolResult(profile);
  }

  throw new Error(`Unknown tool: ${name}`);
}

/**
 * Pure JSON-RPC 2.0 dispatcher returning a response object or `null` for notifications.
 *
 * @param {object} msg
 * @param {object} [deps]
 */
export async function dispatchJsonRpcMessage(msg, deps = {}) {
  if (!msg || typeof msg !== 'object') {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' }
    };
  }
  const { id, method, params } = msg;

  // Notifications carry no id and expect no reply.
  if (id === undefined || id === null) return null;

  try {
    if (method === 'initialize') {
      const requested =
        typeof params?.protocolVersion === 'string' ? params.protocolVersion : SUPPORTED_PROTOCOL_VERSIONS[0];
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO
        }
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
    }

    if (method === 'resources/list') {
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    }

    if (method === 'prompts/list') {
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    }

    if (method === 'tools/call') {
      try {
        const res = await handleToolCall(params?.name, params?.arguments || {}, deps);
        return { jsonrpc: '2.0', id, result: res };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: errorToolResult(`Tool execution error: ${err?.message || err}`)
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err?.message || String(err) }
    };
  }
}

/**
 * Start the stdio JSON-RPC 2.0 MCP server loop.
 * Redirects `console.log` -> `console.error` so stdout remains strictly clean JSON-RPC.
 */
export function startMcpServer({ input = process.stdin, output = process.stdout, deps = {} } = {}) {
  console.log = (...args) => console.error('[substack-mcp]', ...args);

  const sendResponse = (msg) => {
    if (msg) output.write(`${JSON.stringify(msg)}\n`);
  };

  let buffer = '';
  const processLine = async (rawLine) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('Content-Length:') || line.startsWith('Content-Type:')) return;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      sendResponse({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON' }
      });
      return;
    }
    const response = await dispatchJsonRpcMessage(parsed, deps);
    sendResponse(response);
  };

  let chain = Promise.resolve();
  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buffer += chunk;
    let newlineIdx;
    while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newlineIdx);
      buffer = buffer.slice(newlineIdx + 1);
      chain = chain.then(() => processLine(line));
    }
  });
  input.on('end', () => {
    if (buffer.trim()) {
      const remainder = buffer;
      buffer = '';
      chain = chain.then(() => processLine(remainder));
    }
  });
}

const isDirectRun =
  process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('src/mcp/server.js');
if (isDirectRun) {
  startMcpServer();
}
