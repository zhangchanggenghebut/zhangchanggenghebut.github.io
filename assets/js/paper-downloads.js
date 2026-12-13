(() => {
  'use strict';

  const endpoint = document.currentScript.dataset.endpoint;
  const prefix = '/assets/papers/';
  const chinese = document.documentElement.lang.toLowerCase().startsWith('zh');
  const numerals = new Intl.NumberFormat(chinese ? 'zh-CN' : 'en');
  const links = new Map();
  const totals = new Map();

  // Leave the original PDF link and its layout intact until a count is available.
  function hide(file) {
    for (const entry of links.get(file)) {
      if (!entry.field) continue;
      entry.field.parentNode.replaceWith(entry.link);
      entry.field = null;
    }
  }

  function render(file, total) {
    if (!Number.isSafeInteger(total) || total < 0) return hide(file);
    const current = Math.max(totals.get(file) || 0, total);
    totals.set(file, current);
    const number = numerals.format(current);
    for (const entry of links.get(file)) {
      if (!entry.field) {
        const wrapper = document.createElement('span');
        wrapper.className = 'paper-download-stat';
        entry.field = document.createElement('span');
        entry.field.className = 'paper-download-number';
        entry.field.title = chinese ? '从本站点击下载此附件的累计次数，中英文页面共用。' : 'Download clicks for this file across both language editions.';
        entry.link.before(wrapper);
        wrapper.append(entry.link, entry.field);
      }
      entry.field.textContent = chinese ? '论文下载次数 ' + number : 'Downloads ' + number;
    }
  }

  async function request(options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(endpoint, {
        ...options, credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal
      });
      if (!response.ok && response.status < 500) return null;
      if (!response.ok) throw new Error();
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function refresh() {
    for (const file of links.keys()) hide(file);
    try {
      const data = await request({ cache: 'no-store' });
      if (!data || !data.counts || typeof data.counts !== 'object' || Array.isArray(data.counts)) return;
      for (const file of links.keys()) {
        if (Object.prototype.hasOwnProperty.call(data.counts, file)) render(file, data.counts[file]);
      }
    } catch { /* Statistics are optional. Keep the original links on failure. */ }
  }

  function makeEventId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  }

  async function record(file) {
    const body = new URLSearchParams({ attachment: file, event: makeEventId() });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const data = await request({ method: 'POST', body, keepalive: true });
        if (data && data.attachment === file) return render(file, data.total);
        break;
      } catch { /* A lost reply can be retried with the same event ID. */ }
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 500));
    }
    hide(file);
  }

  for (const link of document.querySelectorAll('a[download][href]')) {
    const url = new URL(link.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(prefix) || !url.pathname.endsWith('.pdf')) continue;
    const file = url.pathname.slice(prefix.length);
    if (!links.has(file)) links.set(file, []);
    links.get(file).push({ link, field: null });
    // The original same-site link always performs the download, even if statistics are offline.
    link.addEventListener('click', event => {
      if (!event.defaultPrevented && event.button === 0) void record(file);
    });
    link.addEventListener('auxclick', event => {
      if (!event.defaultPrevented && event.button === 1) void record(file);
    });
  }
  if (links.size > 0) {
    void refresh();
    window.addEventListener('pageshow', event => { if (event.persisted) void refresh(); });
  }
})();
