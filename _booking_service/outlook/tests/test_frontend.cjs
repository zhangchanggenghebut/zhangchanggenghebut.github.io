// Optional browser integration test (Node with jsdom@26, liquidjs@10 and yaml@2).
// Run with node --test _booking_service/outlook/tests/test_frontend.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {JSDOM} = require('jsdom');
const {Liquid} = require('liquidjs');
const YAML = require('yaml');

const siteRoot = path.resolve(__dirname, '../../..');
const read = name => fs.readFileSync(path.join(siteRoot, name), 'utf8');
const liquid = new Liquid({root: path.join(siteRoot, '_includes'), dynamicPartials: false});
liquid.registerFilter('relative_url', value => value);
const labels = YAML.parse(read('_data/equipment_booking_labels.yml'));
const endpoint = 'https://book.example.edu.cn/v1/bookings';

async function renderBooking(language, device, config) {
  return liquid.parseAndRender(read('_includes/equipment-booking.html'), {
    site: {...config,
      data: {equipment_booking_labels: labels}, user_email: 'manager@example.edu.cn'},
    page: {lang: language},
    include: {device},
  });
}

async function page(language, apiEndpoint) {
  const html = await renderBooking(language, 'weak-field', {
    booking_backend: 'outlook', booking_outlook_api: apiEndpoint
  });
  assert.doesNotMatch(html, /chatgpt\.site|equipment-occupancy\.json/);
  return new JSDOM(html, {url: 'https://site.example.edu.cn/booking',
    runScripts: 'outside-only', pretendToBeVisual: true});
}

for (const lang of ['zh-CN', 'en']) {
  test(lang + ': weak-field pilot selects Outlook only for that equipment', async () => {
    const pilot = {booking_outlook_pilot_device: 'weak-field', booking_outlook_api: endpoint};
    const html = await renderBooking(lang, 'weak-field', pilot);
    const selected = JSDOM.fragment(html).querySelector('#mags-booking').dataset;
    assert.equal(selected.provider, 'outlook');
    assert.equal(selected.bookingApi, endpoint);
    assert.doesNotMatch(html, /chatgpt\.site|equipment-occupancy\.json/);
    for (const device of ['sps', 'evico', 'rotating', 'nanomoke', 'vibrometer', 'ppms']) {
      const other = await renderBooking(lang, device, pilot);
      const legacy = JSDOM.fragment(other).querySelector('#mags-booking').dataset;
      assert.equal(legacy.provider, undefined);
      assert.equal(legacy.calendarUrl, '/assets/data/equipment-occupancy.json');
      assert.equal(new URL(legacy.bookingApi).pathname, '/v1/bookings');
      assert.equal(other.includes(endpoint), false);
    }
    const cloud = await renderBooking(lang, 'sps', {...pilot, booking_backend: 'cloudbase'});
    assert.equal(JSDOM.fragment(cloud).querySelector('#mags-booking').dataset.provider, 'cloudbase');
  });

  test(lang + ': Outlook calendar and booking use the same endpoint', async t => {
    const dom = await page(lang, endpoint);
    t.after(() => dom.window.close());
    const {window} = dom;
    const calls = [];
    let booked = false;
    window.fetch = async (url, init) => {
      assert.equal(url, endpoint);
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      const data = JSON.parse(init.body);
      calls.push(data.action);
      let body;
      if (data.action === 'calendar') {
        body = {version: 2, firstMonth: data.month, lastMonth: data.month,
          updatedAt: new Date().toISOString(), devices: {'weak-field': booked
            ? {[data.month + '-12']: [['09:00', '10:00', 'Test User']]} : {}}};
      } else {
        assert.equal(data.action, 'create');
        booked = true;
        body = {id: 'test-reservation', confirmedAt: new Date().toISOString()};
      }
      return {status: 200, json: async () => body};
    };
    window.eval(read('assets/js/equipment-bookings-v1.js'));
    await new Promise(setImmediate);
    const form = window.document.getElementById('bk-new');
    const value = window.document.getElementById('bk-month').value;
    for (const [key, field] of Object.entries({day: value + '-12', start: '09:00',
      end: '10:00', owner: 'Test User', phone: '123456789', pin: '9876'})) {
      form.elements.namedItem(key).value = field;
    }
    form.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}));
    await new Promise(setImmediate);
    assert.deepEqual(calls, ['calendar', 'create', 'calendar']);
    assert.match(window.document.getElementById('bk-receipt').textContent, /预约成功|Booking confirmed/);
    assert.match(window.document.getElementById('bk-slots').textContent, /Test User/);
  });

  test(lang + ': missing Outlook endpoint disables bookings without a fallback request', async t => {
    const dom = await page(lang, '');
    t.after(() => dom.window.close());
    const {window} = dom;
    let requests = 0;
    window.fetch = () => { requests++; throw new Error('Unexpected network request'); };
    window.eval(read('assets/js/equipment-bookings-v1.js'));
    await new Promise(setImmediate);
    assert.equal(requests, 0);
    assert.equal(window.document.querySelector('#bk-new button[type="submit"]').disabled, true);
    assert.match(window.document.getElementById('bk-snapshot').textContent, /尚未配置|not configured/);
  });
}
