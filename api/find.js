'use strict';

const fs = require('fs');
const path = require('path');
const { find, parsePattern, PatternError } = require('../lib/find.js');

const SSR_LIMIT = 200;
const dictionary = JSON.parse(
  fs.readFileSync(path.join(__dirname, './words_dictionary.json'), 'utf8')
);
const template = fs.readFileSync(
  path.join(__dirname, '../public/index.html'),
  'utf8'
);

/**
 * Escapes text for safe interpolation into HTML text nodes and attributes.
 * @param {string} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Serializes JSON safely for embedding inside an HTML <script> tag.
 * @param {unknown} data
 * @returns {string}
 */
function safeJsonForHtml(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

/**
 * Extracts query parameters from either Vercel/Express `req.query` or raw Node `req.url`.
 * @param {import('http').IncomingMessage & { query?: Record<string, string | string[]> }} req
 */
function getQueryParams(req) {
  if (req && req.query && typeof req.query === 'object') {
    return req.query;
  }
  const url = new URL((req && req.url) || '/', 'http://localhost');
  const query = {};
  for (const key of new Set(url.searchParams.keys())) {
    const all = url.searchParams.getAll(key);
    query[key] = all.length > 1 ? all : all[0];
  }
  return query;
}

/**
 * Determines whether the client prefers HTML SSR over JSON.
 * @param {import('http').IncomingMessage} req
 * @returns {boolean}
 */
function wantsHtml(req) {
  const accept = String((req && req.headers && req.headers.accept) || '').toLowerCase();
  const htmlIndex = accept.indexOf('text/html');
  if (htmlIndex === -1) return false;
  const jsonIndex = accept.indexOf('application/json');
  if (jsonIndex === -1) return true;
  return htmlIndex < jsonIndex;
}

/**
 * Sends a response seamlessly under both Vercel (`res.status().send()`) and raw Node HTTP.
 */
function sendResponse(res, statusCode, contentType, body) {
  res.setHeader('Content-Type', contentType);
  if (typeof res.status === 'function' && typeof res.send === 'function') {
    res.status(statusCode).send(body);
    return;
  }
  res.statusCode = statusCode;
  res.end(body);
}

function sendJson(res, statusCode, data) {
  sendResponse(res, statusCode, 'application/json; charset=utf-8', JSON.stringify(data));
}

function formatBlankSummary(pattern) {
  return String(pattern).replace(/[_?.]/g, 'Blank');
}

/**
 * Renders the SSR HTML page from `public/index.html` using escaped state.
 */
function renderHtml({ pattern, mode, exclude, results, total, error, tokenCount }) {
  const safePattern = escapeHtml(pattern);
  const safeExclude = escapeHtml(exclude);
  const readablePattern = formatBlankSummary(pattern);
  const pageTitle = error
    ? 'C(ross|ode)word Helper'
    : `C(ross|ode)word Helper: ${pattern}`;
  const metaDescription = error
    ? 'Crossword and Codeword helper. Helps you find all the words that match the letters you have.'
    : `Crossword and Codeword helper matches for ${readablePattern}.`;

  let html = template
    .replace(
      '<title>C(ross|ode)word Helper</title>',
      () => `<title>${escapeHtml(pageTitle)}</title>`
    )
    .replace(
      'content="Crossword and Codeword helper. Helps you find all the words that match the letters you have."',
      () => `content="${escapeHtml(metaDescription)}"`
    )
    .replace(
      'content="A Crossword and Codeword helper. Helps you find all the words that match the letters you have."',
      () => `content="${escapeHtml(metaDescription)}"`
    );

  if (mode === 'codeword') {
    html = html
      .replace(
        '<input type="radio" id="mode-crossword" name="mode" value="crossword" checked>',
        '<input type="radio" id="mode-crossword" name="mode" value="crossword">'
      )
      .replace(
        '<input type="radio" id="mode-codeword" name="mode" value="codeword">',
        '<input type="radio" id="mode-codeword" name="mode" value="codeword" checked>'
      )
      .replace(
        'Crossword mode: blanks (<code>_</code>, <code>.</code>, <code>?</code>) match any letter; matching numbers enforce equal letters.',
        'Codeword mode: different numbers must match distinct letters and cannot reuse letters already in your pattern.'
      );
  }

  html = html.replace(
    /(<input\b[^>]*\bid="pattern"[^>]*\b)value=""/,
    (_, prefix) => `${prefix}value="${safePattern}"${error ? ' aria-invalid="true"' : ''}`
  );

  html = html.replace(
    /(<input\b[^>]*\bid="exclude"[^>]*\b)value=""/,
    (_, prefix) => `${prefix}value="${safeExclude}"`
  );

  const visibleResults = Array.isArray(results) ? results.slice(0, SSR_LIMIT) : [];
  const truncated = total > visibleResults.length;

  if (error) {
    html = html
      .replace(
        '<div id="pattern-wrap" class="input-wrap">',
        '<div id="pattern-wrap" class="input-wrap is-invalid">'
      )
      .replace(
        '<p id="pattern-error" class="error-msg" role="alert" hidden></p>',
        () => `<p id="pattern-error" class="error-msg" role="alert">${escapeHtml(error)}</p>`
      );
  } else {
    const modeLabel = mode === 'codeword' ? ' in Codeword mode' : '';
    const excludeLabel = exclude ? ` (excluding ${exclude.toUpperCase()})` : '';
    const countLabel =
      total === 1 ? '1 matching word' : `${total.toLocaleString('en-US')} matching words`;
    const lengthLabel =
      tokenCount > 0 ? ` (${tokenCount} ${tokenCount === 1 ? 'letter' : 'letters'})` : '';
    const summaryText = `${countLabel}${lengthLabel}${modeLabel}${excludeLabel}.`;

    html = html
      .replace('<div id="results" class="results" hidden>', '<div id="results" class="results">')
      .replace(
        '<p id="results-summary" class="results-summary" aria-live="polite"></p>',
        () => `<p id="results-summary" class="results-summary" aria-live="polite">${escapeHtml(summaryText)}</p>`
      );

    if (total === 0) {
      const emptyTip =
        mode === 'codeword'
          ? 'No matching words found. Check that no letter appears under two different numbers, or try Crossword mode.'
          : 'No matching words found. Double-check the pattern length and known letters.';
      html = html.replace(
        '<div id="empty-state" class="empty-state" hidden></div>',
        () => `<div id="empty-state" class="empty-state">${escapeHtml(emptyTip)}</div>`
      );
    } else {
      const wordCh = Math.max(7, (tokenCount || 4) + 3);
      const itemsHtml = visibleResults
        .map((word) => {
          const escaped = escapeHtml(word);
          return `<li><button type="button" class="word-chip" data-word="${escaped}" aria-label="Copy word ${escaped}">${escaped}</button></li>`;
        })
        .join('');
      html = html.replace(
        '<ol id="list" class="word-grid"></ol>',
        () => `<ol id="list" class="word-grid" style="--word-ch: ${wordCh}ch">${itemsHtml}</ol>`
      );
    }
  }

  const ssrState = {
    pattern,
    mode,
    exclude,
    total: error ? 0 : total,
    truncated: error ? false : truncated,
    results: error ? [] : visibleResults,
    error: error || null
  };

  html = html.replace(
    '<script id="ssr-state" type="application/json">{}</script>',
    () => `<script id="ssr-state" type="application/json">${safeJsonForHtml(ssrState)}</script>`
  );

  return html;
}

/**
 * Validates and normalizes request parameters.
 */
function parseRequestOptions(query) {
  const rawPattern = query.pattern === undefined ? '___' : query.pattern;
  const rawMode = query.mode === undefined ? 'crossword' : query.mode;
  const rawExclude = query.exclude === undefined ? '' : query.exclude;
  const rawLimit = query.limit;

  if (Array.isArray(rawPattern)) {
    throw new PatternError('Pattern parameter must not be repeated.', 'INVALID_TYPE');
  }
  if (Array.isArray(rawMode)) {
    throw new PatternError('Mode parameter must not be repeated.', 'INVALID_MODE');
  }
  if (Array.isArray(rawExclude)) {
    throw new PatternError('Exclude parameter must not be repeated.', 'INVALID_EXCLUDE');
  }
  if (Array.isArray(rawLimit)) {
    throw new PatternError('Limit parameter must not be repeated.', 'INVALID_LIMIT');
  }

  let limit = null;
  if (rawLimit !== undefined && rawLimit !== '') {
    if (!/^\d+$/.test(String(rawLimit))) {
      throw new PatternError('Limit must be a positive integer.', 'INVALID_LIMIT');
    }
    limit = Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      throw new PatternError('Limit must be a positive integer.', 'INVALID_LIMIT');
    }
  }

  const parsed = parsePattern(rawPattern, {
    mode: rawMode,
    exclude: rawExclude
  });

  return {
    pattern: String(rawPattern).trim(),
    mode: parsed.mode,
    exclude: [...parsed.excludeSet].join(''),
    tokenCount: parsed.tokens.length,
    limit
  };
}

/**
 * HTTP handler for `/api/find` and rewritten `/find/:pattern` routes.
 * @param {import('http').IncomingMessage & { query?: Record<string, string | string[]> }} req
 * @param {import('http').ServerResponse & { status?: (code: number) => any }} res
 */
module.exports = (req, res) => {
  res.setHeader('Vary', 'Accept');

  const query = getQueryParams(req);
  const htmlMode = wantsHtml(req);

  let params;
  try {
    params = parseRequestOptions(query);
  } catch (err) {
    const isPatternErr = err instanceof PatternError;
    const status = isPatternErr ? 400 : 500;
    const message = isPatternErr ? err.message : 'Unexpected validation error.';
    res.setHeader('Cache-Control', 'no-store');

    if (htmlMode) {
      const rawPattern = typeof query.pattern === 'string' ? query.pattern : '';
      const rawMode = query.mode === 'codeword' ? 'codeword' : 'crossword';
      const rawExclude = typeof query.exclude === 'string' ? query.exclude : '';
      const html = renderHtml({
        pattern: rawPattern,
        mode: rawMode,
        exclude: rawExclude,
        results: [],
        total: 0,
        tokenCount: 0,
        error: message
      });
      sendResponse(res, status, 'text/html; charset=utf-8', html);
      return;
    }

    sendJson(res, status, {
      error: message,
      code: isPatternErr ? err.code : 'INTERNAL_ERROR'
    });
    return;
  }

  const results = [...find(params.pattern, dictionary, {
    mode: params.mode,
    exclude: params.exclude
  })];
  const total = results.length;

  if (htmlMode) {
    res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=600');
    const html = renderHtml({
      pattern: params.pattern,
      mode: params.mode,
      exclude: params.exclude,
      results,
      total,
      tokenCount: params.tokenCount,
      error: null
    });
    sendResponse(res, 200, 'text/html; charset=utf-8', html);
    return;
  }

  const payload = params.limit ? results.slice(0, params.limit) : results;
  res.setHeader('X-Total-Count', String(total));
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
  sendJson(res, 200, payload);
};

module.exports.escapeHtml = escapeHtml;
module.exports.safeJsonForHtml = safeJsonForHtml;
module.exports.renderHtml = renderHtml;
