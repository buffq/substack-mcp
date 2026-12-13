/**
 * High-level Substack Pure-HTTP JSON API client & record normalizers.
 *
 * Verified 2026 Substack public JSON APIs (zero WAF, zero API key, zero browser):
 *  1. Categories:    GET https://substack.com/api/v1/categories
 *  2. Leaderboard:   GET https://substack.com/api/v1/category/leaderboard/{categoryId}/paid?page={p}
 *  3. Archive:       GET https://{host}/api/v1/archive?sort={new|top}&limit={n}[&cursor={c}]
 *                    (CRITICAL: NEVER send `offset` — Substack returns HTTP 400 Invalid value!)
 *  4. Post Detail:   GET https://{host}/api/v1/posts/{slug}
 *  5. Post Comments: GET https://{host}/api/v1/post/{postId}/comments?all_comments=true&sort=best_first
 *  6. Global Search: GET https://substack.com/api/v1/top/search?query={q}&page={p}
 *  7. Author Profile:GET https://substack.com/api/v1/user/{handle}/public_profile
 */

import { countWords, estimateReadingTimeMinutes, parseSubstackHtml } from './html.js';
import { SubstackHttpClient, runWithConcurrency } from './http.js';
import {
  OFFICIAL_CATEGORIES,
  normalizePublicationHost,
  parsePostTarget,
  resolveCategory,
  sanitizeHandle
} from './presets.js';
import {
  AUDIENCE_TYPES,
  CategorySchema,
  InputValidationError,
  SubstackAuthorProfileSchema,
  SubstackCommentSchema,
  SubstackPostSchema,
  SubstackPublicationSchema
} from './schema.js';

export const SUBSTACK_API_ORIGIN = 'https://substack.com';
const ARCHIVE_PAGE_MAX = 50;

function safeIsoDate(raw) {
  if (!raw) return null;
  const ts = Date.parse(String(raw));
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toISOString();
}

function safeHttpsUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
  } catch {
    // ignore malformed URLs
  }
  return null;
}

function nonEmptyString(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  return s.length > 0 ? s : null;
}

function nonNegInt(raw, fallback = 0) {
  if (raw === null || raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

function nullableNonNegInt(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function resolveClient(options = {}) {
  if (options.client instanceof SubstackHttpClient) return options.client;
  if (options.client && typeof options.client.getJson === 'function') return options.client;
  return new SubstackHttpClient({
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    maxRetries: options.maxRetries,
    requestDelayMs: options.requestDelayMs,
    log: options.log
  });
}

function normalizeAudience(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (AUDIENCE_TYPES.includes(s)) return s;
  if (s === 'paid' || s === 'subscribers') return 'only_paid';
  return 'unknown';
}

function derivePublicationUrls(pubObj, fallbackHost = null) {
  const customDomain = nonEmptyString(pubObj?.custom_domain)?.replace(/^https?:\/\//i, '').replace(/\/+$/, '') || null;
  const subdomain = nonEmptyString(pubObj?.subdomain) || null;
  const baseUrlRaw = safeHttpsUrl(pubObj?.base_url);

  let host = fallbackHost;
  let baseUrl = baseUrlRaw;

  if (baseUrl) {
    try {
      host = new URL(baseUrl).hostname.toLowerCase();
    } catch {
      // keep fallback
    }
  } else if (customDomain && customDomain.includes('.')) {
    host = customDomain.toLowerCase();
    baseUrl = `https://${host}`;
  } else if (subdomain) {
    host = `${subdomain.toLowerCase()}.substack.com`;
    baseUrl = `https://${host}`;
  } else if (host) {
    baseUrl = `https://${host}`;
  }

  return {
    host: host || 'substack.com',
    baseUrl: (baseUrl || 'https://substack.com').replace(/\/+$/, ''),
    subdomain: subdomain || (host && host.endsWith('.substack.com') ? host.slice(0, -'.substack.com'.length) : null),
    customDomain
  };
}

/**
 * Normalize a raw Substack category entry.
 *
 * @param {object} raw
 */
export function normalizeCategory(raw) {
  const candidate = {
    id: raw?.id ?? raw?.slug ?? 'unknown',
    slug: String(raw?.slug || raw?.canonical_name || raw?.id || 'unknown').trim(),
    name: String(raw?.name || raw?.slug || 'Unknown').trim(),
    leaderboardEnabled: Boolean(raw?.leaderboard_enabled ?? raw?.leaderboardEnabled ?? false),
    rank: typeof raw?.rank === 'number' && Number.isFinite(raw.rank) ? Math.floor(raw.rank) : null,
    emoji: nonEmptyString(raw?.emoji),
    description: nonEmptyString(raw?.leaderboard_description ?? raw?.description)
  };
  return CategorySchema.parse(candidate);
}

/**
 * Normalize one comment object and recursively flatten nested replies with `depth`.
 *
 * @param {Array<object>} rawComments
 * @param {{ limit?: number, depth?: number, out?: Array<object>, postId?: number | string | null }} [opts]
 */
export function flattenComments(rawComments, { limit = 50, depth = 0, out = [], postId = null } = {}) {
  if (!Array.isArray(rawComments)) return out;
  for (const raw of rawComments) {
    if (out.length >= limit) break;
    if (!raw || typeof raw !== 'object') continue;
    const body = String(raw.body ?? '').trim();
    if (!body && !raw.id) continue;

    const normalized = {
      id: raw.id ?? `c-${out.length + 1}`,
      postId: raw.post_id ?? postId ?? null,
      authorName: nonEmptyString(raw.name || raw.author_name || raw.user?.name) || 'Anonymous',
      authorHandle: nonEmptyString(raw.handle || raw.user?.handle),
      authorPhotoUrl: safeHttpsUrl(raw.photo_url || raw.user?.photo_url),
      body,
      reactionCount: nonNegInt(raw.reaction_count, 0),
      childrenCount: nonNegInt(raw.children_count ?? raw.descendants_count ?? raw.children?.length, 0),
      dateIso: safeIsoDate(raw.date || raw.created_at),
      depth
    };

    const parsed = SubstackCommentSchema.safeParse(normalized);
    if (parsed.success) {
      out.push(parsed.data);
    }

    if (out.length < limit && Array.isArray(raw.children) && raw.children.length > 0) {
      flattenComments(raw.children, { limit, depth: depth + 1, out, postId: normalized.postId });
    }
  }
  return out;
}

/**
 * Normalize a Substack author public profile response (`/api/v1/user/{handle}/public_profile`).
 *
 * @param {object} raw
 * @param {{ now?: Date }} [options]
 */
export function normalizeAuthorProfile(raw, { now = new Date() } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const handle = nonEmptyString(raw.handle || raw.slug);
  if (!handle) return null;

  const userLinks = [];
  const seenUrls = new Set();
  for (const link of Array.isArray(raw.userLinks) ? raw.userLinks : []) {
    const url = safeHttpsUrl(link?.url);
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    userLinks.push({
      type: nonEmptyString(link?.type) || 'link',
      label: nonEmptyString(link?.label || link?.value),
      url
    });
  }

  // Enrich primaryPublication from publicationUsers when available
  const rawPrimary = raw.primaryPublication && typeof raw.primaryPublication === 'object' ? raw.primaryPublication : null;
  const matchingPubUser = Array.isArray(raw.publicationUsers)
    ? raw.publicationUsers.find((pu) => pu?.is_primary || (rawPrimary && pu?.publication_id === rawPrimary.id))
      || raw.publicationUsers[0]
    : null;
  const pubDetail = matchingPubUser?.publication || rawPrimary;

  let primaryPublication = null;
  if (pubDetail && (pubDetail.name || pubDetail.subdomain || pubDetail.custom_domain)) {
    const urls = derivePublicationUrls(pubDetail);
    primaryPublication = {
      id: nullableNonNegInt(pubDetail.id ?? rawPrimary?.id),
      name: nonEmptyString(pubDetail.name || rawPrimary?.name || urls.subdomain) || handle,
      subdomain: urls.subdomain,
      customDomain: urls.customDomain,
      baseUrl: urls.baseUrl,
      description: nonEmptyString(pubDetail.hero_text || pubDetail.description)
    };
  }

  const subscriberCountNumber = nullableNonNegInt(raw.subscriberCountNumber ?? raw.subscriberCount);
  const bestsellerTier = nullableNonNegInt(raw.bestseller_tier ?? raw.status?.bestsellerTier);
  const recommendationCount = nullableNonNegInt(
    raw.primaryPublicationRecommendationCount ?? raw.recommendationCount ?? raw.recommendationListCount
  );

  const candidate = {
    id: nullableNonNegInt(raw.id),
    handle,
    name: nonEmptyString(raw.name) || handle,
    bio: nonEmptyString(raw.bio),
    photoUrl: safeHttpsUrl(raw.photo_url),
    profileUrl: `https://substack.com/@${encodeURIComponent(handle)}`,
    subscriberCountNumber,
    subscriberCountString: nonEmptyString(raw.subscriberCountString),
    roughFreeSubscribers: nullableNonNegInt(raw.rough_num_free_subscribers_int),
    followerCount: nullableNonNegInt(raw.followerCount),
    bestsellerTier,
    recommendationCount,
    userLinks,
    primaryPublication,
    scrapedAt: now.toISOString()
  };

  return SubstackAuthorProfileSchema.parse(candidate);
}

/**
 * Normalize one leaderboard item (`{ publication, user }`) into `SubstackPublicationSchema`.
 *
 * @param {object} rawItem
 * @param {{ rank?: number | null, category?: { slug?: string, name?: string } | null, now?: Date }} [options]
 */
export function normalizeLeaderboardItem(rawItem, { rank = null, category = null, now = new Date() } = {}) {
  const pub = rawItem?.publication || rawItem;
  const user = rawItem?.user || null;
  if (!pub || typeof pub !== 'object') return null;

  const urls = derivePublicationUrls(pub);
  const pubId = nullableNonNegInt(pub.id);
  const subdomain = urls.subdomain || urls.host;

  const candidate = {
    id: pubId !== null ? `pub:${pubId}` : `pub:${subdomain}`,
    recordType: 'publication',
    publicationId: pubId,
    rank: typeof rank === 'number' && rank >= 1 ? Math.floor(rank) : null,
    categorySlug: nonEmptyString(category?.slug),
    categoryName: nonEmptyString(category?.name),
    name: nonEmptyString(pub.name) || subdomain,
    subdomain,
    customDomain: urls.customDomain,
    baseUrl: urls.baseUrl,
    description: nonEmptyString(pub.hero_text || pub.description),
    logoUrl: safeHttpsUrl(pub.logo_url || pub.logo_url_wide),
    language: nonEmptyString(pub.language),
    rankingDetail: nonEmptyString(pub.rankingDetail),
    rankingDetailFreeIncluded: nonEmptyString(pub.rankingDetailFreeIncluded),
    freeSubscriberCountText: nonEmptyString(pub.rankingDetailFreeSubscriberCount),
    freeSubscriberOrderOfMagnitude: nonEmptyString(pub.freeSubscriberCountOrderOfMagnitude),
    bestsellerTier: nullableNonNegInt(pub.author_bestseller_tier ?? pub.author_badge?.tier ?? user?.bestseller_tier),
    authorName: nonEmptyString(pub.author_name || pub.primary_profile_name || user?.name),
    authorHandle: nonEmptyString(pub.author_handle || user?.handle),
    authorBio: nonEmptyString(pub.author_bio || user?.bio),
    authorPhotoUrl: safeHttpsUrl(pub.author_photo_url || pub.primary_profile_photo_url || user?.photo_url),
    twitterHandle: nonEmptyString(pub.twitter_screen_name || user?.twitter_screen_name),
    paymentsEnabled: pub.payments_state === 'enabled',
    podcastEnabled: Boolean(pub.podcast_enabled),
    scrapedAt: now.toISOString()
  };

  return SubstackPublicationSchema.parse(candidate);
}

/**
 * Normalize one archive, detail, or search Substack post object into `SubstackPostSchema`.
 *
 * @param {object} rawPost
 * @param {{ publication?: object | null, host?: string | null, baseUrl?: string | null, subdomain?: string | null, parseBody?: boolean, maxMarkdownLength?: number, now?: Date }} [options]
 */
export function normalizePost(
  rawPost,
  {
    publication = null,
    host = null,
    baseUrl = null,
    subdomain = null,
    parseBody = true,
    maxMarkdownLength = 0,
    now = new Date()
  } = {}
) {
  if (!rawPost || typeof rawPost !== 'object') return null;

  const canonicalUrlRaw = safeHttpsUrl(rawPost.canonical_url);
  let derivedHost = host;
  let derivedBaseUrl = baseUrl;
  let derivedSubdomain = subdomain;
  let pubName = nonEmptyString(publication?.name || rawPost.publication?.name);

  if (publication || rawPost.publication) {
    const urls = derivePublicationUrls(publication || rawPost.publication, derivedHost);
    derivedHost = derivedHost || urls.host;
    derivedBaseUrl = derivedBaseUrl || urls.baseUrl;
    derivedSubdomain = derivedSubdomain || urls.subdomain;
  }

  if (canonicalUrlRaw) {
    try {
      const u = new URL(canonicalUrlRaw);
      if (!derivedHost) derivedHost = u.hostname.toLowerCase();
      if (!derivedBaseUrl) derivedBaseUrl = `${u.protocol}//${u.hostname.toLowerCase()}`;
      if (!derivedSubdomain && derivedHost.endsWith('.substack.com')) {
        derivedSubdomain = derivedHost.slice(0, -'.substack.com'.length);
      }
    } catch {
      // ignore
    }
  }

  derivedHost = derivedHost || 'substack.com';
  derivedBaseUrl = derivedBaseUrl || `https://${derivedHost}`;

  const slug =
    nonEmptyString(rawPost.slug) ||
    (canonicalUrlRaw ? canonicalUrlRaw.match(/\/p\/([^/?#]+)/i)?.[1] : null) ||
    (rawPost.id ? String(rawPost.id) : null);
  if (!slug) return null;

  const title = nonEmptyString(rawPost.title || rawPost.social_title || rawPost.search_engine_title) || slug;
  const canonicalUrl = canonicalUrlRaw || `${derivedBaseUrl}/p/${encodeURIComponent(slug)}`;

  const authors = [];
  for (const b of Array.isArray(rawPost.publishedBylines) ? rawPost.publishedBylines : []) {
    const name = nonEmptyString(b?.name);
    if (!name) continue;
    authors.push({
      name,
      handle: nonEmptyString(b?.handle),
      bio: nonEmptyString(b?.bio),
      photoUrl: safeHttpsUrl(b?.photo_url),
      twitterHandle: nonEmptyString(b?.twitter_screen_name),
      isGuest: Boolean(b?.is_guest),
      bestsellerTier: nullableNonNegInt(b?.bestseller_tier ?? b?.status?.bestsellerTier)
    });
    if (!pubName && b?.primaryPublicationName && !b?.is_guest) {
      pubName = nonEmptyString(b.primaryPublicationName);
    }
  }

  const tags = [];
  const seenTags = new Set();
  for (const t of Array.isArray(rawPost.postTags) ? rawPost.postTags : []) {
    const tagName = nonEmptyString(typeof t === 'string' ? t : t?.name || t?.slug);
    if (tagName && !seenTags.has(tagName.toLowerCase())) {
      seenTags.add(tagName.toLowerCase());
      tags.push(tagName);
    }
  }

  let bodyMarkdown = null;
  let bodyText = null;
  let outboundLinks = [];
  let htmlWordEstimate = 0;

  if (parseBody && typeof rawPost.body_html === 'string' && rawPost.body_html.trim()) {
    const parsedHtml = parseSubstackHtml(rawPost.body_html, {
      maxMarkdownLength,
      maxTextLength: maxMarkdownLength
    });
    bodyMarkdown = parsedHtml.bodyMarkdown;
    bodyText = parsedHtml.bodyText;
    outboundLinks = parsedHtml.outboundLinks;
    htmlWordEstimate = parsedHtml.wordCountEstimate;
  }

  const rawWordCount = nullableNonNegInt(rawPost.wordcount ?? rawPost.word_count);
  const wordCount = rawWordCount ?? (htmlWordEstimate > 0 ? htmlWordEstimate : null);
  const readingTimeMinutes = estimateReadingTimeMinutes(wordCount || countWords(bodyText));

  const audience = normalizeAudience(rawPost.audience);
  const postId = nullableNonNegInt(rawPost.id);
  const publicationId = nullableNonNegInt(rawPost.publication_id ?? publication?.id);

  // Sum reactions if reaction_count is absent
  let reactionCount = nonNegInt(rawPost.reaction_count, -1);
  if (reactionCount < 0) {
    if (rawPost.reactions && typeof rawPost.reactions === 'object') {
      reactionCount = Object.values(rawPost.reactions).reduce((acc, v) => acc + nonNegInt(v, 0), 0);
    } else {
      reactionCount = 0;
    }
  }

  const id = postId !== null ? `post:${derivedHost}:${postId}` : `post:${derivedHost}:${slug}`;

  const candidate = {
    id,
    recordType: 'post',
    postId,
    publicationId,
    publicationName: pubName,
    publicationSubdomain: derivedSubdomain,
    publicationHost: derivedHost,
    publicationUrl: derivedBaseUrl,
    slug,
    title,
    subtitle: nonEmptyString(rawPost.subtitle || rawPost.description || rawPost.search_engine_description),
    canonicalUrl,
    postType: nonEmptyString(rawPost.type) || 'newsletter',
    audience,
    isPaywalled: audience === 'only_paid' || audience === 'founding',
    publishedAtIso: safeIsoDate(rawPost.post_date || rawPost.published_at),
    updatedAtIso: safeIsoDate(rawPost.updated_at),
    wordCount,
    readingTimeMinutes,
    reactionCount,
    commentCount: nonNegInt(rawPost.comment_count, 0),
    restacks: nonNegInt(rawPost.restacks, 0),
    authors,
    primaryAuthor: authors[0]?.name ?? null,
    primaryAuthorHandle: authors[0]?.handle ?? null,
    tags,
    sectionName: nonEmptyString(rawPost.section_name),
    coverImage: safeHttpsUrl(rawPost.cover_image),
    podcastUrl: safeHttpsUrl(rawPost.podcast_url),
    podcastDurationSeconds:
      typeof rawPost.podcast_duration === 'number' && Number.isFinite(rawPost.podcast_duration) && rawPost.podcast_duration >= 0
        ? rawPost.podcast_duration
        : null,
    truncatedBodyText: nonEmptyString(rawPost.truncated_body_text),
    bodyMarkdown,
    bodyText,
    outboundLinks,
    scrapedAt: now.toISOString()
  };

  return SubstackPostSchema.parse(candidate);
}

/**
 * Evaluate keyword, audience, and sinceDate filters on a normalized post.
 * Returns `null` if it matches, or a filter reason string if excluded.
 */
export function postFilterReason(post, { audience = 'all', keywords = '', sinceDate = null } = {}) {
  const normAudience = String(audience || 'all').trim().toLowerCase();
  if (normAudience !== 'all' && post.audience !== normAudience) {
    return 'audience';
  }

  if (sinceDate) {
    const cutoffMs = Date.parse(String(sinceDate));
    if (Number.isFinite(cutoffMs)) {
      const postMs = post.publishedAtIso ? Date.parse(post.publishedAtIso) : NaN;
      if (!Number.isFinite(postMs) || postMs < cutoffMs) {
        return 'since_date';
      }
    }
  }

  const kwTokens = Array.isArray(keywords)
    ? keywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean)
    : String(keywords || '')
        .split(/[,\s]+/)
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);

  if (kwTokens.length > 0) {
    const haystack = [
      post.title,
      post.subtitle,
      post.publicationName,
      post.primaryAuthor,
      ...(post.tags || []),
      post.truncatedBodyText,
      post.bodyText
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    const matched = kwTokens.some((tok) => haystack.includes(tok));
    if (!matched) return 'keywords';
  }

  return null;
}

/**
 * List all 35 official Substack categories.
 * Instant offline fallback by default; pass `{ live: true }` to query `https://substack.com/api/v1/categories`.
 */
export async function listCategories({ live = false, client: clientOpt, fetchImpl, log } = {}) {
  if (!live) {
    return {
      source: 'builtin',
      count: OFFICIAL_CATEGORIES.length,
      categories: OFFICIAL_CATEGORIES.map((c) => normalizeCategory(c))
    };
  }

  const client = resolveClient({ client: clientOpt, fetchImpl, log });
  try {
    const res = await client.getJson(`${SUBSTACK_API_ORIGIN}/api/v1/categories`);
    if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
      const categories = res.data.map((raw) => normalizeCategory(raw));
      return { source: 'live', count: categories.length, categories };
    }
  } catch {
    // Graceful fallback to verified bundled catalog
  }

  return {
    source: 'fallback',
    count: OFFICIAL_CATEGORIES.length,
    categories: OFFICIAL_CATEGORIES.map((c) => normalizeCategory(c))
  };
}

/**
 * Fetch Substack's official paid bestseller leaderboard for a category.
 *
 * @param {string | number} categoryInput
 * @param {object} [options]
 */
export async function getLeaderboard(
  categoryInput,
  {
    page = 0,
    maxPages = 1,
    limit = 25,
    enrichAuthorProfiles = false,
    concurrency = 3,
    client: clientOpt,
    fetchImpl,
    requestDelayMs = 0,
    log,
    now = () => new Date()
  } = {}
) {
  const category = resolveCategory(categoryInput);
  if (category.leaderboardEnabled === false) {
    throw new InputValidationError(
      `Category "${category.slug}" (${category.name}) does not expose a paid leaderboard on Substack`
    );
  }

  const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 25)));
  const startPage = Math.max(0, Math.floor(Number(page) || 0));
  const pagesBudget = Math.max(1, Math.min(20, Math.floor(Number(maxPages) || Math.ceil(safeLimit / 25))));
  const client = resolveClient({ client: clientOpt, fetchImpl, requestDelayMs, log });

  const publications = [];
  const seenIds = new Set();
  let title = `Bestsellers in ${category.name}`;
  let hasMore = false;
  let pagesFetched = 0;

  for (let p = startPage; p < startPage + pagesBudget && publications.length < safeLimit; p += 1) {
    const url = `${SUBSTACK_API_ORIGIN}/api/v1/category/leaderboard/${encodeURIComponent(String(category.id))}/paid?page=${p}`;
    const res = await client.getJson(url);
    if (res.notFound || !res.ok || !res.data) break;
    pagesFetched += 1;

    if (nonEmptyString(res.data.title)) title = res.data.title;
    const items = Array.isArray(res.data.items) ? res.data.items : [];
    hasMore = Boolean(res.data.more);

    for (let i = 0; i < items.length && publications.length < safeLimit; i += 1) {
      const rank = p * 25 + i + 1;
      const pub = normalizeLeaderboardItem(items[i], { rank, category, now: now() });
      if (!pub || seenIds.has(pub.id)) continue;
      seenIds.add(pub.id);
      publications.push(pub);
    }

    if (!hasMore || items.length === 0) break;
  }

  if (enrichAuthorProfiles && publications.length > 0) {
    const profileCache = new Map();
    const uniqueHandles = [
      ...new Set(publications.map((p) => p.authorHandle).filter(Boolean))
    ];
    await runWithConcurrency(uniqueHandles, concurrency, async (handle) => {
      try {
        const profile = await getAuthorProfile(handle, { client, now });
        profileCache.set(handle, profile);
      } catch {
        profileCache.set(handle, null);
      }
    });
    for (const pub of publications) {
      if (pub.authorHandle && profileCache.has(pub.authorHandle)) {
        pub.authorProfile = profileCache.get(pub.authorHandle);
      }
    }
  }

  return {
    category: { id: category.id, slug: category.slug, name: category.name },
    title,
    count: publications.length,
    pagesFetched,
    hasMore,
    publications
  };
}

/**
 * Fetch comments for a Substack post and flatten nested reply threads cleanly.
 *
 * @param {string} publication
 * @param {number | string} postId
 * @param {object} [options]
 */
export async function getPostComments(
  publication,
  postId,
  { sort = 'best_first', limit = 25, client: clientOpt, fetchImpl, requestDelayMs = 0, log } = {}
) {
  const pub = normalizePublicationHost(publication);
  const safePostId = String(postId ?? '').trim();
  if (!safePostId || !/^\d+$/.test(safePostId)) {
    throw new InputValidationError(`Invalid numeric Substack postId "${postId}"`);
  }
  const safeSort = ['best_first', 'most_recent', 'oldest_first'].includes(String(sort))
    ? String(sort)
    : 'best_first';
  const safeLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 25)));

  const client = resolveClient({ client: clientOpt, fetchImpl, requestDelayMs, log });
  const url = `${pub.baseUrl}/api/v1/post/${safePostId}/comments?all_comments=true&sort=${encodeURIComponent(safeSort)}`;
  const res = await client.getJson(url);
  if (res.notFound || !res.ok || !res.data) {
    return { postId: Number(safePostId), host: pub.host, count: 0, comments: [] };
  }

  const rawComments = Array.isArray(res.data) ? res.data : res.data.comments || [];
  const comments = flattenComments(rawComments, { limit: safeLimit, postId: Number(safePostId) });
  return {
    postId: Number(safePostId),
    host: pub.host,
    count: comments.length,
    comments
  };
}

/**
 * Fetch a single Substack post by full URL or `{ publication, slug }`,
 * converting `body_html` into clean Markdown + plain text + deduplicated `outboundLinks`.
 *
 * @param {string | { publication?: string, url?: string, slug?: string }} target
 * @param {object} [options]
 */
export async function getPost(
  target,
  {
    includeComments = false,
    maxCommentsPerPost = 20,
    enrichAuthorProfile = false,
    maxMarkdownLength = 0,
    client: clientOpt,
    fetchImpl,
    requestDelayMs = 0,
    log,
    now = () => new Date()
  } = {}
) {
  const parsedTarget = parsePostTarget(target);
  const client = resolveClient({ client: clientOpt, fetchImpl, requestDelayMs, log });
  const url = `${parsedTarget.baseUrl}/api/v1/posts/${encodeURIComponent(parsedTarget.slug)}`;
  const res = await client.getJson(url);

  if (res.notFound || !res.ok || !res.data) {
    throw new Error(`Substack post not found: ${parsedTarget.canonicalUrl}`);
  }

  const post = normalizePost(res.data, {
    host: parsedTarget.host,
    baseUrl: parsedTarget.baseUrl,
    subdomain: parsedTarget.subdomain,
    parseBody: true,
    maxMarkdownLength,
    now: now()
  });

  if (includeComments && post.postId !== null) {
    try {
      const commentsRes = await getPostComments(parsedTarget.baseUrl, post.postId, {
        limit: maxCommentsPerPost,
        client
      });
      post.comments = commentsRes.comments;
    } catch {
      post.comments = [];
    }
  }

  if (enrichAuthorProfile && post.primaryAuthorHandle) {
    try {
      post.authorProfile = await getAuthorProfile(post.primaryAuthorHandle, { client, now });
    } catch {
      post.authorProfile = null;
    }
  }

  return post;
}

/**
 * Fetch posts from a Substack publication archive using 2026 cursor pagination
 * (`?sort=new&limit=N` + `&cursor=nextCursor`, NEVER `offset=0`!).
 *
 * @param {string} publication
 * @param {object} [options]
 */
export async function getPublicationPosts(
  publication,
  {
    sort = 'new',
    limit = 20,
    maxPages = 10,
    audience = 'all',
    keywords = '',
    sinceDate = null,
    includeFullContent = false,
    includeComments = false,
    maxCommentsPerPost = 10,
    enrichAuthorProfiles = false,
    maxMarkdownLength = 0,
    concurrency = 3,
    client: clientOpt,
    fetchImpl,
    requestDelayMs = 0,
    log,
    now = () => new Date()
  } = {}
) {
  const pub = normalizePublicationHost(publication);
  const safeSort = String(sort || 'new').trim().toLowerCase();
  if (safeSort !== 'new' && safeSort !== 'top') {
    throw new InputValidationError(`Invalid sort "${sort}" — expected "new" or "top"`);
  }
  const safeAudience = String(audience || 'all').trim().toLowerCase();
  if (!['all', 'everyone', 'only_paid', 'founding'].includes(safeAudience)) {
    throw new InputValidationError(`Invalid audience "${audience}" — expected "all", "everyone", "only_paid", or "founding"`);
  }
  if (sinceDate !== null && sinceDate !== undefined && String(sinceDate).trim() !== '') {
    if (!Number.isFinite(Date.parse(String(sinceDate)))) {
      throw new InputValidationError(`Invalid sinceDate "${sinceDate}" — expected ISO-8601 date (e.g. "2026-01-01")`);
    }
  }

  const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 20)));
  const safeMaxPages = Math.max(1, Math.min(50, Math.floor(Number(maxPages) || 10)));
  const client = resolveClient({ client: clientOpt, fetchImpl, requestDelayMs, log });

  const matched = [];
  const seenIds = new Set();
  let cursor = null;
  let hasMore = false;
  let pagesFetched = 0;
  const sinceMs = sinceDate ? Date.parse(String(sinceDate)) : null;

  for (let pageIdx = 0; pageIdx < safeMaxPages && matched.length < safeLimit; pageIdx += 1) {
    // Request a slightly larger page if filters are active, capped at 50; NEVER send `offset`!
    const hasFilters = safeAudience !== 'all' || Boolean(keywords) || Boolean(sinceDate);
    const remaining = safeLimit - matched.length;
    const pageSize = Math.min(ARCHIVE_PAGE_MAX, hasFilters ? Math.max(remaining, 25) : remaining);

    const qs = new URLSearchParams({ sort: safeSort, limit: String(pageSize) });
    if (cursor) qs.set('cursor', cursor);

    const url = `${pub.baseUrl}/api/v1/archive?${qs.toString()}`;
    const res = await client.getJson(url);
    if (res.notFound || !res.ok || !res.data) break;
    pagesFetched += 1;

    // Support both 2026 `{ posts, nextCursor }` envelope and legacy raw array fallback
    const rawPosts = Array.isArray(res.data) ? res.data : Array.isArray(res.data.posts) ? res.data.posts : [];
    const nextCursor = !Array.isArray(res.data) && nonEmptyString(res.data.nextCursor) ? res.data.nextCursor : null;
    hasMore = Boolean(nextCursor && rawPosts.length > 0);

    let sawOlderThanSince = false;

    for (const rawPost of rawPosts) {
      if (matched.length >= safeLimit) break;
      const normalized = normalizePost(rawPost, {
        host: pub.host,
        baseUrl: pub.baseUrl,
        subdomain: pub.subdomain,
        parseBody: Boolean(rawPost?.body_html),
        maxMarkdownLength,
        now: now()
      });
      if (!normalized || seenIds.has(normalized.id)) continue;
      seenIds.add(normalized.id);

      if (sinceMs !== null && safeSort === 'new' && normalized.publishedAtIso) {
        if (Date.parse(normalized.publishedAtIso) < sinceMs) {
          sawOlderThanSince = true;
        }
      }

      // Apply audience & sinceDate immediately; apply keywords now when not fetching full content or against metadata.
      const prelimReason = postFilterReason(normalized, {
        audience: safeAudience,
        keywords: includeFullContent ? '' : keywords,
        sinceDate
      });
      if (prelimReason) continue;

      matched.push(normalized);
    }

    if (!nextCursor || rawPosts.length === 0 || sawOlderThanSince) {
      hasMore = Boolean(nextCursor && !sawOlderThanSince);
      break;
    }
    cursor = nextCursor;
  }

  let finalPosts = matched;

  // Hydrate full post details (clean Markdown + plain text + outbound links) in bounded concurrency
  if (includeFullContent && finalPosts.length > 0) {
    const hydrated = await runWithConcurrency(finalPosts, concurrency, async (stub) => {
      if (stub.bodyMarkdown) return stub;
      try {
        const detailUrl = `${pub.baseUrl}/api/v1/posts/${encodeURIComponent(stub.slug)}`;
        const detailRes = await client.getJson(detailUrl);
        if (detailRes.ok && detailRes.data) {
          const full = normalizePost(detailRes.data, {
            host: pub.host,
            baseUrl: pub.baseUrl,
            subdomain: pub.subdomain,
            parseBody: true,
            maxMarkdownLength,
            now: now()
          });
          if (full) {
            return {
              ...stub,
              ...full,
              publicationName: full.publicationName || stub.publicationName
            };
          }
        }
      } catch {
        // Keep archive metadata stub if individual detail endpoint fails
      }
      return stub;
    });

    finalPosts = keywords
      ? hydrated.filter((p) => !postFilterReason(p, { audience: 'all', keywords, sinceDate: null }))
      : hydrated;
  }

  // Optional comments hydration
  if (includeComments && finalPosts.length > 0) {
    await runWithConcurrency(finalPosts, concurrency, async (post) => {
      if (post.postId === null) {
        post.comments = [];
        return;
      }
      try {
        const cRes = await getPostComments(pub.baseUrl, post.postId, {
          limit: maxCommentsPerPost,
          client
        });
        post.comments = cRes.comments;
      } catch {
        post.comments = [];
      }
    });
  }

  // Optional author profile enrichment (deduplicated per handle)
  if (enrichAuthorProfiles && finalPosts.length > 0) {
    const cache = new Map();
    const handles = [...new Set(finalPosts.map((p) => p.primaryAuthorHandle).filter(Boolean))];
    await runWithConcurrency(handles, concurrency, async (handle) => {
      try {
        cache.set(handle, await getAuthorProfile(handle, { client, now }));
      } catch {
        cache.set(handle, null);
      }
    });
    for (const post of finalPosts) {
      if (post.primaryAuthorHandle && cache.has(post.primaryAuthorHandle)) {
        post.authorProfile = cache.get(post.primaryAuthorHandle);
      }
    }
  }

  return {
    publication: pub.subdomain || pub.host,
    host: pub.host,
    baseUrl: pub.baseUrl,
    sort: safeSort,
    count: finalPosts.length,
    pagesFetched,
    hasMore,
    nextCursor: cursor,
    posts: finalPosts
  };
}

/**
 * Global Substack search across posts, writers, and newsletters (`/api/v1/top/search`).
 *
 * @param {string} query
 * @param {object} [options]
 */
export async function searchSubstack(
  query,
  {
    page = 0,
    maxPages = 1,
    limit = 20,
    type = 'all',
    includeFullContent = false,
    maxMarkdownLength = 0,
    concurrency = 3,
    client: clientOpt,
    fetchImpl,
    requestDelayMs = 0,
    log,
    now = () => new Date()
  } = {}
) {
  const cleanQuery = String(query ?? '').trim();
  if (!cleanQuery) {
    throw new InputValidationError('Search query must be a non-empty string');
  }
  const safeType = String(type || 'all').trim().toLowerCase();
  if (!['all', 'posts', 'profiles'].includes(safeType)) {
    throw new InputValidationError(`Invalid search type "${type}" — expected "all", "posts", or "profiles"`);
  }

  const safeLimit = Math.max(1, Math.min(200, Math.floor(Number(limit) || 20)));
  const startPage = Math.max(0, Math.floor(Number(page) || 0));
  const pagesBudget = Math.max(1, Math.min(10, Math.floor(Number(maxPages) || 1)));
  const client = resolveClient({ client: clientOpt, fetchImpl, requestDelayMs, log });

  const posts = [];
  const profiles = [];
  const seenPostIds = new Set();
  const seenHandles = new Set();
  let nextCursor = null;
  let pagesFetched = 0;

  for (let p = startPage; p < startPage + pagesBudget; p += 1) {
    const enoughPosts = safeType === 'posts' && posts.length >= safeLimit;
    const enoughProfiles = safeType === 'profiles' && profiles.length >= safeLimit;
    const enoughAll = safeType === 'all' && posts.length >= safeLimit;
    if (enoughPosts || enoughProfiles || enoughAll) break;

    const qs = new URLSearchParams({ query: cleanQuery, page: String(p) });
    const url = `${SUBSTACK_API_ORIGIN}/api/v1/top/search?${qs.toString()}`;
    const res = await client.getJson(url);
    if (res.notFound || !res.ok || !res.data) break;
    pagesFetched += 1;

    nextCursor = nonEmptyString(res.data.nextCursor);
    const items = Array.isArray(res.data.items) ? res.data.items : [];

    for (const item of items) {
      if (!item || typeof item !== 'object') continue;

      if (item.type === 'post' && item.post && (safeType === 'all' || safeType === 'posts')) {
        if (posts.length >= safeLimit) continue;
        const normalized = normalizePost(item.post, {
          publication: item.publication || null,
          parseBody: Boolean(item.post.body_html),
          maxMarkdownLength,
          now: now()
        });
        if (normalized && !seenPostIds.has(normalized.id)) {
          seenPostIds.add(normalized.id);
          posts.push(normalized);
        }
      } else if (item.type === 'profileSearchResults' && (safeType === 'all' || safeType === 'profiles')) {
        const list = Array.isArray(item.results) ? item.results : [];
        for (const rawProfile of list) {
          if (profiles.length >= safeLimit) break;
          const profile = normalizeAuthorProfile(rawProfile, { now: now() });
          if (profile && !seenHandles.has(profile.handle.toLowerCase())) {
            seenHandles.add(profile.handle.toLowerCase());
            profiles.push(profile);
          }
        }
      }
    }

    if (items.length === 0 || !nextCursor) break;
  }

  let finalPosts = posts;
  if (includeFullContent && finalPosts.length > 0) {
    finalPosts = await runWithConcurrency(finalPosts, concurrency, async (stub) => {
      if (stub.bodyMarkdown) return stub;
      try {
        return await getPost(stub.canonicalUrl, { maxMarkdownLength, client, now });
      } catch {
        return stub;
      }
    });
  }

  return {
    query: cleanQuery,
    type: safeType,
    count: finalPosts.length + profiles.length,
    postCount: finalPosts.length,
    profileCount: profiles.length,
    pagesFetched,
    nextCursor,
    posts: finalPosts,
    profiles
  };
}

/**
 * Fetch a Substack writer's public profile by handle (`/api/v1/user/{handle}/public_profile`).
 *
 * @param {string} handleInput
 * @param {object} [options]
 */
export async function getAuthorProfile(
  handleInput,
  { client: clientOpt, fetchImpl, requestDelayMs = 0, log, now = () => new Date() } = {}
) {
  const handle = sanitizeHandle(handleInput);
  const client = resolveClient({ client: clientOpt, fetchImpl, requestDelayMs, log });
  const url = `${SUBSTACK_API_ORIGIN}/api/v1/user/${encodeURIComponent(handle)}/public_profile`;
  const res = await client.getJson(url);

  if (res.notFound || !res.ok || !res.data) {
    throw new Error(`Substack author profile not found for handle "@${handle}"`);
  }

  const profile = normalizeAuthorProfile(res.data, { now: now() });
  if (!profile) {
    throw new Error(`Unable to parse Substack author profile for "@${handle}"`);
  }
  return profile;
}
