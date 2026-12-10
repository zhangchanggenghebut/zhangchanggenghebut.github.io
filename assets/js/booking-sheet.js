(() => {
  'use strict';
  const root = document.getElementById('mags-sheet');
  if (!root) return;
  const get = id => document.getElementById('ms-' + id);
  const tr = (zh, en) => root.dataset.lang === 'en' ? en : zh;
  const names = new Map([
    ['weak-field', tr('微弱磁场测量系统', 'Ultra-Weak Magnetic Field Sensing System')],
    ['sps', tr('等离子火花烧结（SPS）装置', 'Spark Plasma Sintering (SPS) System')],
    ['evico', tr('磁光克尔显微镜（Evico）', 'Evico Kerr Microscope')],
    ['rotating', tr('旋转磁化测量仪', 'Rotating Magnetization Tester')],
    ['nanomoke', tr('激光磁光克尔显微镜（NanoMOKE3）', 'NanoMOKE3 Laser Kerr Microscope')],
    ['vibrometer', tr('全场扫描式激光测振仪', 'Scanning Laser Vibrometer')],
    ['ppms', tr('综合物性测试系统（PPMS）', 'Physical Property Measurement System (PPMS)')]
  ]);
  const client = window.MagsSheet;
  const live = Boolean(client && client.ready());
  const entry = get('new'), device = get('device'), month = get('month');
  const dialog = get('dialog'), privateForm = get('private'), fields = get('fields');
  let generation = 0, canBook = false, active = null, busy = false;
  let admin = '', adminExpiry;
  const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
  const dayPattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
  const beijingTime = new Intl.DateTimeFormat(root.dataset.lang === 'en' ? 'en-GB' : 'zh-CN', {
    timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short'
  });
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    return node;
  }
  function notice(id, text, error = false) {
    const node = get(id);
    node.textContent = text;
    node.classList.toggle('ms-error', error);
  }
  function niceError(err) {
    if (root.dataset.lang !== 'en' && err?.message) return err.message;
    const labels = {
      400: 'Check the values and time range.', 401: 'Please verify your code again.',
      403: 'The code is incorrect or the session has expired.', 404: 'Booking not found.',
      409: 'This time overlaps another booking or the row has changed. Refresh the sheet.',
      429: 'Too many attempts. Try again later.'
    };
    return labels[err?.status] || tr('服务暂时无法访问。', 'The service could not be reached.');
  }
  function rangeOK(row) {
    return dayPattern.test(row.day) && timePattern.test(row.start) && timePattern.test(row.end) && row.start < row.end;
  }
  function emptyRow(message) {
    const cell = element('td', message);
    cell.colSpan = 5;
    cell.className = 'ms-empty';
    const row = element('tr');
    row.append(cell);
    get('rows').replaceChildren(row);
  }
  function draw(rows, editable) {
    if (!rows.length) {
      emptyRow(live ? tr('这个月暂无预约。', 'No bookings this month.') :
        tr('已发布的记录中，本月暂无预约。', 'The published records show no bookings this month.'));
      return;
    }
    const body = get('rows');
    body.replaceChildren();
    for (const row of rows.sort((a,b) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start))) {
      const line = element('tr');
      for (const value of [row.day, row.start, row.end, row.owner || '—']) line.append(element('td', value));
      const action = element('td');
      if (live) {
        const btn = element('button', tr('管理', 'Manage'));
        btn.type = 'button';
        btn.setAttribute('aria-label', tr('管理预约', 'Manage booking') + ' · ' + row.day + ' ' + row.start);
        btn.addEventListener('click', () => {
          if (editable) openPanel('edit', row, admin);
          else openPanel('unlock', row);
        });
        action.append(btn);
      } else action.textContent = '—';
      line.append(action);
      body.append(line);
    }
  }
  async function load() {
    const sequence = ++generation;
    const period = month.value, key = device.value, auth = admin;
    canBook = false;
    get('reserve').disabled = true;
    notice('status', '');
    get('caption').textContent = names.get(key);
    if (!monthPattern.test(period)) {
      emptyRow(tr('请选择月份。', 'Select a month.'));
      return;
    }
    emptyRow(tr('正在读取预约…', 'Loading bookings…'));
    try {
      let rows;
      if (live && auth) {
        const result = await client.call({ action: 'list', month: period, token: auth });
        if (!Array.isArray(result?.items)) throw Error('Invalid list');
        rows = result.items.filter(item => item.device === key);
      } else {
        const snapshot = await client.snapshot(key, period);
        rows = snapshot.rows;
        const timestamp = new Date(snapshot.updatedAt);
        if (!live && sequence === generation && Number.isFinite(+timestamp)) {
          notice('status', tr('公开记录更新时间：', 'Public records updated: ') + beijingTime.format(timestamp) + tr('（北京时间）', ' (Beijing time)'));
        }
      }
      if (sequence !== generation) return;
      draw(rows, Boolean(auth));
      canBook = live;
      get('reserve').disabled = !canBook;
    } catch (err) {
      if (sequence !== generation) return;
      if (auth && [401,403].includes(err?.status)) {
        signOut();
        notice('receipt', tr('管理员登录已过期，请重新登录。', 'Administrator session expired. Sign in again.'), true);
        return;
      }
      emptyRow(tr('未能读取此月的预约记录。', 'Bookings for this month could not be loaded.'));
      notice('status', tr('可点击「刷新」重新读取。', 'Use Refresh to try again.'), true);
    }
  }
  function signOut() {
    admin = '';
    clearTimeout(adminExpiry);
    get('admin').textContent = tr('管理员登录', 'Administrator sign-in');
    if (dialog.open) dialog.close();
    load();
  }
  function field(name, label, type, value, options = {}) {
    const wrapper = element('label', label);
    const input = element('input');
    Object.assign(input, { type, name, value: value ?? '', required: true }, options);
    wrapper.append(input);
    fields.append(wrapper);
    return input;
  }
  const codeOptions = { maxLength: 4, minLength: 4, pattern: '[0-9]{4}', inputMode: 'numeric', autocomplete: 'off' };
  const titles = {
    create: tr('确认预约', 'Confirm booking'), unlock: tr('验证预约码', 'Verify booking code'),
    edit: tr('管理预约', 'Manage booking'), admin: tr('管理员登录', 'Administrator sign-in')
  };
  function openPanel(kind, row = null, token = '') {
    active = {kind, row, token};
    get('dialog-title').textContent = titles[kind];
    get('confirm').textContent = { create: tr('保存预约', 'Save booking'), edit: tr('保存修改', 'Save changes'),
      unlock: tr('验证', 'Verify'), admin: tr('登录', 'Sign in') }[kind];
    get('cancel').hidden = kind !== 'edit';
    fields.replaceChildren();
    notice('dialog-status', '');
    get('detail').textContent = row ? names.get(row.device) + ' · ' + row.day + ' ' + row.start + '–' + row.end : '';
    if (kind === 'edit') {
      field('day', tr('日期', 'Date'), 'date', row.day);
      field('start', tr('开始时间', 'Start time'), 'time', row.start);
      field('end', tr('结束时间', 'End time'), 'time', row.end);
      field('owner', tr('预约人姓名', 'Name'), 'text', row.owner, {maxLength: 80});
    }
    if (kind === 'create' || kind === 'edit') {
      field('phone', tr('联系电话（仅本人和管理员可见）', 'Phone (visible only to you and the administrator)'),
        'tel', row.phone, {maxLength: 40, required: kind === 'create' || Boolean(row.phone), autocomplete: 'tel'});
    }
    if (kind !== 'edit') {
      const label = kind === 'create' ? tr('设置四位预约码，用于修改或取消', 'Choose a 4-digit code to change or cancel this booking') :
        kind === 'admin' ? tr('管理员码', 'Administrator code') : tr('本条预约的四位预约码', '4-digit code for this booking');
      field('pin', label, 'password', '', codeOptions);
    }
    if (!dialog.open) dialog.showModal();
    fields.querySelector('input')?.focus();
  }
  function setBusy(value) {
    busy = value;
    get('confirm').disabled = get('cancel').disabled = get('close').disabled = value;
  }
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  get('close').addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('close', () => { active = null; fields.replaceChildren(); });
  entry.addEventListener('submit', event => {
    event.preventDefault();
    if (!live || !canBook) return;
    const row = { ...Object.fromEntries(new FormData(entry)), device: device.value, location: '', notes: '' };
    row.owner = row.owner.trim();
    if (!rangeOK(row) || !row.owner) {
      notice('receipt', tr('请填好姓名和时间，结束时间应晚于开始时间。', 'Enter your name and an end time later than the start.'), true);
      return;
    }
    notice('receipt', '');
    openPanel('create', row);
  });
  privateForm.addEventListener('submit', event => { event.preventDefault(); perform(false); });
  get('cancel').addEventListener('click', () => {
    if (live && !busy && active?.kind === 'edit' && window.confirm(tr('取消这条预约？', 'Cancel this booking?'))) perform(true);
  });
  async function perform(cancel) {
    if (!live || busy || !active) return;
    const view = active, {kind, row, token} = view;
    const values = Object.fromEntries(new FormData(privateForm));
    let write = false;
    setBusy(true);
    notice('dialog-status', '');
    try {
      if (kind === 'admin') {
        const result = await client.call({action:'admin-login', pin:values.pin});
        if (active !== view || !dialog.open) return;
        if (typeof result?.token !== 'string' || !result.token) throw Error(tr('登录失败。','Sign-in failed.'));
        admin = result.token;
        clearTimeout(adminExpiry);
        adminExpiry = setTimeout(signOut, 15 * 60 * 1000);
        get('admin').textContent = tr('退出管理员模式', 'Sign out as administrator');
        dialog.close();
        await load();
      } else if (kind === 'unlock') {
        const {device:key, day, start, end} = row;
        const grant = await client.call({action:'unlock', device:key, day, start, end, pin:values.pin});
        if (active !== view || !dialog.open) return;
        if (!grant?.id || !grant.token) throw Error(tr('验证失败。', 'Verification failed.'));
        const record = await client.call({action:'read', id:grant.id, token:grant.token});
        if (active !== view || !dialog.open) return;
        if (record?.id !== grant.id || record.device !== key) throw Error(tr('未找到预约。', 'Booking not found.'));
        openPanel('edit', record, grant.token);
      } else {
        const action = cancel ? 'cancel' : kind;
        const key = kind === 'edit' ? {id:row.id, revision:row.revision, token} : {};
        const payload = cancel ? {action, ...key} : {
          device:row.device, day:row.day, start:row.start, end:row.end, owner:row.owner,
          location:row.location ?? '', notes:row.notes ?? '', ...values, ...key, action
        };
        if (!cancel && (!rangeOK(payload) || !payload.owner.trim())) {
          throw Object.assign(Error(tr('请检查姓名和起止时间。', 'Check the name and time range.')), {status:400});
        }
        write = true;
        const result = await client.call(payload);
        if (!result?.id || (key.id && result.id !== key.id)) throw Error('Unconfirmed response');
        const summary = cancel ? row : payload;
        dialog.close();
        if (kind === 'create') entry.reset();
        month.value = summary.day.slice(0,7);
        entry.elements.day.value = summary.day;
        const label = cancel ? tr('预约已取消', 'Booking cancelled') :
          kind === 'edit' ? tr('修改已保存', 'Changes saved') : tr('预约成功，请保管好预约码', 'Booking saved. Keep your booking code');
        notice('receipt', label + ' · ' + summary.day + ' ' + summary.start + '–' + summary.end);
        get('receipt').focus();
        await load();
      }
    } catch (err) {
      if (active === view && dialog.open) {
        const uncertain = write && (!err?.status || err.status >= 500);
        notice('dialog-status', uncertain ? tr('保存结果尚未确认。请先关闭并刷新，通过时段和预约码核对后再重试。',
          'The result is unconfirmed. Close and refresh, then check the slot using your code before retrying.') : niceError(err), true);
      }
    } finally { setBusy(false); }
  }
  function updateLanguageLink() {
    const link = document.getElementById('sheet-language');
    if (!link || root.dataset.device) return;
    const url = new URL(link.href, location.href);
    url.searchParams.set('device', device.value);
    link.href = url.href;
  }
  const requested = root.dataset.device || new URLSearchParams(location.search).get('device');
  for (const [key, label] of names) device.add(new Option(label, key));
  device.value = names.has(requested) ? requested : 'weak-field';
  updateLanguageLink();
  month.value = today.slice(0,7);
  entry.elements.day.value = today;
  device.addEventListener('change', () => {
    const url = new URL(location.href);
    url.searchParams.set('device', device.value);
    history.replaceState(null, '', url);
    updateLanguageLink();
    notice('receipt', '');
    load();
  });
  month.addEventListener('change', () => {
    entry.elements.day.value = month.value === today.slice(0,7) ? today : month.value + '-01';
    load();
  });
  get('refresh').addEventListener('click', load);
  get('admin').hidden = !live;
  get('admin').addEventListener('click', () => { if (admin) signOut(); else if (live) openPanel('admin'); });
  if (!live) {
    get('mode').hidden = false;
    get('mode').textContent = tr('共享表预览 · 可以试填末行。正式保存开放前，这里只展示已发布的预约记录。',
      'Sheet preview · You can try the last row. Saving is not yet enabled. The table shows previously published bookings.');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !dialog.open) load(); });
  if (live) setInterval(() => { if (!document.hidden && !dialog.open && !busy) load(); }, 30000);
  load();
})();
