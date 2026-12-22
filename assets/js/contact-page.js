(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const address = byId('email');
  const subject = byId('subject');
  const message = byId('message');
  const notice = byId('notice');
  let timer;
  function announce(key) {
    clearTimeout(timer);
    notice.textContent = notice.dataset[key];
    timer = setTimeout(() => { notice.textContent = ''; }, key === 'copied' ? 2200 : 6500);
  }
  async function copy(field) {
    const value = field === message ? field.value : field.textContent.trim();
    if (!value.trim()) {
      field.focus();
      return announce('empty');
    }
    try {
      await navigator.clipboard.writeText(value);
      announce('copied');
    } catch {
      if (field === message) {
        message.focus();
        message.select();
      } else {
        const range = document.createRange();
        range.selectNodeContents(address);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      announce('failed');
    }
  }
  byId('copy-email').addEventListener('click', () => copy(address));
  byId('copy-text').addEventListener('click', () => copy(message));
  byId('compose').addEventListener('click', () => {
    const body = message.value.replace(/\r?\n/g, '\r\n');
    const href = address.href + '?subject=' + encodeURIComponent(subject.value.trim()) + '&body=' + encodeURIComponent(body);
    if (href.length > 1900) {
      message.focus();
      message.select();
      return announce('long');
    }
    window.location.href = href;
  });
  byId('copy-email').hidden = false;
  byId('draft').hidden = false;
})();
