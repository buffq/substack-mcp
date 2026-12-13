import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CLI_VERSION,
  HELP_TEXT,
  formatAuthorMarkdown,
  formatAuthorTable,
  formatCategoriesMarkdown,
  formatCategoriesTable,
  formatLeaderboardMarkdown,
  formatLeaderboardTable,
  formatPostMarkdown,
  formatPostsMarkdown,
  formatPostsTable,
  formatSearchTable,
  parseCliArgs,
  runCli
} from '../src/cli.js';
import {
  normalizeAuthorProfile,
  normalizeLeaderboardItem,
  normalizePost
} from '../src/client.js';
import {
  MCP_TOOLS,
  SERVER_INFO,
  SUPPORTED_PROTOCOL_VERSIONS,
  dispatchJsonRpcMessage,
  handleToolCall
} from '../src/mcp/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const loadFixture = (name) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

const samplePost = normalizePost(loadFixture('post_detail_raschka.json'), {
  host: 'magazine.sebastianraschka.com'
});
const samplePub = normalizeLeaderboardItem(loadFixture('leaderboard_tech_paid.json').items[0], {
  rank: 1,
  category: { slug: 'technology', name: 'Technology' }
});
const sampleAuthor = normalizeAuthorProfile(loadFixture('user_profile_lenny.json'));

const fakeDeps = {
  getPublicationPosts: async (pub, opts) => ({
    publication: pub,
    host: 'magazine.sebastianraschka.com',
    baseUrl: 'https://magazine.sebastianraschka.com',
    sort: opts.sort || 'new',
    count: 1,
    pagesFetched: 1,
    hasMore: false,
    nextCursor: null,
    posts: [samplePost]
  }),
  getPost: async () => samplePost,
  getLeaderboard: async (category) => ({
    category: { id: 4, slug: String(category), name: 'Technology' },
    title: 'Bestsellers in Technology',
    count: 1,
    pagesFetched: 1,
    hasMore: true,
    publications: [samplePub]
  }),
  searchSubstack: async (query) => ({
    query,
    type: 'all',
    count: 2,
    postCount: 1,
    profileCount: 1,
    pagesFetched: 1,
    nextCursor: 'cursor123',
    posts: [samplePost],
    profiles: [sampleAuthor]
  }),
  getAuthorProfile: async () => sampleAuthor
};

describe('CLI argument parser & formatters', () => {
  it('parses commands, positionals, --key value, --key=value, boolean flags, and --no-* flags', () => {
    const parsed = parseCliArgs([
      'posts',
      'magazine.sebastianraschka.com',
      '--sort=top',
      '--limit',
      '5',
      '--full',
      '--comments',
      '--no-enrich-authors'
    ]);
    assert.equal(parsed.command, 'posts');
    assert.deepEqual(parsed.positionals, ['magazine.sebastianraschka.com']);
    assert.equal(parsed.flags.sort, 'top');
    assert.equal(parsed.flags.limit, '5');
    assert.equal(parsed.flags.full, true);
    assert.equal(parsed.flags.comments, true);
    assert.equal(parsed.flags['enrich-authors'], false);
  });

  it('recognizes -h/--help and -v/--version flags', () => {
    assert.equal(parseCliArgs(['-v']).flags.version, true);
    assert.equal(parseCliArgs(['--help']).flags.help, true);
  });

  it('handles --version and --help in runCli', async () => {
    const ver = await runCli(['--version']);
    assert.equal(ver.exitCode, 0);
    assert.equal(ver.stdout.trim(), CLI_VERSION);

    const help = await runCli(['--help']);
    assert.equal(help.exitCode, 0);
    assert.equal(help.stdout, HELP_TEXT);
  });

  it('runs offline categories command in table, json, and markdown formats', async () => {
    const tbl = await runCli(['categories']);
    assert.equal(tbl.exitCode, 0);
    assert.ok(tbl.stdout.includes('technology'));

    const js = await runCli(['categories', '--format', 'json']);
    assert.equal(js.exitCode, 0);
    const parsed = JSON.parse(js.stdout);
    assert.equal(parsed.count, 35);

    const md = await runCli(['categories', '--format', 'markdown']);
    assert.equal(md.exitCode, 0);
    assert.ok(md.stdout.includes('| ID | Slug | Name | Leaderboard |'));
  });

  it('runs posts command in table, json, and markdown formats', async () => {
    const tbl = await runCli(['posts', 'magazine.sebastianraschka.com', '--limit', '5'], fakeDeps);
    assert.equal(tbl.exitCode, 0);
    assert.ok(tbl.stdout.includes('DATE'));

    const js = await runCli(['posts', 'magazine.sebastianraschka.com', '--format', 'json'], fakeDeps);
    assert.equal(js.exitCode, 0);
    assert.equal(JSON.parse(js.stdout).count, 1);

    const md = await runCli(['posts', 'magazine.sebastianraschka.com', '--format', 'markdown'], fakeDeps);
    assert.equal(md.exitCode, 0);
    assert.ok(md.stdout.includes('## ['));
  });

  it('runs post command in markdown (default), json, and table formats', async () => {
    const md = await runCli(['post', samplePost.canonicalUrl], fakeDeps);
    assert.equal(md.exitCode, 0);
    assert.ok(md.stdout.includes('# '));
    assert.ok(md.stdout.includes('## Outbound Links'));

    const js = await runCli(['post', samplePost.canonicalUrl, '--format', 'json'], fakeDeps);
    assert.equal(js.exitCode, 0);
    assert.equal(JSON.parse(js.stdout).slug, samplePost.slug);

    const tbl = await runCli(['post', samplePost.canonicalUrl, '--format', 'table'], fakeDeps);
    assert.equal(tbl.exitCode, 0);
    assert.ok(tbl.stdout.includes(samplePost.canonicalUrl));
  });

  it('runs leaderboard, search, and author commands across formats', async () => {
    const lb = await runCli(['leaderboard', 'technology', '--format', 'markdown'], fakeDeps);
    assert.equal(lb.exitCode, 0);
    assert.ok(lb.stdout.includes('SemiAnalysis'));

    const sr = await runCli(['search', 'AI', 'agents', '--format', 'table'], fakeDeps);
    assert.equal(sr.exitCode, 0);
    assert.ok(sr.stdout.includes('Substack Search: "AI agents"'));

    const au = await runCli(['author', 'lennyrachitsky', '--format', 'markdown'], fakeDeps);
    assert.equal(au.exitCode, 0);
    assert.ok(au.stdout.includes('Lenny Rachitsky'));
  });

  it('returns exitCode 1 with crisp error message on missing args, bad format, or unknown command', async () => {
    assert.equal((await runCli(['posts'], fakeDeps)).exitCode, 1);
    assert.equal((await runCli(['post'], fakeDeps)).exitCode, 1);
    assert.equal((await runCli(['leaderboard'], fakeDeps)).exitCode, 1);
    assert.equal((await runCli(['search'], fakeDeps)).exitCode, 1);
    assert.equal((await runCli(['author'], fakeDeps)).exitCode, 1);
    assert.equal((await runCli(['categories', '--format', 'xml'])).exitCode, 1);
    assert.equal((await runCli(['nonexistent'])).exitCode, 1);
  });

  it('invokes startMcpServer on serve command', async () => {
    let served = false;
    const res = await runCli(['serve'], {
      startMcpServer: () => {
        served = true;
      }
    });
    assert.equal(served, true);
    assert.equal(res.serving, true);
  });

  it('formats empty lists gracefully in table & markdown formatters', () => {
    assert.match(formatPostsTable([]), /No posts/);
    assert.match(formatPostsMarkdown([]), /No posts/);
    assert.match(formatLeaderboardTable({ category: { slug: 'x' }, publications: [] }), /No leaderboard/);
    assert.ok(formatAuthorTable(sampleAuthor).includes('@lennyrachitsky'));
    assert.ok(formatAuthorMarkdown(sampleAuthor).includes('# Lenny Rachitsky'));
    assert.ok(formatCategoriesTable({ source: 'builtin', categories: [] }).includes('0'));
    assert.ok(formatCategoriesMarkdown({ count: 0, categories: [] }).includes('# Substack Categories'));
    assert.ok(formatLeaderboardMarkdown({ title: 'T', publications: [samplePub] }).includes('SemiAnalysis'));
    assert.ok(formatPostMarkdown(samplePost).includes('## Outbound Links'));
    assert.ok(formatSearchTable({ query: 'q', postCount: 0, profileCount: 0, posts: [], profiles: [] }).includes('0 posts'));
  });
});

describe('MCP JSON-RPC 2.0 server protocol & 5 tool handlers', () => {
  it('exposes exactly 5 well-described read-only MCP tools', () => {
    assert.equal(MCP_TOOLS.length, 5);
    assert.deepEqual(
      MCP_TOOLS.map((t) => t.name),
      [
        'get_publication_posts',
        'get_post_content',
        'get_category_leaderboard',
        'search_substack',
        'get_author_profile'
      ]
    );
    for (const tool of MCP_TOOLS) {
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.annotations.destructiveHint, false);
      assert.equal(tool.inputSchema.type, 'object');
    }
  });

  it('handles initialize negotiating 2025-03-26 and 2024-11-05 protocol versions', async () => {
    for (const ver of SUPPORTED_PROTOCOL_VERSIONS) {
      const res = await dispatchJsonRpcMessage({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: ver }
      });
      assert.equal(res.result.protocolVersion, ver);
      assert.deepEqual(res.result.serverInfo, SERVER_INFO);
      assert.deepEqual(res.result.capabilities, { tools: {} });
    }
  });

  it('returns null for JSON-RPC notifications without id', async () => {
    const res = await dispatchJsonRpcMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(res, null);
  });

  it('handles ping, tools/list, resources/list, prompts/list, and unknown methods', async () => {
    assert.deepEqual((await dispatchJsonRpcMessage({ jsonrpc: '2.0', id: 2, method: 'ping' })).result, {});
    assert.equal(
      (await dispatchJsonRpcMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' })).result.tools.length,
      5
    );
    assert.deepEqual(
      (await dispatchJsonRpcMessage({ jsonrpc: '2.0', id: 4, method: 'resources/list' })).result,
      { resources: [] }
    );
    assert.deepEqual(
      (await dispatchJsonRpcMessage({ jsonrpc: '2.0', id: 5, method: 'prompts/list' })).result,
      { prompts: [] }
    );
    const unknown = await dispatchJsonRpcMessage({ jsonrpc: '2.0', id: 6, method: 'does/not/exist' });
    assert.equal(unknown.error.code, -32601);
  });

  it('executes get_publication_posts tool and returns content + structuredContent', async () => {
    const res = await handleToolCall(
      'get_publication_posts',
      { publication: 'magazine.sebastianraschka.com', limit: 5 },
      fakeDeps
    );
    assert.equal(res.structuredContent.count, 1);
    assert.equal(JSON.parse(res.content[0].text).count, 1);
  });

  it('executes get_post_content tool with url or publication+slug', async () => {
    const byUrl = await handleToolCall('get_post_content', { url: samplePost.canonicalUrl }, fakeDeps);
    assert.equal(byUrl.structuredContent.slug, samplePost.slug);

    const bySlug = await handleToolCall(
      'get_post_content',
      { publication: 'magazine.sebastianraschka.com', slug: samplePost.slug },
      fakeDeps
    );
    assert.equal(bySlug.structuredContent.slug, samplePost.slug);
  });

  it('executes get_category_leaderboard, search_substack, and get_author_profile tools', async () => {
    const lb = await handleToolCall('get_category_leaderboard', { category: 'technology', limit: 10 }, fakeDeps);
    assert.equal(lb.structuredContent.publications[0].name, 'SemiAnalysis');

    const sr = await handleToolCall('search_substack', { query: 'AI', limit: 5 }, fakeDeps);
    assert.equal(sr.structuredContent.postCount, 1);

    const au = await handleToolCall('get_author_profile', { handle: 'lennyrachitsky' }, fakeDeps);
    assert.equal(au.structuredContent.handle, 'lennyrachitsky');
  });

  it('returns isError: true for missing required arguments on each tool', async () => {
    assert.equal((await handleToolCall('get_publication_posts', {}, fakeDeps)).isError, true);
    assert.equal((await handleToolCall('get_post_content', {}, fakeDeps)).isError, true);
    assert.equal((await handleToolCall('get_category_leaderboard', {}, fakeDeps)).isError, true);
    assert.equal((await handleToolCall('search_substack', {}, fakeDeps)).isError, true);
    assert.equal((await handleToolCall('get_author_profile', {}, fakeDeps)).isError, true);
  });

  it('wraps unknown tool errors into MCP isError result via dispatchJsonRpcMessage', async () => {
    const res = await dispatchJsonRpcMessage(
      { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'bad_tool', arguments: {} } },
      fakeDeps
    );
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0].text, /Unknown tool/);
  });

  it('speaks clean newline-delimited JSON-RPC over real stdio child process (zero stdout pollution)', async () => {
    const binPath = path.join(__dirname, '..', 'bin', 'substack-mcp.js');
    const child = spawn(process.execPath, [binPath, 'serve'], {
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const lines = [];
    let stderrText = '';
    child.stderr.on('data', (d) => {
      stderrText += d.toString();
    });

    const done = new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`stdio MCP subprocess timed out; stdout=${buf} stderr=${stderrText}`));
      }, 5000);

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) lines.push(JSON.parse(line));
          if (lines.length >= 3) {
            clearTimeout(timer);
            child.stdin.end();
            resolve();
          }
        }
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    child.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n'
    );
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }) + '\n');

    await done;
    assert.equal(lines.length, 3);
    assert.equal(lines[0].id, 1);
    assert.equal(lines[0].result.serverInfo.name, 'substack-mcp');
    assert.equal(lines[1].id, 2);
    assert.equal(lines[2].id, 3);
    assert.equal(lines[2].result.tools.length, 5);
  });
});
