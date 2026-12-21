/**
 * @file fuzzy.js: the search behind the Files tab. It finds names even if you skip letters or make a small typo.
 *
 * Electron type: RENDERER PROCESS (app screen script, loaded by a <script> tag in index.html).
 *   Why: It scores file names for the Files tab search, which is pure screen logic. It also exports itself for Node,
 *   so it can be tested outside Electron.
 *
 * Every word you type has to match, in any order. No page or Electron code here, so it can be tested on its own.
 * Loaded both as a browser script (defines the global `Fuzzy`) and as a Node module (for tests).
 */

/**
 * Fuzzy name matcher.
 * @namespace Fuzzy
 */
const Fuzzy = (() => {
  // ===============================================================================================
  // COMPARING LETTERS: WORD STARTS, TYPOS, SKIPPED LETTERS
  // ===============================================================================================
  /**
   * Whether position i starts a word inside name (start of name, or after a space, dot, dash, etc.).
   * @param {string} name
   * @param {number} i
   * @returns {boolean}
   */
  const isWordStart = (name, i) => i === 0 || /[\s._\-()[\]]/.test(name[i - 1]);

  /**
   * Typing mistakes between two words: a wrong, missing, extra or swapped letter each count as 1.
   * This is the Damerau-Levenshtein (optimal string alignment) distance, computed one row at a time.
   * @param {string} a
   * @param {string} b
   * @returns {number} number of edits needed to turn a into b
   */
  function typos(a, b) {
    let before = []; // row i-2 (needed for swapped letters)
    let last = Array.from({ length: b.length + 1 }, (_, i) => i); // row i-1; row 0 is 0..b.length
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) {
        // Cheapest of: delete a letter, insert a letter, or replace (free if the letters match).
        row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        // Two neighbouring letters swapped ("teh" vs "the") also counts as one mistake.
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
      }
      before = last;
      last = row;
    }
    return last[b.length];
  }

  /**
   * Shortest stretch of name holding all the letters of word in order, or 0 if there is none.
   * @param {string} word - what was typed (lower case)
   * @param {string} name - the name being searched (lower case)
   * @returns {number} length of the shortest window, or 0
   */
  function spread(word, name) {
    let best = 0;
    // Try every place the first letter appears as a starting point.
    for (let start = name.indexOf(word[0]); start >= 0; start = name.indexOf(word[0], start + 1)) {
      let at = start;
      // Greedily find each following letter after the previous one.
      for (let i = 1; i < word.length && at >= 0; i++) at = name.indexOf(word[i], at + 1);
      if (at < 0) break; // a later start can't work either
      const length = at - start + 1;
      if (!best || length < best) best = length;
    }
    return best;
  }

  // ===============================================================================================
  // SCORING A NAME
  // ===============================================================================================
  /**
   * Score one typed word against a name. Better kinds of match get higher scores:
   * 100 exact, 90 prefix, 80 starts a word, 70 anywhere, up to 60 skipped letters, up to 30 typos.
   * @param {string} word - one typed word (lower case)
   * @param {string} name - the name being searched (lower case)
   * @returns {number} 0 for no match, higher is better
   */
  function scoreWord(word, name) {
    if (name === word) return 100;
    if (name.startsWith(word)) return 90;
    let at = name.indexOf(word);
    if (at >= 0) {
      // Found as a substring: better if any occurrence starts a word ("cfg" in "my-cfg").
      for (; at >= 0; at = name.indexOf(word, at + 1)) if (isWordStart(name, at)) return 80;
      return 70;
    }
    // letters skipped: "cfgyml" finds "config.yaml" (but not letters scattered across a long name)
    const length = word.length > 1 ? spread(word, name) : 0;
    if (length && length <= word.length * 2 + 2) return 60 - Math.min(length - word.length, 20);
    // typos: one mistake from 4 letters, two from 8
    const allowed = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
    if (allowed) {
      let fewest = Infinity;
      // Compare against each separate word inside the name.
      for (const part of name.split(/[\s._\-()[\]]+/)) {
        // Skip parts whose length is too different to be within the allowed typos.
        if (Math.abs(part.length - word.length) <= allowed) fewest = Math.min(fewest, typos(word, part));
        // also compare with the start of a longer word, for a name you haven't finished typing
        if (part.length > word.length) fewest = Math.min(fewest, typos(word, part.slice(0, word.length)));
      }
      if (fewest <= allowed) return 30 - fewest * 10;
    }
    return 0;
  }

  /**
   * How well name matches what was typed: 0 is no match, higher is better.
   * @memberof Fuzzy
   * @param {string} query - the search text, may contain several words
   * @param {string} name - a file or folder name
   * @returns {number} 0 for no match, otherwise the average score of the words (or 85 for an exact phrase)
   */
  function score(query, name) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const lower = name.toLowerCase();
    // The whole multi-word phrase appearing as typed is a strong match.
    if (words.length > 1 && lower.includes(words.join(' '))) return 85;
    let total = 0;
    for (const word of words) {
      const s = scoreWord(word, lower);
      if (!s) return 0; // every word must match
      total += s;
    }
    return words.length ? total / words.length : 0;
  }

  return { score };
})();

// Export for Node (tests); in the browser this file just defines the global `Fuzzy`.
if (typeof module !== 'undefined') module.exports = Fuzzy;
