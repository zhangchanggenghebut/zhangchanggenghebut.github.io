'use strict';

const TOKEN_URL = 'https://accounts.feishu.cn/oauth/v3/token';
const RECORDS_API = 'https://open.feishu.cn/open-apis/bitable/v1/apps';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BEIJING_OFFSET = 8 * 3600 * 1000;

class BookingError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function parseBeijingTime(text) {
  const match = typeof text === 'string' &&
    /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?\+08:00$/.exec(text);
  if (!match) throw new BookingError(400, 'INVALID_TIME');
  const stamp = Date.parse(text);
  const expected = match[1] + ':' + (match[2] || '00') + '.' + (match[3] || '').padEnd(3, '0') + 'Z';
  if (!Number.isFinite(stamp) || new Date(stamp + BEIJING_OFFSET).toISOString() !== expected) {
    throw new BookingError(400, 'INVALID_TIME');
  }
  return stamp;
}

function bookingFields(body, columns, now) {
  if (!body || body.device !== 'weak-field' || typeof body.request_id !== 'string' || !UUID_V4.test(body.request_id)) {
    throw new BookingError(400, 'INVALID_REQUEST');
  }
  const start = parseBeijingTime(body.start_at);
  const end = parseBeijingTime(body.end_at);
  if (start <= now || end <= start) throw new BookingError(400, 'INVALID_TIME_RANGE');
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name) ||
      !/^[+()\d .-]{3,40}$/.test(phone) || phone.replace(/\D/g, '').length < 3) {
    throw new BookingError(400, 'INVALID_CONTACT');
  }
  // Calendar cards show only the primary field until a visitor opens the record.
  const sameDay = body.start_at.slice(0, 10) === body.end_at.slice(0, 10);
  function displayTime(stamp) {
    const iso = new Date(stamp + BEIJING_OFFSET).toISOString();
    let localTime = iso.slice(11, 16);
    if (stamp % 60000) localTime = iso.slice(11, 23).replace(/\.000$/, '');
    return sameDay ? localTime : iso.slice(0, 10) + ' ' + localTime;
  }
  const title = name + ' ' + displayTime(start) + '–' + displayTime(end);
  return { [columns.name]: title, [columns.start]: start, [columns.end]: end, [columns.phone]: phone };
}

function createBookingService({env = process.env, fetchImpl = fetch, now = Date.now} = {}) {
  const columns = {
    name: env.FEISHU_NAME_FIELD || 'Text', start: env.FEISHU_START_FIELD || 'Date',
    end: env.FEISHU_END_FIELD || 'Date 2', phone: env.FEISHU_PHONE_FIELD || 'Phone Number',
  };
  let cachedToken = '', expiresAt = 0, tokenRequest;

  async function refreshToken() {
    const response = await fetchImpl(TOKEN_URL, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({
        grant_type: 'client_credentials', client_id: env.FEISHU_APP_ID, client_secret: env.FEISHU_APP_SECRET,
      }),
    });
    const token = await response.json();
    if (!response.ok || typeof token.access_token !== 'string' || !token.access_token ||
        !Number.isFinite(token.expires_in) || token.expires_in <= 0) {
      throw new BookingError(503, 'BOOKING_UNAVAILABLE');
    }
    cachedToken = token.access_token;
    expiresAt = now() + Math.max(0, token.expires_in - 60) * 1000;
    return cachedToken;
  }

  async function getToken() {
    if (cachedToken && now() < expiresAt) return cachedToken;
    if (!tokenRequest) tokenRequest = refreshToken().finally(() => { tokenRequest = undefined; });
    return tokenRequest;
  }

  return async function createBooking(body) {
    const fields = bookingFields(body, columns, now());
    if (!env.FEISHU_APP_ID || !env.FEISHU_APP_SECRET || !env.FEISHU_APP_TOKEN || !env.FEISHU_TABLE_ID ||
        new Set(Object.values(columns)).size !== 4) {
      throw new BookingError(503, 'BOOKING_UNAVAILABLE');
    }
    const app = encodeURIComponent(env.FEISHU_APP_TOKEN);
    const table = encodeURIComponent(env.FEISHU_TABLE_ID);
    const url = new URL(RECORDS_API + '/' + app + '/tables/' + table + '/records');
    url.searchParams.set('client_token', body.request_id.toLowerCase());
    try {
      const token = await getToken();
      const response = await fetchImpl(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7500),
        headers: {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json; charset=utf-8'},
        body: JSON.stringify({fields}),
      });
      if (response.status === 401 && token === cachedToken) expiresAt = 0;
      const result = await response.json();
      if (result.code === 1255006) throw new BookingError(409, 'REQUEST_ID_CONFLICT');
      if (result.code === 1254072) throw new BookingError(400, 'INVALID_CONTACT');
      if (response.status === 429 || result.code === 1254290) throw new BookingError(429, 'TRY_LATER');
      const id = result.data?.record?.record_id;
      if (!response.ok || result.code !== 0 || typeof id !== 'string' || !id.trim()) {
        throw new BookingError(502, 'WRITE_UNCONFIRMED');
      }
      return {record_id: id};
    } catch (error) {
      if (error instanceof BookingError) throw error;
      // Provider errors can echo request fields. Return only fixed public error codes.
      throw new BookingError(503, 'WRITE_UNCONFIRMED');
    }
  };
}

module.exports = {BookingError, createBookingService};
