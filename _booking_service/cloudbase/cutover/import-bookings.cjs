'use strict';

const {createHmac, timingSafeEqual} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');

const devices = new Set(['evico','rotating','nanomoke','weak-field','vibrometer','sps','ppms']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex = /^[0-9a-f]{64}$/;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const fields = ['device','day','start','end','owner','phone','location','notes','revision','verifier'];
const proofMessage = 'HEBUT equipment booking cutover v1';
const recordsCollection = 'mags_booking_records', daysCollection = 'mags_booking_days';

class MigrationError extends Error {}
function requireCondition(ok, message) {
  if (!ok) throw new MigrationError(message);
}
function loadSnapshot(manifest, secret) {
  requireCondition(manifest && manifest.version === 1 && Array.isArray(manifest.records) &&
    manifest.records.length === manifest.count, 'Incomplete source snapshot.');
  requireCondition(typeof secret === 'string' && secret.length > 0 &&
    typeof manifest.keyCheck === 'string' && hex.test(manifest.keyCheck), 'Source key proof is missing.');
  const proof = createHmac('sha256', secret).update(proofMessage).digest();
  requireCondition(timingSafeEqual(proof, Buffer.from(manifest.keyCheck, 'hex')),
    'The configured verifier key does not match the frozen source.');

  const records = new Map(), days = new Map();
  for (const row of manifest.records) {
    requireCondition(row && typeof row.id === 'string' && uuid.test(row.id) && !records.has(row.id),
      'Duplicate or invalid source identifier.');
    const date = new Date(row.day + 'T00:00:00Z');
    requireCondition(devices.has(row.device) && typeof row.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.day) &&
      Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === row.day &&
      clock.test(row.start) && clock.test(row.end) && row.start < row.end, 'Invalid source slot.');
    requireCondition(typeof row.owner === 'string' && row.owner.trim().length > 0 && row.owner.length <= 80 &&
      (typeof row.phone === 'string' || row.phone === null) &&
      typeof row.notes === 'string' && typeof row.location === 'string' && Number.isSafeInteger(row.revision) &&
      row.revision >= 1 && typeof row.verifier === 'string' && hex.test(row.verifier), 'Incomplete private source record.');
    records.set(row.id, Object.fromEntries(fields.map(field => [field,row[field]])));
    const dayKey = row.day + '~' + row.device;
    if (!days.has(dayKey)) days.set(dayKey, {day:row.day, device:row.device, slots:[]});
    days.get(dayKey).slots.push({id:row.id,start:row.start,end:row.end,owner:row.owner});
  }
  for (const day of days.values()) {
    day.slots.sort((a,b) => a.start.localeCompare(b.start));
    for (let i = 1; i < day.slots.length; i++) {
      requireCondition(day.slots[i-1].end <= day.slots[i].start, 'Conflicting source slots.');
    }
  }
  return {records, days};
}
function equalPrivate(row, expected) {
  return row && fields.every(field => row[field] === expected[field]);
}
function safeIndex(existing, expected) {
  if (!existing) return [];
  requireCondition(existing.day === expected.day && existing.device === expected.device &&
    Array.isArray(existing.slots), 'Invalid target index.');
  const wanted = new Map(expected.slots.map(slot => [slot.id, slot]));
  const seen = new Set();
  for (const slot of existing.slots) {
    requireCondition(slot && !seen.has(slot.id) && isDeepStrictEqual(slot,wanted.get(slot.id)),
      'Target index diverged from the frozen source. No conflicting document was overwritten.');
    seen.add(slot.id);
  }
  return existing.slots;
}
function sdkResult(result) {
  if (result.code) throw new MigrationError('CloudBase denied or failed a database operation.');
  return result;
}
async function loadDoc(db, collection, id) {
  // An indexed list query returns [] for first use, including inside a transaction.
  const found = await collection.where({_id: db.command.in([id])}).limit(1).get();
  return sdkResult(found).data[0];
}
async function verifySnapshot(db, snapshot, partial) {
  const records = db.collection(recordsCollection), days = db.collection(daysCollection);
  let present = 0, indexedDays = 0;
  for (const [id, expected] of snapshot.records) {
    const row = await loadDoc(db,records,id);
    if (row) {
      requireCondition(equalPrivate(row,expected), 'Target private record differs from the frozen source.');
      present++;
    }
  }
  for (const [id, expected] of snapshot.days) {
    const doc = await loadDoc(db,days,id);
    if (doc) {
      const slots = safeIndex(doc,expected);
      if (!partial) requireCondition(slots.length === expected.slots.length, 'Incomplete target index.');
      indexedDays++;
    }
  }
  requireCondition(sdkResult(await records.count()).total === present && sdkResult(await days.count()).total === indexedDays,
    'Target has additional records or indexes. Use an isolated migration target.');
  if (!partial) {
    requireCondition(present === snapshot.records.size && indexedDays === snapshot.days.size, 'Incomplete target collections.');
  }
}
async function importSnapshot(db,snapshot) {
  await verifySnapshot(db,snapshot,true);
  for (const [dayKey,day] of snapshot.days) {
    for (const slot of day.slots) {
      await db.runTransaction(async transaction => {
        const records = transaction.collection(recordsCollection), days = transaction.collection(daysCollection);
        const row = await loadDoc(db,records,slot.id);
        const dayDoc = await loadDoc(db,days,dayKey);
        const slots = safeIndex(dayDoc,day);
        const expected = snapshot.records.get(slot.id);
        requireCondition(!row || equalPrivate(row,expected), 'Target changed during import.');
        if (!row) sdkResult(await records.doc(slot.id).set(expected));
        if (!slots.some(item => item.id === slot.id)) {
          const sorted = [...slots,slot].sort((a,b) => a.start.localeCompare(b.start));
          sdkResult(await days.doc(dayKey).set({day:day.day,device:day.device,slots:sorted}));
        }
      });
    }
  }
  await verifySnapshot(db,snapshot,false);
}

async function main() {
  const mode = process.argv[2] || '--check';
  requireCondition(['--check','--verify','--apply'].includes(mode), 'Use --check, --verify or --apply.');
  requireCondition(!process.stdin.isTTY, 'Pipe the private source snapshot through standard input.');
  const chunks = [];
  for await (const data of process.stdin) chunks.push(data);
  const snapshot = loadSnapshot(JSON.parse(Buffer.concat(chunks).toString('utf8')),process.env.BOOKING_SECRET);
  if (mode !== '--check') {
    requireCondition(Boolean(process.env.CLOUDBASE_ENV_ID), 'Specify the isolated destination environment in CLOUDBASE_ENV_ID.');
    const requireFromFunction = require('node:module').createRequire(require.resolve('../function/package.json'));
    const cloudbase = requireFromFunction('@cloudbase/node-sdk');
    const db = cloudbase.init({env:process.env.CLOUDBASE_ENV_ID, region:process.env.CLOUDBASE_REGION}).database();
    if (mode === '--apply') await importSnapshot(db,snapshot);
    else await verifySnapshot(db,snapshot,false);
  }
  console.log('Verified %d reservations across %d device-days.',snapshot.records.size,snapshot.days.size);
}
if (require.main === module) main().catch(error => {
  console.error(error instanceof MigrationError ? error.message : 'Import or verification failed. No private fields were logged.');
  process.exitCode = 1;
});
module.exports = {loadSnapshot,importSnapshot,verifySnapshot};
