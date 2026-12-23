/**
 * @file renderer-downloads.js: the download button and its "Recent downloads" list.
 *
 * Electron type: RENDERER PROCESS (app screen script, a part of renderer.js).
 *   Why: It draws and drives part of the interface, which is the renderer's job. Like renderer.js it is
 *   sandboxed and asks the main process for everything through window.portal. index.html loads it with a
 *   <script> tag before renderer.js; classic scripts on one page share one global scope, so its top-level
 *   names (functions, state) are visible to the other renderer-*.js files and renderer.js.
 *
 * Moved out of renderer.js: "DOWNLOADS". main-downloads.js does the downloading; renderer.js calls
 * initDownloads() once at start-up.
 */

// =================================================================================================
// DOWNLOADS: THE DOWNLOAD BUTTON AND ITS "RECENT DOWNLOADS" LIST
//   main-downloads.js saves files that web pages download to the Downloads folder and sends 'download' messages.
//   The button appears after the first download, shows a progress ring while files download, and opens a
//   list with each file's size, state and folder, like a browser's download bubble.
// =================================================================================================
const downloads = new Map(); // id -> latest info from main-downloads.js
const RING = 2 * Math.PI * 13; // length of the progress ring (r = 13 in index.html)

/**
 * A small file icon for a list row. SVG elements need the SVG namespace.
 * @returns {SVGSVGElement}
 */
function fileIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'dl-file');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute('d', 'M3.5 1.5h5.6l3.4 3.4v9.6h-9zM9 1.5v3.5h3.5');
  svg.append(shape);
  return svg;
}

/**
 * The status line of a download: "45.0 KB · Done", "1.2 MB of 5.0 MB", "Cancelled" ...
 * @param {object} d - download info from main-downloads.js
 * @returns {string}
 */
function downloadStatus(d) {
  const { fmtSize } = Tools;
  if (d.state === 'progressing') {
    const got = d.total ? `${fmtSize(d.received)} of ${fmtSize(d.total)}` : fmtSize(d.received);
    return d.paused ? `Paused · ${got}` : got;
  }
  if (d.state === 'completed') return `${fmtSize(d.received)} · Done`;
  return d.state === 'cancelled' ? 'Cancelled' : 'Failed';
}

/** Redraw the download button (with its progress ring) and, when it is open, the list. */
function renderDownloads() {
  const list = [...downloads.values()].reverse(); // newest first
  const running = list.filter((d) => d.state === 'progressing');
  $('dl-wrap').hidden = !features?.tabs.downloads_button || list.length === 0;
  // Nothing left to show (e.g. after Clear list): close the list properly so the web page comes back.
  if ($('dl-wrap').hidden && !$('dl-menu').hidden) {
    setDownloads(false);
    return;
  }
  // Ring: share of bytes done across running downloads (a small arc when the size is unknown).
  const total = running.reduce((n, d) => n + d.total, 0);
  const share = total ? running.reduce((n, d) => n + d.received, 0) / total : running.length ? 0.15 : 0;
  $('dl-btn').classList.toggle('busy', running.length > 0);
  $('dl-btn').querySelector('.dl-ring circle').style.strokeDashoffset = String(RING * (1 - share));
  $('dl-btn').title = running.length ? `Downloading ${running.length} file${running.length === 1 ? '' : 's'}` : 'Downloads';
  if ($('dl-menu').hidden) return;
  const { el } = Tools;
  const rows = list.map((d) =>
    el(
      'div',
      { class: `dl-row ${d.state}` },
      fileIcon(),
      el(
        'div',
        { class: 'dl-text' },
        // Click the name of a finished file to open it.
        el('button', { type: 'button', class: 'dl-name', text: d.name, title: d.state === 'completed' ? `Open ${d.name}` : d.name, disabled: d.state !== 'completed', on: { click: () => openDownload(d) } }),
        d.state === 'progressing' && el('progress', { max: d.total || 1, value: d.total ? d.received : 0 }),
        el('small', { text: downloadStatus(d) }),
        el('small', { class: 'dl-where', text: d.folder, title: d.path }),
      ),
      d.state === 'progressing'
        ? el('button', { type: 'button', class: 'dl-act', text: 'Cancel', on: { click: () => window.portal.downloadCancel(d.id) } })
        : d.state === 'completed' && el('button', { type: 'button', class: 'dl-act', text: 'Show in folder', on: { click: () => window.portal.downloadShow(d.id) } }),
    ),
  );
  $('dl-menu').replaceChildren(
    el('div', { class: 'dl-head' }, el('strong', { text: 'Recent downloads' }), el('button', { type: 'button', class: 'dl-close', attrs: { 'aria-label': 'Close', title: 'Close' }, on: { click: () => setDownloads(false) } })),
    el('div', { class: 'dl-list' }, ...rows),
    el(
      'div',
      { class: 'dl-foot' },
      el('button', { type: 'button', class: 'link', text: 'Open Downloads folder', on: { click: () => window.portal.downloadFolder() } }),
      el('button', { type: 'button', class: 'link', text: 'Clear list', disabled: !list.some((d) => d.state !== 'progressing'), on: { click: clearDownloads } }),
    ),
    el('p', { class: 'dl-msg', attrs: { role: 'status' } }),
  );
}

/**
 * Open a finished download with its usual program, showing any problem in the list.
 * @param {object} d - download info
 */
async function openDownload(d) {
  const r = await window.portal.downloadOpen(d.id);
  const msg = $('dl-menu').querySelector('.dl-msg');
  if (msg) msg.textContent = r?.error || '';
}

/** Forget finished downloads (the files stay in the folder). */
async function clearDownloads() {
  const left = await window.portal.downloadClear();
  downloads.clear();
  for (const d of left) downloads.set(d.id, d);
  renderDownloads();
}

/**
 * Open or close the download list. Web pages are drawn above the HTML, so they are hidden while it is open.
 * @param {boolean} open
 */
function setDownloads(open) {
  if (open === !$('dl-menu').hidden) return; // already in that state
  if (open) setCog(false);
  $('dl-menu').hidden = !open;
  $('dl-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    window.portal.selectTab('tool:menu');
    renderDownloads();
  } else {
    restoreView();
  }
}

// =================================================================================================
// INIT: CONNECT THIS PART TO THE PAGE
//   renderer.js calls initDownloads() once at start-up. It adds this part's event listeners (clicks,
//   typing) and its window.portal.on...() listeners for messages from the main process.
// =================================================================================================
/** Add this part's event listeners. Called once by renderer.js. */
function initDownloads() {
  // ---- DOWNLOADS: THE DOWNLOAD BUTTON AND ITS "RECENT DOWNLOADS" LIST ----
  $('dl-btn').addEventListener('click', (e) => {
    e.stopPropagation(); // stop the document click handler below closing it again
    setDownloads($('dl-menu').hidden);
  });
  // Clicking anywhere outside the button and list closes the list.
  document.addEventListener('click', (e) => {
    if (!$('dl-menu').hidden && !e.composedPath().includes($('dl-wrap'))) setDownloads(false);
  });
  // A download started or moved on. A new one opens the list (while connected), like a browser.
  window.portal.onDownload((info) => {
    const isNew = !downloads.has(info.id);
    downloads.set(info.id, info);
    if (isNew && !$('bar').hidden) setDownloads(true);
    renderDownloads();
  });
}
