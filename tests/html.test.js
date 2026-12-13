import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  cleanOutboundUrl,
  countWords,
  decodeHtmlEntities,
  estimateReadingTimeMinutes,
  extractOutboundLinks,
  htmlToMarkdown,
  htmlToPlainText,
  parseSubstackHtml
} from '../src/html.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const raschkaFixture = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures/post_detail_raschka.json'), 'utf8')
);

describe('HTML entity decoding & reading time helpers', () => {
  it('decodes named and numeric HTML entities cleanly', () => {
    assert.equal(decodeHtmlEntities('A &amp; B &mdash; &ldquo;hi&rdquo; &#39;ok&#39;'), 'A & B — “hi” \'ok\'');
  });

  it('preserves literal < brackets while decoding entities', () => {
    assert.equal(decodeHtmlEntities('x < y &amp; y > z'), 'x < y & y > z');
  });

  it('returns empty string for nullish or empty input', () => {
    assert.equal(decodeHtmlEntities(''), '');
    assert.equal(decodeHtmlEntities(null), '');
  });

  it('counts words accurately across whitespace and punctuation', () => {
    assert.equal(countWords('Hello   world\nfrom\tSubstack'), 4);
    assert.equal(countWords('   '), 0);
    assert.equal(countWords(null), 0);
  });

  it('estimates reading time in minutes at 225 wpm with minimum 1 minute', () => {
    assert.equal(estimateReadingTimeMinutes(100), 1);
    assert.equal(estimateReadingTimeMinutes(450), 2);
    assert.equal(estimateReadingTimeMinutes(2250), 10);
    assert.equal(estimateReadingTimeMinutes(0), null);
    assert.equal(estimateReadingTimeMinutes(null), null);
  });
});

describe('cleanOutboundUrl filtering', () => {
  it('keeps clean editorial links and strips utm tracking params', () => {
    assert.equal(
      cleanOutboundUrl('https://arxiv.org/abs/2104.09864?utm_source=substack&utm_medium=email'),
      'https://arxiv.org/abs/2104.09864'
    );
  });

  it('preserves meaningful query params like YouTube video IDs while stripping utm params', () => {
    assert.equal(
      cleanOutboundUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_campaign=newsletter'),
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    );
  });

  it('strips substackcdn image wrapper URLs', () => {
    assert.equal(
      cleanOutboundUrl('https://substackcdn.com/image/fetch/f_auto/https%3A%2F%2Fexample.com%2Fa.png'),
      null
    );
  });

  it('strips substack S3 image media URLs', () => {
    assert.equal(
      cleanOutboundUrl('https://substack-post-media.s3.amazonaws.com/public/images/abc.png'),
      null
    );
  });

  it('strips subscribe, signup, and account links', () => {
    assert.equal(cleanOutboundUrl('https://substack.com/subscribe?next=foo'), null);
    assert.equal(cleanOutboundUrl('https://newsletter.example.com/subscribe?utm_source=post'), null);
    assert.equal(cleanOutboundUrl('https://substack.com/signup'), null);
    assert.equal(cleanOutboundUrl('https://substack.com/account'), null);
  });

  it('rejects non-http schemes and anchor fragments', () => {
    assert.equal(cleanOutboundUrl('#section-1'), null);
    assert.equal(cleanOutboundUrl('mailto:test@example.com'), null);
    assert.equal(cleanOutboundUrl('javascript:alert(1)'), null);
  });
});

describe('parseSubstackHtml streaming htmlparser2 conversion', () => {
  it('handles null, undefined, and whitespace-only inputs safely', () => {
    const empty = parseSubstackHtml('   ');
    assert.equal(empty.bodyMarkdown, null);
    assert.equal(empty.bodyText, null);
    assert.deepEqual(empty.outboundLinks, []);
    assert.equal(empty.wordCountEstimate, 0);
    assert.equal(empty.readingTimeMinutes, null);
  });

  it('passes through plain text without tags while decoding entities', () => {
    const res = parseSubstackHtml('Plain &amp; simple note.');
    assert.equal(res.bodyMarkdown, 'Plain & simple note.');
    assert.equal(res.bodyText, 'Plain & simple note.');
    assert.equal(res.wordCountEstimate, 4);
    assert.equal(res.readingTimeMinutes, 1);
  });

  it('converts headings h1-h6, paragraphs, bold, italic, and strikethrough', () => {
    const html = '<h1>Main</h1><p>Hello <strong>bold</strong> and <em>italic</em> and <del>old</del>.</p><h3>Sub</h3>';
    const md = htmlToMarkdown(html);
    assert.match(md, /^# Main\n\nHello \*\*bold\*\* and \*italic\* and ~~old~~\.\n\n### Sub$/);
  });

  it('converts unordered and ordered lists including nested lists', () => {
    const html = '<ul><li>First</li><li>Second<ol><li>Nested A</li><li>Nested B</li></ol></li></ul>';
    const md = htmlToMarkdown(html);
    assert.ok(md.includes('- First'));
    assert.ok(md.includes('- Second'));
    assert.ok(md.includes('  1. Nested A'));
    assert.ok(md.includes('  2. Nested B'));
  });

  it('converts inline code and fenced pre code blocks without corrupting whitespace', () => {
    const html = '<p>Use <code>npm test</code>:</p><pre><code>const x = 1;\nconst y = 2;</code></pre>';
    const md = htmlToMarkdown(html);
    assert.ok(md.includes('Use `npm test`:'));
    assert.ok(md.includes('```\nconst x = 1;\nconst y = 2;\n```'));
  });

  it('converts blockquotes and horizontal rules cleanly', () => {
    const html = '<blockquote><p>Quoted insight</p></blockquote><hr><p>After rule</p>';
    const md = htmlToMarkdown(html);
    assert.ok(md.includes('> Quoted insight'));
    assert.ok(md.includes('---'));
    assert.ok(md.includes('After rule'));
  });

  it('converts HTML tables into GitHub-flavored Markdown tables', () => {
    const html = '<table><tr><th>Model</th><th>Params</th></tr><tr><td>Qwen</td><td>72B</td></tr><tr><td>Llama</td><td>70B</td></tr></table>';
    const md = htmlToMarkdown(html);
    assert.ok(md.includes('| Model | Params |'));
    assert.ok(md.includes('| --- | --- |'));
    assert.ok(md.includes('| Qwen | 72B |'));
    assert.ok(md.includes('| Llama | 70B |'));
  });

  it('strips script, style, svg, button, form, and Substack subscribe widgets completely', () => {
    const html = `
      <style>.x{color:red}</style>
      <script>alert('xss')</script>
      <p>Keep this paragraph.</p>
      <div class="subscription-widget-wrap"><p>Subscribe now!</p><form><input type="email"/><button>Subscribe</button></form></div>
      <div class="image-link-expand"><button><svg><path d="M0 0"/></svg></button></div>
      <p>And keep this too.</p>
    `;
    const { bodyMarkdown, bodyText } = parseSubstackHtml(html);
    assert.ok(bodyMarkdown.includes('Keep this paragraph.'));
    assert.ok(bodyMarkdown.includes('And keep this too.'));
    assert.ok(!bodyMarkdown.includes('Subscribe now'));
    assert.ok(!bodyMarkdown.includes('alert'));
    assert.ok(!bodyText.includes('Subscribe'));
  });

  it('renders inline editorial links as Markdown and deduplicates outboundLinks', () => {
    const html = `
      <p>Read <a href="https://arxiv.org/abs/2104.09864?utm_source=substack">RoFormer</a>
      and <a href="https://arxiv.org/abs/2104.09864">RoFormer again</a>
      plus <a href="https://substack.com/subscribe">Subscribe</a>.</p>
    `;
    const { bodyMarkdown, outboundLinks } = parseSubstackHtml(html);
    assert.ok(bodyMarkdown.includes('[RoFormer](https://arxiv.org/abs/2104.09864)'));
    assert.deepEqual(outboundLinks, ['https://arxiv.org/abs/2104.09864']);
  });

  it('renders images with alt text and italicizes figcaptions', () => {
    const html = '<figure><a class="image-link" href="https://substackcdn.com/image/fetch/foo.png"><img src="https://example.com/chart.png" alt="LLM Chart"/></a><figcaption>Figure 1: Scaling curve</figcaption></figure>';
    const { bodyMarkdown, outboundLinks } = parseSubstackHtml(html);
    assert.ok(bodyMarkdown.includes('![LLM Chart](https://example.com/chart.png)'));
    assert.ok(bodyMarkdown.includes('*Figure 1: Scaling curve*'));
    assert.deepEqual(outboundLinks, []);
  });

  it('respects maxMarkdownLength and maxTextLength truncation bounds', () => {
    const html = '<p>' + 'word '.repeat(200) + '</p>';
    const { bodyMarkdown, bodyText } = parseSubstackHtml(html, { maxMarkdownLength: 60, maxTextLength: 40 });
    assert.ok(bodyMarkdown.length <= 60);
    assert.ok(bodyMarkdown.endsWith('…'));
    assert.ok(bodyText.length <= 40);
    assert.ok(bodyText.endsWith('…'));
  });

  it('parses the real Sebastian Raschka Substack post_detail fixture cleanly', () => {
    const parsed = parseSubstackHtml(raschkaFixture.body_html);
    assert.ok(parsed.bodyMarkdown.length > 1000, 'expected substantial Markdown body');
    assert.ok(parsed.bodyText.length > 1000, 'expected substantial plain text');
    assert.ok(parsed.bodyMarkdown.includes('## '), 'expected Markdown h2 headings');
    assert.ok(parsed.bodyMarkdown.includes('US open-weight models'), 'expected article opening text');
    assert.ok(!parsed.bodyMarkdown.includes('<svg'), 'must not leak SVG markup');
    assert.ok(!parsed.bodyMarkdown.includes('captioned-image-container'), 'must not leak raw HTML classes');

    // Outbound links must contain real arXiv & author links and ZERO substackcdn image wrappers
    assert.ok(parsed.outboundLinks.includes('https://arxiv.org/abs/2104.09864'));
    assert.ok(parsed.outboundLinks.includes('https://sebastianraschka.com/llm-architecture-gallery/'));
    assert.ok(
      parsed.outboundLinks.every((u) => !u.includes('substackcdn.com')),
      'must strip substackcdn image wrapper links'
    );
    // Deduplication check
    assert.equal(parsed.outboundLinks.length, new Set(parsed.outboundLinks).size);
  });

  it('convenience wrappers htmlToPlainText and extractOutboundLinks match parseSubstackHtml', () => {
    const html = '<p>See <a href="https://example.org/paper">paper</a>.</p>';
    assert.equal(htmlToPlainText(html), 'See paper.');
    assert.deepEqual(extractOutboundLinks(html), ['https://example.org/paper']);
  });
});
