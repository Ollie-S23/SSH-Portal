// fuzzy.js: the search behind the Files tab. It finds names even if you skip letters or make a small typo.
// Every word you type has to match, in any order. No page or Electron code here, so it can be tested on its own.

const Fuzzy = (() => {
  const isWordStart = (name, i) => i === 0 || /[\s._\-()[\]]/.test(name[i - 1]);

  /** Typing mistakes between two words: a wrong, missing, extra or swapped letter each count as 1. */
  function typos(a, b) {
    let before = [];
    let last = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) {
        row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
      }
      before = last;
      last = row;
    }
    return last[b.length];
  }

  /** Shortest stretch of name holding all the letters of word in order, or 0 if there is none. */
  function spread(word, name) {
    let best = 0;
    for (let start = name.indexOf(word[0]); start >= 0; start = name.indexOf(word[0], start + 1)) {
      let at = start;
      for (let i = 1; i < word.length && at >= 0; i++) at = name.indexOf(word[i], at + 1);
      if (at < 0) break; // a later start can't work either
      const length = at - start + 1;
      if (!best || length < best) best = length;
    }
    return best;
  }

  function scoreWord(word, name) {
    if (name === word) return 100;
    if (name.startsWith(word)) return 90;
    let at = name.indexOf(word);
    if (at >= 0) {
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
      for (const part of name.split(/[\s._\-()[\]]+/)) {
        if (Math.abs(part.length - word.length) <= allowed) fewest = Math.min(fewest, typos(word, part));
        // also compare with the start of a longer word, for a name you haven't finished typing
        if (part.length > word.length) fewest = Math.min(fewest, typos(word, part.slice(0, word.length)));
      }
      if (fewest <= allowed) return 30 - fewest * 10;
    }
    return 0;
  }

  /** How well name matches what was typed: 0 is no match, higher is better. */
  function score(query, name) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const lower = name.toLowerCase();
    if (words.length > 1 && lower.includes(words.join(' '))) return 85;
    let total = 0;
    for (const word of words) {
      const s = scoreWord(word, lower);
      if (!s) return 0;
      total += s;
    }
    return words.length ? total / words.length : 0;
  }

  return { score };
})();

if (typeof module !== 'undefined') module.exports = Fuzzy;
