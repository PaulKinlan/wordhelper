import { find } from './lib/find.mjs';
import { readFileSync } from 'fs';

const jsonString = readFileSync('./api/words_dictionary.json', 'utf8');
const words = JSON.parse(jsonString);

console.time('Custom .');
console.log([...find('l..k', words)]);
console.timeEnd('Custom .');

console.time('Custom');
console.log([...find('_a___ing', words)].length, 'matches for _a___ing');
console.timeEnd('Custom');

console.time('Custom with constraints');
const results = [...find('r1m1mb1r', words)];
console.log(results);
console.timeEnd('Custom with constraints');

console.time('Codeword spaced');
console.log([...find('15 19 8 3 6 26 15', words, { mode: 'codeword' })]);
console.timeEnd('Codeword spaced');

console.time('Regex');
console.log([...find(/^.a...ing$/, words)].length, 'regex matches');
console.timeEnd('Regex');
