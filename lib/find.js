'use strict';

const MAX_PATTERN_LENGTH = 64;
const MAX_NUMBER_DIGITS = 4;
const VALID_MODES = new Set(['crossword', 'codeword']);
const WILDCARD_CHARS = new Set(['_', '.', '?']);
const CONSTRAINT_SYMBOL_RE = /^[0-9!@£$%^]$/;
const LITERAL_CHAR_RE = /^[a-zA-Z-]$/;
const UNESCAPED_STAR_RE = /(?<!\\)\*/;

const dictionaryBucketCache = new WeakMap();

/**
 * Error thrown when a search pattern, mode, or exclude filter is invalid.
 */
class PatternError extends Error {
  /**
   * @param {string} message
   * @param {string} code
   */
  constructor(message, code = 'INVALID_PATTERN') {
    super(message);
    this.name = 'PatternError';
    this.code = code;
  }
}

/**
 * Normalizes the search mode option.
 * @param {string} [mode='crossword']
 * @returns {'crossword' | 'codeword'}
 */
function normalizeMode(mode = 'crossword') {
  if (typeof mode !== 'string') {
    throw new PatternError('Mode must be a string ("crossword" or "codeword")', 'INVALID_MODE');
  }
  const normalized = mode.trim().toLowerCase() || 'crossword';
  if (!VALID_MODES.has(normalized)) {
    throw new PatternError('Mode must be "crossword" or "codeword"', 'INVALID_MODE');
  }
  return normalized;
}

/**
 * Normalizes excluded letters into a lowercase Set.
 * @param {string | Iterable<string>} [exclude='']
 * @returns {Set<string>}
 */
function normalizeExclude(exclude = '') {
  const excluded = new Set();
  if (exclude === undefined || exclude === null || exclude === '') {
    return excluded;
  }

  if (typeof exclude === 'string') {
    const cleaned = exclude.replace(/[\s,]+/g, '');
    for (const ch of cleaned) {
      if (!/^[a-zA-Z]$/.test(ch)) {
        throw new PatternError(
          `Unsupported character "${ch}" in excluded letters. Only letters A-Z are allowed.`,
          'INVALID_EXCLUDE'
        );
      }
      excluded.add(ch.toLowerCase());
    }
    return excluded;
  }

  if (typeof exclude[Symbol.iterator] === 'function') {
    for (const item of exclude) {
      if (typeof item !== 'string' || !/^[a-zA-Z]$/.test(item.trim())) {
        throw new PatternError('Excluded letters must only contain single letters A-Z.', 'INVALID_EXCLUDE');
      }
      excluded.add(item.trim().toLowerCase());
    }
    return excluded;
  }

  throw new PatternError('Exclude option must be a string or iterable of letters.', 'INVALID_EXCLUDE');
}

/**
 * Appends single-character tokens from a compact segment.
 * @param {string} segment
 * @param {Array<object>} tokens
 */
function pushCompactSegment(segment, tokens) {
  for (const ch of segment) {
    if (WILDCARD_CHARS.has(ch)) {
      tokens.push({ kind: 'wildcard', display: '_' });
    } else if (LITERAL_CHAR_RE.test(ch)) {
      tokens.push({ kind: 'literal', char: ch.toLowerCase(), display: ch.toUpperCase() });
    } else if (CONSTRAINT_SYMBOL_RE.test(ch)) {
      tokens.push({ kind: 'constraint', key: ch, display: ch });
    } else if (ch === '*') {
      throw new PatternError(
        'Multi-character "*" wildcards are not supported; use "_" or "." for each blank letter.',
        'WILDCARDS_NOT_SUPPORTED'
      );
    } else {
      throw new PatternError(
        `Unsupported character "${ch}" in pattern. Use letters A-Z, "_" or "." for blanks, and numbers for repeated letters.`,
        'UNSUPPORTED_CHAR'
      );
    }
  }
}

/**
 * Parses and validates a string or RegExp word pattern.
 * @param {string | RegExp} pattern
 * @param {{ mode?: 'crossword' | 'codeword', exclude?: string | Iterable<string> }} [options]
 */
function parsePattern(pattern, options = {}) {
  if (options === null || typeof options !== 'object') {
    throw new PatternError('Options must be an object.', 'INVALID_OPTIONS');
  }

  const mode = normalizeMode(options.mode);
  const excludeSet = normalizeExclude(options.exclude);

  if (pattern instanceof RegExp) {
    if (UNESCAPED_STAR_RE.test(pattern.source)) {
      throw new PatternError('Wildcards not supported', 'WILDCARDS_NOT_SUPPORTED');
    }
    const flags = pattern.flags.replace(/[gy]/g, '');
    const regex = flags === pattern.flags ? pattern : new RegExp(pattern.source, flags);
    return {
      isRegex: true,
      regex,
      mode,
      excludeSet,
      tokens: [],
      literals: [],
      wildcards: [],
      constraintGroups: new Map()
    };
  }

  if (typeof pattern !== 'string') {
    throw new PatternError('Pattern must be a string or RegExp.', 'INVALID_TYPE');
  }

  const trimmed = pattern.trim();
  if (trimmed.length === 0) {
    throw new PatternError('Pattern cannot be empty.', 'EMPTY_PATTERN');
  }

  const tokens = [];
  if (/[\s,]/.test(trimmed)) {
    const parts = trimmed.split(/[\s,]+/).filter(Boolean);
    for (const part of parts) {
      if (/^\d+$/.test(part)) {
        if (part.length > MAX_NUMBER_DIGITS) {
          throw new PatternError(
            `Constraint number "${part}" is too large (max ${MAX_NUMBER_DIGITS} digits).`,
            'INVALID_TOKEN'
          );
        }
        const key = String(Number(part));
        tokens.push({ kind: 'constraint', key, display: key });
      } else {
        pushCompactSegment(part, tokens);
      }
    }
  } else {
    pushCompactSegment(trimmed, tokens);
  }

  if (tokens.length === 0) {
    throw new PatternError('Pattern cannot be empty.', 'EMPTY_PATTERN');
  }

  if (tokens.length > MAX_PATTERN_LENGTH) {
    throw new PatternError(
      `Pattern length (${tokens.length}) exceeds maximum of ${MAX_PATTERN_LENGTH} letters.`,
      'PATTERN_TOO_LONG'
    );
  }

  const literals = [];
  const wildcards = [];
  const constraintGroups = new Map();

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.kind === 'literal') {
      literals.push({ pos: i, char: token.char });
    } else if (token.kind === 'wildcard') {
      wildcards.push(i);
    } else {
      let positions = constraintGroups.get(token.key);
      if (!positions) {
        positions = [];
        constraintGroups.set(token.key, positions);
      }
      positions.push(i);
    }
  }

  return {
    isRegex: false,
    regex: null,
    mode,
    excludeSet,
    tokens,
    literals,
    wildcards,
    constraintGroups
  };
}

/**
 * Builds a length-indexed bucket map for large Array dictionaries so searches
 * only evaluate words matching the target pattern length.
 * @param {Array<string>} dictionary
 * @returns {Map<number, Array<string>>}
 */
function getLengthBuckets(dictionary) {
  const cached = dictionaryBucketCache.get(dictionary);
  if (cached && cached.sourceLength === dictionary.length) {
    return cached.buckets;
  }

  const buckets = new Map();
  for (let i = 0; i < dictionary.length; i += 1) {
    const word = dictionary[i];
    if (typeof word !== 'string') continue;
    let list = buckets.get(word.length);
    if (!list) {
      list = [];
      buckets.set(word.length, list);
    }
    list.push(word);
  }

  dictionaryBucketCache.set(dictionary, {
    sourceLength: dictionary.length,
    buckets
  });
  return buckets;
}

/**
 * Compiles a parsed pattern object into a word predicate.
 * @param {ReturnType<typeof parsePattern>} parsed
 * @returns {(word: string) => boolean}
 */
function compileMatcherFromParsed(parsed) {
  if (parsed.isRegex) {
    const { regex, excludeSet } = parsed;
    if (excludeSet.size === 0) {
      return (word) => typeof word === 'string' && regex.test(word);
    }
    return (word) => {
      if (typeof word !== 'string' || !regex.test(word)) return false;
      const lower = word.toLowerCase();
      for (const ch of lower) {
        if (excludeSet.has(ch)) return false;
      }
      return true;
    };
  }

  const targetLength = parsed.tokens.length;
  const { literals, wildcards, constraintGroups, mode, excludeSet } = parsed;

  const equalityGroups = [];
  const representatives = [];
  for (const positions of constraintGroups.values()) {
    representatives.push(positions[0]);
    if (positions.length > 1) {
      equalityGroups.push(positions);
    }
  }

  const bannedForUnknowns = new Set(excludeSet);
  if (mode === 'codeword') {
    for (const lit of literals) {
      bannedForUnknowns.add(lit.char);
    }
  }

  const unknownCheckPositions = [];
  if (bannedForUnknowns.size > 0) {
    for (const rep of representatives) {
      unknownCheckPositions.push(rep);
    }
    for (const pos of wildcards) {
      unknownCheckPositions.push(pos);
    }
  }

  return (word) => {
    if (typeof word !== 'string' || word.length !== targetLength) {
      return false;
    }

    const candidate = word.toLowerCase();

    for (let i = 0; i < literals.length; i += 1) {
      const lit = literals[i];
      if (candidate[lit.pos] !== lit.char) {
        return false;
      }
    }

    for (let g = 0; g < equalityGroups.length; g += 1) {
      const group = equalityGroups[g];
      const expected = candidate[group[0]];
      for (let j = 1; j < group.length; j += 1) {
        if (candidate[group[j]] !== expected) {
          return false;
        }
      }
    }

    for (let a = 0; a < representatives.length; a += 1) {
      const chA = candidate[representatives[a]];
      for (let b = a + 1; b < representatives.length; b += 1) {
        if (chA === candidate[representatives[b]]) {
          return false;
        }
      }
    }

    if (unknownCheckPositions.length > 0) {
      for (let i = 0; i < unknownCheckPositions.length; i += 1) {
        if (bannedForUnknowns.has(candidate[unknownCheckPositions[i]])) {
          return false;
        }
      }
    }

    return true;
  };
}

/**
 * Compiles a pattern (and optional crossword/codeword options) into a word predicate.
 * @param {string | RegExp} pattern
 * @param {{ mode?: 'crossword' | 'codeword', exclude?: string | Iterable<string> }} [options]
 * @returns {(word: string) => boolean}
 */
function matcher(pattern, options = {}) {
  return compileMatcherFromParsed(parsePattern(pattern, options));
}

/**
 * Finds all dictionary words matching the supplied pattern and constraints.
 * Validates eagerly and returns a lazy generator over matching words.
 * @param {string | RegExp} pattern
 * @param {Iterable<string>} dictionary
 * @param {{ mode?: 'crossword' | 'codeword', exclude?: string | Iterable<string> }} [options]
 * @returns {Generator<string, void, unknown>}
 */
function find(pattern, dictionary, options = {}) {
  if (!dictionary || typeof dictionary[Symbol.iterator] !== 'function') {
    throw new TypeError('Dictionary must be an iterable of strings.');
  }

  const parsed = parsePattern(pattern, options);
  const test = compileMatcherFromParsed(parsed);

  const source =
    !parsed.isRegex && Array.isArray(dictionary) && dictionary.length >= 1000
      ? (getLengthBuckets(dictionary).get(parsed.tokens.length) || [])
      : dictionary;

  return (function* matchGenerator() {
    for (const word of source) {
      if (test(word)) {
        yield word;
      }
    }
  })();
}

module.exports = find;
module.exports.find = find;
module.exports.matcher = matcher;
module.exports.parsePattern = parsePattern;
module.exports.PatternError = PatternError;
