/**
 * @file themes.js: everything to do with theme files, with no Electron code so it can be tested alone.
 *
 * Electron type: MAIN PROCESS (helper module, loaded by main-themes.js with require; uses no Electron APIs).
 *   Why: It checks, copies and deletes theme files with fs, which the sandboxed screen can't do. main-themes.js adds the
 *   file pickers (Electron dialogs) around it.
 *
 * Checks that a theme .css file is correctly formatted and uniquely named, adds it to the app's
 * own themes folder, lists the built-in and imported themes, and removes imported ones.
 */

const fs = require('fs');
const path = require('path');

// =================================================================================================
// RULES: FILE NAMES, LIMITS AND THE REQUIRED SETTINGS
// =================================================================================================
// File name format: Theme_<Name>.css, Theme_<Name>_futuristic.css or Theme_<Name>_basic.css, where <Name> is
// letters, numbers and hyphens (1-24 characters). The id in the rule (data-theme="...") is the name in lowercase.
// A file ending in _futuristic or _basic may also use "<name>-futuristic" or "<name>-basic" as its id, so a
// futuristic and a basic theme in the same colour (Theme_Orange_futuristic.css and Theme_Orange_basic.css)
// can both be imported. The built-in files use the short id (blue, red, green, white, black).
const FILE_RE = /^Theme_([A-Za-z0-9-]{1,24})(?:_(futuristic|basic))?\.css$/;
const ID_PATTERN = '[a-z0-9-]{1,35}'; // a 24 character name plus "-futuristic"
/** Matches the normal selector, :root[data-theme="id"], capturing the id. */
const SELECTOR_RE = new RegExp(`^:root\\[data-theme="(${ID_PATTERN})"\\]$`);
// Built-in theme files may also start with ":root," so that one of them is the fallback default.
const DEFAULT_SELECTOR_RE = new RegExp(`^:root\\s*,\\s*:root\\[data-theme="(${ID_PATTERN})"\\]$`);
/** Largest theme file accepted (20 KB). */
const MAX_BYTES = 20 * 1024;
/** Longest value one setting may have. */
const MAX_VALUE_LENGTH = 200;
/** Ids an imported theme may not use. */
const RESERVED_IDS = new Set(['template']);
/** Allowed characters for --theme-name: letters and numbers in any language, plus a few symbols. */
const NAME_RE = /^[\p{L}\p{N} ()_.,&'-]{1,40}$/u;
/** Order of the built-in themes in the dropdown. */
const BUILTIN_ORDER = ['blue', 'red', 'green', 'white', 'black'];

// Every setting a theme must define (and the only ones it may define).
const REQUIRED = [
  '--theme-name', 'color-scheme', '--acc-rgb', '--accent', '--bg', '--grid', '--grid-size',
  '--text', '--muted', '--font', '--radius', '--radius-lg',
  '--panel', '--panel-border', '--panel-shadow', '--sidebar-bg', '--sidebar-border',
  '--bar-bg', '--bar-border', '--bar-shadow', '--fieldset-border', '--list-bg', '--list-border',
  '--input-bg', '--input-border', '--focus-border', '--focus-shadow', '--option-bg',
  '--btn-bg', '--btn-hover', '--btn-text', '--btn-border', '--btn-hover-border',
  '--tab-text', '--tab-active-bg', '--tab-active-text', '--tab-active-border', '--tab-glow',
  '--h1-color', '--h1-size', '--h1-spacing', '--h1-case', '--h1-glow',
  '--label-case', '--label-spacing', '--label-size', '--danger', '--del',
];
/** Fast lookup of the allowed settings. */
const KNOWN = new Set(REQUIRED);

// Values may not load anything, nest rules or contain markup.
const FORBIDDEN_VALUE = /url\s*\(|image-set\s*\(|expression\s*\(|javascript:|[<>\\{}@]|!important/i;

// =================================================================================================
// READING A THEME FILE
// =================================================================================================
/**
 * Remove /* comments *\/ from CSS text.
 * @param {string} text - the CSS text
 * @param {string[]} errors - problems are added here
 * @returns {string} the text without comments
 */
function stripComments(text, errors) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) {
        errors.push('A comment is never closed (missing "*/").');
        return out;
      }
      out += ' '; // replace the comment with a space so neighbouring words don't join up
      i = end + 2;
    } else {
      out += text[i++];
    }
  }
  return out;
}

/**
 * The ids a theme file may use in its rule, from the parts of its file name.
 * @param {string} name - the <Name> part of the file name
 * @param {string|undefined} ending - "futuristic" or "basic" if the file name has that ending
 * @returns {string[]}
 * @example allowedIds('Ocean', 'basic') // ['ocean', 'ocean-basic']
 */
function allowedIds(name, ending) {
  const id = name.toLowerCase();
  return ending ? [id, `${id}-${ending}`] : [id];
}

/**
 * True if every "(" has a matching ")" in order.
 * @param {string} value - a CSS value
 * @returns {boolean}
 */
function parenthesesBalanced(value) {
  let depth = 0;
  for (const ch of value) {
    if (ch === '(') depth++;
    else if (ch === ')' && --depth < 0) return false; // a ")" with no "(" before it
  }
  return depth === 0;
}

/**
 * Read a theme file's single rule into an id and a map of settings.
 * @param {string} text - the file contents
 * @param {boolean} allowDefaultSelector - accept the built-in ":root, :root[...]" form
 * @returns {{id: string|null, props: Object<string, string>, errors: string[], fatal: boolean}}
 *   fatal is true when the file's overall shape is wrong (so later checks would only add noise)
 */
function parseTheme(text, allowDefaultSelector) {
  const errors = [];
  const props = {};
  const body = stripComments(text, errors).trim();
  let id = null;

  if (body.includes('@')) errors.push('At-rules such as @import are not allowed.');

  // The file must be exactly one "selector { declarations }" block.
  const open = body.indexOf('{');
  const close = body.lastIndexOf('}');
  if (open === -1 || close === -1 || close < open) {
    errors.push('Expected one rule shaped like :root[data-theme="name"] { ... }');
    return { id, props, errors, fatal: true };
  }
  const trailing = body.slice(close + 1).trim() !== '';
  // Any other brace means a second rule or a nested block.
  const extraBraces = body.indexOf('{', open + 1) !== -1 || body.indexOf('}') !== close;
  if (trailing || extraBraces) {
    errors.push('Only one rule is allowed. Remove any extra rules or stray { } so the file is just the one theme rule.');
    return { id, props, errors, fatal: true };
  }

  // Check the selector and pull out the theme id.
  const selector = body.slice(0, open).trim();
  const match = SELECTOR_RE.exec(selector) || (allowDefaultSelector && DEFAULT_SELECTOR_RE.exec(selector));
  if (match) {
    id = match[1];
  } else {
    errors.push(
      `The rule must start with :root[data-theme="name"] where name is 1-35 lowercase letters, numbers or hyphens. Found: ${selector.slice(0, 60) || '(nothing)'}`,
    );
  }

  // Check each "property: value" declaration between the braces.
  for (const raw of body.slice(open + 1, close).split(';')) {
    const decl = raw.trim();
    if (!decl) continue;
    const colon = decl.indexOf(':');
    if (colon < 1) {
      errors.push(`Can't read this line: "${decl.slice(0, 60)}"`);
      continue;
    }
    const prop = decl.slice(0, colon).trim();
    const value = decl.slice(colon + 1).trim();
    if (!KNOWN.has(prop)) {
      errors.push(`Unknown setting "${prop.slice(0, 40)}". Check the spelling against the template.`);
      continue;
    }
    if (prop in props) {
      errors.push(`"${prop}" is set more than once.`);
      continue;
    }
    // Value checks: present, not too long, nothing dangerous, brackets and quotes balanced.
    if (!value) errors.push(`"${prop}" has no value.`);
    else if (value.length > MAX_VALUE_LENGTH) errors.push(`"${prop}" is too long (over ${MAX_VALUE_LENGTH} characters).`);
    else if (FORBIDDEN_VALUE.test(value)) errors.push(`"${prop}" uses something that isn't allowed (url(), markup, braces, @ or !important).`);
    else if (!parenthesesBalanced(value) || (value.match(/"/g) || []).length % 2) errors.push(`"${prop}" has unbalanced brackets or quotes.`);
    // Recorded even when invalid, so it isn't also reported as "missing".
    props[prop] = value;
  }
  return { id, props, errors, fatal: false };
}

// =================================================================================================
// CHECKING A THEME FILE
// =================================================================================================
/**
 * Check a theme file: correct format, correct file name, and a unique name.
 * @param {string} fileName - the file's name, e.g. "Theme_Ocean.css"
 * @param {string} text - the file contents
 * @param {{existingIds?: Iterable<string>, existingNames?: Iterable<string>, builtin?: boolean, replace?: {id: string, name: string, fileName: string}[]}} [options]
 *   existingIds / existingNames: ids and display names already taken (compared without case).
 *   replace: imported themes this file is allowed to replace. A file with the same id as one of them is not
 *   counted as a duplicate (built-in themes are never in this list, so they can't be replaced).
 *   builtin: accept the built-in ":root," default selector and allow the reserved names to be skipped.
 * @returns {{ok: true, theme: {id: string, name: string, fileName: string, css: string}, replaces: object|null} |
 *   {ok: false, errors: string[]}}
 */
function validateThemeCss(fileName, text, { existingIds = [], existingNames = [], builtin = false, replace = [] } = {}) {
  const errors = [];
  // 1. The file name.
  const nameMatch = FILE_RE.exec(fileName);
  if (!nameMatch) {
    errors.push(
      `The file name must look like Theme_<Name>.css, Theme_<Name>_futuristic.css or Theme_<Name>_basic.css (letters, numbers and hyphens in <Name>, up to 24 characters). Got: ${fileName}`,
    );
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) errors.push(`The file is too big (over ${MAX_BYTES / 1024} KB).`);

  // 2. The rule and its settings.
  const parsed = parseTheme(text, builtin);
  errors.push(...parsed.errors);

  const missing = REQUIRED.filter((key) => !(key in parsed.props));
  if (missing.length && !parsed.fatal) {
    errors.push(`Missing settings: ${missing.join(', ')}`);
  }

  // 3. The display name (--theme-name) must be quoted text with safe characters.
  let name = null;
  const rawName = parsed.props['--theme-name'];
  if (rawName !== undefined) {
    const quoted = /^"([^"]*)"$/.exec(rawName);
    if (!quoted) errors.push('--theme-name must be text in double quotes, e.g. --theme-name: "Ocean";');
    else if (!NAME_RE.test(quoted[1])) errors.push('--theme-name may only use letters, numbers, spaces and ( ) _ . , & \' - (1-40 characters).');
    else name = quoted[1].trim();
  }
  const scheme = parsed.props['color-scheme'];
  if (scheme !== undefined && scheme !== 'light' && scheme !== 'dark') {
    errors.push('color-scheme must be either light or dark.');
  }

  // 4. The file name and the id in the rule must agree.
  if (nameMatch && parsed.id) {
    const allowed = allowedIds(nameMatch[1], nameMatch[2]);
    if (!allowed.includes(parsed.id)) {
      errors.push(
        `The file name says "${nameMatch[1]}" but the rule says data-theme="${parsed.id}". They must match (the rule in lowercase): use ${allowed.map((a) => `data-theme="${a}"`).join(' or ')}.`,
      );
    }
  }

  // 5. The id and display name must not clash with another theme (unless this file replaces it).
  const id = parsed.id;
  const same = id && !builtin ? replace.find((r) => r.id === id) || null : null; // the imported theme this file replaces
  if (id && !builtin) {
    if (RESERVED_IDS.has(id)) {
      errors.push('"template" is reserved. Rename the file and change data-theme to your own theme name.');
    }
    if (!same && [...existingIds].some((taken) => taken.toLowerCase() === id)) {
      errors.push(`A theme called "${id}" already exists. Pick a different name (names are not case sensitive).`);
    }
  }
  // A clashing display name is fine only if it belongs to the very theme being replaced.
  if (
    name &&
    !builtin &&
    [...existingNames].some(
      (taken) => taken.toLowerCase() === name.toLowerCase() && !(same && same.name.toLowerCase() === taken.toLowerCase()),
    )
  ) {
    errors.push(`A theme named "${name}" already exists. Pick a different --theme-name.`);
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, theme: { id, name, fileName, css: text }, replaces: same };
}

// =================================================================================================
// LISTING, IMPORTING AND REMOVING THEME FILES
// =================================================================================================
/**
 * List the themes in a folder. Invalid files are skipped and reported in `problems`.
 * @param {string} dir - folder to read (a missing folder gives an empty list)
 * @param {{builtin?: boolean, existingIds?: Iterable<string>, existingNames?: Iterable<string>}} [options]
 * @returns {{themes: object[], problems: {fileName: string, errors: string[]}[]}}
 */
function readThemeDir(dir, { builtin = false, existingIds = [], existingNames = [] } = {}) {
  const themes = [];
  const problems = [];
  // Ids and names taken so far (lower case); each accepted theme is added so later files can't clash with it.
  const ids = new Set([...existingIds].map((s) => s.toLowerCase()));
  const names = new Set([...existingNames].map((s) => s.toLowerCase()));
  let files = [];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return { themes, problems };
  }
  // Only theme files, never the template, in a stable (alphabetical) order.
  files = files.filter((f) => /^Theme_.*\.css$/i.test(f) && f.toLowerCase() !== 'theme_template.css').sort();

  for (const fileName of files) {
    try {
      const full = path.join(dir, fileName);
      // Check the size before reading, so a huge file is never loaded into memory.
      if (fs.statSync(full).size > MAX_BYTES) {
        problems.push({ fileName, errors: [`The file is too big (over ${MAX_BYTES / 1024} KB).`] });
        continue;
      }
      const result = validateThemeCss(fileName, fs.readFileSync(full, 'utf8'), {
        builtin,
        existingIds: ids,
        existingNames: names,
      });
      if (!result.ok) {
        problems.push({ fileName, errors: result.errors });
        continue;
      }
      ids.add(result.theme.id);
      names.add(result.theme.name.toLowerCase());
      themes.push({ ...result.theme, builtin });
    } catch (err) {
      problems.push({ fileName, errors: [`Couldn't read the file: ${err.message}`] });
    }
  }

  // Built-in themes appear in BUILTIN_ORDER; any others after them, by name.
  if (builtin) {
    const rank = (t) => (BUILTIN_ORDER.includes(t.id) ? BUILTIN_ORDER.indexOf(t.id) : BUILTIN_ORDER.length);
    themes.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }
  return { themes, problems };
}

/**
 * Check a theme file and, if it passes, copy it into the app's themes folder.
 * A file with the same id as an already imported theme replaces that theme (built-in themes are never replaced).
 * @param {string} sourcePath - the .css file the user picked
 * @param {{userDir: string, existingIds: Iterable<string>, existingNames: Iterable<string>,
 *   replace?: {id: string, name: string, fileName: string}[]}} options
 *   replace: the imported themes that may be replaced (id, display name and file name of each)
 * @returns {{ok: true, theme: object, replaced: boolean} | {ok: false, errors: string[]}}
 */
function importThemeFile(sourcePath, { userDir, existingIds, existingNames, replace = [] }) {
  const fileName = path.basename(sourcePath);
  let text;
  try {
    if (fs.statSync(sourcePath).size > MAX_BYTES) {
      return { ok: false, errors: [`The file is too big (over ${MAX_BYTES / 1024} KB).`] };
    }
    text = fs.readFileSync(sourcePath, 'utf8');
  } catch (err) {
    return { ok: false, errors: [`Couldn't read the file: ${err.message}`] };
  }
  const result = validateThemeCss(fileName, text, { existingIds, existingNames, replace });
  if (!result.ok) return result;
  const old = result.replaces; // the imported theme this file replaces, if any
  const target = path.join(userDir, fileName);
  // Write to a temporary file and rename, so a failed write never leaves a half-written theme.
  const tmp = `${target}.tmp`;
  try {
    fs.mkdirSync(userDir, { recursive: true });
    // Only overwrite the file of the theme being replaced, never some other theme's file.
    if (fs.existsSync(target) && !(old && old.fileName.toLowerCase() === fileName.toLowerCase())) {
      return { ok: false, errors: [`A different theme is already saved as ${fileName}. Rename your file and try again.`] };
    }
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, target);
    // The replaced theme may have been saved under another file name: remove it so the id isn't defined twice.
    if (old && old.fileName.toLowerCase() !== fileName.toLowerCase()) removeThemeFile(userDir, old.fileName);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* nothing to clean up */
    }
    return { ok: false, errors: [`Couldn't add the theme: ${err.message}`] };
  }
  return { ok: true, replaced: Boolean(old), theme: { ...result.theme, builtin: false } };
}

/**
 * Delete an imported theme file (only inside the app's themes folder).
 * @param {string} userDir - the app's imported themes folder
 * @param {string} fileName - e.g. "Theme_Ocean.css"
 * @returns {boolean} true if a file was removed
 */
function removeThemeFile(userDir, fileName) {
  // The strict file-name pattern also rules out "../" tricks that could reach outside userDir.
  if (!FILE_RE.test(fileName)) return false;
  try {
    fs.unlinkSync(path.join(userDir, fileName));
    return true;
  } catch {
    return false;
  }
}

// =================================================================================================
// EXPORTING A THEME
// =================================================================================================
/**
 * Make a theme's text ready to save as a starting point for a new theme.
 * Built-in themes lose their ":root," default-fallback prefix and get a short "how to use" header
 * in place of their own. Imported themes keep their comments.
 * @param {string} css - the theme file contents
 * @returns {string}
 */
function forExport(css) {
  // ":root, :root[data-theme=...]" -> ":root[data-theme=...]"
  let out = css.replace(/:root\s*,\s*(:root\[data-theme=)/, '$1');
  // Built-in files start with a comment that mentions "built-in theme".
  if (/^\s*\/\*\s*Theme_[^\n]*built-in theme/.test(out)) {
    const header =
      '/* Exported from SSH Portal.\n' +
      '   To use this as your own theme:\n' +
      '     1. Rename the file to Theme_<Name>.css (letters, numbers and hyphens, unique name).\n' +
      '        It may end in _futuristic or _basic, e.g. Theme_Ocean_basic.css.\n' +
      '     2. Change the id inside data-theme="..." in the rule below to your name in lowercase\n' +
      '        (with that ending, "ocean" or "ocean-basic" both work).\n' +
      '     3. Change --theme-name to the name you want in the dropdown.\n' +
      '   See Theme_TEMPLATE.css (Theme > Template in the app) for every rule. */\n\n';
    // Swap the original first comment for the header.
    out = header + out.replace(/^\s*\/\*[\s\S]*?\*\/\s*/, '');
  }
  return out;
}

module.exports = {
  FILE_RE,
  REQUIRED,
  validateThemeCss,
  readThemeDir,
  importThemeFile,
  removeThemeFile,
  forExport,
};
