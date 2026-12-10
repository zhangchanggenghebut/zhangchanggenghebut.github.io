'use strict';

const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');

const devices = ['weak-field', 'sps', 'evico', 'rotating', 'nanomoke', 'vibrometer', 'ppms'];
const records = 'mags_booking_records';
const days = 'mags_booking_days';
const limits = 'mags_booking_limits';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const conflict = '时段已被占用，请换一个时段。';
const stale = '预约已更新，请刷新后重试。';

class BookingError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function fail(status, message) { throw new BookingError(status, message); }
function sign(secret, value) { return createHmac('sha256', secret).update(value).digest('hex'); }
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function validSlot(v) {
  if (!devices.includes(v.device) || typeof v.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.day)) return false;
  const date = new Date(v.day + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === v.day &&
    typeof v.start === 'string' && timePattern.test(v.start) &&
    typeof v.end === 'string' && timePattern.test(v.end) && v.start < v.end;
}
function publicName(owner) {
  const name = owner.trim().replace(/\s+/g, ' ');
  return /@|\d(?:[ ()+.\-]*\d){6}/.test(name) ? '—' : name;
}
function details(v, allowMissingPhone = false) {
  if (!validSlot(v)) fail(400, '请填写姓名、日期和有效的起止时间。');
  const out = { device: v.device, day: v.day, start: v.start, end: v.end };
  for (const [k, max] of Object.entries({ owner: 80, notes: 1000, location: 120 })) {
    if (typeof v[k] !== 'string' || v[k].length > max) fail(400, '预约信息格式有误。');
    out[k] = v[k].trim();
  }
  if (!out.owner) fail(400, '请填写姓名、日期和有效的起止时间。');
  const phone = typeof v.phone === 'string' ? v.phone.trim() : '';
  if (!(allowMissingPhone && !phone) && (!/^[+\d() .-]{3,40}$/.test(phone) || phone.replace(/\D/g, '').length < 3))
    fail(400, '请填写有效的电话号码，可包含国际区号。');
  return { ...out, phone: phone || null };
}
function verified(result) {
  if (result?.code) throw Object.assign(new Error('Cloud database request failed'), { code: result.code });
  return result;
}
async function get(db, collection, key, source = db) {
  // Use an indexed list query. CloudBase's single-document REST endpoint returns
  // 404 on first use, while this query returns an empty list in the same transaction.
  const result = await source.collection(collection).where({ _id: db.command.in([key]) }).limit(1).get();
  return verified(result).data[0];
}
async function put(source, collection, key, data) {
  verified(await source.collection(collection).doc(key).set(data));
}
async function remove(source, collection, key) {
  verified(await source.collection(collection).doc(key).remove());
}
function dayId(row) { return row.day + '~' + row.device; }
async function bucket(db, row, source = db) {
  const doc = await get(db, days, dayId(row), source);
  if (doc && (!Array.isArray(doc.slots) || doc.device !== row.device || doc.day !== row.day))
    throw new Error('Invalid booking index');
  return { day: row.day, device: row.device, slots: doc?.slots || [] };
}
async function saveBucket(tx, doc) {
  if (doc.slots.length) await put(tx, days, dayId(doc), doc);
  else await remove(tx, days, dayId(doc));
}

// The private record and the common device/day document are committed atomically.
// Concurrent bookings for the same period must both write this document. The SDK
// retries on transaction conflict, re-reading the latest occupied intervals.
async function mutate(db, action, v, secret) {
  const id = action === 'create' ? randomUUID() : v.id;
  return db.runTransaction(async tx => {
    let previous, oldBucket;
    if (action !== 'create') {
      previous = await get(db, records, id, tx);
      if (!previous) fail(404, '这条预约已取消。');
      if (previous.revision !== v.revision) fail(409, stale);
      oldBucket = await bucket(db, previous, tx);
      const index = oldBucket.slots.findIndex(slot => slot.id === id);
      if (index < 0) throw new Error('Missing booking index');
      oldBucket.slots = oldBucket.slots.filter(slot => slot.id !== id);
    }
    if (action === 'cancel') {
      await saveBucket(tx, oldBucket);
      await remove(tx, records, id);
      return;
    }

    const row = details(previous ? { ...v, device: previous.device } : v, previous?.phone === null);
    const sameDay = previous && dayId(previous) === dayId(row);
    const nextBucket = sameDay ? oldBucket : await bucket(db, row, tx);
    if (nextBucket.slots.some(slot => slot.start < row.end && slot.end > row.start)) fail(409, conflict);
    nextBucket.slots.push({ id, start: row.start, end: row.end, owner: publicName(row.owner) });
    nextBucket.slots.sort((a, b) => a.start.localeCompare(b.start));
    if (oldBucket && !sameDay) await saveBucket(tx, oldBucket);
    await saveBucket(tx, nextBucket);
    await put(tx, records, id, {
      ...row, revision: previous ? previous.revision + 1 : 1,
      verifier: previous ? previous.verifier : sign(secret, 'pin:' + id + ':' + v.pin)
    });
  }).then(() => ({ id, confirmedAt: new Date().toISOString() }));
}

async function limit(db, secret, scope, maximum, now) {
  const key = sign(secret, 'limit:' + scope);
  const allowed = await db.runTransaction(async tx => {
    const doc = await get(db, limits, key, tx);
    const active = doc && doc.expires > now;
    if (active && doc.count >= maximum) return false;
    await put(tx, limits, key, { count: active ? doc.count + 1 : 1, expires: active ? doc.expires : now + 900 });
    return true;
  });
  if (!allowed) fail(429, '尝试过于频繁，请在 15 分钟后重试。');
}

async function authorize(db, secret, adminPin, v, who, now) {
  if (typeof v.pin !== 'string' || !/^\d{4}$/.test(v.pin)) fail(400, '请输入 4 位数字码。');
  await limit(db, secret, 'auth:' + who, 12, now);
  let scope = 'admin';
  let ok;
  if (v.action === 'admin-login') {
    await limit(db, secret, 'target:admin', 30, now);
    ok = same(v.pin, adminPin);
  } else {
    if (v.id !== undefined) {
      if (!uuid.test(v.id)) fail(400, '请选择预约。');
      scope = v.id;
    } else {
      if (!validSlot(v)) fail(400, '请选择预约。');
      const doc = await bucket(db, v);
      scope = doc.slots.find(slot => slot.start === v.start && slot.end === v.end)?.id;
    }
    if (!scope) fail(403, '管理码或预约码不正确。');
    await limit(db, secret, 'target:' + scope, 12, now);
    const row = await get(db, records, scope);
    ok = same(row?.verifier, sign(secret, 'pin:' + scope + ':' + v.pin));
  }
  if (!ok) fail(403, '管理码或预约码不正确。');
  const claims = scope + '.' + (now + 900);
  const token = claims + '.' + sign(secret, 'session:' + claims);
  return scope === 'admin' ? { token } : { id: scope, token };
}
function session(secret, token, now) {
  const [scope, exp, sig, ...extra] = typeof token === 'string' ? token.split('.') : [];
  if (extra.length || (scope !== 'admin' && !uuid.test(scope)) || !/^\d+$/.test(exp) ||
      Number(exp) <= now || !same(sig, sign(secret, 'session:' + scope + '.' + exp)))
    fail(403, '请重新验证管理码或预约码。');
  return scope;
}
async function scanDays(db, first, last) {
  const rows = [];
  const upper = last + '-31~\uffff';
  let cursor;
  for (;;) {
    const lower = cursor ? db.command.gt(cursor) : db.command.gte(first + '-01~');
    const result = verified(await db.collection(days).where({ _id: lower.and(db.command.lte(upper)) })
      .orderBy('_id', 'asc').limit(100).get());
    rows.push(...result.data);
    if (result.data.length < 100) return rows;
    cursor = result.data[result.data.length - 1]._id;
  }
}
function monthOffset(time, delta) {
  const bj = new Date(time + 8 * 3600000);
  return new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth() + delta, 1)).toISOString().slice(0, 7);
}
async function calendar(db, v) {
  const at = new Date();
  if ((v.month !== undefined && !monthPattern.test(v.month)) ||
      (v.device !== undefined && !devices.includes(v.device))) fail(400, '请选择设备和月份。');
  const firstMonth = v.month || monthOffset(at.getTime(), -1);
  const lastMonth = v.month || monthOffset(at.getTime(), 6);
  const byDevice = Object.fromEntries((v.device ? [v.device] : devices).map(id => [id, {}]));
  for (const doc of await scanDays(db, firstMonth, lastMonth)) {
    if (!Object.hasOwn(byDevice, doc.device)) continue;
    byDevice[doc.device][doc.day] = doc.slots.map(s => [s.start, s.end, publicName(s.owner || '')]);
  }
  return { version: 2, updatedAt: at.toISOString(), firstMonth, lastMonth, devices: byDevice };
}
function managedRow(row) {
  return Object.fromEntries([['id', row._id], ...['device','day','start','end','owner','phone','location','notes','revision']
    .map(key => [key, row[key]])]);
}
async function adminList(db, month) {
  if (!monthPattern.test(month)) fail(400, '请选择月份。');
  const ids = (await scanDays(db, month, month)).flatMap(doc => doc.slots.map(slot => slot.id));
  const rows = [];
  for (let i = 0; i < ids.length; i += 20) {
    const result = verified(await db.collection(records).where({ _id: db.command.in(ids.slice(i, i + 20)) }).limit(20).get());
    rows.push(...result.data.filter(row => row.day.slice(0,7) === month).map(managedRow));
  }
  rows.sort((a,b) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start) || a.device.localeCompare(b.device));
  return { items: rows };
}

async function serve(db, v, env, who) {
  try {
    if (!v || typeof v !== 'object' || Array.isArray(v) || Buffer.byteLength(JSON.stringify(v)) > 10000)
      fail(400, '请求格式错误。');
    if (v.action === 'calendar') return { status: 200, body: await calendar(db, v) };
    const secret = env.BOOKING_SECRET;
    if (typeof secret !== 'string' || secret.length < 16 || !/^\d{4}$/.test(env.BOOKING_ADMIN || '')) fail(503, '预约服务配置中。');
    const now = Math.floor(Date.now() / 1000);
    const mutation = ['create', 'edit', 'cancel'].includes(v.action);
    if (mutation && env.BOOKING_READ_ONLY === 'true') fail(503, '预约服务暂时只读，请稍后再试。');
    if (v.action === 'create') {
      if (typeof v.pin !== 'string' || !/^\d{4}$/.test(v.pin)) fail(400, '请输入 4 位数字预约码。');
      await limit(db, secret, 'new:' + who, 40, now);
      return { status: 201, body: await mutate(db, v.action, v, secret) };
    }
    if (v.action === 'unlock' || v.action === 'admin-login')
      return { status: 200, body: await authorize(db, secret, env.BOOKING_ADMIN, v, who, now) };
    const scope = session(secret, v.token, now);
    if (v.action === 'list' && scope === 'admin') return { status: 200, body: await adminList(db, v.month) };
    if (!uuid.test(v.id) || (scope !== 'admin' && scope !== v.id)) fail(403, '此码不能管理该预约。');
    if (v.action === 'read') {
      const row = await get(db, records, v.id);
      if (!row) fail(404, '这条预约已取消。');
      return { status: 200, body: managedRow(row) };
    }
    if (!mutation) fail(400, '未知操作。');
    return { status: 200, body: await mutate(db, v.action, v, secret) };
  } catch (error) {
    return error instanceof BookingError
      ? { status: error.status, body: { error: error.message } }
      : { status: 503, body: { error: '服务暂时不可用，请重试。' } };
  }
}

let app;
exports.main = async function main(event, context) {
  const cloudbase = require('@cloudbase/node-sdk');
  app ||= cloudbase.init({ env: cloudbase.SYMBOL_DEFAULT_ENV });
  // Only CloudBase-injected context is trusted for the request budget, never an event field.
  const ctx = cloudbase.getCloudbaseContext(context);
  const who = ctx.TCB_SOURCE_IP || ctx.TCB_UUID || 'unidentified';
  return serve(app.database(), event, process.env, who);
};
exports.serve = serve;
