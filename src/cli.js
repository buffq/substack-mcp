/**
 * `substack-mcp` CLI command runner, flag parser, and Table / JSON / Markdown formatters.
 * Invoked by `bin/substack-mcp.js` and imported directly by offline tests.
 */

import {
  InputValidationError,
  getAuthorProfile,
  getLeaderboard,
  getPost,
  getPublicationPosts,
  listCategories,
  searchSubstack
} from './index.js';
import { SERVER_INFO, startMcpServer } from './mcp/server.js';

export const CLI_VERSION = SERVER_INFO.version;

export const HELP_TEXT = `substack-mcp v${CLI_VERSION} — Pure-HTTP Substack CLI, ESM SDK & Local Stdio MCP Server
Zero API key · Zero headless browser · Clean streaming htmlparser2 Markdown extraction

USAGE
  substack-mcp <command> [options]

COMMANDS
  posts <publication> [options]     Fetch latest or top posts from any Substack newsletter
  post <url> [options]              Fetch full article Markdown, plain text, links & comments
  leaderboard <category> [options]  Fetch official paid bestseller leaderboard for a category
  categories [options]              List all 35 official Substack categories (instant offline)
  search <query> [options]          Global Substack search across posts & writer profiles
  author <handle> [options]         Fetch a Substack writer's public profile & subscriber stats
  serve                             Start the zero-dependency stdio MCP server

POSTS OPTIONS
  --sort <mode>           new | top (default: new)
  --limit <n>             Max posts to return (default: 15)
  --audience <mode>       all | everyone | only_paid | founding (default: all)
  --keywords <text>       Optional keyword filter
  --since <iso-date>      Only posts published on or after ISO date (e.g. 2026-01-01)
  --full                  Fetch full clean Markdown body & outbound links for each post
  --comments              Attach top reader comments to each post
  --max-comments <n>      Max comments per post (default: 10)
  --enrich-authors        Enrich primary author profile metadata
  --format <fmt>          table | json | markdown (default: table)

POST OPTIONS
  --comments              Include flattened top reader comments
  --max-comments <n>      Max comments to include (default: 20)
  --enrich-author         Attach primary author public profile
  --format <fmt>          markdown | json | table (default: markdown)

LEADERBOARD OPTIONS
  --limit <n>             Max publications to return (default: 25)
  --page <n>              Starting 0-based page (default: 0)
  --enrich-authors        Attach author public profiles
  --format <fmt>          table | json | markdown (default: table)

CATEGORIES OPTIONS
  --live                  Fetch live from substack.com/api/v1/categories (default: instant offline)
  --format <fmt>          table | json | markdown (default: table)

SEARCH OPTIONS
  --type <mode>           all | posts | profiles (default: all)
  --limit <n>             Max results per group (default: 15)
  --page <n>              Starting 0-based page (default: 0)
  --full                  Fetch full Markdown body for matched posts
  --format <fmt>          table | json | markdown (default: table)

AUTHOR OPTIONS
  --format <fmt>          table | json | markdown (default: table)

GLOBAL OPTIONS
  -h, --help              Show this help message
  -v, --version           Print CLI version

EXAMPLES
  substack-mcp categories
  substack-mcp leaderboard technology --limit 10
  substack-mcp posts magazine.sebastianraschka.com --limit 5 --format table
  substack-mcp post https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on --format markdown
  substack-mcp search "AI agents" --limit 10 --format json
  substack-mcp author lennyrachitsky
  substack-mcp serve
`;

const BOOL_FLAGS = new Set(['full', 'comments', 'live', 'enrich-authors', 'enrich-author']);

/**
 * Parse CLI argv into `{ command, positionals, flags }`.
 *
 * @param {string[]} argv
 */
export function parseCliArgs(argv = []) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      flags.help = true;
      continue;
    }
    if (token === '-v' || token === '--version') {
      flags.version = true;
      continue;
    }
    if (token.startsWith('--no-')) {
      flags[token.slice(5)] = false;
      continue;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (BOOL_FLAGS.has(key) || next === undefined || next.startsWith('-')) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i += 1;
        }
      }
      continue;
    }
    positionals.push(token);
  }

  return {
    command: positionals[0] || null,
    positionals: positionals.slice(1),
    flags
  };
}

function truncate(text, maxLen) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

function renderAsciiTable(headers, rows) {
  const widths = headers.map((h, col) =>
    Math.max(h.length, ...rows.map((r) => String(r[col] ?? '').length))
  );
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  const formatRow = (row) => row.map((cell, col) => String(cell ?? '').padEnd(widths[col])).join('  ');
  return [formatRow(headers), sep, ...rows.map(formatRow)].join('\n');
}

function shortDate(iso) {
  if (!iso) return '-';
  return String(iso).slice(0, 10);
}

export function formatCategoriesTable(result) {
  const rows = (result.categories || []).map((c) => [
    String(c.id),
    c.slug,
    c.name,
    c.leaderboardEnabled ? 'yes' : 'no'
  ]);
  return [
    `Substack Official Categories (${rows.length}, source=${result.source})`,
    '',
    renderAsciiTable(['ID', 'SLUG', 'NAME', 'LEADERBOARD'], rows)
  ].join('\n');
}

export function formatCategoriesMarkdown(result) {
  const lines = [
    `# Substack Categories (${result.count})`,
    '',
    '| ID | Slug | Name | Leaderboard |',
    '|---:|---|---|---|'
  ];
  for (const c of result.categories || []) {
    lines.push(`| ${c.id} | \`${c.slug}\` | ${c.name} | ${c.leaderboardEnabled ? 'Yes' : 'No'} |`);
  }
  return lines.join('\n');
}

export function formatLeaderboardTable(result) {
  const pubs = result.publications || [];
  if (!pubs.length) return `No leaderboard publications found for "${result.category?.slug}".`;
  const rows = pubs.map((p) => [
    `#${p.rank ?? '-'}`,
    truncate(p.name, 26),
    truncate(p.authorName || p.authorHandle || '-', 18),
    truncate(p.freeSubscriberOrderOfMagnitude || p.rankingDetail || '-', 20),
    p.baseUrl
  ]);
  return [
    `${result.title} (${pubs.length} publications)`,
    '',
    renderAsciiTable(['RANK', 'PUBLICATION', 'AUTHOR', 'SUBSCRIBERS', 'URL'], rows)
  ].join('\n');
}

export function formatLeaderboardMarkdown(result) {
  const lines = [
    `# ${result.title}`,
    '',
    '| Rank | Publication | Author | Subscribers | Paid Tier | URL |',
    '|---:|---|---|---|---|---|'
  ];
  for (const p of result.publications || []) {
    lines.push(
      `| ${p.rank ?? '-'} | **${p.name}** | ${p.authorName || '-'} | ${p.freeSubscriberOrderOfMagnitude || '-'} | ${p.rankingDetail || '-'} | ${p.baseUrl} |`
    );
  }
  return lines.join('\n');
}

export function formatPostsTable(posts, heading = null) {
  if (!Array.isArray(posts) || !posts.length) return 'No posts matched the given criteria.';
  const rows = posts.map((p) => [
    shortDate(p.publishedAtIso),
    p.isPaywalled ? 'paid' : 'free',
    String(p.reactionCount ?? 0),
    String(p.commentCount ?? 0),
    p.wordCount ? String(p.wordCount) : '-',
    truncate(p.title, 44),
    p.canonicalUrl
  ]);
  const table = renderAsciiTable(['DATE', 'ACCESS', 'LIKES', 'CMTS', 'WORDS', 'TITLE', 'URL'], rows);
  return heading ? `${heading}\n\n${table}` : table;
}

export function formatPostMarkdown(post) {
  const meta = [
    `# ${post.title}`,
    post.subtitle ? `\n*${post.subtitle}*` : '',
    '',
    `- **Publication:** ${post.publicationName || post.publicationHost} (${post.publicationUrl})`,
    `- **URL:** ${post.canonicalUrl}`,
    post.primaryAuthor ? `- **Author:** ${post.primaryAuthor}${post.primaryAuthorHandle ? ` (@${post.primaryAuthorHandle})` : ''}` : null,
    post.publishedAtIso ? `- **Published:** ${post.publishedAtIso}` : null,
    `- **Audience:** ${post.audience}${post.isPaywalled ? ' (paywalled)' : ''}`,
    post.wordCount ? `- **Length:** ${post.wordCount} words (~${post.readingTimeMinutes ?? 1} min read)` : null,
    `- **Engagement:** ${post.reactionCount} reactions · ${post.commentCount} comments · ${post.restacks} restacks`,
    post.tags?.length ? `- **Tags:** ${post.tags.join(', ')}` : null
  ].filter((line) => line !== null);

  if (post.bodyMarkdown) {
    meta.push('', '---', '', post.bodyMarkdown);
  } else if (post.truncatedBodyText) {
    meta.push('', '---', '', post.truncatedBodyText);
  }

  if (post.outboundLinks?.length) {
    meta.push('', '## Outbound Links', '');
    for (const link of post.outboundLinks) {
      meta.push(`- ${link}`);
    }
  }

  if (post.comments?.length) {
    meta.push('', `## Top Comments (${post.comments.length})`, '');
    for (const c of post.comments) {
      const indent = '  '.repeat(Math.min(3, c.depth || 0));
      meta.push(`${indent}- **${c.authorName}** (${c.reactionCount} likes): ${c.body.replace(/\n+/g, ' ')}`);
    }
  }

  return meta.join('\n');
}

export function formatPostsMarkdown(posts, heading = 'Substack Posts') {
  if (!Array.isArray(posts) || !posts.length) return `# ${heading}\n\nNo posts found.`;
  const sections = [`# ${heading} (${posts.length})`, ''];
  for (const p of posts) {
    sections.push(`## [${p.title}](${p.canonicalUrl})`);
    if (p.subtitle) sections.push(`*${p.subtitle}*`);
    sections.push(
      `Published: ${shortDate(p.publishedAtIso)} · Audience: ${p.audience} · Reactions: ${p.reactionCount} · Comments: ${p.commentCount}${p.wordCount ? ` · ${p.wordCount} words` : ''}`
    );
    if (p.bodyMarkdown) {
      sections.push('', p.bodyMarkdown);
    } else if (p.truncatedBodyText) {
      sections.push('', p.truncatedBodyText);
    }
    sections.push('');
  }
  return sections.join('\n').trim();
}

export function formatAuthorTable(profile) {
  const rows = [
    ['Name', profile.name],
    ['Handle', `@${profile.handle}`],
    ['Profile URL', profile.profileUrl],
    ['Subscribers', profile.subscriberCountString || (profile.subscriberCountNumber !== null ? String(profile.subscriberCountNumber) : '-')],
    ['Followers', profile.followerCount !== null ? String(profile.followerCount) : '-'],
    ['Bestseller Tier', profile.bestsellerTier !== null ? String(profile.bestsellerTier) : '-'],
    ['Recommendations', profile.recommendationCount !== null ? String(profile.recommendationCount) : '-'],
    ['Primary Publication', profile.primaryPublication ? `${profile.primaryPublication.name} (${profile.primaryPublication.baseUrl})` : '-'],
    ['Bio', profile.bio || '-'],
    ['Links', profile.userLinks?.length ? profile.userLinks.map((l) => l.url).join(', ') : '-']
  ];
  return renderAsciiTable(['FIELD', 'VALUE'], rows);
}

export function formatAuthorMarkdown(profile) {
  const lines = [
    `# ${profile.name} (@${profile.handle})`,
    '',
    profile.bio ? `> ${profile.bio}\n` : '',
    `- **Profile:** ${profile.profileUrl}`,
    profile.subscriberCountString ? `- **Subscribers:** ${profile.subscriberCountString}` : null,
    profile.followerCount !== null ? `- **Followers:** ${profile.followerCount}` : null,
    profile.bestsellerTier !== null ? `- **Bestseller Tier:** ${profile.bestsellerTier}` : null,
    profile.primaryPublication
      ? `- **Primary Publication:** [${profile.primaryPublication.name}](${profile.primaryPublication.baseUrl})`
      : null
  ].filter((l) => l !== null);

  if (profile.userLinks?.length) {
    lines.push('', '## Social Links', '');
    for (const link of profile.userLinks) {
      lines.push(`- **${link.label || link.type}:** ${link.url}`);
    }
  }
  return lines.join('\n').trim();
}

export function formatSearchTable(result) {
  const blocks = [`Substack Search: "${result.query}" (${result.postCount} posts, ${result.profileCount} profiles)`];
  if (result.posts?.length) {
    blocks.push('', '[Posts]', formatPostsTable(result.posts));
  }
  if (result.profiles?.length) {
    blocks.push(
      '',
      '[Profiles]',
      renderAsciiTable(
        ['NAME', 'HANDLE', 'BIO', 'PROFILE URL'],
        result.profiles.map((p) => [
          truncate(p.name, 24),
          `@${p.handle}`,
          truncate(p.bio || '-', 36),
          p.profileUrl
        ])
      )
    );
  }
  return blocks.join('\n');
}

function validateFormat(raw, allowed, fallback) {
  const fmt = String(raw || fallback).trim().toLowerCase();
  if (!allowed.includes(fmt)) {
    throw new InputValidationError(`Unsupported --format "${raw}" — expected one of: ${allowed.join(', ')}`);
  }
  return fmt;
}

/**
 * Execute a CLI invocation. Returns `{ exitCode, stdout, stderr }` without terminating the process,
 * making CLI behavior 100% testable offline.
 *
 * @param {string[]} argv
 * @param {object} [deps]
 */
export async function runCli(argv = [], deps = {}) {
  const { command, positionals, flags } = parseCliArgs(argv);

  if (flags.version) {
    return { exitCode: 0, stdout: `${CLI_VERSION}\n`, stderr: '' };
  }
  if (flags.help || !command || command === 'help') {
    return { exitCode: 0, stdout: HELP_TEXT, stderr: '' };
  }

  const postsFn = deps.getPublicationPosts ?? getPublicationPosts;
  const postFn = deps.getPost ?? getPost;
  const leaderboardFn = deps.getLeaderboard ?? getLeaderboard;
  const categoriesFn = deps.listCategories ?? listCategories;
  const searchFn = deps.searchSubstack ?? searchSubstack;
  const authorFn = deps.getAuthorProfile ?? getAuthorProfile;
  const serveFn = deps.startMcpServer ?? startMcpServer;

  try {
    if (command === 'serve') {
      serveFn();
      return { exitCode: 0, stdout: '', stderr: '', serving: true };
    }

    if (command === 'categories') {
      const format = validateFormat(flags.format, ['table', 'json', 'markdown'], 'table');
      const result = await categoriesFn({ live: flags.live === true });
      const out =
        format === 'json'
          ? JSON.stringify(result, null, 2)
          : format === 'markdown'
            ? formatCategoriesMarkdown(result)
            : formatCategoriesTable(result);
      return { exitCode: 0, stdout: `${out}\n`, stderr: '' };
    }

    if (command === 'leaderboard') {
      const category = positionals[0] || flags.category;
      if (!category) {
        throw new InputValidationError('Usage: substack-mcp leaderboard <category> [--limit 25] [--format table|json|markdown]');
      }
      const format = validateFormat(flags.format, ['table', 'json', 'markdown'], 'table');
      const limit = flags.limit ? Number(flags.limit) : 25;
      const result = await leaderboardFn(category, {
        page: flags.page ? Number(flags.page) : 0,
        maxPages: Math.ceil(limit / 25),
        limit,
        enrichAuthorProfiles: flags['enrich-authors'] === true
      });
      const out =
        format === 'json'
          ? JSON.stringify(result, null, 2)
          : format === 'markdown'
            ? formatLeaderboardMarkdown(result)
            : formatLeaderboardTable(result);
      return { exitCode: 0, stdout: `${out}\n`, stderr: '' };
    }

    if (command === 'posts') {
      const publication = positionals[0] || flags.publication;
      if (!publication) {
        throw new InputValidationError('Usage: substack-mcp posts <publication> [--sort new|top] [--limit 15] [--full]');
      }
      const format = validateFormat(flags.format, ['table', 'json', 'markdown'], 'table');
      const result = await postsFn(publication, {
        sort: flags.sort ?? 'new',
        limit: flags.limit ? Number(flags.limit) : 15,
        audience: flags.audience ?? 'all',
        keywords: flags.keywords ?? '',
        sinceDate: flags.since ?? null,
        includeFullContent: flags.full === true,
        includeComments: flags.comments === true,
        maxCommentsPerPost: flags['max-comments'] ? Number(flags['max-comments']) : 10,
        enrichAuthorProfiles: flags['enrich-authors'] === true
      });
      const out =
        format === 'json'
          ? JSON.stringify(result, null, 2)
          : format === 'markdown'
            ? formatPostsMarkdown(result.posts, `${result.host} (${result.sort})`)
            : formatPostsTable(result.posts, `${result.baseUrl} — ${result.count} posts (sort=${result.sort})`);
      return { exitCode: 0, stdout: `${out}\n`, stderr: '' };
    }

    if (command === 'post') {
      const target = positionals[0] || flags.url;
      if (!target) {
        throw new InputValidationError('Usage: substack-mcp post <url> [--comments] [--format markdown|json|table]');
      }
      const format = validateFormat(flags.format, ['markdown', 'json', 'table'], 'markdown');
      const post = await postFn(target, {
        includeComments: flags.comments === true,
        maxCommentsPerPost: flags['max-comments'] ? Number(flags['max-comments']) : 20,
        enrichAuthorProfile: flags['enrich-author'] === true
      });
      const out =
        format === 'json'
          ? JSON.stringify(post, null, 2)
          : format === 'table'
            ? formatPostsTable([post])
            : formatPostMarkdown(post);
      return { exitCode: 0, stdout: `${out}\n`, stderr: '' };
    }

    if (command === 'search') {
      const query = positionals.join(' ').trim() || flags.query;
      if (!query) {
        throw new InputValidationError('Usage: substack-mcp search <query> [--type all|posts|profiles] [--limit 15]');
      }
      const format = validateFormat(flags.format, ['table', 'json', 'markdown'], 'table');
      const result = await searchFn(query, {
        type: flags.type ?? 'all',
        limit: flags.limit ? Number(flags.limit) : 15,
        page: flags.page ? Number(flags.page) : 0,
        includeFullContent: flags.full === true
      });
      const out =
        format === 'json'
          ? JSON.stringify(result, null, 2)
          : format === 'markdown'
            ? formatPostsMarkdown(result.posts, `Search: ${result.query}`)
            : formatSearchTable(result);
      return { exitCode: 0, stdout: `${out}\n`, stderr: '' };
    }

    if (command === 'author') {
      const handle = positionals[0] || flags.handle;
      if (!handle) {
        throw new InputValidationError('Usage: substack-mcp author <handle> [--format table|json|markdown]');
      }
      const format = validateFormat(flags.format, ['table', 'json', 'markdown'], 'table');
      const profile = await authorFn(handle);
      const out =
        format === 'json'
          ? JSON.stringify(profile, null, 2)
          : format === 'markdown'
            ? formatAuthorMarkdown(profile)
            : formatAuthorTable(profile);
      return { exitCode: 0, stdout: `${out}\n`, stderr: '' };
    }

    throw new InputValidationError(
      `Unknown command "${command}". Run "substack-mcp --help" to see available commands.`
    );
  } catch (err) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Error: ${err?.message || err}\n`
    };
  }
}
