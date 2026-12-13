/**
 * Strict Zod schemas for `@buffq/substack-mcp` records and error formatting.
 */

import { z } from 'zod';

/** Thrown for invalid user inputs or unsafe SSRF targets. */
export class InputValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputValidationError';
  }
}

export const AUDIENCE_TYPES = Object.freeze(['everyone', 'only_paid', 'founding', 'unknown']);

export const CategorySchema = z.object({
  id: z.union([z.number().int(), z.string().min(1)]),
  slug: z.string().min(1),
  name: z.string().min(1),
  leaderboardEnabled: z.boolean(),
  rank: z.number().int().nullable().default(null),
  emoji: z.string().nullable().default(null),
  description: z.string().nullable().default(null)
});

export const SubstackCommentSchema = z.object({
  id: z.union([z.number().int(), z.string().min(1)]),
  postId: z.union([z.number().int(), z.string()]).nullable().default(null),
  authorName: z.string().min(1),
  authorHandle: z.string().nullable().default(null),
  authorPhotoUrl: z.string().url().nullable().default(null),
  body: z.string(),
  reactionCount: z.number().int().min(0).default(0),
  childrenCount: z.number().int().min(0).default(0),
  dateIso: z.string().nullable().default(null),
  depth: z.number().int().min(0).default(0)
});

export const UserLinkSchema = z.object({
  type: z.string().default('link'),
  label: z.string().nullable().default(null),
  url: z.string().url()
});

export const PrimaryPublicationSummarySchema = z.object({
  id: z.number().int().nullable().default(null),
  name: z.string().min(1),
  subdomain: z.string().nullable().default(null),
  customDomain: z.string().nullable().default(null),
  baseUrl: z.string().url(),
  description: z.string().nullable().default(null)
});

export const SubstackAuthorProfileSchema = z.object({
  id: z.number().int().nullable().default(null),
  handle: z.string().min(1),
  name: z.string().min(1),
  bio: z.string().nullable().default(null),
  photoUrl: z.string().url().nullable().default(null),
  profileUrl: z.string().url(),
  subscriberCountNumber: z.number().int().min(0).nullable().default(null),
  subscriberCountString: z.string().nullable().default(null),
  roughFreeSubscribers: z.number().int().min(0).nullable().default(null),
  followerCount: z.number().int().min(0).nullable().default(null),
  bestsellerTier: z.number().int().min(0).nullable().default(null),
  recommendationCount: z.number().int().min(0).nullable().default(null),
  userLinks: z.array(UserLinkSchema).default([]),
  primaryPublication: PrimaryPublicationSummarySchema.nullable().default(null),
  scrapedAt: z.string().min(1)
});

export const PostBylineSchema = z.object({
  name: z.string().min(1),
  handle: z.string().nullable().default(null),
  bio: z.string().nullable().default(null),
  photoUrl: z.string().url().nullable().default(null),
  twitterHandle: z.string().nullable().default(null),
  isGuest: z.boolean().default(false),
  bestsellerTier: z.number().int().min(0).nullable().default(null)
});

export const SubstackPublicationSchema = z.object({
  id: z.string().min(1),
  recordType: z.literal('publication').default('publication'),
  publicationId: z.number().int().nullable().default(null),
  rank: z.number().int().min(1).nullable().default(null),
  categorySlug: z.string().nullable().default(null),
  categoryName: z.string().nullable().default(null),
  name: z.string().min(1),
  subdomain: z.string().min(1),
  customDomain: z.string().nullable().default(null),
  baseUrl: z.string().url(),
  description: z.string().nullable().default(null),
  logoUrl: z.string().url().nullable().default(null),
  language: z.string().nullable().default(null),
  rankingDetail: z.string().nullable().default(null),
  rankingDetailFreeIncluded: z.string().nullable().default(null),
  freeSubscriberCountText: z.string().nullable().default(null),
  freeSubscriberOrderOfMagnitude: z.string().nullable().default(null),
  bestsellerTier: z.number().int().min(0).nullable().default(null),
  authorName: z.string().nullable().default(null),
  authorHandle: z.string().nullable().default(null),
  authorBio: z.string().nullable().default(null),
  authorPhotoUrl: z.string().url().nullable().default(null),
  twitterHandle: z.string().nullable().default(null),
  paymentsEnabled: z.boolean().default(false),
  podcastEnabled: z.boolean().default(false),
  authorProfile: SubstackAuthorProfileSchema.nullable().optional(),
  scrapedAt: z.string().min(1)
});

export const SubstackPostSchema = z.object({
  id: z.string().min(1),
  recordType: z.literal('post').default('post'),
  postId: z.number().int().nullable().default(null),
  publicationId: z.number().int().nullable().default(null),
  publicationName: z.string().nullable().default(null),
  publicationSubdomain: z.string().nullable().default(null),
  publicationHost: z.string().min(1),
  publicationUrl: z.string().url(),
  slug: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().nullable().default(null),
  canonicalUrl: z.string().url(),
  postType: z.string().default('newsletter'),
  audience: z.enum(AUDIENCE_TYPES).default('unknown'),
  isPaywalled: z.boolean().default(false),
  publishedAtIso: z.string().nullable().default(null),
  updatedAtIso: z.string().nullable().default(null),
  wordCount: z.number().int().min(0).nullable().default(null),
  readingTimeMinutes: z.number().int().min(1).nullable().default(null),
  reactionCount: z.number().int().min(0).default(0),
  commentCount: z.number().int().min(0).default(0),
  restacks: z.number().int().min(0).default(0),
  authors: z.array(PostBylineSchema).default([]),
  primaryAuthor: z.string().nullable().default(null),
  primaryAuthorHandle: z.string().nullable().default(null),
  tags: z.array(z.string()).default([]),
  sectionName: z.string().nullable().default(null),
  coverImage: z.string().url().nullable().default(null),
  podcastUrl: z.string().url().nullable().default(null),
  podcastDurationSeconds: z.number().min(0).nullable().default(null),
  truncatedBodyText: z.string().nullable().default(null),
  bodyMarkdown: z.string().nullable().default(null),
  bodyText: z.string().nullable().default(null),
  outboundLinks: z.array(z.string().url()).default([]),
  comments: z.array(SubstackCommentSchema).optional(),
  authorProfile: SubstackAuthorProfileSchema.nullable().optional(),
  scrapedAt: z.string().min(1)
});

/**
 * Format Zod validation errors into a concise single-line diagnostic.
 *
 * @param {import('zod').ZodTypeAny} schema
 * @param {unknown} value
 * @returns {string}
 */
export function describeSchemaError(schema, value) {
  const res = schema.safeParse(value);
  if (res.success) return 'valid';
  return res.error.issues
    .slice(0, 6)
    .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}
