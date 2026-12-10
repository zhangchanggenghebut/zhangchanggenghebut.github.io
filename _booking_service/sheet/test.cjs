'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const {once} = require('node:events');
const {spawn,spawnSync} = require('node:child_process');
const {randomBytes,randomUUID,createHmac} = require('node:crypto');

test('Shared booking sheet over HTTP: roles, persistence, overlap, migration and privacy', async t=>{
  const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'mags-sheet-'));
  t.after(()=>fs.rmSync(workspace,{recursive:true,force:true}));
  const pub=path.join(workspace,'public');
  for(const name of ['assets/css','assets/js']) fs.mkdirSync(path.join(pub,name),{recursive:true});
  for(const name of ['sheet.html','sheet-en.html']) fs.writeFileSync(path.join(pub,name),'<section id="mags-sheet" data-live="false"></section>');
  for(const name of ['assets/css/booking-sheet.css','assets/js/booking-sheet.js','assets/js/booking-sheet-client.js']) fs.writeFileSync(path.join(pub,name),'/* fixture */');
  fs.writeFileSync(path.join(pub,'do-not-serve.txt'),'test');
  const probe=net.createServer();
  probe.listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=String(probe.address().port);
  await new Promise(resolve=>probe.close(resolve));
  const origin='http://127.0.0.1:'+port;
  const env={...process.env,PORT:port,BOOKING_BIND:'127.0.0.1',BOOKING_ORIGIN:origin,BOOKING_DATA_DIR:path.join(workspace,'data'),BOOKING_PUBLIC_DIR:pub,BOOKING_SECRET:randomBytes(32).toString('hex'),BOOKING_ADMIN:'8338',BOOKING_READ_ONLY:'false',BOOKING_TRUST_LOOPBACK_PROXY:'false'};
  let child;
  async function boot(readonly=false) {
    child=spawn(process.execPath,[path.join(__dirname,'server.cjs')],{env:{...env,BOOKING_READ_ONLY:String(readonly)},stdio:['ignore','pipe','inherit']});
    await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('Server exited before listening.');})]);
  }
  async function stop() {
    if (!child || child.exitCode!==null) return;
    const exited=once(child,'exit');
    child.kill();
    await exited;
    child=null;
  }
  t.after(stop);
  const post=async (action,values={},headers={})=>{
    const resp=await fetch(origin+'/api/bookings',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...headers},body:JSON.stringify({action,...values})});
    return {status:resp.status,body:await resp.json()};
  };
  const sample={device:'weak-field',day:'2028-03-08',start:'09:00',end:'10:00',owner:'Example A',phone:'00000000000',location:'',notes:'private example',pin:'5062'};
  const query={device:sample.device,month:sample.day.slice(0,7)};
  const lookup={device:sample.device,day:sample.day,start:sample.start,end:sample.end};
  // Verify the preexisting migration format, including preservation of a legacy PIN.
  const legacyId=randomUUID(), legacyPin='1743';
  const legacy={id:legacyId,device:'sps',day:sample.day,start:'14:00',end:'15:00',owner:'Legacy',phone:null,location:'',notes:'',revision:4,verifier:createHmac('sha256',env.BOOKING_SECRET).update('pin:'+legacyId+':'+legacyPin).digest('hex')};
  const snapshot={count:1,version:1,records:[legacy],keyCheck:createHmac('sha256',env.BOOKING_SECRET).update('HEBUT equipment booking cutover v1').digest('hex')};
  for(const flag of ['--check','--apply','--apply','--verify']) {
    const r=spawnSync(process.execPath,[path.join(__dirname,'import.cjs'),flag],{env,input:JSON.stringify(snapshot),encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
  }

  await boot();
  const html=await (await fetch(origin+'/sheet-en.html?device=sps')).text();
  assert.match(html,/data-same-origin="true"/);
  assert.match(html,/data-live="true"/);
  assert.equal((await fetch(origin+'/do-not-serve.txt')).status,404);
  assert.equal((await post('calendar',query,{Origin:'https://different.example'})).status,403);
  assert.equal((await post('calendar',query,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await post('calendar',{padding:'a'.repeat(11000)})).status,413);
  assert.equal((await post('unlock',{id:legacyId,pin:legacyPin})).status,200);
  const pair=[sample,{...sample,pin:'7624',owner:'Example B'}];
  const results=await Promise.all(pair.map(row=>post('create',row)));
  assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  const winner=results.findIndex(r=>r.status===201);
  const owner=pair[winner],id=results[winner].body.id;
  await stop();
  await boot();
  const publicData=(await post('calendar',query)).body;
  assert.deepEqual(publicData.devices[sample.device][sample.day],[[sample.start,sample.end,owner.owner]]);
  const publicText=JSON.stringify(publicData);
  for(const v of [owner.pin,owner.phone,owner.notes,legacyId,id,'verifier','token']) assert(!publicText.includes(v));
  assert.equal((await post('unlock',{...lookup,pin:'6248'})).status,403);
  const token=(await post('unlock',{...lookup,pin:owner.pin})).body.token;
  assert.equal((await post('read',{id,token})).body.phone,owner.phone);
  assert.equal((await post('list',{...query,token})).status,403);
  const adjacent=await post('create',{...sample,start:'10:00',end:'11:30'});
  assert.equal(adjacent.status,201);
  assert.equal((await post('edit',{...owner,id,token,revision:1,end:'10:05'})).status,409);
  assert.equal((await post('cancel',{id:adjacent.body.id,token,revision:1})).status,403);
  assert.equal((await post('edit',{...owner,id,token,revision:1,start:'08:30'})).status,200);
  assert.equal((await post('cancel',{id,token,revision:1})).status,409);
  assert.equal((await post('cancel',{id,token,revision:2})).status,200);
  assert.equal((await post('admin-login',{pin:'1214'})).status,403);
  const admin=(await post('admin-login',{pin:env.BOOKING_ADMIN})).body.token;
  assert.equal((await post('list',{month:query.month,token:admin})).body.items.length,2);
  assert.equal((await post('edit',{...sample,start:'13:30',end:'14:00',id:adjacent.body.id,token:admin,revision:1})).status,200);
  assert.equal((await post('cancel',{id:adjacent.body.id,token:admin,revision:2})).status,200);
  await stop();
  await boot(true);
  assert.equal((await post('create',sample)).status,503);
  assert.deepEqual((await post('calendar',query)).body.devices[sample.device],{});
  assert.equal((await post('unlock',{id:legacyId,pin:legacyPin})).status,200);
  await stop();
});
