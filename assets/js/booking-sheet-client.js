(() => {
'use strict';
// CloudBase standard HTTP API. Only the public environment configuration is embedded.
// https://docs.cloudbase.net/http-api/auth/auth-sign-in-anonymously
// https://docs.cloudbase.net/http-api/functions/functions-post
function createCloudBookingClient(root, tr){
 const env=root.dataset.cloudEnv||'', fn=root.dataset.cloudFunction||'equipment-booking';
 const valid=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(env)&&/^[a-zA-Z][a-zA-Z0-9_-]{0,59}$/.test(fn);
 const origin='https://'+env+'.api.tcloudbasegateway.com';
 let identity='',access='',expires=0,pendingLogin=null;
 function deviceId(){
  if(identity)return identity;
  const storageKey='mags:cloudbase:device:'+env;
  try{identity=localStorage.getItem(storageKey)||''}catch{}
  if(!/^[a-f0-9-]{36}$/.test(identity)){
   identity=crypto.randomUUID();
   try{localStorage.setItem(storageKey,identity)}catch{}
  }
  return identity;
 }
 async function signIn(){
  if(!valid)throw Error('Invalid CloudBase configuration');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
   const headers={'Content-Type':'application/json','x-device-id':deviceId()};
   if(root.dataset.cloudPublicKey)headers.Authorization='Bearer '+root.dataset.cloudPublicKey;
   const response=await fetch(origin+'/auth/v1/signin/anonymously',{method:'POST',headers,body:'{}',credentials:'omit',redirect:'error',cache:'no-store',signal:controller.signal});
   const auth=await response.json();
   if(!response.ok||typeof auth.access_token!=='string'||!auth.access_token)throw Error('Anonymous login failed');
   access=auth.access_token;
   expires=Date.now()+Math.max(0,(Number(auth.expires_in)||300)-30)*1000;
   return access;
  }finally{clearTimeout(timer)}
 }
 async function bearer(){
  if(access&&Date.now()<expires)return access;
  if(!pendingLogin)pendingLogin=signIn().finally(()=>{pendingLogin=null});
  return pendingLogin;
 }
 return async function callFunction(data,signal){
  let token;
  try{token=await bearer()}catch{
   const error=Error(tr('未能连接国内预约服务，此操作尚未提交。请稍后重试。','Could not connect to the booking service. This request was not submitted. Please try again later.'));
   error.beforeSubmit=true;throw error;
  }
  const response=await fetch(origin+'/v1/functions/'+fn,{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(data),signal});
  if(response.status===401&&access===token){access='';expires=0}
  if(!response.ok){const error=Error(tr('国内预约服务未能处理请求。','The booking service could not process the request.'));error.status=response.status;throw error}
  const wire=await response.json();
  const packet=[wire,wire?.data,wire?.result].find(item=>Number.isInteger(item?.status)&&item.status>=200&&item.status<600&&item.body&&typeof item.body==='object');
  if(!packet)throw Error('Invalid cloud function response');
  return packet;
 };
}
window.createMagsCloudBookingClient = createCloudBookingClient;

const root = document.getElementById('mags-sheet');
if (!root) return;
const tr = (zh, en) => root.dataset.lang === 'en' ? en : zh;
const sameOrigin = root.dataset.sameOrigin === 'true';
const cloudConfigured = /^[a-z0-9][a-z0-9-]*$/.test(root.dataset.cloudEnv || '');
const ready = () => root.dataset.live === 'true' && (sameOrigin || cloudConfigured);
const cloud = !sameOrigin && ready() ? createCloudBookingClient(root, tr) : null;

async function call(data) {
  if (!ready()) throw Error(tr('预约表尚未开放保存。', 'Saving is not enabled on this sheet.'));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    let result;
    if (sameOrigin) {
      const response = await fetch('/api/bookings', {
        method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
        headers: {'Content-Type': 'application/json', Accept: 'application/json'},
        body: JSON.stringify(data), cache: 'no-store', signal: controller.signal
      });
      result = {status: response.status, body: await response.json()};
    } else {
      result = await cloud(data, controller.signal);
    }
    if (result.status < 200 || result.status >= 300) {
      const error = new Error(result.body?.error || tr('请求未完成。', 'The request was not completed.'));
      error.status = result.status;
      throw error;
    }
    return result.body;
  } finally {
    clearTimeout(timer);
  }
}

const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function readRows(data, device, month, live) {
  if (![1, 2].includes(data?.version) || !Number.isFinite(Date.parse(data.updatedAt)) ||
      !monthPattern.test(data.firstMonth) || !monthPattern.test(data.lastMonth) ||
      month < data.firstMonth || month > data.lastMonth ||
      (live && (month !== data.firstMonth || month !== data.lastMonth))) {
    throw Error('No published calendar for this month');
  }
  if (!data.devices || !Object.hasOwn(data.devices, device)) throw Error('Unknown equipment');
  const days = data.devices[device];
  if (!days || typeof days !== 'object' || Array.isArray(days)) throw Error('Invalid equipment calendar');
  const rows = [];
  for (const [day, intervals] of Object.entries(days)) {
    if (!day.startsWith(month + '-')) continue;
    const d = new Date(day + 'T00:00:00Z');
    if (!Array.isArray(intervals) || !Number.isFinite(d.valueOf()) ||
        d.toISOString().slice(0, 10) !== day) throw Error('Invalid day');
    for (const interval of intervals) {
      if (!Array.isArray(interval) || interval.length !== data.version + 1) throw Error('Invalid booking');
      const [start, end, owner] = interval;
      if (!clock.test(start) || (!clock.test(end) && end !== '24:00') || start >= end ||
          (owner != null && typeof owner !== 'string')) throw Error('Invalid booking');
      rows.push({device, day, start, end, owner: owner || ''});
    }
  }
  rows.sort((a, b) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start));
  return {rows, updatedAt: data.updatedAt};
}

async function snapshot(device, month) {
  if (!monthPattern.test(month)) throw Error('Invalid month');
  if (ready()) return readRows(await call({action: 'calendar', device, month}), device, month, true);
  const url = new URL(root.dataset.snapshotUrl, location.href);
  if (url.origin !== location.origin) throw Error('Invalid snapshot origin');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, {mode: 'same-origin', credentials: 'omit', redirect: 'error',
      cache: 'no-store', signal: controller.signal});
    if (!response.ok) throw Error('Published calendar unavailable');
    return readRows(await response.json(), device, month, false);
  } finally {
    clearTimeout(timer);
  }
}

window.MagsSheet = Object.freeze({ready, call, snapshot});
})();
