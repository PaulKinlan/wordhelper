(() => {
  const PAGE_SIZE = 200;
  const MAX_PATTERN_LENGTH = 64;
  const MAX_NUMBER_DIGITS = 4;
  const WILDCARD_CHARS = new Set(['_', '.', '?']);
  const CONSTRAINT_SYMBOL_RE = /^[0-9!@£$%^]$/;
  const LITERAL_CHAR_RE = /^[a-zA-Z-]$/;

  const MODE_NOTES = {
    crossword:
      'Crossword mode: blanks (_, ., ?) match any letter; matching numbers enforce equal letters.',
    codeword:
      'Codeword mode: different numbers must match distinct letters and cannot reuse letters already in your pattern.'
  };

  let activeController = null;
  let allMatches = [];
  let renderedCount = 0;
  let lastQuery = null;

  const el = {
    form: document.getElementById('solver'),
    modeInputs: Array.from(document.querySelectorAll('input[name="mode"]')),
    modeNote: document.getElementById('mode-note'),
    patternWrap: document.getElementById('pattern-wrap'),
    patternInput: document.getElementById('pattern'),
    insertBlankBtn: document.getElementById('insert-blank'),
    clearPatternBtn: document.getElementById('clear-pattern'),
    submitBtn: document.getElementById('submit'),
    submitLabel: document.getElementById('submit-label'),
    spinner: document.getElementById('loading-spinner'),
    patternError: document.getElementById('pattern-error'),
    patternPreview: document.getElementById('pattern-preview'),
    codewordOptions: document.getElementById('codeword-options'),
    excludeInput: document.getElementById('exclude'),
    excludeCount: document.getElementById('exclude-count'),
    clearExcludeBtn: document.getElementById('clear-exclude'),
    excludeAz: document.getElementById('exclude-az'),
    resultsSection: document.getElementById('results'),
    resultsSummary: document.getElementById('results-summary'),
    resultsError: document.getElementById('results-error'),
    resultsErrorText: document.getElementById('results-error-text'),
    retryBtn: document.getElementById('retry-search'),
    emptyState: document.getElementById('empty-state'),
    list: document.getElementById('list'),
    pagination: document.getElementById('pagination'),
    showMoreBtn: document.getElementById('show-more'),
    copyWordsBtn: document.getElementById('copy-words'),
    copyLinkBtn: document.getElementById('copy-link'),
    shareBtn: document.getElementById('share'),
    copyStatus: document.getElementById('copy-status'),
    offlineBadge: document.getElementById('offline-badge'),
    ssrState: document.getElementById('ssr-state')
  };

  function getSelectedMode() {
    const checked = el.modeInputs.find((input) => input.checked);
    return checked && checked.value === 'codeword' ? 'codeword' : 'crossword';
  }

  function setSelectedMode(mode) {
    const target = mode === 'codeword' ? 'codeword' : 'crossword';
    for (const input of el.modeInputs) {
      input.checked = input.value === target;
    }
    el.modeNote.textContent = MODE_NOTES[target];
    if (target === 'codeword' && getNormalizedExclude().length > 0) {
      el.codewordOptions.open = true;
    }
  }

  function getNormalizedExclude() {
    const raw = el.excludeInput.value || '';
    const letters = [];
    const seen = new Set();
    for (const ch of raw.toLowerCase()) {
      if (/^[a-z]$/.test(ch) && !seen.has(ch)) {
        seen.add(ch);
        letters.push(ch);
      }
    }
    return letters.join('');
  }

  function tokenizePattern(rawPattern) {
    const trimmed = String(rawPattern || '').trim();
    if (!trimmed) {
      return { error: 'Enter a pattern such as L__K or 15 19 8 3 6 26 15.', tokens: [] };
    }

    const tokens = [];
    const pushCompact = (segment) => {
      for (const ch of segment) {
        if (WILDCARD_CHARS.has(ch)) {
          tokens.push({ kind: 'wildcard', display: '_' });
        } else if (LITERAL_CHAR_RE.test(ch)) {
          tokens.push({ kind: 'literal', display: ch.toUpperCase() });
        } else if (CONSTRAINT_SYMBOL_RE.test(ch)) {
          tokens.push({ kind: 'constraint', key: ch, display: ch });
        } else if (ch === '*') {
          return 'Multi-character "*" wildcards are not supported; use "_" or "." for each blank letter.';
        } else {
          return `Unsupported character "${ch}". Use letters A-Z, "_" or "." for blanks, and numbers for repeated letters.`;
        }
      }
      return null;
    };

    if (/[\s,]/.test(trimmed)) {
      const parts = trimmed.split(/[\s,]+/).filter(Boolean);
      for (const part of parts) {
        if (/^\d+$/.test(part)) {
          if (part.length > MAX_NUMBER_DIGITS) {
            return {
              error: `Constraint number "${part}" is too large (max ${MAX_NUMBER_DIGITS} digits).`,
              tokens: []
            };
          }
          const num = String(Number(part));
          tokens.push({ kind: 'constraint', key: num, display: num });
        } else {
          const err = pushCompact(part);
          if (err) return { error: err, tokens: [] };
        }
      }
    } else {
      const err = pushCompact(trimmed);
      if (err) return { error: err, tokens: [] };
    }

    if (tokens.length === 0) {
      return { error: 'Enter a pattern such as L__K or 15 19 8 3 6 26 15.', tokens: [] };
    }

    if (tokens.length > MAX_PATTERN_LENGTH) {
      return {
        error: `Pattern length (${tokens.length}) exceeds maximum of ${MAX_PATTERN_LENGTH} letters.`,
        tokens: []
      };
    }

    return { error: null, tokens };
  }

  function showPatternError(message) {
    el.patternError.textContent = message;
    el.patternError.hidden = false;
    el.patternWrap.classList.add('is-invalid');
    el.patternInput.setAttribute('aria-invalid', 'true');
  }

  function clearPatternError() {
    el.patternError.textContent = '';
    el.patternError.hidden = true;
    el.patternWrap.classList.remove('is-invalid');
    el.patternInput.removeAttribute('aria-invalid');
  }

  function renderPatternPreview() {
    const value = el.patternInput.value;
    el.clearPatternBtn.hidden = value.length === 0;

    if (!value.trim()) {
      el.patternPreview.innerHTML = '';
      el.patternPreview.hidden = true;
      return;
    }

    const parsed = tokenizePattern(value);
    if (parsed.error || parsed.tokens.length === 0) {
      el.patternPreview.innerHTML = '';
      el.patternPreview.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const token of parsed.tokens) {
      const span = document.createElement('span');
      span.className = 'tile';
      if (token.kind === 'wildcard') {
        span.classList.add('tile--blank');
      } else if (token.kind === 'constraint') {
        span.classList.add('tile--constraint');
      }
      span.textContent = token.display;
      fragment.appendChild(span);
    }

    const count = document.createElement('span');
    count.className = 'length-pill';
    count.textContent = `${parsed.tokens.length} ${parsed.tokens.length === 1 ? 'letter' : 'letters'}`;
    fragment.appendChild(count);

    el.patternPreview.innerHTML = '';
    el.patternPreview.appendChild(fragment);
    el.patternPreview.hidden = false;
  }

  function buildExcludeGrid() {
    const fragment = document.createDocumentFragment();
    for (let code = 97; code <= 122; code += 1) {
      const ch = String.fromCharCode(code);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'az-btn';
      btn.dataset.letter = ch;
      btn.setAttribute('aria-pressed', 'false');
      btn.textContent = ch.toUpperCase();
      fragment.appendChild(btn);
    }
    el.excludeAz.appendChild(fragment);
  }

  function syncExcludeUi() {
    const normalized = getNormalizedExclude();
    const activeSet = new Set(normalized.split(''));

    for (const btn of el.excludeAz.querySelectorAll('.az-btn')) {
      const pressed = activeSet.has(btn.dataset.letter);
      btn.setAttribute('aria-pressed', String(pressed));
    }

    el.excludeCount.textContent = String(activeSet.size);
    el.excludeCount.hidden = activeSet.size === 0;
    el.clearExcludeBtn.hidden = activeSet.size === 0;
  }

  function setLoading(isLoading) {
    el.submitBtn.disabled = isLoading;
    el.submitBtn.setAttribute('aria-busy', String(isLoading));
    el.spinner.hidden = !isLoading;
    el.submitLabel.textContent = isLoading ? 'Finding…' : 'Find';
  }

  function buildFindUrl(pattern, mode, exclude) {
    const path = `/find/${encodeURIComponent(pattern)}`;
    const params = new URLSearchParams();
    if (mode === 'codeword') {
      params.set('mode', 'codeword');
    }
    if (exclude) {
      params.set('exclude', exclude);
    }
    const qs = params.toString();
    return qs ? `${path}?${qs}` : path;
  }

  function buildApiUrl(pattern, mode, exclude) {
    const params = new URLSearchParams({ pattern });
    if (mode === 'codeword') {
      params.set('mode', 'codeword');
    }
    if (exclude) {
      params.set('exclude', exclude);
    }
    return `/api/find.js?${params.toString()}`;
  }

  function createWordItem(word) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'word-chip';
    btn.dataset.word = word;
    btn.setAttribute('aria-label', `Copy word ${word}`);
    btn.textContent = word;
    li.appendChild(btn);
    return li;
  }

  function renderNextBatch(reset = false) {
    if (reset) {
      el.list.innerHTML = '';
      renderedCount = 0;
    }

    const nextSlice = allMatches.slice(renderedCount, renderedCount + PAGE_SIZE);
    const fragment = document.createDocumentFragment();
    for (const word of nextSlice) {
      fragment.appendChild(createWordItem(word));
    }
    el.list.appendChild(fragment);
    renderedCount += nextSlice.length;

    const remaining = allMatches.length - renderedCount;
    if (remaining > 0) {
      el.showMoreBtn.textContent = `Show ${Math.min(PAGE_SIZE, remaining)} more (${remaining.toLocaleString()} remaining)`;
      el.pagination.hidden = false;
    } else {
      el.pagination.hidden = true;
    }
  }

  function updateSummaryText(total, pattern, mode, exclude) {
    const parsed = tokenizePattern(pattern);
    const len = parsed.tokens.length;
    const modeText = mode === 'codeword' ? ' in Codeword mode' : '';
    const excludeText = exclude ? ` (excluding ${exclude.toUpperCase()})` : '';
    const countLabel = total === 1 ? '1 matching word' : `${total.toLocaleString()} matching words`;
    const lengthLabel = len > 0 ? ` (${len} ${len === 1 ? 'letter' : 'letters'})` : '';
    el.resultsSummary.textContent = `${countLabel}${lengthLabel}${modeText}${excludeText}.`;
  }

  function renderMatches(matches, { pattern, mode, exclude, initialCount = PAGE_SIZE }) {
    allMatches = matches;
    el.resultsError.hidden = true;
    el.resultsSection.hidden = false;

    const parsed = tokenizePattern(pattern);
    const wordCh = Math.max(7, (parsed.tokens.length || 4) + 3);
    el.list.style.setProperty('--word-ch', `${wordCh}ch`);

    updateSummaryText(matches.length, pattern, mode, exclude);

    if (matches.length === 0) {
      el.list.innerHTML = '';
      el.pagination.hidden = true;
      el.copyWordsBtn.hidden = true;
      el.copyLinkBtn.hidden = false;
      el.shareBtn.hidden = !('share' in navigator);

      const tips =
        mode === 'codeword'
          ? 'No matching words found. Check that no letter appears under two different numbers, or try Crossword mode.'
          : 'No matching words found. Double-check the pattern length and known letters.';
      el.emptyState.textContent = tips;
      el.emptyState.hidden = false;
      return;
    }

    el.emptyState.hidden = true;
    el.copyWordsBtn.hidden = false;
    el.copyLinkBtn.hidden = false;
    el.shareBtn.hidden = !('share' in navigator);

    el.list.innerHTML = '';
    renderedCount = 0;
    const batchTarget = Math.min(matches.length, initialCount);
    while (renderedCount < batchTarget) {
      renderNextBatch(false);
    }
  }

  function resetResultsView() {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    allMatches = [];
    renderedCount = 0;
    lastQuery = null;
    el.list.innerHTML = '';
    el.resultsSummary.textContent = '';
    el.emptyState.hidden = true;
    el.resultsError.hidden = true;
    el.pagination.hidden = true;
    el.resultsSection.hidden = true;
    document.title = 'C(ross|ode)word Helper';
  }

  async function performSearch(pattern, mode, exclude, { pushHistory = true, initialCount = PAGE_SIZE } = {}) {
    const trimmed = String(pattern || '').trim();
    const validation = tokenizePattern(trimmed);
    if (validation.error) {
      showPatternError(validation.error);
      el.patternInput.focus();
      return;
    }

    clearPatternError();
    lastQuery = { pattern: trimmed, mode, exclude };

    if (pushHistory) {
      const nextUrl = buildFindUrl(trimmed, mode, exclude);
      const nextTitle = `C(ross|ode)word Helper: ${trimmed}`;
      document.title = nextTitle;
      history.pushState({ pattern: trimmed, mode, exclude }, nextTitle, nextUrl);
    }

    if (activeController) {
      activeController.abort();
    }
    const controller = new AbortController();
    activeController = controller;

    setLoading(true);
    try {
      const response = await fetch(buildApiUrl(trimmed, mode, exclude), {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });

      if (!response.ok) {
        let errorMessage = `Lookup failed (HTTP ${response.status}).`;
        try {
          const payload = await response.json();
          if (payload && payload.error) {
            errorMessage = payload.error;
          }
        } catch {
          // ignore non-JSON error body
        }

        if (response.status === 400) {
          showPatternError(errorMessage);
          el.resultsSection.hidden = true;
          return;
        }
        throw new Error(errorMessage);
      }

      const matches = await response.json();
      if (controller.signal.aborted) return;

      renderMatches(Array.isArray(matches) ? matches : [], {
        pattern: trimmed,
        mode,
        exclude,
        initialCount
      });
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      el.resultsSection.hidden = false;
      el.emptyState.hidden = true;
      el.list.innerHTML = '';
      el.pagination.hidden = true;
      el.resultsErrorText.textContent = navigator.onLine
        ? error.message || 'Unable to fetch matches right now.'
        : "You appear to be offline and this pattern isn't cached yet.";
      el.resultsError.hidden = false;
    } finally {
      if (activeController === controller) {
        activeController = null;
        setLoading(false);
      }
    }
  }

  async function copyText(text, statusMessage) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const helper = document.createElement('textarea');
        helper.value = text;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        helper.remove();
      }
      el.copyStatus.textContent = statusMessage;
      return true;
    } catch {
      el.copyStatus.textContent = 'Clipboard copy unavailable in this browser.';
      return false;
    }
  }

  function parseLocationState() {
    const url = new URL(window.location.href);
    const mode = url.searchParams.get('mode') === 'codeword' ? 'codeword' : 'crossword';
    const exclude = (url.searchParams.get('exclude') || '').replace(/[^a-zA-Z]/g, '').toLowerCase();

    if (url.pathname.startsWith('/find/')) {
      let pattern = '';
      try {
        pattern = decodeURIComponent(url.pathname.slice('/find/'.length));
      } catch {
        pattern = url.pathname.slice('/find/'.length);
      }
      return { pattern, mode, exclude };
    }

    if (url.pathname === '/find') {
      return {
        pattern: url.searchParams.get('pattern') || '',
        mode,
        exclude
      };
    }

    return { pattern: '', mode, exclude };
  }

  function hydrateFromSsr() {
    if (!el.ssrState) return false;
    let data = null;
    try {
      data = JSON.parse(el.ssrState.textContent || '{}');
    } catch {
      return false;
    }

    if (!data || !data.pattern) {
      return false;
    }

    el.patternInput.value = data.pattern;
    setSelectedMode(data.mode);
    el.excludeInput.value = (data.exclude || '').toUpperCase();
    syncExcludeUi();
    renderPatternPreview();

    if (data.error) {
      showPatternError(data.error);
      return true;
    }

    const ssrResults = Array.isArray(data.results) ? data.results : [];
    lastQuery = { pattern: data.pattern, mode: data.mode || 'crossword', exclude: data.exclude || '' };
    history.replaceState(lastQuery, document.title, window.location.href);

    if (data.truncated && data.total > ssrResults.length) {
      // Keep SSR summary accurate while loading complete result set smoothly in background if clicked
      allMatches = ssrResults;
      renderedCount = ssrResults.length;
      el.resultsSection.hidden = false;
      el.copyWordsBtn.hidden = ssrResults.length === 0;
      el.copyLinkBtn.hidden = false;
      el.shareBtn.hidden = !('share' in navigator);
      updateSummaryText(data.total, data.pattern, lastQuery.mode, lastQuery.exclude);
      el.showMoreBtn.textContent = `Load all ${data.total.toLocaleString()} matches`;
      el.pagination.hidden = false;
    } else {
      renderMatches(ssrResults, lastQuery);
    }
    return true;
  }

  function updateOnlineBadge() {
    el.offlineBadge.hidden = navigator.onLine !== false;
  }

  function init() {
    buildExcludeGrid();

    if (!('share' in navigator)) {
      el.shareBtn.hidden = true;
    }

    el.form.addEventListener('submit', (event) => {
      event.preventDefault();
      performSearch(el.patternInput.value, getSelectedMode(), getNormalizedExclude(), {
        pushHistory: true
      });
    });

    el.patternInput.addEventListener('input', () => {
      renderPatternPreview();
      if (el.patternInput.hasAttribute('aria-invalid')) {
        const check = tokenizePattern(el.patternInput.value);
        if (!check.error) {
          clearPatternError();
        } else {
          showPatternError(check.error);
        }
      }
    });

    el.patternInput.addEventListener('blur', () => {
      const value = el.patternInput.value.trim();
      if (!value) return;
      const check = tokenizePattern(value);
      if (check.error) {
        showPatternError(check.error);
      }
    });

    el.insertBlankBtn.addEventListener('click', () => {
      const input = el.patternInput;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      input.value = `${input.value.slice(0, start)}_${input.value.slice(end)}`;
      input.focus();
      input.setSelectionRange(start + 1, start + 1);
      renderPatternPreview();
      if (el.patternInput.hasAttribute('aria-invalid')) {
        const check = tokenizePattern(input.value);
        if (!check.error) clearPatternError();
      }
    });

    el.clearPatternBtn.addEventListener('click', () => {
      el.patternInput.value = '';
      clearPatternError();
      renderPatternPreview();
      resetResultsView();
      history.pushState(null, 'C(ross|ode)word Helper', '/');
      el.patternInput.focus();
    });

    for (const radio of el.modeInputs) {
      radio.addEventListener('change', () => {
        const mode = getSelectedMode();
        setSelectedMode(mode);
        if (el.patternInput.value.trim() && !tokenizePattern(el.patternInput.value).error) {
          performSearch(el.patternInput.value, mode, getNormalizedExclude(), {
            pushHistory: true
          });
        }
      });
    }

    el.excludeAz.addEventListener('click', (event) => {
      const btn = event.target.closest('.az-btn');
      if (!btn) return;
      const letter = btn.dataset.letter;
      const current = new Set(getNormalizedExclude().split('').filter(Boolean));
      if (current.has(letter)) {
        current.delete(letter);
      } else {
        current.add(letter);
      }
      el.excludeInput.value = Array.from(current).sort().join('').toUpperCase();
      syncExcludeUi();
    });

    el.excludeInput.addEventListener('input', () => {
      syncExcludeUi();
    });

    el.clearExcludeBtn.addEventListener('click', () => {
      el.excludeInput.value = '';
      syncExcludeUi();
    });

    for (const exampleLink of document.querySelectorAll('a[data-example]')) {
      exampleLink.addEventListener('click', (event) => {
        event.preventDefault();
        const pattern = exampleLink.dataset.example || '';
        const mode = exampleLink.dataset.mode === 'codeword' ? 'codeword' : 'crossword';
        el.patternInput.value = pattern;
        setSelectedMode(mode);
        renderPatternPreview();
        performSearch(pattern, mode, getNormalizedExclude(), { pushHistory: true });
      });
    }

    el.list.addEventListener('click', async (event) => {
      const chip = event.target.closest('.word-chip');
      if (!chip) return;
      const word = chip.dataset.word || chip.textContent;
      const ok = await copyText(word, `Copied "${word}" to clipboard.`);
      if (ok) {
        chip.dataset.copied = 'true';
        setTimeout(() => {
          delete chip.dataset.copied;
        }, 1200);
      }
    });

    el.showMoreBtn.addEventListener('click', () => {
      if (renderedCount < allMatches.length) {
        renderNextBatch(false);
        return;
      }
      // Hydrated truncated SSR state: fetch complete match array
      if (lastQuery) {
        performSearch(lastQuery.pattern, lastQuery.mode, lastQuery.exclude, {
          pushHistory: false,
          initialCount: PAGE_SIZE * 2
        });
      }
    });

    el.copyWordsBtn.addEventListener('click', async () => {
      if (allMatches.length === 0) return;
      const original = el.copyWordsBtn.textContent;
      const ok = await copyText(
        allMatches.join('\n'),
        `Copied ${allMatches.length} words to clipboard.`
      );
      if (ok) {
        el.copyWordsBtn.textContent = 'Copied!';
        setTimeout(() => {
          el.copyWordsBtn.textContent = original;
        }, 1400);
      }
    });

    el.copyLinkBtn.addEventListener('click', async () => {
      const original = el.copyLinkBtn.textContent;
      const ok = await copyText(window.location.href, 'Copied link to clipboard.');
      if (ok) {
        el.copyLinkBtn.textContent = 'Link copied!';
        setTimeout(() => {
          el.copyLinkBtn.textContent = original;
        }, 1400);
      }
    });

    el.shareBtn.addEventListener('click', async () => {
      if (!('share' in navigator)) return;
      try {
        await navigator.share({
          title: `C(ross|ode)word Helper: ${el.patternInput.value}`,
          url: window.location.href
        });
      } catch (error) {
        if (error && error.name !== 'AbortError') {
          el.copyStatus.textContent = 'Unable to open share sheet.';
        }
      }
    });

    el.retryBtn.addEventListener('click', () => {
      if (lastQuery) {
        performSearch(lastQuery.pattern, lastQuery.mode, lastQuery.exclude, {
          pushHistory: false
        });
      }
    });

    window.addEventListener('popstate', (event) => {
      const state = event.state && event.state.pattern ? event.state : parseLocationState();
      if (!state || !state.pattern) {
        el.patternInput.value = '';
        setSelectedMode(state ? state.mode : 'crossword');
        el.excludeInput.value = state ? (state.exclude || '').toUpperCase() : '';
        syncExcludeUi();
        clearPatternError();
        renderPatternPreview();
        resetResultsView();
        return;
      }

      el.patternInput.value = state.pattern;
      setSelectedMode(state.mode || 'crossword');
      el.excludeInput.value = (state.exclude || '').toUpperCase();
      syncExcludeUi();
      renderPatternPreview();
      performSearch(state.pattern, state.mode || 'crossword', state.exclude || '', {
        pushHistory: false
      });
    });

    window.addEventListener('online', updateOnlineBadge);
    window.addEventListener('offline', updateOnlineBadge);
    updateOnlineBadge();

    const hydrated = hydrateFromSsr();
    if (!hydrated) {
      const locState = parseLocationState();
      setSelectedMode(locState.mode);
      el.excludeInput.value = locState.exclude.toUpperCase();
      syncExcludeUi();
      if (locState.pattern) {
        el.patternInput.value = locState.pattern;
        renderPatternPreview();
        performSearch(locState.pattern, locState.mode, locState.exclude, {
          pushHistory: false
        });
      } else {
        renderPatternPreview();
      }
    }

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch((err) => {
          console.error('Service Worker registration failed', err);
        });
      });
    }
  }

  init();
})();
