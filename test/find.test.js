'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const findDefault = require('../lib/find.js');
const { find, matcher, parsePattern, PatternError } = findDefault;

const dictionary = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../api/words_dictionary.json'), 'utf8')
);

describe('lib/find solver', () => {
  it('exports find both as default and named export', () => {
    assert.equal(findDefault, find);
    assert.equal(typeof matcher, 'function');
    assert.equal(typeof parsePattern, 'function');
  });

  it('matches basic crossword patterns case-insensitively with _, ., and ?', () => {
    const sample = ['Lack', 'leek', 'LOOK', 'luck', 'lull', 'lacks'];
    assert.deepEqual([...find('L__K', sample)], ['Lack', 'leek', 'LOOK', 'luck']);
    assert.deepEqual([...find('l..k', sample)], ['Lack', 'leek', 'LOOK', 'luck']);
    assert.deepEqual([...find('l??k', sample)], ['Lack', 'leek', 'LOOK', 'luck']);
  });

  it('supports all-blank patterns without syntax errors', () => {
    const sample = ['a', 'at', 'cat', 'dog', 'bird'];
    assert.deepEqual([...find('___', sample)], ['cat', 'dog']);
    assert.deepEqual([...find('_', sample)], ['a']);
    const threeLetter = [...find('___', dictionary)];
    assert.ok(threeLetter.includes('cat'));
    assert.ok(threeLetter.includes('dog'));
    assert.ok(threeLetter.every((w) => w.length === 3));
  });

  it('enforces repeated-letter constraints across 1, 2, and 3+ positions', () => {
    const sample = ['remember', 'rimambor', 'rimambir', 'loll', 'leek', 'look', 'lack', 'ooo'];
    assert.deepEqual([...find('r1m1mb1r', sample)], ['remember']);
    assert.deepEqual([...find('L11K', sample)], ['leek', 'look']);
    assert.deepEqual([...find('111', sample)], ['ooo']);
    // Single constraint occurrence should not fail
    assert.deepEqual([...find('l1_k', sample)], ['leek', 'look', 'lack']);
    // Symbol constraints
    assert.deepEqual([...find('L@@K', sample)], ['leek', 'look']);
    assert.deepEqual([...find('L$$K', sample)], ['leek', 'look']);
  });

  it('enforces distinct letters for different constraint numbers', () => {
    const sample = ['noon', 'deed', 'peep', 'oooo', 'mmmm', 'abbc'];
    assert.deepEqual([...find('1221', sample)], ['noon', 'deed', 'peep']);
    assert.deepEqual([...find('1221', sample, { mode: 'codeword' })], ['noon', 'deed', 'peep']);
  });

  it('supports space- and comma-separated multi-digit codeword patterns', () => {
    const sample = ['symbols', 'sensors', 'systems', 'unjustly', 'effigy', 'aboulia'];
    assert.deepEqual(
      [...find('15 19 8 3 6 26 15', sample, { mode: 'codeword' })],
      ['symbols', 'aboulia']
    );
    assert.deepEqual(
      [...find('12, 2, 10, 12, 15, 9, 26, 19', sample, { mode: 'codeword' })],
      ['unjustly']
    );
    assert.deepEqual(
      [...find('24 16 16 23 4 19', sample, { mode: 'codeword' })],
      ['effigy']
    );
    // Leading zeros normalize to the same constraint id
    assert.deepEqual([...find('01 2 2 1', ['noon', 'oooo'])], ['noon']);
    // Spaces around blanks/letters expand naturally
    assert.deepEqual([...find('L _ _ K', ['look', 'lack', 'looks'])], ['look', 'lack']);
    assert.deepEqual([...find('L __ K', ['look', 'lack', 'looks'])], ['look', 'lack']);
  });

  it('distinguishes crossword mode vs codeword mode for known letters', () => {
    const sample = ['abba', 'aaaa', 'sees', 'sass', 'suns'];
    assert.deepEqual([...find('a11a', sample, { mode: 'crossword' })], ['abba', 'aaaa']);
    assert.deepEqual([...find('a11a', sample, { mode: 'codeword' })], ['abba']);

    assert.deepEqual([...find('s__s', sample, { mode: 'crossword' })], ['sees', 'sass', 'suns']);
    assert.deepEqual([...find('s__s', sample, { mode: 'codeword' })], ['sees', 'suns']);
  });

  it('filters unknown slots with exclude letters while preserving known literals', () => {
    const sample = ['flail', 'frail', 'trail', 'small', 'shall'];
    assert.deepEqual(
      [...find('_L__L', sample, { mode: 'codeword', exclude: 's, t, r' })],
      ['flail']
    );
    // Excluding 'l' should not prevent literal 'L' positions from matching
    assert.deepEqual(
      [...find('L__K', ['look', 'lack', 'lull'], { exclude: new Set(['o']) })],
      ['lack']
    );
  });

  it('supports RegExp patterns including global flags without crashing or skipping matches', () => {
    const sample = ['babbling', 'baffling', 'dazzling', 'rattling', 'sing'];
    assert.deepEqual(
      [...find(/^.a...ing$/, sample)],
      ['babbling', 'baffling', 'dazzling', 'rattling']
    );
    assert.deepEqual(
      [...find(/^.a...ing$/g, sample)],
      ['babbling', 'baffling', 'dazzling', 'rattling']
    );
    assert.throws(() => find(/a*b/, sample), (err) => err instanceof PatternError);
  });

  it('works against the full 370k words_dictionary.json', () => {
    assert.deepEqual([...find('r1m1mb1r', dictionary)], ['remember']);
    assert.ok([...find('_sers', dictionary)].includes('users'));
    const codeword7 = [...find('15 19 8 3 6 26 15', dictionary, { mode: 'codeword' })];
    assert.ok(codeword7.includes('symbols'));
    assert.ok(!codeword7.includes('sensors'));
    assert.ok(!codeword7.includes('systems'));
  });

  it('validates invalid, empty, oversized, and injection-like patterns safely', () => {
    assert.throws(() => find('', ['cat']), { code: 'EMPTY_PATTERN' });
    assert.throws(() => find('   ', ['cat']), { code: 'EMPTY_PATTERN' });
    assert.throws(() => find(null, ['cat']), { code: 'INVALID_TYPE' });
    assert.throws(() => find('a*b', ['cat']), { code: 'WILDCARDS_NOT_SUPPORTED' });
    assert.throws(() => find("');process.exit(1);//", ['cat']), { code: 'UNSUPPORTED_CHAR' });
    assert.throws(() => find('"><script>', ['cat']), { code: 'UNSUPPORTED_CHAR' });
    assert.throws(() => find('a'.repeat(65), ['cat']), { code: 'PATTERN_TOO_LONG' });
    assert.throws(() => find('12345 1', ['cat']), { code: 'INVALID_TOKEN' });
    assert.throws(() => find('cat', ['cat'], { mode: 'anagram' }), { code: 'INVALID_MODE' });
    assert.throws(() => find('cat', ['cat'], { exclude: '123' }), { code: 'INVALID_EXCLUDE' });
    assert.throws(() => find('cat', null), TypeError);
  });

  it('matches small mutated arrays accurately without stale bucket cache', () => {
    const dynamicDict = ['cat', 'cot'];
    assert.deepEqual([...find('c_t', dynamicDict)], ['cat', 'cot']);
    dynamicDict.push('cut');
    assert.deepEqual([...find('c_t', dynamicDict)], ['cat', 'cot', 'cut']);
  });

  it('matches ESM export parity via lib/find.mjs', async () => {
    const esm = await import(pathToFileURL(path.join(__dirname, '../lib/find.mjs')).href);
    assert.deepEqual(
      [...esm.find('1221', ['noon', 'oooo'], { mode: 'codeword' })],
      ['noon']
    );
  });
});
