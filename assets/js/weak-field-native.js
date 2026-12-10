(() => {
  'use strict';
  const form = document.getElementById('native-form');
  if (!form) return;
  const submit = form.querySelector('button[type="submit"]');
  form.addEventListener('submit', event => event.preventDefault());
  if (!form.dataset.endpoint) return;
  let endpoint;
  try {
    endpoint = new URL(form.dataset.endpoint);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return;
  } catch { return; }

  const en = document.documentElement.lang === 'en';
  const start = document.getElementById('start');
  const end = document.getElementById('end');
  const name = document.getElementById('name');
  const phone = document.getElementById('phone');
  const status = document.getElementById('result');
  let last = null;
  let inFlight = false;
  function show(state, message) {
    status.dataset.state = state;
    status.textContent = message;
  }
  function beijingStamp(value) {
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? value + ':00+08:00' : '';
  }
  function check() {
    const startMs = Date.parse(beijingStamp(start.value));
    const endMs = Date.parse(beijingStamp(end.value));
    start.setCustomValidity(start.value && (!Number.isFinite(startMs) || startMs <= Date.now())
      ? (en ? 'Choose a future start time in Beijing.' : '请选择未来的北京时间。') : '');
    end.setCustomValidity(end.value && (!Number.isFinite(endMs) || endMs <= startMs)
      ? (en ? 'The end must be later than the start.' : '结束时间须晚于开始时间。') : '');
    name.setCustomValidity(name.value && !name.value.trim()
      ? (en ? 'Enter the name to display on the booking.' : '请填写预约人姓名。') : '');
    phone.setCustomValidity(phone.value && !/^[+\d ()-]+$/.test(phone.value.trim())
      ? (en ? 'Check your phone number.' : '请检查电话号码。') : '');
  }
  form.addEventListener('input', check);
  form.addEventListener('submit', async () => {
    if (inFlight) return;
    check();
    if (!form.reportValidity()) return;
    const data = {device: 'weak-field', start_at: beijingStamp(start.value), end_at: beijingStamp(end.value), name: name.value.trim(), phone: phone.value.trim()};
    const fingerprint = JSON.stringify(data);
    if (!last || last.fingerprint !== fingerprint) last = {fingerprint, id: crypto.randomUUID()};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    inFlight = true;
    submit.disabled = true;
    for (const field of [start, end, name, phone]) field.readOnly = true;
    show('pending', en ? 'Submitting…' : '正在提交…');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
        signal: controller.signal, body: JSON.stringify({...data, request_id: last.id})
      });
      if (response.status === 409) {
        show('error', en ? 'The same request ID was used for different details. Check the calendar before submitting a new booking.' : '同一提交编号对应了不同信息。请核对日历后再提交新预约。');
        return;
      }
      if (response.status === 429) {
        show('error', en ? 'Too many requests. Please try again shortly.' : '提交过于频繁，请稍后再试。');
        return;
      }
      if (response.status === 400 || response.status === 422) {
        show('error', en ? 'Check the dates, name and phone number.' : '请核对预约时间、姓名和电话。');
        return;
      }
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (typeof result.record_id !== 'string' || !result.record_id.trim()) throw new Error();
      form.reset();
      last = null;
      show('success', en ? 'Booking submitted.' : '预约已提交。');
    } catch {
      show('error', en ? 'Submission could not be confirmed. Keep the same details if you retry.' : '尚未确认提交结果。如需重试，请保留相同的预约信息。');
    } finally {
      clearTimeout(timer);
      for (const field of [start, end, name, phone]) field.readOnly = false;
      inFlight = false;
      submit.disabled = false;
    }
  });
  submit.disabled = false;
})();
