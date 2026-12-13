/**
 * Official 35 Substack Categories (live-verified from `/api/v1/categories`),
 * curated publication presets (`ai_tech`, `finance_macro`, `vc_startups`, `engineering`),
 * and publication/post URL parsers with strict SSRF checks.
 */

import { validatePublicHttpsUrl } from './http.js';
import { InputValidationError } from './schema.js';

/** All 35 official Substack categories (instant offline fallback + slug/ID resolution). */
export const OFFICIAL_CATEGORIES = Object.freeze([
  { id: 96, slug: 'culture', name: 'Culture', leaderboardEnabled: true, rank: 0, emoji: '🎭️' },
  { id: 4, slug: 'technology', name: 'Technology', leaderboardEnabled: true, rank: 1, emoji: '💻' },
  { id: 62, slug: 'business', name: 'Business', leaderboardEnabled: true, rank: 2, emoji: '💼' },
  { id: 76739, slug: 'us-politics', name: 'U.S. Politics', leaderboardEnabled: true, rank: 3, emoji: '🏛️' },
  { id: 153, slug: 'finance', name: 'Finance', leaderboardEnabled: true, rank: 4, emoji: '📈' },
  { id: 13645, slug: 'food', name: 'Food & Drink', leaderboardEnabled: true, rank: 5, emoji: '🍽️' },
  { id: 'podcast', slug: 'podcast', name: 'Podcasts', leaderboardEnabled: false, rank: 6, emoji: '🎙️' },
  { id: 94, slug: 'sports', name: 'Sports', leaderboardEnabled: true, rank: 7, emoji: '⚽' },
  { id: 15417, slug: 'art', name: 'Art & Illustration', leaderboardEnabled: true, rank: 8, emoji: '🎨' },
  { id: 76740, slug: 'world-politics', name: 'World Politics', leaderboardEnabled: true, rank: 9, emoji: '🌍' },
  { id: 76741, slug: 'health-politics', name: 'Health Politics', leaderboardEnabled: true, rank: 10, emoji: '🩺' },
  { id: 103, slug: 'news', name: 'News', leaderboardEnabled: true, rank: 11, emoji: '📰' },
  { id: 49715, slug: 'fashion', name: 'Fashion', leaderboardEnabled: true, rank: 12, emoji: '👗' },
  { id: 11, slug: 'music', name: 'Music', leaderboardEnabled: true, rank: 13, emoji: '🎵' },
  { id: 223, slug: 'faith', name: 'Faith & Spirituality', leaderboardEnabled: true, rank: 14, emoji: '✨' },
  { id: 15414, slug: 'climate', name: 'Climate & Environment', leaderboardEnabled: true, rank: 15, emoji: '🌱' },
  { id: 134, slug: 'science', name: 'Science', leaderboardEnabled: true, rank: 16, emoji: '🔬' },
  { id: 339, slug: 'literature', name: 'Literature', leaderboardEnabled: true, rank: 17, emoji: '📚' },
  { id: 284, slug: 'fiction', name: 'Fiction', leaderboardEnabled: true, rank: 18, emoji: '📖' },
  { id: 355, slug: 'health', name: 'Health & Wellness', leaderboardEnabled: true, rank: 19, emoji: '🧘' },
  { id: 61, slug: 'design', name: 'Design', leaderboardEnabled: true, rank: 20, emoji: '✏️' },
  { id: 109, slug: 'travel', name: 'Travel', leaderboardEnabled: true, rank: 21, emoji: '✈️' },
  { id: 1796, slug: 'parenting', name: 'Parenting', leaderboardEnabled: true, rank: 22, emoji: '👶' },
  { id: 114, slug: 'philosophy', name: 'Philosophy', leaderboardEnabled: true, rank: 23, emoji: '💭' },
  { id: 387, slug: 'comics', name: 'Comics', leaderboardEnabled: true, rank: 24, emoji: '🗯️' },
  { id: 51282, slug: 'international', name: 'International', leaderboardEnabled: true, rank: 25, emoji: '🌐' },
  { id: 118, slug: 'crypto', name: 'Crypto', leaderboardEnabled: true, rank: 26, emoji: '🪙' },
  { id: 18, slug: 'history', name: 'History', leaderboardEnabled: true, rank: 27, emoji: '📜' },
  { id: 49692, slug: 'humor', name: 'Humor', leaderboardEnabled: true, rank: 28, emoji: '😄' },
  { id: 34, slug: 'education', name: 'Education', leaderboardEnabled: true, rank: 29, emoji: '🎓' },
  { id: 76782, slug: 'film-and-tv', name: 'Film & TV', leaderboardEnabled: true, rank: 30, emoji: '🎬' },
  { id: 76866, slug: 'home-garden', name: 'Home & Garden', leaderboardEnabled: true, rank: 31, emoji: '🏡' },
  { id: 76863, slug: 'games', name: 'Games', leaderboardEnabled: true, rank: 32, emoji: '🎮' },
  { id: 77148, slug: 'beauty', name: 'Beauty', leaderboardEnabled: true, rank: 33, emoji: '💄' },
  { id: 76747, slug: 'photography', name: 'Photography', leaderboardEnabled: true, rank: 34, emoji: '📷' }
]);

const CATEGORY_ALIASES = Object.freeze({
  tech: 'technology',
  ai: 'technology',
  politics: 'us-politics',
  'u.s. politics': 'us-politics',
  'food & drink': 'food',
  'food-and-drink': 'food',
  'art & illustration': 'art',
  'climate & environment': 'climate',
  environment: 'climate',
  'health & wellness': 'health',
  wellness: 'health',
  'faith & spirituality': 'faith',
  'film & tv': 'film-and-tv',
  movies: 'film-and-tv',
  'home & garden': 'home-garden',
  podcasts: 'podcast'
});

/** Curated live-verified Substack publication presets (both `*.substack.com` & custom domains). */
export const PUBLICATION_PRESETS = Object.freeze({
  ai_tech: Object.freeze([
    { name: 'Ahead of AI', host: 'magazine.sebastianraschka.com', subdomain: 'sebastianraschka' },
    { name: 'SemiAnalysis', host: 'newsletter.semianalysis.com', subdomain: 'semianalysis' },
    { name: 'One Useful Thing', host: 'www.oneusefulthing.org', subdomain: 'oneusefulthing' },
    { name: "Nate's Substack", host: 'natesnewsletter.substack.com', subdomain: 'natesnewsletter' },
    { name: 'Exponential View', host: 'www.exponentialview.co', subdomain: 'exponentialview' },
    { name: 'Marcus on AI', host: 'garymarcus.substack.com', subdomain: 'garymarcus' },
    { name: 'The AI Corner', host: 'www.the-ai-corner.com', subdomain: 'theaicorner1' },
    { name: 'Chipstrat', host: 'newsletter.chipstrat.com', subdomain: 'chipstrat' }
  ]),
  finance_macro: Object.freeze([
    { name: 'CitriniResearch', host: 'www.citriniresearch.com', subdomain: 'citriniresearch' },
    { name: 'Doomberg', host: 'doomberg.substack.com', subdomain: 'doomberg' },
    { name: 'Apricitas Economics', host: 'www.apricitas.io', subdomain: 'apricitas' },
    { name: 'Kyla Scanlon', host: 'kyla.substack.com', subdomain: 'kyla' },
    { name: 'Net Interest', host: 'www.netinterest.co', subdomain: 'netinterest' },
    { name: 'Noahpinion', host: 'www.noahpinion.blog', subdomain: 'noahpinion' }
  ]),
  vc_startups: Object.freeze([
    { name: "Lenny's Newsletter", host: 'www.lennysnewsletter.com', subdomain: 'lenny' },
    { name: 'Newcomer', host: 'www.newcomer.co', subdomain: 'newcomer' },
    { name: 'Product Growth', host: 'www.news.aakashg.com', subdomain: 'aakashgupta' },
    { name: 'next play', host: 'nextplayso.substack.com', subdomain: 'nextplayso' },
    { name: 'Behind the Craft', host: 'creatoreconomy.so', subdomain: 'peteryang' },
    { name: 'Pirate Wires', host: 'piratewires.substack.com', subdomain: 'piratewires' }
  ]),
  engineering: Object.freeze([
    { name: 'The Pragmatic Engineer', host: 'newsletter.pragmaticengineer.com', subdomain: 'pragmaticengineer' },
    { name: 'ByteByteGo Newsletter', host: 'blog.bytebytego.com', subdomain: 'bytebytego' },
    { name: 'Computer, Enhance!', host: 'www.computerenhance.com', subdomain: 'computerenhance' },
    { name: 'Engineering Leadership', host: 'newsletter.eng-leadership.com', subdomain: 'gregorojstersek' },
    { name: 'Level Up Newsletter', host: 'levelupwithethanevans.substack.com', subdomain: 'levelupwithethanevans' },
    { name: 'The Product Compass', host: 'www.productcompass.pm', subdomain: 'huryn' }
  ])
});

export const VALID_PRESETS = Object.freeze(Object.keys(PUBLICATION_PRESETS));

/**
 * Resolve a category slug, display name, alias, or numeric ID into an official category entry.
 *
 * @param {string | number} input
 * @param {Array<object>} [categories=OFFICIAL_CATEGORIES]
 * @returns {{ id: number | string, slug: string, name: string, leaderboardEnabled: boolean, rank: number | null, emoji: string | null }}
 */
export function resolveCategory(input, categories = OFFICIAL_CATEGORIES) {
  if (input === null || input === undefined || String(input).trim() === '') {
    throw new InputValidationError(
      'Missing category — pass a slug (e.g. "technology", "finance", "business") or numeric category ID (e.g. 4)'
    );
  }
  const raw = String(input).trim();
  const lower = raw.toLowerCase();
  const aliased = CATEGORY_ALIASES[lower] || lower;

  // Match numeric ID
  if (/^\d+$/.test(raw)) {
    const numId = Number(raw);
    const byId = categories.find((c) => Number(c.id) === numId);
    if (byId) return byId;
    return {
      id: numId,
      slug: String(numId),
      name: `Category ${numId}`,
      leaderboardEnabled: true,
      rank: null,
      emoji: null
    };
  }

  const bySlug = categories.find((c) => String(c.slug).toLowerCase() === aliased);
  if (bySlug) return bySlug;

  const byName = categories.find((c) => String(c.name).toLowerCase() === lower);
  if (byName) return byName;

  const sampleSlugs = categories
    .filter((c) => c.leaderboardEnabled)
    .slice(0, 10)
    .map((c) => c.slug)
    .join(', ');
  throw new InputValidationError(
    `Unknown Substack category "${input}". Try a known slug (${sampleSlugs}, ...) or a numeric category ID.`
  );
}

/**
 * Normalize a Substack publication reference (subdomain, custom domain, or full HTTPS URL)
 * into `{ host, baseUrl, subdomain }` with strict SSRF validation.
 *
 * Examples:
 *  - `"lenny"` -> `https://lenny.substack.com`
 *  - `"garymarcus.substack.com"` -> `https://garymarcus.substack.com`
 *  - `"magazine.sebastianraschka.com"` -> `https://magazine.sebastianraschka.com`
 *  - `"https://www.lennysnewsletter.com/p/some-post"` -> `https://www.lennysnewsletter.com`
 *
 * @param {string} rawInput
 * @returns {{ host: string, baseUrl: string, subdomain: string | null }}
 */
export function normalizePublicationHost(rawInput) {
  if (typeof rawInput !== 'string' || !rawInput.trim()) {
    throw new InputValidationError('Publication identifier must be a non-empty subdomain, domain, or HTTPS URL');
  }

  let value = rawInput.trim();
  // Strip leading @ if user passed a handle-style pub name
  if (value.startsWith('@') && !value.includes('/')) {
    value = value.slice(1).trim();
  }

  // Reject explicit non-HTTPS schemes immediately (e.g., http://, file://, javascript:)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value) && !/^https:\/\//i.test(value)) {
    throw new InputValidationError(`Only HTTPS publication URLs are allowed (received "${rawInput}")`);
  }
  if (/^(?:javascript|data|file|ftp):/i.test(value)) {
    throw new InputValidationError(`Unsupported URL scheme in publication "${rawInput}"`);
  }

  let urlString;
  if (/^https:\/\//i.test(value)) {
    urlString = value;
  } else if (value.includes('.')) {
    urlString = `https://${value.replace(/^\/+/, '')}`;
  } else {
    // Plain subdomain like "semianalysis" or "garymarcus"
    if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,61}[a-zA-Z0-9]?$/.test(value)) {
      throw new InputValidationError(
        `Invalid Substack subdomain "${rawInput}" — expected alphanumeric subdomain, custom domain, or HTTPS URL`
      );
    }
    urlString = `https://${value.toLowerCase()}.substack.com`;
  }

  const parsed = validatePublicHttpsUrl(urlString);
  const host = parsed.hostname.toLowerCase();

  // Handle `https://substack.com/@handle` gracefully -> not a publication archive host directly
  if (host === 'substack.com' || host === 'www.substack.com') {
    const matchHandle = parsed.pathname.match(/^\/@([a-zA-Z0-9._-]+)(?:\/|$)/);
    if (matchHandle) {
      const derivedSubdomain = matchHandle[1].toLowerCase().replace(/[^a-z0-9-]/g, '');
      if (derivedSubdomain) {
        return {
          host: `${derivedSubdomain}.substack.com`,
          baseUrl: `https://${derivedSubdomain}.substack.com`,
          subdomain: derivedSubdomain
        };
      }
    }
    throw new InputValidationError(
      `Pass a specific publication subdomain or custom domain (e.g. "garymarcus.substack.com" or "www.lennysnewsletter.com"), not bare "${host}"`
    );
  }

  const subdomain = host.endsWith('.substack.com')
    ? host.slice(0, -'.substack.com'.length)
    : null;

  return {
    host,
    baseUrl: `https://${host}`,
    subdomain
  };
}

/**
 * Parse a direct Substack post URL (or `{ publication, slug }` object) into
 * `{ host, baseUrl, slug, canonicalUrl }` with strict SSRF validation.
 *
 * Supports:
 *  - `https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on`
 *  - `https://garymarcus.substack.com/p/some-post-slug?utm_source=x`
 *  - `https://substack.com/home/post/p-123456` -> rejected cleanly with guidance
 *  - `{ publication: 'magazine.sebastianraschka.com', slug: 'how-us-and-chinese-llms-build-on' }`
 *
 * @param {string | { publication?: string, url?: string, slug?: string }} input
 * @returns {{ host: string, baseUrl: string, subdomain: string | null, slug: string, canonicalUrl: string }}
 */
export function parsePostTarget(input) {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    if (input.url && !input.slug) {
      return parsePostTarget(String(input.url));
    }
    if (!input.publication || !input.slug) {
      throw new InputValidationError('Post target object requires either `url` or both `publication` and `slug`');
    }
    const pub = normalizePublicationHost(String(input.publication));
    const slug = sanitizeSlug(String(input.slug));
    return {
      ...pub,
      slug,
      canonicalUrl: `${pub.baseUrl}/p/${slug}`
    };
  }

  if (typeof input !== 'string' || !input.trim()) {
    throw new InputValidationError('Post URL must be a non-empty HTTPS Substack post URL');
  }

  const raw = input.trim();
  const normalizedUrl = /^https:\/\//i.test(raw)
    ? raw
    : /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)
      ? raw
      : `https://${raw}`;

  const parsed = validatePublicHttpsUrl(normalizedUrl);
  const pub = normalizePublicationHost(`${parsed.protocol}//${parsed.hostname}`);

  // Match `/p/<slug>` or `/i/<id>/<slug>`
  const pMatch = parsed.pathname.match(/^\/p\/([^/?#]+)/i);
  if (!pMatch || !pMatch[1]) {
    throw new InputValidationError(
      `URL "${raw}" does not contain a Substack post path "/p/<slug>" (e.g. "https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on")`
    );
  }

  const slug = sanitizeSlug(decodeURIComponent(pMatch[1]));
  return {
    ...pub,
    slug,
    canonicalUrl: `${pub.baseUrl}/p/${slug}`
  };
}

/**
 * Validate and normalize a Substack post slug (no path traversal or query injection).
 *
 * @param {string} raw
 * @returns {string}
 */
export function sanitizeSlug(raw) {
  const clean = String(raw ?? '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  if (!clean || clean.includes('/') || clean.includes('..') || /[\s?#\\]/.test(clean)) {
    throw new InputValidationError(`Invalid Substack post slug "${raw}"`);
  }
  return clean;
}

/**
 * Validate and normalize a Substack author handle (`@lennyrachitsky` -> `lennyrachitsky`).
 *
 * @param {string} raw
 * @returns {string}
 */
export function sanitizeHandle(raw) {
  const clean = String(raw ?? '')
    .trim()
    .replace(/^@+/, '');
  if (!clean || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(clean)) {
    throw new InputValidationError(
      `Invalid Substack author handle "${raw}" — expected alphanumeric handle (e.g. "lennyrachitsky", "semianalysis")`
    );
  }
  return clean;
}

/**
 * Return preset publication host entries for a preset name (`ai_tech`, `finance_macro`, `vc_startups`, `engineering`).
 *
 * @param {string} presetName
 */
export function getPresetPublications(presetName) {
  const key = String(presetName ?? '').trim().toLowerCase();
  if (!key) return [];
  const entries = PUBLICATION_PRESETS[key];
  if (!entries) {
    throw new InputValidationError(
      `Unknown preset "${presetName}" — expected one of: ${VALID_PRESETS.join(', ')}`
    );
  }
  return entries.map((e) => ({ ...e, baseUrl: `https://${e.host}` }));
}
