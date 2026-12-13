import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  flattenComments,
  getAuthorProfile,
  getLeaderboard,
  getPost,
  getPostComments,
  getPublicationPosts,
  listCategories,
  normalizeAuthorProfile,
  normalizeLeaderboardItem,
  normalizePost,
  postFilterReason,
  searchSubstack
} from '../src/client.js';
import { SubstackHttpClient } from '../src/http.js';
import {
  CategorySchema,
  InputValidationError,
  SubstackAuthorProfileSchema,
  SubstackCommentSchema,
  SubstackPostSchema,
  SubstackPublicationSchema
} from '../src/schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const loadFixture = (name) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

const categoriesFixture = loadFixture('categories.json');
const leaderboardFixture = loadFixture('leaderboard_tech_paid.json');
const archiveLennyFixture = loadFixture('archive_lenny_v2.json');
const postRaschkaFixture = loadFixture('post_detail_raschka.json');
const commentsEmptyFixture = loadFixture('post_comments_raschka.json');
const searchTopFixture = loadFixture('search_top.json');
const profileLennyFixture = loadFixture('user_profile_lenny.json');

const nestedCommentsFixture = {
  comments: [
    {
      id: 1001,
      post_id: 224206488,
      name: 'Alice Chen',
      handle: 'alicechen',
      photo_url: 'https://example.com/alice.jpg',
      body: 'Great analysis on hiring trends.',
      reaction_count: 42,
      children_count: 2,
      date: '2026-12-09T12:00:00.000Z',
      children: [
        {
          id: 1002,
          post_id: 224206488,
          name: 'Bob Park',
          handle: 'bobpark',
          body: 'Agreed, especially the AI PM surge.',
          reaction_count: 11,
          children_count: 1,
          date: '2026-12-09T13:00:00.000Z',
          children: [
            {
              id: 1003,
              post_id: 224206488,
              name: 'Carol Wu',
              handle: 'carolwu',
              body: 'Third-level reply verified.',
              reaction_count: 3,
              children_count: 0,
              date: '2026-12-09T14:00:00.000Z'
            }
          ]
        }
      ]
    },
    {
      id: 1004,
      post_id: 224206488,
      name: 'Dave Lee',
      handle: 'davelee',
      body: 'Second top-level comment.',
      reaction_count: 19,
      children_count: 0,
      date: '2026-12-09T15:00:00.000Z'
    }
  ],
  automod_hidden_comments: []
};

function createRouterClient(routes) {
  const seenUrls = [];
  const fetchImpl = async (url) => {
    seenUrls.push(String(url));
    for (const [pattern, payload] of routes) {
      const matched = typeof pattern === 'function' ? pattern(url) : url.includes(pattern);
      if (matched) {
        if (payload === 404) {
          return { ok: false, status: 404, headers: new Headers(), text: async () => 'not found' };
        }
        const body = typeof payload === 'function' ? payload(url) : payload;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify(body)
        };
      }
    }
    return { ok: false, status: 404, headers: new Headers(), text: async () => 'unmatched mock route' };
  };
  return { client: new SubstackHttpClient({ fetchImpl, sleep: async () => {} }), seenUrls };
}

describe('listCategories (offline & live fixture)', () => {
  it('returns all 35 built-in categories offline with zero HTTP calls', async () => {
    const { client, seenUrls } = createRouterClient([]);
    const res = await listCategories({ live: false, client });
    assert.equal(res.source, 'builtin');
    assert.equal(res.count, 35);
    assert.equal(seenUrls.length, 0);
    for (const c of res.categories) assert.ok(CategorySchema.safeParse(c).success);
  });

  it('fetches live categories fixture when live=true', async () => {
    const { client, seenUrls } = createRouterClient([['/api/v1/categories', categoriesFixture]]);
    const res = await listCategories({ live: true, client });
    assert.equal(res.source, 'live');
    assert.equal(res.count, 35);
    assert.equal(seenUrls.length, 1);
    assert.ok(res.categories.some((c) => c.slug === 'technology' && c.id === 4));
  });

  it('falls back cleanly to bundled categories if live endpoint fails', async () => {
    const { client } = createRouterClient([['/api/v1/categories', 404]]);
    const res = await listCategories({ live: true, client });
    assert.equal(res.source, 'fallback');
    assert.equal(res.count, 35);
  });
});

describe('getLeaderboard (real paid Technology fixture)', () => {
  it('normalizes real paid Technology leaderboard items with ranks and custom domains', async () => {
    const { client, seenUrls } = createRouterClient([
      ['/api/v1/category/leaderboard/4/paid?page=0', leaderboardFixture]
    ]);
    const res = await getLeaderboard('technology', { limit: 10, client });
    assert.equal(res.category.id, 4);
    assert.equal(res.title, 'Bestsellers in Technology');
    assert.equal(res.count, 10);
    assert.equal(res.hasMore, true);
    assert.equal(seenUrls.length, 1);

    const first = res.publications[0];
    assert.equal(first.rank, 1);
    assert.equal(first.name, 'SemiAnalysis');
    assert.equal(first.customDomain, 'newsletter.semianalysis.com');
    assert.equal(first.baseUrl, 'https://newsletter.semianalysis.com');
    assert.equal(first.authorName, 'Dylan Patel');
    assert.equal(first.authorHandle, 'semianalysis');
    assert.equal(first.freeSubscriberOrderOfMagnitude, '342K+');
    assert.equal(first.bestsellerTier, 10000);
    assert.equal(first.paymentsEnabled, true);
    for (const pub of res.publications) assert.ok(SubstackPublicationSchema.safeParse(pub).success);
  });

  it('supports numeric category IDs and multi-page pagination via more flag', async () => {
    const page1 = {
      title: 'Bestsellers in Technology',
      more: false,
      items: [
        {
          publication: {
            id: 9999991,
            name: 'Page Two Pub',
            subdomain: 'pagetwopub',
            custom_domain: null,
            payments_state: 'enabled',
            language: 'en'
          },
          user: { name: 'Writer Two', handle: 'writertwo' }
        }
      ]
    };
    const { client, seenUrls } = createRouterClient([
      ['/api/v1/category/leaderboard/4/paid?page=0', leaderboardFixture],
      ['/api/v1/category/leaderboard/4/paid?page=1', page1]
    ]);
    const res = await getLeaderboard(4, { limit: 30, maxPages: 2, client });
    assert.equal(seenUrls.length, 2);
    assert.equal(res.count, 11);
    assert.equal(res.publications[10].rank, 26);
    assert.equal(res.publications[10].baseUrl, 'https://pagetwopub.substack.com');
  });

  it('enriches leaderboard publications with author profiles when enrichAuthorProfiles=true', async () => {
    const { client, seenUrls } = createRouterClient([
      ['/api/v1/category/leaderboard/4/paid?page=0', { ...leaderboardFixture, items: leaderboardFixture.items.slice(0, 2) }],
      ['/api/v1/user/', profileLennyFixture]
    ]);
    const res = await getLeaderboard('technology', { limit: 2, enrichAuthorProfiles: true, client });
    assert.equal(res.count, 2);
    assert.ok(res.publications[0].authorProfile);
    assert.equal(res.publications[0].authorProfile.handle, 'lennyrachitsky');
    assert.ok(seenUrls.some((u) => u.includes('/api/v1/user/')));
  });

  it('rejects categories with leaderboardEnabled=false (e.g. podcast)', async () => {
    await assert.rejects(() => getLeaderboard('podcast'), InputValidationError);
  });

  it('normalizes leaderboard publication without base_url using subdomain fallback', () => {
    const pub = normalizeLeaderboardItem({
      publication: { id: 123, name: 'Solo Sub', subdomain: 'solosub', payments_state: 'disabled' },
      user: { name: 'Solo', handle: 'solo' }
    });
    assert.equal(pub.baseUrl, 'https://solosub.substack.com');
    assert.equal(pub.paymentsEnabled, false);
  });
});

describe('getPublicationPosts (2026 cursor pagination, NEVER offset=0)', () => {
  it('fetches archive using cursor pagination and NEVER sends offset parameter', async () => {
    const page2 = {
      posts: [
        {
          id: 221000001,
          title: 'Older Lenny Post',
          slug: 'older-lenny-post',
          canonical_url: 'https://www.lennysnewsletter.com/p/older-lenny-post',
          post_date: '2026-10-20T14:00:00.000Z',
          audience: 'everyone',
          wordcount: 1500,
          reaction_count: 120,
          comment_count: 9,
          restacks: 4
        }
      ],
      nextCursor: null
    };
    const { client, seenUrls } = createRouterClient([
      [(u) => u.includes('/api/v1/archive') && !u.includes('cursor='), archiveLennyFixture],
      [(u) => u.includes('/api/v1/archive') && u.includes('cursor='), page2]
    ]);

    const res = await getPublicationPosts('www.lennysnewsletter.com', { sort: 'new', limit: 6, client });
    assert.equal(res.count, 6);
    assert.equal(res.host, 'www.lennysnewsletter.com');
    assert.equal(res.pagesFetched, 2);
    assert.equal(seenUrls.length, 2);
    assert.ok(seenUrls.every((u) => !u.includes('offset=')), 'CRITICAL: archive URL must NEVER contain offset=');
    assert.ok(seenUrls[1].includes('cursor='), 'second page must pass cursor=nextCursor');
    for (const post of res.posts) assert.ok(SubstackPostSchema.safeParse(post).success);
  });

  it('gracefully supports legacy raw array archive responses', async () => {
    const { client } = createRouterClient([
      ['/api/v1/archive', archiveLennyFixture.posts.slice(0, 2)]
    ]);
    const res = await getPublicationPosts('www.lennysnewsletter.com', { limit: 5, client });
    assert.equal(res.count, 2);
    assert.equal(res.hasMore, false);
  });

  it('filters by audience=everyone (free posts only)', async () => {
    const { client } = createRouterClient([['/api/v1/archive', { posts: archiveLennyFixture.posts, nextCursor: null }]]);
    const res = await getPublicationPosts('www.lennysnewsletter.com', { audience: 'everyone', limit: 10, client });
    assert.equal(res.count, 1);
    assert.equal(res.posts[0].slug, '35-premium-tools-free-for-a-yearnow');
    assert.equal(res.posts[0].isPaywalled, false);
  });

  it('filters by audience=only_paid', async () => {
    const { client } = createRouterClient([['/api/v1/archive', { posts: archiveLennyFixture.posts, nextCursor: null }]]);
    const res = await getPublicationPosts('www.lennysnewsletter.com', { audience: 'only_paid', limit: 10, client });
    assert.equal(res.count, 4);
    assert.ok(res.posts.every((p) => p.isPaywalled === true));
  });

  it('filters by keywords against title, subtitle, tags, and excerpt', async () => {
    const { client } = createRouterClient([['/api/v1/archive', { posts: archiveLennyFixture.posts, nextCursor: null }]]);
    const res = await getPublicationPosts('www.lennysnewsletter.com', { keywords: 'management', limit: 10, client });
    assert.equal(res.count, 1);
    assert.equal(res.posts[0].slug, 'the-management-training-you-never');
  });

  it('filters by sinceDate and stops paginating once archive passes cutoff', async () => {
    const { client, seenUrls } = createRouterClient([['/api/v1/archive', archiveLennyFixture]]);
    const res = await getPublicationPosts('www.lennysnewsletter.com', {
      sinceDate: '2026-12-01T00:00:00.000Z',
      limit: 10,
      client
    });
    assert.equal(res.count, 2);
    assert.equal(seenUrls.length, 1);
  });

  it('hydrates full Markdown content and comments when includeFullContent & includeComments are true', async () => {
    const { client, seenUrls } = createRouterClient([
      ['/api/v1/archive', { posts: [archiveLennyFixture.posts[0]], nextCursor: null }],
      ['/api/v1/posts/the-management-training-you-never', postRaschkaFixture],
      ['/api/v1/post/', nestedCommentsFixture]
    ]);
    const res = await getPublicationPosts('www.lennysnewsletter.com', {
      limit: 1,
      includeFullContent: true,
      includeComments: true,
      maxCommentsPerPost: 3,
      client
    });
    assert.equal(res.count, 1);
    assert.ok(res.posts[0].bodyMarkdown.length > 500);
    assert.ok(res.posts[0].outboundLinks.length > 0);
    assert.equal(res.posts[0].comments.length, 3);
    assert.ok(seenUrls.some((u) => u.includes('/api/v1/posts/')));
    assert.ok(seenUrls.some((u) => u.includes('/comments?all_comments=true')));
  });

  it('rejects invalid sort, audience, or sinceDate parameters', async () => {
    await assert.rejects(() => getPublicationPosts('garymarcus', { sort: 'invalid' }), InputValidationError);
    await assert.rejects(() => getPublicationPosts('garymarcus', { audience: 'vip' }), InputValidationError);
    await assert.rejects(() => getPublicationPosts('garymarcus', { sinceDate: 'not-a-date' }), InputValidationError);
  });
});

describe('getPost & getPostComments (real Raschka detail + nested comments)', () => {
  it('fetches and parses real Raschka post detail with Markdown, plain text, links, tags, and bylines', async () => {
    const { client } = createRouterClient([
      ['/api/v1/posts/how-us-and-chinese-llms-build-on', postRaschkaFixture]
    ]);
    const post = await getPost('https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on', { client });
    assert.ok(SubstackPostSchema.safeParse(post).success);
    assert.equal(post.publicationHost, 'magazine.sebastianraschka.com');
    assert.equal(post.slug, 'how-us-and-chinese-llms-build-on');
    assert.equal(post.wordCount, 8563);
    assert.equal(post.readingTimeMinutes, Math.round(8563 / 225));
    assert.equal(post.audience, 'only_paid');
    assert.equal(post.isPaywalled, true);
    assert.ok(post.tags.includes('LLM Research'));
    assert.ok(post.bodyMarkdown.includes('## '));
    assert.ok(post.outboundLinks.includes('https://arxiv.org/abs/2104.09864'));
  });

  it('supports { publication, slug } target object with comments and author enrichment', async () => {
    const { client } = createRouterClient([
      ['/api/v1/posts/how-us-and-chinese-llms-build-on', postRaschkaFixture],
      ['/api/v1/post/', nestedCommentsFixture],
      ['/api/v1/user/', profileLennyFixture]
    ]);
    const post = await getPost(
      { publication: 'magazine.sebastianraschka.com', slug: 'how-us-and-chinese-llms-build-on' },
      { includeComments: true, enrichAuthorProfile: true, client }
    );
    assert.equal(post.comments.length, 4);
    assert.deepEqual(post.comments.map((c) => c.depth), [0, 1, 2, 0]);
    assert.ok(post.authorProfile);
  });

  it('throws clear error when post returns 404', async () => {
    const { client } = createRouterClient([['/api/v1/posts/', 404]]);
    await assert.rejects(
      () => getPost('https://garymarcus.substack.com/p/missing-slug', { client }),
      /Substack post not found/
    );
  });

  it('handles empty comments fixture cleanly', async () => {
    const { client } = createRouterClient([['/api/v1/post/12345/comments', commentsEmptyFixture]]);
    const res = await getPostComments('magazine.sebastianraschka.com', 12345, { client });
    assert.equal(res.count, 0);
    assert.deepEqual(res.comments, []);
  });

  it('flattens nested reply trees respecting limit and validates every comment', () => {
    const flat = flattenComments(nestedCommentsFixture.comments, { limit: 3, postId: 224206488 });
    assert.equal(flat.length, 3);
    assert.deepEqual(flat.map((c) => [c.id, c.depth]), [
      [1001, 0],
      [1002, 1],
      [1003, 2]
    ]);
    for (const c of flat) assert.ok(SubstackCommentSchema.safeParse(c).success);
  });

  it('rejects non-numeric postId in getPostComments', async () => {
    await assert.rejects(() => getPostComments('garymarcus', 'abc'), InputValidationError);
  });
});

describe('searchSubstack & getAuthorProfile (real fixtures)', () => {
  it('parses both posts and profileSearchResults from real search_top fixture', async () => {
    const { client } = createRouterClient([['/api/v1/top/search', searchTopFixture]]);
    const res = await searchSubstack('AI', { limit: 10, client });
    assert.equal(res.query, 'AI');
    assert.ok(res.postCount >= 1);
    assert.ok(res.profileCount >= 1);
    assert.ok(res.nextCursor);
    for (const post of res.posts) assert.ok(SubstackPostSchema.safeParse(post).success);
    for (const prof of res.profiles) assert.ok(SubstackAuthorProfileSchema.safeParse(prof).success);
  });

  it('supports type=posts and type=profiles filters cleanly', async () => {
    const { client } = createRouterClient([['/api/v1/top/search', searchTopFixture]]);
    const postsOnly = await searchSubstack('AI', { type: 'posts', client });
    assert.ok(postsOnly.postCount >= 1);
    assert.equal(postsOnly.profileCount, 0);

    const profilesOnly = await searchSubstack('AI', { type: 'profiles', client });
    assert.equal(profilesOnly.postCount, 0);
    assert.ok(profilesOnly.profileCount >= 1);
  });

  it('rejects empty query or invalid type in searchSubstack', async () => {
    await assert.rejects(() => searchSubstack('   '), InputValidationError);
    await assert.rejects(() => searchSubstack('AI', { type: 'notes' }), InputValidationError);
  });

  it('parses real user_profile_lenny fixture cleanly with subscriber/follower/publication stats', async () => {
    const { client } = createRouterClient([
      ['/api/v1/user/lennyrachitsky/public_profile', profileLennyFixture]
    ]);
    const profile = await getAuthorProfile('@lennyrachitsky', { client });
    assert.ok(SubstackAuthorProfileSchema.safeParse(profile).success);
    assert.equal(profile.handle, 'lennyrachitsky');
    assert.equal(profile.name, 'Lenny Rachitsky');
    assert.equal(profile.subscriberCountNumber, 77);
    assert.equal(profile.subscriberCountString, '77 subscribers');
    assert.equal(profile.roughFreeSubscribers, 10);
    assert.equal(profile.followerCount, 110);
    assert.equal(profile.primaryPublication.subdomain, 'lennyrachitsky');
    assert.equal(profile.primaryPublication.baseUrl, 'https://lennyrachitsky.substack.com');
  });

  it('throws clear error when author profile returns 404', async () => {
    const { client } = createRouterClient([['/api/v1/user/', 404]]);
    await assert.rejects(() => getAuthorProfile('nobody_here_404', { client }), /author profile not found/i);
  });

  it('normalizes author userLinks deduplicating and dropping malformed URLs', () => {
    const profile = normalizeAuthorProfile({
      id: 1,
      handle: 'testwriter',
      name: 'Test Writer',
      userLinks: [
        { type: 'twitter', label: 'X', url: 'https://x.com/testwriter' },
        { type: 'twitter', label: 'X dup', url: 'https://x.com/testwriter' },
        { type: 'bad', label: 'Bad', url: 'not-a-url' }
      ]
    });
    assert.equal(profile.userLinks.length, 1);
    assert.equal(profile.userLinks[0].url, 'https://x.com/testwriter');
  });

  it('postFilterReason evaluates audience, sinceDate, and multi-token keywords', () => {
    const post = normalizePost(archiveLennyFixture.posts[0], { host: 'www.lennysnewsletter.com' });
    assert.equal(postFilterReason(post, { audience: 'all' }), null);
    assert.equal(postFilterReason(post, { audience: 'everyone' }), 'audience');
    assert.equal(postFilterReason(post, { sinceDate: '2027-01-01' }), 'since_date');
    assert.equal(postFilterReason(post, { keywords: 'blockchain,crypto' }), 'keywords');
    assert.equal(postFilterReason(post, { keywords: 'prism,career' }), null);
  });
});
