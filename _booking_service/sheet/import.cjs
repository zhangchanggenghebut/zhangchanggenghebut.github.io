'use strict';
const {loadSnapshot,importSnapshot,verifySnapshot} = require('../cloudbase/cutover/import-bookings.cjs');
const {openStore} = require('./sqlite.cjs');
async function main() {
  process.umask(0o077);
  const mode=process.argv[2];
  if (!['--check','--apply','--verify'].includes(mode) || process.stdin.isTTY) throw Error('Provide a frozen private export via stdin and choose --check, --apply or --verify.');
  const chunks=[];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const snapshot=loadSnapshot(JSON.parse(Buffer.concat(chunks).toString('utf8')),process.env.BOOKING_SECRET);
  if (mode!=='--check') {
    const db=openStore(process.env.BOOKING_DATA_DIR,process.env.BOOKING_PUBLIC_DIR);
    try {
      if (mode==='--apply') await importSnapshot(db,snapshot);
      else await verifySnapshot(db,snapshot,false);
    } finally {db.close();}
  }
  console.log('Validated %d records across %d device-days.',snapshot.records.size,snapshot.days.size);
}
main().catch(()=>{console.error('Validation, import or verification failed. Check the key, source export and isolated target.');process.exitCode=1;});
