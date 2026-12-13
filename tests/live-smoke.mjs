/**
 * Live smoke test for `@buffq/substack-mcp` against real public Substack JSON endpoints.
 * Run with: `npm run test:live`
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  SubstackAuthorProfileSchema,
  SubstackPostSchema,
  SubstackPublicationSchema,
  getAuthorProfile,
  getLeaderboard,
  getPost,
  getPublicationPosts,
  listCategories,
  searchSubstack
} from '../src/index.js';

describe('LIVE Substack pure-HTTP smoke suite', () => {
  it('fetches live categories, leaderboard, custom-domain archive, full Markdown post, search, and author profile', async () => {
    const t0 = Date.now();
    let peakRssMb = 0;
    const sampleRss = () => {
      const mb = process.memoryUsage().rss / (1024 * 1024);
      if (mb > peakRssMb) peakRssMb = mb;
    };

    // 1. Live categories
    const cats = await listCategories({ live: true });
    assert.equal(cats.source, 'live');
    assert.ok(cats.count >= 30, `expected >= 30 live categories, got ${cats.count}`);
    sampleRss();

    // 2. Paid Technology leaderboard
    const lb = await getLeaderboard('technology', { limit: 10 });
    assert.equal(lb.count, 10);
    assert.ok(SubstackPublicationSchema.safeParse(lb.publications[0]).success);
    sampleRss();

    // 3. Custom-domain archive (2026 cursor pagination) + full Markdown extraction
    const archive = await getPublicationPosts('magazine.sebastianraschka.com', {
      sort: 'new',
      limit: 3,
      includeFullContent: true
    });
    assert.equal(archive.count, 3);
    for (const post of archive.posts) {
      assert.ok(SubstackPostSchema.safeParse(post).success);
    }
    const postWithBody = archive.posts.find((p) => p.bodyMarkdown && p.bodyMarkdown.length > 200);
    assert.ok(postWithBody, 'expected at least one post with rich extracted Markdown body');
    sampleRss();

    // 4. Direct post detail with comments
    const detail = await getPost(archive.posts[0].canonicalUrl, { includeComments: true, maxCommentsPerPost: 5 });
    assert.ok(SubstackPostSchema.safeParse(detail).success);
    assert.ok(detail.bodyMarkdown && detail.bodyMarkdown.length > 100);
    sampleRss();

    // 5. Global search
    const search = await searchSubstack('AI agents', { limit: 5 });
    assert.ok(search.postCount >= 1, 'expected live search posts');
    sampleRss();

    // 6. Author public profile
    const authorHandle = lb.publications[0].authorHandle || 'semianalysis';
    const profile = await getAuthorProfile(authorHandle);
    assert.ok(SubstackAuthorProfileSchema.safeParse(profile).success);
    sampleRss();

    const elapsedMs = Date.now() - t0;
    console.error(
      `[substack-mcp live-smoke] PASS in ${elapsedMs}ms | peakRSS=${peakRssMb.toFixed(1)} MB | ` +
        `categories=${cats.count} | leaderboard=${lb.count} | posts=${archive.count} | ` +
        `bodyMdLen=${postWithBody.bodyMarkdown.length} | links=${postWithBody.outboundLinks.length} | ` +
        `searchPosts=${search.postCount} | author=@${profile.handle}`
    );
    assert.ok(peakRssMb < 180, `peak RSS ${peakRssMb.toFixed(1)} MB exceeded 180 MB target`);
  });
});
