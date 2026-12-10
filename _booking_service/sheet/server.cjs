'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {isIP} = require('node:net');
const {serve} = require('../cloudbase/function/index.js');
const {openStore,contains} = require('./sqlite.cjs');

const assets = new Map([
  ['/sheet.html','text/html; charset=utf-8'], ['/sheet-en.html','text/html; charset=utf-8'],
  ['/assets/css/booking-sheet.css','text/css; charset=utf-8'],
  ['/assets/js/booking-sheet-client.js','text/javascript; charset=utf-8'],
  ['/assets/js/booking-sheet.js','text/javascript; charset=utf-8']
]);
function publicFiles(webDir) {
  const responses=new Map();
  for (const [url, type] of assets) {
    const file=fs.realpathSync(path.join(webDir,url.slice(1)));
    if (!contains(webDir,file)) throw Error('Static build file is outside BOOKING_PUBLIC_DIR.');
    let body=fs.readFileSync(file);
    if (type.startsWith('text/html')) {
      const pattern=/<section\b[^>]*\bid="mags-sheet"[^>]*>/g;
      const input=body.toString('utf8');
      const matches=input.match(pattern);
      if (matches?.length!==1 || !/\sdata-live="(?:true|false)"/.test(matches[0])) throw Error('Render the bilingual booking sheet before starting the server.');
      const root=matches[0].replace(/\sdata-same-origin="[^"]*"/g,'').replace(/\sdata-live="(?:true|false)"/,' data-live="true" data-same-origin="true"');
      body=Buffer.from(input.replace(pattern,()=>root));
    }
    responses.set(url,{type,body});
  }
  return responses;
}
function reply(res,status,body,type='application/json; charset=utf-8',head=false) {
  const bytes=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
  res.writeHead(status,{'Content-Type':type,'Content-Length':bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"});
  res.end(head?undefined:bytes);
}
function readJson(req) {
  return new Promise((resolve,reject)=>{
    const chunks=[];
    let total=0, oversize=false;
    req.on('data',chunk=>{
      total+=chunk.length;
      if (total>10000) {
        if (!oversize) {oversize=true;chunks.length=0;reject(413);}
      } else chunks.push(chunk);
    });
    req.on('end',()=>{
      if (oversize) return;
      try {resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));} catch {reject(400);}
    });
    req.on('error',()=>reject(400));
    req.on('aborted',()=>reject(400));
  });
}
function start(env) {
  process.umask(0o077);
  const origin=new URL(env.BOOKING_ORIGIN);
  const local=['localhost','127.0.0.1','[::1]'].includes(origin.hostname);
  if (origin.origin!==env.BOOKING_ORIGIN || (origin.protocol!=='https:' && !(local&&origin.protocol==='http:'))) throw Error('Set BOOKING_ORIGIN to the exact public HTTPS origin (HTTP is allowed for loopback tests).');
  if (!env.BOOKING_SECRET || env.BOOKING_SECRET.length<16 || !/^\d{4}$/.test(env.BOOKING_ADMIN||'')) throw Error('Set the private booking secret and four-digit administrator code on the server.');
  if (!['true','false'].includes(env.BOOKING_READ_ONLY)) throw Error('Explicitly set BOOKING_READ_ONLY to true or false.');
  const root=fs.realpathSync(env.BOOKING_PUBLIC_DIR);
  const files=publicFiles(root);
  const store=openStore(env.BOOKING_DATA_DIR,root);
  const host=env.BOOKING_BIND||'127.0.0.1';
  const port=Number(env.PORT||3131);
  let queue=Promise.resolve();
  const server=http.createServer({requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
    const url=req.url.split('?')[0];
    if (req.method==='GET'||req.method==='HEAD') {
      const resource=files.get(url==='/'?'/sheet.html':url);
      if (resource) return reply(res,200,resource.body,resource.type,req.method==='HEAD');
    }
    if (url!=='/api/bookings') return reply(res,404,{error:'Not found'});
    if (req.method!=='POST') return reply(res,405,{error:'POST required'});
    if (req.headers.origin!==origin.origin || req.headers['sec-fetch-site']==='cross-site') return reply(res,403,{error:'Use the booking page on this website.'});
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||'')) return reply(res,415,{error:'Use application/json.'});
    let body;
    try {body=await readJson(req);} catch(status){return reply(res,status===413?413:400,{error:'Invalid booking request.'});}
    let who=req.socket.remoteAddress||'unknown';
    const forwarded=req.headers['x-real-ip'];
    const isLocalProxy=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(who);
    if (env.BOOKING_TRUST_LOOPBACK_PROXY==='true' && isLocalProxy && typeof forwarded==='string' && isIP(forwarded)) who=forwarded;
    // Only one request may share this connection at a time, including public reads.
    // BEGIN IMMEDIATE also serializes competing writers in other service processes.
    const result=queue.then(()=>serve(store,body,env,who));
    queue=result.catch(()=>{});
    try {const packet=await result;reply(res,packet.status,packet.body);}
    catch {reply(res,503,{error:'Booking service temporarily unavailable.'});}
  });
  server.on('close',()=>queue.finally(()=>store.close()));
  server.listen(port,host,()=>console.log('Booking sheet ready on internal port',server.address().port));
  return server;
}
if(require.main===module) {
  const server=start(process.env);
  process.once('SIGTERM',()=>server.close());
  process.once('SIGINT',()=>server.close());
}
module.exports={start};
