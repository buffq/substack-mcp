import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CategorySchema,
  SubstackAuthorProfileSchema,
  SubstackCommentSchema,
  SubstackPostSchema,
  SubstackPublicationSchema,
  describeSchemaError
} from '../src/schema.js';
import { createSafeLogger, silentLogger } from '../src/utils/logger.js';
import { normalizePost, normalizeAuthorProfile, normalizeLeaderboardItem } from '../src/client.js';
import { parseSubstackHtml } from '../src/html.js';
import { OFFICIAL_CATEGORIES, resolveCategory } from '../src/presets.js';

describe('Zod schema validation & edge-case resilience', () => {
  it('validates CategorySchema and formats error diagnostics cleanly', () => {
    assert.equal(
      describeSchemaError(CategorySchema, { id: 4, slug: 'technology', name: 'Technology', leaderboardEnabled: true }),
      'valid'
    );
    const err = describeSchemaError(CategorySchema, { id: null, slug: '', name: '' });
    assert.ok(err.includes('slug'));
  });

  it('rejects SubstackPostSchema when canonicalUrl is invalid', () => {
    const err = describeSchemaError(SubstackPostSchema, {
      id: 'post:x:1',
      publicationHost: 'x.substack.com',
      publicationUrl: 'https://x.substack.com',
      slug: 's',
      title: 'T',
      canonicalUrl: 'not-a-url',
      scrapedAt: new Date().toISOString()
    });
    assert.ok(err.includes('canonicalUrl'));
  });

  it('rejects SubstackPublicationSchema when baseUrl is missing', () => {
    const err = describeSchemaError(SubstackPublicationSchema, {
      id: 'pub:1',
      name: 'Pub',
      subdomain: 'pub',
      baseUrl: 'bad',
      scrapedAt: new Date().toISOString()
    });
    assert.ok(err.includes('baseUrl'));
  });

  it('rejects SubstackAuthorProfileSchema when handle is empty', () => {
    const err = describeSchemaError(SubstackAuthorProfileSchema, {
      handle: '',
      name: 'A',
      profileUrl: 'https://substack.com/@a',
      scrapedAt: new Date().toISOString()
    });
    assert.ok(err.includes('handle'));
  });

  it('validates SubstackCommentSchema defaults cleanly', () => {
    const parsed = SubstackCommentSchema.parse({
      id: 1,
      authorName: 'Reader',
      body: 'Nice post!'
    });
    assert.equal(parsed.reactionCount, 0);
    assert.equal(parsed.depth, 0);
    assert.equal(parsed.authorHandle, null);
  });

  it('normalizes reactions map when reaction_count is missing on post', () => {
    const post = normalizePost(
      {
        id: 555,
        title: 'Map Reactions',
        slug: 'map-reactions',
        reactions: { '❤': 12, '🔥': 8 },
        audience: 'paid'
      },
      { host: 'example.substack.com' }
    );
    assert.equal(post.reactionCount, 20);
    assert.equal(post.audience, 'only_paid');
    assert.equal(post.isPaywalled, true);
  });

  it('returns null from normalizers on null/invalid input without throwing', () => {
    assert.equal(normalizePost(null), null);
    assert.equal(normalizePost({}), null);
    assert.equal(normalizeAuthorProfile(null), null);
    assert.equal(normalizeAuthorProfile({ name: 'No Handle' }), null);
    assert.equal(normalizeLeaderboardItem(null), null);
  });

  it('handles deduplicated postTags regardless of casing or string vs object entries', () => {
    const post = normalizePost(
      {
        id: 777,
        title: 'Tagged',
        slug: 'tagged',
        postTags: [{ name: 'AI' }, { name: 'ai' }, 'Semiconductors', { slug: 'llm' }]
      },
      { host: 'example.substack.com' }
    );
    assert.deepEqual(post.tags, ['AI', 'Semiconductors', 'llm']);
  });

  it('handles malformed HTML gracefully without hanging or throwing', () => {
    const broken = '<p>Unclosed <strong>bold <em>italic <a href="https://example.org/x">link';
    const res = parseSubstackHtml(broken);
    assert.ok(res.bodyText.includes('Unclosed'));
    assert.ok(res.outboundLinks.includes('https://example.org/x'));
  });

  it('strips empty emphasis artifacts and collapses excessive blank lines', () => {
    const messy = '<p><strong>   </strong></p><p>Clean</p><br><br><br><br><p>Next</p>';
    const res = parseSubstackHtml(messy);
    assert.ok(!res.bodyMarkdown.includes('****'));
    assert.ok(!res.bodyMarkdown.includes('\n\n\n'));
    assert.ok(res.bodyMarkdown.includes('Clean'));
    assert.ok(res.bodyMarkdown.includes('Next'));
  });

  it('resolves every single bundled official category by both slug and name', () => {
    for (const cat of OFFICIAL_CATEGORIES) {
      assert.equal(resolveCategory(cat.slug).id, cat.id);
      assert.equal(resolveCategory(cat.name).id, cat.id);
    }
  });

  it('createSafeLogger exposes .warning even when wrapping console without .warning', () => {
    let warned = false;
    const wrapped = createSafeLogger({
      info() {},
      warn() {
        warned = true;
      },
      error() {}
    });
    wrapped.warning('test');
    assert.equal(warned, true);
    silentLogger.warning('silent');
    silentLogger.info('silent');
    silentLogger.error('silent');
  });
});

import { cleanOutboundUrl, htmlToMarkdown } from '../src/html.js';
import { validatePublicHttpsUrl, SubstackHttpClient } from '../src/http.js';
import { getPublicationPosts, getPost } from '../src/client.js';
import { dispatchJsonRpcMessage } from '../src/mcp/server.js';
import { runCli } from '../src/cli.js';
import { InputValidationError } from '../src/schema.js';

describe('Additional security, parser, pagination, and protocol edge cases', () => {
  it('accepts punycode internationalized public TLDs in validatePublicHttpsUrl', () => {
    const parsed = validatePublicHttpsUrl('https://news.example.xn--p1ai/api/v1/archive');
    assert.equal(parsed.hostname, 'news.example.xn--p1ai');
  });

  it('rejects trailing-dot localhost and uppercase LOCALHOST SSRF bypass attempts', () => {
    assert.throws(() => validatePublicHttpsUrl('https://LOCALHOST./api'), InputValidationError);
    assert.throws(() => validatePublicHttpsUrl('https://metadata.goog/computeMetadata'), InputValidationError);
  });

  it('rejects malformed URLs with whitespace or non-string values in validatePublicHttpsUrl', () => {
    assert.throws(() => validatePublicHttpsUrl(''), InputValidationError);
    assert.throws(() => validatePublicHttpsUrl(null), InputValidationError);
    assert.throws(() => validatePublicHttpsUrl('https://bad host.com/x'), InputValidationError);
  });

  it('escapes pipe characters inside Markdown table cells cleanly', () => {
    const md = htmlToMarkdown('<table><tr><th>Col</th></tr><tr><td>A | B</td></tr></table>');
    assert.ok(md.includes('A \\| B'));
  });

  it('handles images with empty alt text without breaking Markdown syntax', () => {
    const md = htmlToMarkdown('<p><img src="https://example.org/pic.png" alt=""/></p>');
    assert.ok(md.includes('![](https://example.org/pic.png)'));
  });

  it('handles nested blockquotes and line breaks inside paragraphs', () => {
    const md = htmlToMarkdown('<blockquote><p>Line one<br/>Line two</p></blockquote>');
    assert.ok(md.includes('> Line one'));
    assert.ok(md.includes('Line two'));
  });

  it('preserves code blocks with embedded HTML-like angle brackets cleanly', () => {
    const md = htmlToMarkdown('<pre><code>const x = a &lt; b &amp;&amp; c &gt; d;</code></pre>');
    assert.ok(md.includes('const x = a < b && c > d;'));
  });

  it('strips fbclid, gclid, and isFreemail query parameters in cleanOutboundUrl', () => {
    assert.equal(
      cleanOutboundUrl('https://example.org/post?fbclid=123&gclid=456&isFreemail=true&id=42'),
      'https://example.org/post?id=42'
    );
  });

  it('strips Substack /redirect and /app-link paths in cleanOutboundUrl', () => {
    assert.equal(cleanOutboundUrl('https://substack.com/redirect/2/eyJ'), null);
    assert.equal(cleanOutboundUrl('https://substack.com/app-link/post'), null);
  });

  it('deduplicates repeated posts returned across consecutive archive cursor pages', async () => {
    let page = 0;
    const dupPost = {
      id: 9001,
      title: 'Repeated Post',
      slug: 'repeated-post',
      canonical_url: 'https://demo.substack.com/p/repeated-post',
      post_date: '2026-12-10T10:00:00.000Z',
      audience: 'everyone'
    };
    const uniquePost = {
      id: 9002,
      title: 'Unique Post',
      slug: 'unique-post',
      canonical_url: 'https://demo.substack.com/p/unique-post',
      post_date: '2026-12-09T10:00:00.000Z',
      audience: 'everyone'
    };
    const client = new SubstackHttpClient({
      sleep: async () => {},
      fetchImpl: async () => {
        page += 1;
        const payload =
          page === 1
            ? { posts: [dupPost], nextCursor: 'c2' }
            : { posts: [dupPost, uniquePost], nextCursor: null };
        return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(payload) };
      }
    });
    const res = await getPublicationPosts('demo', { limit: 5, client });
    assert.equal(res.count, 2);
    assert.deepEqual(res.posts.map((p) => p.postId), [9001, 9002]);
  });

  it('respects maxMarkdownLength when calling getPost directly', async () => {
    const client = new SubstackHttpClient({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            id: 42,
            slug: 'long-article',
            title: 'Long Article',
            canonical_url: 'https://demo.substack.com/p/long-article',
            body_html: '<p>' + 'hello '.repeat(100) + '</p>'
          })
      })
    });
    const post = await getPost('https://demo.substack.com/p/long-article', { maxMarkdownLength: 50, client });
    assert.ok(post.bodyMarkdown.length <= 50);
    assert.ok(post.bodyMarkdown.endsWith('…'));
  });

  it('returns JSON-RPC -32600 Invalid Request for non-object message', async () => {
    const res = await dispatchJsonRpcMessage(null);
    assert.equal(res.error.code, -32600);
  });

  it('negotiates fallback protocol version when client sends unsupported protocolVersion', async () => {
    const res = await dispatchJsonRpcMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'initialize',
      params: { protocolVersion: '1999-01-01' }
    });
    assert.equal(res.result.protocolVersion, '2025-03-26');
  });

  it('forwards --audience, --keywords, --since, --full, --comments flags through CLI posts command', async () => {
    let capturedOpts = null;
    const res = await runCli(
      [
        'posts',
        'garymarcus',
        '--audience',
        'everyone',
        '--keywords',
        'LLM',
        '--since',
        '2026-06-01',
        '--full',
        '--comments',
        '--max-comments',
        '5',
        '--format',
        'json'
      ],
      {
        getPublicationPosts: async (pub, opts) => {
          capturedOpts = { pub, ...opts };
          return { publication: pub, host: 'garymarcus.substack.com', baseUrl: 'https://garymarcus.substack.com', sort: 'new', count: 0, posts: [] };
        }
      }
    );
    assert.equal(res.exitCode, 0);
    assert.equal(capturedOpts.pub, 'garymarcus');
    assert.equal(capturedOpts.audience, 'everyone');
    assert.equal(capturedOpts.keywords, 'LLM');
    assert.equal(capturedOpts.sinceDate, '2026-06-01');
    assert.equal(capturedOpts.includeFullContent, true);
    assert.equal(capturedOpts.includeComments, true);
    assert.equal(capturedOpts.maxCommentsPerPost, 5);
  });

  it('rejects exceeding maxRedirects in SubstackHttpClient', async () => {
    const client = new SubstackHttpClient({
      maxRedirects: 2,
      fetchImpl: async () => ({
        ok: false,
        status: 302,
        headers: new Headers({ location: 'https://substack.com/api/v1/loop' }),
        text: async () => ''
      })
    });
    await assert.rejects(() => client.getJson('https://substack.com/api/v1/loop'), /Exceeded maximum redirects/);
  });
});
