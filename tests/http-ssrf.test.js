import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  SubstackHttpClient,
  isIpLiteralHost,
  runWithConcurrency,
  validatePublicHttpsUrl
} from '../src/http.js';
import {
  OFFICIAL_CATEGORIES,
  VALID_PRESETS,
  getPresetPublications,
  normalizePublicationHost,
  parsePostTarget,
  resolveCategory,
  sanitizeHandle,
  sanitizeSlug
} from '../src/presets.js';
import { InputValidationError } from '../src/schema.js';

function mockJsonResponse(body, { status = 200, headers = {} } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: async () => text,
    json: async () => JSON.parse(text)
  };
}

describe('SSRF URL validation & IP literal detection', () => {
  it('accepts valid public HTTPS Substack and custom-domain URLs', () => {
    assert.equal(validatePublicHttpsUrl('https://substack.com/api/v1/categories').hostname, 'substack.com');
    assert.equal(validatePublicHttpsUrl('https://magazine.sebastianraschka.com/p/test').hostname, 'magazine.sebastianraschka.com');
    assert.equal(validatePublicHttpsUrl('https://www.lennysnewsletter.com:443/api/v1/archive').hostname, 'www.lennysnewsletter.com');
  });

  it('rejects non-HTTPS URL schemes', () => {
    for (const bad of ['http://substack.com', 'file:///etc/passwd', 'ftp://example.com', 'javascript:alert(1)', 'data:text/plain,hi']) {
      assert.throws(() => validatePublicHttpsUrl(bad), InputValidationError);
    }
  });

  it('rejects localhost and internal/local/metadata domains', () => {
    for (const bad of [
      'https://localhost/api',
      'https://foo.localhost/api',
      'https://service.local/api',
      'https://db.internal/api',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://home.arpa/secret',
      'https://intranet-only'
    ]) {
      assert.throws(() => validatePublicHttpsUrl(bad), InputValidationError);
    }
  });

  it('rejects all IPv4, IPv6, decimal, hex, and octal IP literals', () => {
    for (const bad of [
      'https://127.0.0.1/api',
      'https://10.0.0.1/api',
      'https://172.16.0.5/api',
      'https://192.168.1.1/api',
      'https://169.254.169.254/latest/meta-data/',
      'https://0.0.0.0/api',
      'https://[::1]/api',
      'https://[::ffff:127.0.0.1]/api',
      'https://2130706433/api',
      'https://0x7f000001/api',
      'https://0177.0.0.1/api'
    ]) {
      assert.throws(() => validatePublicHttpsUrl(bad), InputValidationError);
    }
    assert.equal(isIpLiteralHost('127.0.0.1'), true);
    assert.equal(isIpLiteralHost('[::1]'), true);
    assert.equal(isIpLiteralHost('substack.com'), false);
  });

  it('rejects embedded credentials and non-443 ports', () => {
    assert.throws(() => validatePublicHttpsUrl('https://user:pass@substack.com/api'), InputValidationError);
    assert.throws(() => validatePublicHttpsUrl('https://substack.com:8443/api'), InputValidationError);
  });
});

describe('Presets, category resolution, and publication/post target parsing', () => {
  it('bundles all 35 official categories with instant slug/name/alias/ID resolution', () => {
    assert.equal(OFFICIAL_CATEGORIES.length, 35);
    assert.equal(resolveCategory('technology').id, 4);
    assert.equal(resolveCategory('tech').id, 4);
    assert.equal(resolveCategory('Business').id, 62);
    assert.equal(resolveCategory('finance').id, 153);
    assert.equal(resolveCategory('us-politics').id, 76739);
    assert.equal(resolveCategory('climate').id, 15414);
    assert.equal(resolveCategory('science').id, 134);
    assert.equal(resolveCategory(4).slug, 'technology');
    assert.equal(resolveCategory('153').slug, 'finance');
    assert.equal(resolveCategory('999999').id, 999999);
    assert.throws(() => resolveCategory('nonexistent-xyz-category'), InputValidationError);
    assert.throws(() => resolveCategory(''), InputValidationError);
  });

  it('provides 4 curated presets with valid HTTPS hosts', () => {
    assert.deepEqual(VALID_PRESETS, ['ai_tech', 'finance_macro', 'vc_startups', 'engineering']);
    for (const preset of VALID_PRESETS) {
      const pubs = getPresetPublications(preset);
      assert.ok(pubs.length >= 5, `preset ${preset} should have >= 5 publications`);
      for (const pub of pubs) {
        assert.ok(validatePublicHttpsUrl(pub.baseUrl));
      }
    }
    assert.throws(() => getPresetPublications('unknown_preset'), InputValidationError);
  });

  it('normalizes subdomains, custom domains, @handles, and full post URLs cleanly', () => {
    assert.deepEqual(normalizePublicationHost('garymarcus'), {
      host: 'garymarcus.substack.com',
      baseUrl: 'https://garymarcus.substack.com',
      subdomain: 'garymarcus'
    });
    assert.deepEqual(normalizePublicationHost('magazine.sebastianraschka.com'), {
      host: 'magazine.sebastianraschka.com',
      baseUrl: 'https://magazine.sebastianraschka.com',
      subdomain: null
    });
    assert.deepEqual(normalizePublicationHost('https://www.lennysnewsletter.com/p/some-article'), {
      host: 'www.lennysnewsletter.com',
      baseUrl: 'https://www.lennysnewsletter.com',
      subdomain: null
    });
    assert.deepEqual(normalizePublicationHost('https://substack.com/@semianalysis'), {
      host: 'semianalysis.substack.com',
      baseUrl: 'https://semianalysis.substack.com',
      subdomain: 'semianalysis'
    });
  });

  it('rejects bare substack.com, http://, and SSRF publication targets', () => {
    assert.throws(() => normalizePublicationHost('https://substack.com'), InputValidationError);
    assert.throws(() => normalizePublicationHost('http://garymarcus.substack.com'), InputValidationError);
    assert.throws(() => normalizePublicationHost('https://127.0.0.1'), InputValidationError);
    assert.throws(() => normalizePublicationHost('internal.local'), InputValidationError);
  });

  it('parses full Substack post URLs and { publication, slug } objects safely', () => {
    const fromUrl = parsePostTarget('https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on?utm_source=x');
    assert.equal(fromUrl.host, 'magazine.sebastianraschka.com');
    assert.equal(fromUrl.slug, 'how-us-and-chinese-llms-build-on');
    assert.equal(fromUrl.canonicalUrl, 'https://magazine.sebastianraschka.com/p/how-us-and-chinese-llms-build-on');

    const fromObj = parsePostTarget({ publication: 'garymarcus', slug: 'my-post' });
    assert.equal(fromObj.canonicalUrl, 'https://garymarcus.substack.com/p/my-post');

    assert.throws(() => parsePostTarget('https://www.lennysnewsletter.com/about'), InputValidationError);
    assert.throws(() => sanitizeSlug('../etc/passwd'), InputValidationError);
    assert.throws(() => sanitizeHandle('bad handle!'), InputValidationError);
    assert.equal(sanitizeHandle('@lennyrachitsky'), 'lennyrachitsky');
  });
});

describe('SubstackHttpClient retry, redirects, bounds, and concurrency', () => {
  it('retries 429 and 503 with backoff and succeeds on third attempt', async () => {
    let calls = 0;
    const client = new SubstackHttpClient({
      sleep: async () => {},
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return mockJsonResponse('rate limited', { status: 429, headers: { 'retry-after': '1' } });
        if (calls === 2) return mockJsonResponse('unavailable', { status: 503 });
        return mockJsonResponse({ ok: true });
      }
    });
    const res = await client.getJson('https://substack.com/api/v1/categories');
    assert.equal(res.ok, true);
    assert.deepEqual(res.data, { ok: true });
    assert.equal(calls, 3);
    assert.equal(client.stats.retries, 2);
  });

  it('returns notFound: true on HTTP 404 without retrying', async () => {
    let calls = 0;
    const client = new SubstackHttpClient({
      sleep: async () => {},
      fetchImpl: async () => {
        calls += 1;
        return mockJsonResponse('not found', { status: 404 });
      }
    });
    const res = await client.getJson('https://garymarcus.substack.com/api/v1/posts/does-not-exist');
    assert.equal(res.ok, false);
    assert.equal(res.notFound, true);
    assert.equal(calls, 1);
  });

  it('follows safe HTTPS redirects and blocks SSRF redirects to localhost/IP', async () => {
    let calls = 0;
    const safeClient = new SubstackHttpClient({
      fetchImpl: async (url) => {
        calls += 1;
        if (url.includes('lenny.substack.com')) {
          return mockJsonResponse('', {
            status: 301,
            headers: { location: 'https://www.lennysnewsletter.com/api/v1/archive?sort=new&limit=5' }
          });
        }
        return mockJsonResponse({ posts: [], nextCursor: null });
      }
    });
    const safeRes = await safeClient.getJson('https://lenny.substack.com/api/v1/archive?sort=new&limit=5');
    assert.equal(safeRes.ok, true);
    assert.equal(calls, 2);
    assert.equal(safeClient.stats.redirects, 1);

    const evilClient = new SubstackHttpClient({
      fetchImpl: async () =>
        mockJsonResponse('', {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' }
        })
    });
    await assert.rejects(
      () => evilClient.getJson('https://example.substack.com/api/v1/archive'),
      InputValidationError
    );
  });

  it('enforces maxResponseBytes cap to prevent memory OOM', async () => {
    const client = new SubstackHttpClient({
      maxResponseBytes: 128,
      fetchImpl: async () => mockJsonResponse({ data: 'x'.repeat(500) })
    });
    await assert.rejects(
      () => client.getJson('https://substack.com/api/v1/categories'),
      /exceeded maximum allowed size/i
    );
  });

  it('throws cleanly on invalid JSON payload', async () => {
    const client = new SubstackHttpClient({
      fetchImpl: async () => mockJsonResponse('<html>Not JSON</html>', { status: 200 })
    });
    await assert.rejects(
      () => client.getJson('https://substack.com/api/v1/categories'),
      /Invalid JSON response/i
    );
  });

  it('bounds parallel execution via runWithConcurrency while preserving order', async () => {
    let active = 0;
    let peak = 0;
    const out = await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 2, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return n * 10;
    });
    assert.equal(peak, 2);
    assert.deepEqual(out, [10, 20, 30, 40, 50, 60, 70]);
  });
});
