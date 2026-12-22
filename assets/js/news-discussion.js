(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const section = byId('news-discussion');
  if (!section || !section.dataset.thread || section.dataset.ready) return;
  section.dataset.ready = 'true';

  const { endpoint, thread, title } = section.dataset;
  const zh = section.lang === 'zh-CN';
  const t = (cn, en) => zh ? cn : en;
  const form = byId('nd-form');
  const nickname = byId('nd-name');
  const body = byId('nd-body');
  const submit = byId('nd-submit');
  const cancel = byId('nd-cancel');
  const result = byId('nd-result');
  const list = byId('nd-comments');
  const status = byId('nd-status');
  const refresh = byId('nd-refresh');
  const more = byId('nd-more');
  const displayName = name => name || t('访客', 'Guest');
  const timeFormat = new Intl.DateTimeFormat(section.lang, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
  });
  let replyTo = null;
  let sending = false;
  let pageCursor = null;
  let requestId = 0;

  function announce(region, message, error = false) {
    region.dataset.error = String(error);
    region.textContent = message;
  }

  // Never interpret visitor-supplied content as markup or links.
  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value) node.textContent = value;
    return node;
  }

  function quote(name, excerpt) {
    const line = element('div', t('回复 ', 'In reply to '));
    line.append(element('bdi', displayName(name)), t('：', ' — '), element('bdi', excerpt));
    return line;
  }

  function chooseReply(comment) {
    replyTo = comment ? comment.id : null;
    const target = byId('nd-quote');
    target.replaceChildren();
    if (comment) {
      const text = Array.from(comment.body.trim().replace(/\s+/g, ' '));
      target.append(quote(comment.name, text.slice(0, 90).join('') + (text.length > 90 ? '…' : '')));
    }
    byId('nd-context').hidden = !comment;
    submit.textContent = comment ? t('发表回复', 'Post reply') : t('发表留言', 'Post comment');
  }

  function commentNode(comment) {
    const item = element('li');
    item.tabIndex = -1;
    const top = element('div', '', 'nd-line');
    const author = element('strong');
    author.append(element('bdi', displayName(comment.name)));
    const date = new Date(comment.created * 1000);
    const stamp = element('time', timeFormat.format(date));
    stamp.dateTime = date.toISOString();
    const reply = element('button', t('回复', 'Reply'), 'nd-reply');
    reply.type = 'button';
    reply.disabled = sending;
    reply.setAttribute('aria-label', t('回复 ', 'Reply to ') + displayName(comment.name));
    reply.addEventListener('click', () => {
      if (sending) return;
      chooseReply(comment);
      announce(result, '');
      form.scrollIntoView({ block: 'center' });
      body.focus({ preventScroll: true });
    });
    top.append(author, stamp, reply);
    item.append(top);
    if (comment.replyTo != null) {
      const context = comment.replyExcerpt == null
        ? element('div', t('原留言不可见', 'Original comment unavailable'))
        : quote(comment.replyName, comment.replyExcerpt);
      context.className = 'nd-context';
      item.append(context);
    }
    const message = element('p', comment.body, 'nd-message');
    message.dir = 'auto';
    item.append(message);
    return item;
  }

  async function request(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: controller.signal, ...options
      });
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || 'unavailable');
      return data;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function load(before = null) {
    // A successful post may refresh the first page while an earlier read is in flight.
    const id = ++requestId;
    const url = new URL(endpoint);
    url.searchParams.set('thread', thread);
    if (before != null) url.searchParams.set('before', String(before));
    list.setAttribute('aria-busy', 'true');
    more.disabled = refresh.disabled = true;
    announce(status, t('正在加载留言…', 'Loading comments…'));
    try {
      const data = await request(url);
      if (id !== requestId) return;
      const comments = data.comments.map(commentNode);
      if (before == null) list.replaceChildren();
      list.append(...comments);
      pageCursor = data.next;
      more.hidden = pageCursor == null;
      more.textContent = t('加载更多留言', 'Load more comments');
      announce(status, list.childElementCount ? '' : t('暂无留言，欢迎参与讨论。', 'No comments yet. Start the discussion.'));
      if (before != null && comments.length) comments[0].focus();
    } catch {
      if (id !== requestId) return;
      pageCursor = before;
      more.hidden = false;
      more.textContent = t('重新加载', 'Try again');
      announce(status, t('暂时无法加载留言，请重试。', 'Could not load comments. Please try again.'), true);
    } finally {
      if (id === requestId) {
        list.setAttribute('aria-busy', 'false');
        more.disabled = refresh.disabled = false;
      }
    }
  }

  function updateCount() {
    byId('nd-count').textContent = body.value.length + ' / ' + body.maxLength;
  }

  function busy(value) {
    sending = value;
    body.readOnly = nickname.readOnly = value;
    submit.disabled = cancel.disabled = value;
    for (const reply of list.querySelectorAll('.nd-reply')) reply.disabled = value;
  }

  function explain(code) {
    switch (code) {
      case 'rate': return t('提交过于频繁，请稍后再试。', 'Too many comments. Please wait before trying again.');
      case 'duplicate': return t('这条留言已经提交，请勿重复发送。', 'This comment was already submitted.');
      case 'invalid': return t('请检查留言内容和昵称长度后重试。', 'Check your comment and nickname, then try again.');
      case 'reply': return t('原留言已不可回复，请取消回复或选择其他留言。', 'That comment is no longer available. Cancel your reply or choose another comment.');
      case 'forbidden': return t('当前页面无法提交留言，请从中心新闻页重新进入。', 'Posting is unavailable here. Reopen this article from Center News.');
      case 'unavailable': return t('留言服务暂不可用，请稍后重试。', 'Comments are temporarily unavailable. Please try again later.');
      default: return t('未能确认提交结果，请刷新留言后再试。', 'Submission could not be confirmed. Refresh the comments before retrying.');
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sending) return;
    const text = body.value.trim();
    if (!text || text.length > body.maxLength) {
      announce(result, t('请输入 1 至 1000 字的留言。', 'Enter a comment of 1 to 1,000 characters.'), true);
      body.focus();
      return;
    }
    const name = nickname.value.trim();
    if (name.length > nickname.maxLength) {
      announce(result, t('昵称最多 32 字。', 'Limit your nickname to 32 characters.'), true);
      nickname.focus();
      return;
    }
    busy(true);
    announce(result, t('正在提交…', 'Submitting…'));
    try {
      const data = await request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thread, name, body: text, replyTo, website: byId('nd-website').value, title })
      });
      if (data.status !== 'published' && data.status !== 'pending') throw new Error('unknown');
      body.value = '';
      updateCount();
      chooseReply(null);
      if (data.status === 'published') {
        announce(result, t('留言已发表。', 'Your comment is now public.'));
        load();
      } else {
        announce(result, t('留言已提交，审核通过后公开显示。', 'Your comment will appear once approved.'));
      }
    } catch (error) {
      announce(result, explain(error.message), true);
    } finally {
      busy(false);
    }
  });

  body.addEventListener('input', updateCount);
  cancel.addEventListener('click', () => {
    chooseReply(null);
    announce(result, '');
    body.focus();
  });
  more.addEventListener('click', () => load(pageCursor));
  refresh.addEventListener('click', () => load());
  updateCount();
  form.hidden = byId('nd-list-head').hidden = false;
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      if (!requestId) load();
    }, { rootMargin: '400px 0px' });
    observer.observe(section);
  } else {
    load();
  }
})();
