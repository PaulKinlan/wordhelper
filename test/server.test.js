'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server.js');

describe('HTTP server and /api/find handler', () => {
  let server;
  let baseUrl;

  before(async () => {
    server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('serves static index, CSS, JS, manifest, service worker, and images', async () => {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    const html = await home.text();
    assert.match(html, /C\(ross\|ode\)word Helper/);
    assert.match(html, /<div id="results" class="results" hidden>/);

    const manifestRes = await fetch(`${baseUrl}/manifest.json`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.ok(Array.isArray(manifest.icons));
    assert.ok(manifest.icons.every((icon) => icon.purpose !== 'any maskable'));

    for (const asset of ['/styles.css', '/app.js', '/sw.js', '/images/web.png']) {
      const res = await fetch(`${baseUrl}${asset}`);
      assert.equal(res.status, 200, `Expected 200 for ${asset}`);
    }
  });

  it('blocks path traversal attempts', async () => {
    const res = await fetch(`${baseUrl}/%2e%2e/package.json`);
    assert.ok(res.status === 403 || res.status === 404);
  });

  it('handles default /api/find.js without crashing on ___ pattern', async () => {
    const res = await fetch(`${baseUrl}/api/find.js`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('vary'), 'Accept');
    const total = Number(res.headers.get('x-total-count'));
    const data = await res.json();
    assert.ok(Array.isArray(data));
    assert.equal(data.length, total);
    assert.ok(data.includes('cat'));
  });

  it('supports repeated-letter constraints, codeword mode, exclude, and limit', async () => {
    const res = await fetch(`${baseUrl}/api/find?pattern=r1m1mb1r`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), ['remember']);

    const cw = await fetch(
      `${baseUrl}/api/find.js?pattern=${encodeURIComponent('15 19 8 3 6 26 15')}&mode=codeword&exclude=a&limit=5`
    );
    assert.equal(cw.status, 200);
    const total = Number(cw.headers.get('x-total-count'));
    const body = await cw.json();
    assert.equal(body.length, 5);
    assert.ok(total > 5);
    assert.ok(body.every((w) => !w.includes('a')));
  });

  it('renders SSR HTML for /find/:pattern and /find?pattern=... with escaping and truncation', async () => {
    const res = await fetch(`${baseUrl}/find/L__K`, {
      headers: { Accept: 'text/html,application/xhtml+xml' }
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('vary'), 'Accept');
    const html = await res.text();
    assert.match(html, /<title>C\(ross\|ode\)word Helper: L__K<\/title>/);
    assert.match(html, /value="L__K"/);
    assert.match(html, /<div id="results" class="results">/);
    assert.match(html, /data-word="look"/);

    // Empty results render clean empty state with no stray empty <li></li>
    const emptyRes = await fetch(`${baseUrl}/find/zzzzzz`, {
      headers: { Accept: 'text/html' }
    });
    assert.equal(emptyRes.status, 200);
    const emptyHtml = await emptyRes.text();
    assert.doesNotMatch(emptyHtml, /<li><\/li>/);
    assert.match(emptyHtml, /No matching words found/);

    // Large results truncate SSR DOM list cleanly
    const largeRes = await fetch(`${baseUrl}/find/____`, {
      headers: { Accept: 'text/html' }
    });
    assert.equal(largeRes.status, 200);
    const largeHtml = await largeRes.text();
    const stateMatch = largeHtml.match(/<script id="ssr-state" type="application\/json">([\s\S]*?)<\/script>/);
    assert.ok(stateMatch);
    const state = JSON.parse(stateMatch[1]);
    assert.equal(state.truncated, true);
    assert.equal(state.results.length, 200);
    assert.ok(state.total > 5000);
  });

  it('prevents XSS in SSR responses and returns 400 with no-store on invalid input', async () => {
    const xssPayload = '"><script>alert(1)</script>';
    const ssrRes = await fetch(`${baseUrl}/find/${encodeURIComponent(xssPayload)}`, {
      headers: { Accept: 'text/html' }
    });
    assert.equal(ssrRes.status, 400);
    assert.equal(ssrRes.headers.get('cache-control'), 'no-store');
    const html = await ssrRes.text();
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.match(html, /&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

    const emptyApi = await fetch(`${baseUrl}/api/find.js?pattern=`);
    assert.equal(emptyApi.status, 400);
    assert.equal(emptyApi.headers.get('cache-control'), 'no-store');

    const badLimit = await fetch(`${baseUrl}/api/find.js?pattern=cat&limit=0`);
    assert.equal(badLimit.status, 400);

    const repeated = await fetch(`${baseUrl}/api/find.js?pattern=cat&pattern=dog`);
    assert.equal(repeated.status, 400);

    const badEncoding = await fetch(`${baseUrl}/find/%E0%A4%A`);
    assert.equal(badEncoding.status, 400);
  });

  it('preserves literal $ sequences ($1, $$, $&) without String.replace expansion in SSR HTML', async () => {
    for (const pattern of ['L$$K', 'L$1K']) {
      const res = await fetch(`${baseUrl}/find/${encodeURIComponent(pattern)}`, {
        headers: { Accept: 'text/html' }
      });
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes(`<title>C(ross|ode)word Helper: ${pattern}</title>`));
      assert.ok(html.includes(`value="${pattern}"`));
      const stateMatch = html.match(
        /<script id="ssr-state" type="application\/json">([\s\S]*?)<\/script>/
      );
      assert.ok(stateMatch);
      const state = JSON.parse(stateMatch[1]);
      assert.equal(state.pattern, pattern);
    }

    const dollarAmp = 'L$&K';
    const errRes = await fetch(`${baseUrl}/find/${encodeURIComponent(dollarAmp)}`, {
      headers: { Accept: 'text/html' }
    });
    assert.equal(errRes.status, 400);
    const errHtml = await errRes.text();
    assert.ok(errHtml.includes('value="L$&amp;K"'));
    const errStateMatch = errHtml.match(
      /<script id="ssr-state" type="application\/json">([\s\S]*?)<\/script>/
    );
    assert.ok(errStateMatch);
    assert.equal(JSON.parse(errStateMatch[1]).pattern, dollarAmp);
  });

  it('rejects non-GET/HEAD methods with 405', async () => {
    const res = await fetch(`${baseUrl}/api/find`, { method: 'POST' });
    assert.equal(res.status, 405);
  });
});
