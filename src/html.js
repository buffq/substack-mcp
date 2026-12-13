/**
 * Streaming HTML -> clean Markdown + plain text + deduplicated outbound links extractor
 * built strictly on `htmlparser2` (ZERO regex HTML parsing, ZERO jsdom/cheerio/Playwright).
 *
 * Specifically tuned for Substack's `body_html` markup:
 *  - Strips `<script>`, `<style>`, `<noscript>`, `<template>`, `<svg>`, `<button>`, `<form>`, `<input>`
 *  - Strips Substack interactive UI chrome (`subscription-widget-wrap`, `subscribe-widget`,
 *    `image-link-expand`, `restack-image`, `view-image`, `button-wrapper`, `paywall-jump`)
 *  - Converts headings (`h1`–`h6`), paragraphs, bold/italic, inline code, fenced `<pre>` code blocks,
 *    blockquotes, ordered/unordered lists, images + `<figcaption>`, horizontal rules, and Markdown tables
 *  - Extracts clean, deduplicated `outboundLinks`, stripping tracking query params (`utm_*`, `ref`, `r`)
 *    and excluding Substack image-wrapper / subscribe / login / CDN links
 */

import { Parser } from 'htmlparser2';

const SKIP_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'head',
  'button',
  'form',
  'input',
  'select',
  'textarea',
  'iframe'
]);

const SKIP_CLASS_TOKENS = [
  'subscription-widget-wrap',
  'subscribe-widget',
  'image-link-expand',
  'restack-image',
  'view-image',
  'button-wrapper',
  'paywall-jump',
  'share-dialog',
  'comment-btn'
];

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'r',
  'triedredirect',
  'publication_id',
  'post_id',
  'isFreemail'
]);

const SUBSTACK_NOISE_HOSTS = new Set([
  'substackcdn.com',
  'substack-post-media.s3.amazonaws.com',
  'bucketeer-e05bbc84-baa3-437e-9518-adb32be77984.s3.amazonaws.com'
]);

const SUBSTACK_NOISE_PATH_RE =
  /^\/(?:subscribe|signup|sign-in|account|publish|app-link|redirect|action|comment|comments|feed|archive\/subscribe)(?:\/|$)/i;

const AVERAGE_WPM = 225;

/**
 * Decode HTML entities via `htmlparser2` without constructing a DOM.
 *
 * @param {string} raw
 * @returns {string}
 */
export function decodeHtmlEntities(raw) {
  if (!raw || typeof raw !== 'string') return '';
  if (!raw.includes('&')) return raw;
  const parts = [];
  const parser = new Parser(
    {
      ontext(chunk) {
        parts.push(chunk);
      }
    },
    { decodeEntities: true, xmlMode: false }
  );
  parser.write(raw.replace(/</g, '\u0000LT\u0000'));
  parser.end();
  return parts.join('').replace(/\u0000LT\u0000/g, '<');
}

/**
 * Estimate human reading time in minutes (at 225 words/min).
 *
 * @param {number | null | undefined} wordCount
 * @returns {number | null}
 */
export function estimateReadingTimeMinutes(wordCount) {
  if (typeof wordCount !== 'number' || !Number.isFinite(wordCount) || wordCount <= 0) {
    return null;
  }
  return Math.max(1, Math.round(wordCount / AVERAGE_WPM));
}

/**
 * Count words in plain text.
 *
 * @param {string | null | undefined} text
 * @returns {number}
 */
export function countWords(text) {
  if (!text || typeof text !== 'string') return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Normalize and filter a candidate outbound href from Substack post HTML.
 * Returns a clean canonical URL string or `null` if it is tracking/subscribe/image-wrapper noise.
 *
 * @param {string} rawHref
 * @returns {string | null}
 */
export function cleanOutboundUrl(rawHref) {
  if (!rawHref || typeof rawHref !== 'string') return null;
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.startsWith('#') || !/^https?:\/\//i.test(trimmed)) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (SUBSTACK_NOISE_HOSTS.has(host)) return null;
  if (host.endsWith('.substackcdn.com')) return null;

  // Exclude image-file wrapper links (Substack wraps figures in `<a class="image-link" href="...png">`)
  if (/\.(?:png|jpe?g|gif|webp|avif|svg)(?:$|\?)/i.test(parsed.pathname) && host.includes('substack')) {
    return null;
  }

  // Exclude subscribe/signup/account/redirect noise on Substack or custom-domain newsletter links
  if (SUBSTACK_NOISE_PATH_RE.test(parsed.pathname)) return null;
  if ((host === 'substack.com' || host === 'www.substack.com') && /^\/(?:signup|sign-in|subscribe|app|inbox|home|redirect|browse|discover)/i.test(parsed.pathname)) {
    return null;
  }

  // Strip common tracking query parameters while keeping meaningful parameters (e.g. YouTube `?v=`, arXiv, etc.)
  const keptParams = [];
  for (const [k, v] of parsed.searchParams.entries()) {
    const lk = k.toLowerCase();
    if (TRACKING_PARAMS.has(lk) || TRACKING_PARAMS.has(k) || lk.startsWith('utm_')) continue;
    keptParams.push([k, v]);
  }
  parsed.search = '';
  for (const [k, v] of keptParams) {
    parsed.searchParams.append(k, v);
  }

  // Remove empty trailing hash
  if (parsed.hash === '#') parsed.hash = '';

  return parsed.toString();
}

function hasSkipClass(classAttr) {
  if (!classAttr || typeof classAttr !== 'string') return false;
  const lower = classAttr.toLowerCase();
  return SKIP_CLASS_TOKENS.some((token) => lower.includes(token));
}

function isImageWrapperAnchor(classAttr, href) {
  if (classAttr && /\bimage-link\b/i.test(classAttr)) return true;
  if (href && /^https?:\/\/(?:www\.)?substackcdn\.com\/image\//i.test(href)) return true;
  return false;
}

function finalizeOutput(raw, maxLength) {
  const cleaned = raw
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleaned) return null;
  if (maxLength > 0 && cleaned.length > maxLength) {
    return `${cleaned.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
  }
  return cleaned;
}

function finalizePlainText(raw, maxLength) {
  const cleaned = raw
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleaned) return null;
  if (maxLength > 0 && cleaned.length > maxLength) {
    return `${cleaned.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
  }
  return cleaned;
}

/**
 * Single-pass streaming `htmlparser2` parser turning Substack `body_html` into:
 *  - `bodyMarkdown`: clean GitHub-flavored Markdown
 *  - `bodyText`: clean readable plain text
 *  - `outboundLinks`: deduplicated editorial/external links (tracking & subscribe wrappers removed)
 *  - `wordCountEstimate`: word count computed from clean plain text
 *  - `readingTimeMinutes`: reading time estimate at 225 wpm
 *
 * @param {string | null | undefined} html
 * @param {{ maxMarkdownLength?: number, maxTextLength?: number }} [options]
 */
export function parseSubstackHtml(html, { maxMarkdownLength = 0, maxTextLength = 0 } = {}) {
  if (html === null || html === undefined) {
    return {
      bodyMarkdown: null,
      bodyText: null,
      outboundLinks: [],
      wordCountEstimate: 0,
      readingTimeMinutes: null
    };
  }

  const source = String(html);
  if (!source.trim()) {
    return {
      bodyMarkdown: null,
      bodyText: null,
      outboundLinks: [],
      wordCountEstimate: 0,
      readingTimeMinutes: null
    };
  }

  // Fast path: already plain text with no HTML tags
  if (!source.includes('<') && !source.includes('>')) {
    const decoded = decodeHtmlEntities(source);
    const plain = finalizePlainText(decoded, maxTextLength);
    const md = finalizeOutput(decoded, maxMarkdownLength);
    const words = countWords(plain);
    return {
      bodyMarkdown: md,
      bodyText: plain,
      outboundLinks: [],
      wordCountEstimate: words,
      readingTimeMinutes: estimateReadingTimeMinutes(words)
    };
  }

  const mdOut = [];
  const textOut = [];
  const outboundLinks = [];
  const seenLinks = new Set();

  let skipDepth = 0;
  const skipClassStack = []; // Tracks whether each open tag triggered a class-based skip
  let preDepth = 0;
  let blockquoteDepth = 0;
  const listStack = []; // { type: 'ul'|'ol', index: number }
  const anchorStack = []; // { href: string|null, isImageWrap: boolean, mdBuf: string[], textBuf: string[] }

  // Table state
  let inTable = false;
  let tableRows = [];
  let currentRow = null;
  let currentCell = null;
  let currentRowIsHeader = false;

  const currentMdTarget = () => {
    if (currentCell !== null) return currentCell.md;
    if (anchorStack.length > 0) return anchorStack[anchorStack.length - 1].mdBuf;
    return mdOut;
  };

  const currentTextTarget = () => {
    if (currentCell !== null) return currentCell.text;
    if (anchorStack.length > 0) return anchorStack[anchorStack.length - 1].textBuf;
    return textOut;
  };

  const pushMdBreak = (double = false) => {
    const target = currentMdTarget();
    const last = target.length > 0 ? target[target.length - 1] : '';
    const prefix = blockquoteDepth > 0 ? '> '.repeat(blockquoteDepth) : '';
    if (!last && target === mdOut) {
      if (prefix) target.push(prefix);
      return;
    }
    if (prefix && (last === prefix || last.endsWith(`\n${prefix}`))) {
      return;
    }
    if (double) {
      if (!last.endsWith('\n\n')) {
        target.push(last.endsWith('\n') ? '\n' : '\n\n');
      }
      if (prefix) target.push(prefix);
    } else if (!last.endsWith('\n')) {
      target.push('\n');
      if (prefix) target.push(prefix);
    }
  };

  const pushTextBreak = (double = false) => {
    const target = currentTextTarget();
    const last = target.length > 0 ? target[target.length - 1] : '';
    if (!last && target === textOut) return;
    if (double) {
      if (!last.endsWith('\n\n')) {
        target.push(last.endsWith('\n') ? '\n' : '\n\n');
      }
    } else if (!last.endsWith('\n')) {
      target.push('\n');
    }
  };

  const recordOutboundLink = (href, isImgWrap) => {
    if (isImgWrap || !href) return;
    const cleaned = cleanOutboundUrl(href);
    if (cleaned && !seenLinks.has(cleaned)) {
      seenLinks.add(cleaned);
      outboundLinks.push(cleaned);
    }
  };

  const flushTable = () => {
    if (!tableRows.length) return;
    const colCount = Math.max(...tableRows.map((r) => r.cells.length));
    if (colCount === 0) return;

    pushMdBreak(true);
    pushTextBreak(true);

    const normalizeRow = (cells) => {
      const padded = [];
      for (let i = 0; i < colCount; i += 1) {
        padded.push(String(cells[i] ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim());
      }
      return padded;
    };

    const headerCells = normalizeRow(tableRows[0].cells);
    mdOut.push(`| ${headerCells.join(' | ')} |\n`);
    mdOut.push(`| ${headerCells.map(() => '---').join(' | ')} |\n`);
    textOut.push(`${headerCells.join(' | ')}\n`);

    for (let i = 1; i < tableRows.length; i += 1) {
      const rowCells = normalizeRow(tableRows[i].cells);
      mdOut.push(`| ${rowCells.join(' | ')} |\n`);
      textOut.push(`${rowCells.join(' | ')}\n`);
    }
    mdOut.push('\n');
    textOut.push('\n');
  };

  const parser = new Parser(
    {
      onopentag(name, attribs = {}) {
        const tag = name.toLowerCase();

        // Check tag-based or class-based skip
        const classSkip = hasSkipClass(attribs.class);
        if (SKIP_TAGS.has(tag) || classSkip) {
          skipDepth += 1;
          skipClassStack.push(true);
          return;
        }
        skipClassStack.push(false);
        if (skipDepth > 0) return;

        // Headings
        if (/^h[1-6]$/.test(tag)) {
          const level = Number(tag[1]);
          pushMdBreak(true);
          pushTextBreak(true);
          currentMdTarget().push(`${'#'.repeat(level)} `);
          return;
        }

        if (tag === 'p') {
          if (listStack.length === 0) {
            pushMdBreak(true);
            pushTextBreak(true);
          }
          return;
        }

        if (tag === 'br') {
          currentMdTarget().push(blockquoteDepth > 0 ? `\n${'> '.repeat(blockquoteDepth)}` : '\n');
          currentTextTarget().push('\n');
          return;
        }

        if (tag === 'hr') {
          pushMdBreak(true);
          currentMdTarget().push('---');
          pushMdBreak(true);
          pushTextBreak(true);
          return;
        }

        if (tag === 'strong' || tag === 'b') {
          if (preDepth === 0) currentMdTarget().push('**');
          return;
        }

        if (tag === 'em' || tag === 'i') {
          if (preDepth === 0) currentMdTarget().push('*');
          return;
        }

        if (tag === 'del' || tag === 's') {
          if (preDepth === 0) currentMdTarget().push('~~');
          return;
        }

        if (tag === 'pre') {
          preDepth += 1;
          pushMdBreak(true);
          pushTextBreak(true);
          currentMdTarget().push('```\n');
          return;
        }

        if (tag === 'code') {
          if (preDepth === 0) currentMdTarget().push('`');
          return;
        }

        if (tag === 'blockquote') {
          blockquoteDepth += 1;
          const target = currentMdTarget();
          const last = target.length > 0 ? target[target.length - 1] : '';
          if (last && !last.endsWith('\n\n')) {
            target.push(last.endsWith('\n') ? '\n' : '\n\n');
          }
          target.push('> '.repeat(blockquoteDepth));
          pushTextBreak(true);
          return;
        }

        if (tag === 'ul' || tag === 'ol') {
          if (listStack.length === 0) {
            pushMdBreak(true);
            pushTextBreak(true);
          }
          listStack.push({ type: tag, index: 0 });
          return;
        }

        if (tag === 'li') {
          const currentList = listStack[listStack.length - 1] || { type: 'ul', index: 0 };
          currentList.index += 1;
          const indent = '  '.repeat(Math.max(0, listStack.length - 1));
          const marker = currentList.type === 'ol' ? `${currentList.index}. ` : '- ';
          pushMdBreak(false);
          pushTextBreak(false);
          currentMdTarget().push(`${indent}${marker}`);
          currentTextTarget().push(`${indent}${marker}`);
          return;
        }

        if (tag === 'a') {
          const rawHref = attribs.href ? String(attribs.href).trim() : null;
          const imgWrap = isImageWrapperAnchor(attribs.class, rawHref);
          recordOutboundLink(rawHref, imgWrap);
          anchorStack.push({
            href: imgWrap ? null : rawHref,
            isImageWrap: imgWrap,
            mdBuf: [],
            textBuf: []
          });
          return;
        }

        if (tag === 'img') {
          const src = attribs.src ? String(attribs.src).trim() : '';
          const alt = attribs.alt ? String(attribs.alt).replace(/[\[\]\r\n]+/g, ' ').trim() : '';
          if (src && /^https?:\/\//i.test(src)) {
            if (anchorStack.length === 0) {
              pushMdBreak(true);
              currentMdTarget().push(`![${alt}](${src})`);
              pushMdBreak(true);
            } else {
              // Inside `<figure><a class="image-link"><img ...></a>`
              anchorStack[anchorStack.length - 1].mdBuf.push(`![${alt}](${src})`);
            }
          }
          return;
        }

        if (tag === 'figcaption') {
          pushMdBreak(false);
          pushTextBreak(false);
          currentMdTarget().push('*');
          return;
        }

        if (tag === 'table') {
          inTable = true;
          tableRows = [];
          return;
        }

        if (inTable && tag === 'tr') {
          currentRow = { cells: [], isHeader: false };
          currentRowIsHeader = false;
          return;
        }

        if (inTable && (tag === 'td' || tag === 'th')) {
          if (tag === 'th') currentRowIsHeader = true;
          currentCell = { md: [], text: [] };
        }
      },

      ontext(text) {
        if (skipDepth > 0 || !text) return;
        if (preDepth > 0) {
          currentMdTarget().push(text);
          currentTextTarget().push(text);
          return;
        }
        // Collapse intra-HTML newline whitespace in normal prose while keeping single space boundaries
        const normalized = text.replace(/\r?\n[ \t]*/g, ' ');
        currentMdTarget().push(normalized);
        currentTextTarget().push(normalized);
      },

      onclosetag(name) {
        const tag = name.toLowerCase();
        const didSkip = skipClassStack.pop();
        if (didSkip) {
          skipDepth = Math.max(0, skipDepth - 1);
          return;
        }
        if (skipDepth > 0) return;

        if (/^h[1-6]$/.test(tag) || tag === 'p') {
          pushMdBreak(true);
          pushTextBreak(true);
          return;
        }

        if (tag === 'strong' || tag === 'b') {
          if (preDepth === 0) currentMdTarget().push('**');
          return;
        }

        if (tag === 'em' || tag === 'i') {
          if (preDepth === 0) currentMdTarget().push('*');
          return;
        }

        if (tag === 'del' || tag === 's') {
          if (preDepth === 0) currentMdTarget().push('~~');
          return;
        }

        if (tag === 'pre') {
          preDepth = Math.max(0, preDepth - 1);
          const target = currentMdTarget();
          const last = target.length ? target[target.length - 1] : '';
          if (!last.endsWith('\n')) target.push('\n');
          target.push('```');
          pushMdBreak(true);
          pushTextBreak(true);
          return;
        }

        if (tag === 'code') {
          if (preDepth === 0) currentMdTarget().push('`');
          return;
        }

        if (tag === 'blockquote') {
          blockquoteDepth = Math.max(0, blockquoteDepth - 1);
          pushMdBreak(true);
          pushTextBreak(true);
          return;
        }

        if (tag === 'ul' || tag === 'ol') {
          listStack.pop();
          if (listStack.length === 0) {
            pushMdBreak(true);
            pushTextBreak(true);
          }
          return;
        }

        if (tag === 'li') {
          pushMdBreak(false);
          pushTextBreak(false);
          return;
        }

        if (tag === 'figcaption') {
          currentMdTarget().push('*');
          pushMdBreak(true);
          pushTextBreak(true);
          return;
        }

        if (tag === 'a') {
          const anchor = anchorStack.pop();
          if (!anchor) return;
          const mdLabel = anchor.mdBuf.join('').replace(/\s+/g, ' ').trim();
          const textLabel = anchor.textBuf.join('').replace(/\s+/g, ' ').trim();

          if (anchor.isImageWrap) {
            if (mdLabel) {
              pushMdBreak(true);
              currentMdTarget().push(mdLabel);
              pushMdBreak(true);
            }
            if (textLabel) currentTextTarget().push(textLabel);
            return;
          }

          if (mdLabel && anchor.href && /^https?:\/\//i.test(anchor.href)) {
            const cleanHref = cleanOutboundUrl(anchor.href) || anchor.href;
            currentMdTarget().push(`[${mdLabel}](${cleanHref})`);
          } else if (mdLabel) {
            currentMdTarget().push(mdLabel);
          }

          if (textLabel) {
            currentTextTarget().push(textLabel);
          }
          return;
        }

        if (inTable && (tag === 'td' || tag === 'th')) {
          if (currentRow && currentCell) {
            currentRow.cells.push(currentCell.md.join('').trim());
          }
          currentCell = null;
          return;
        }

        if (inTable && tag === 'tr') {
          if (currentRow && currentRow.cells.length > 0) {
            currentRow.isHeader = currentRowIsHeader;
            tableRows.push(currentRow);
          }
          currentRow = null;
          return;
        }

        if (inTable && tag === 'table') {
          flushTable();
          inTable = false;
          tableRows = [];
        }
      }
    },
    { decodeEntities: true, lowerCaseTags: true }
  );

  parser.write(source);
  parser.end();

  // Clean up any empty markdown emphasis artifacts like `****` or `**   **`
  const rawMd = mdOut
    .join('')
    .replace(/\*\*\s+\*\*/g, '')
    .replace(/\*{4}/g, '')
    .replace(/(?<!\*)\*\s+\*(?!\*)/g, '')
    .replace(/ +\n/g, '\n');

  const bodyMarkdown = finalizeOutput(rawMd, maxMarkdownLength);
  const bodyText = finalizePlainText(textOut.join(''), maxTextLength);
  const wordCountEstimate = countWords(bodyText);
  const readingTimeMinutes = estimateReadingTimeMinutes(wordCountEstimate);

  return {
    bodyMarkdown,
    bodyText,
    outboundLinks,
    wordCountEstimate,
    readingTimeMinutes
  };
}

/** Convert Substack HTML directly to clean Markdown. */
export function htmlToMarkdown(html, options = {}) {
  return parseSubstackHtml(html, options).bodyMarkdown;
}

/** Convert Substack HTML directly to clean plain text. */
export function htmlToPlainText(html, options = {}) {
  return parseSubstackHtml(html, options).bodyText;
}

/** Extract clean, deduplicated outbound links from Substack HTML. */
export function extractOutboundLinks(html) {
  return parseSubstackHtml(html).outboundLinks;
}
