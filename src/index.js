/**
 * `@buffq/substack-mcp` — Pure-HTTP Substack ESM SDK, CLI, and Local Stdio MCP Server.
 * Zero API key · Zero headless browser · Clean streaming `htmlparser2` Markdown extraction.
 */

export {
  SUBSTACK_API_ORIGIN,
  flattenComments,
  getAuthorProfile,
  getLeaderboard,
  getPost,
  getPostComments,
  getPublicationPosts,
  listCategories,
  normalizeAuthorProfile,
  normalizeCategory,
  normalizeLeaderboardItem,
  normalizePost,
  postFilterReason,
  searchSubstack
} from './client.js';

export {
  cleanOutboundUrl,
  countWords,
  decodeHtmlEntities,
  estimateReadingTimeMinutes,
  extractOutboundLinks,
  htmlToMarkdown,
  htmlToPlainText,
  parseSubstackHtml
} from './html.js';

export {
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_MAX_RETRIES,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_USER_AGENT,
  SubstackHttpClient,
  isIpLiteralHost,
  runWithConcurrency,
  validatePublicHttpsUrl
} from './http.js';

export {
  OFFICIAL_CATEGORIES,
  PUBLICATION_PRESETS,
  VALID_PRESETS,
  getPresetPublications,
  normalizePublicationHost,
  parsePostTarget,
  resolveCategory,
  sanitizeHandle,
  sanitizeSlug
} from './presets.js';

export {
  AUDIENCE_TYPES,
  CategorySchema,
  InputValidationError,
  PostBylineSchema,
  PrimaryPublicationSummarySchema,
  SubstackAuthorProfileSchema,
  SubstackCommentSchema,
  SubstackPostSchema,
  SubstackPublicationSchema,
  UserLinkSchema,
  describeSchemaError
} from './schema.js';

export { createSafeLogger, normalizeLogger, silentLogger } from './utils/logger.js';
