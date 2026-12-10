(() => {
'use strict';
const root=document.getElementById('mags-booking');
if(!root) return;
const el=id=>document.getElementById('bk-'+id);
const device=root.dataset.device;
const english=root.dataset.language==='en';
const tr=(zh,en)=>english?en:zh;
const names={evico:'Evico',rotating:tr("旋转磁化测量仪","Rotating magnetization tester"),nanomoke:'NanoMOKE3',vibrometer:tr('激光测振仪','Laser vibrometer'),sps:tr('等离子火花烧结（SPS）装置','Spark Plasma Sintering (SPS) System'),ppms:'PPMS DynaCool','weak-field':tr('微弱磁场测量系统','Ultra-Weak Magnetic Field Sensing System')};
const base=root.dataset.bookingApi;
const mainland=root.dataset.provider==='cloudbase';
const outlook=root.dataset.provider==='outlook';
const liveCalendar=mainland||outlook;
const cloud=mainland?createCloudBookingClient():null;
const outlookEndpoint=outlook ? bookingEndpoint(base) : null;
function bookingEndpoint(value){
 try{
  const url=new URL(value);
  if(url.protocol==='https:' && !url.username && !url.password && !url.search && !url.hash)return url.href;
 }catch{}
 return null;
}
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dialog=el('dialog'),entry=el('new'),edit=el('edit'),month=el('month');
let slots=[],selected=null,token='',admin='',expiry=0,dayFilter='';
let availability='loading';
month.value=today.slice(0,7);
entry.elements.day.value=today;
const viewKey='mags-booking:month:'+device;
try{
 const saved=sessionStorage.getItem(viewKey);
 if(/^\d{4}-(?:0[1-9]|1[0-2])$/.test(saved))month.value=saved;
}catch{}
function rememberMonth(){try{sessionStorage.setItem(viewKey,month.value)}catch{}}
function note(msg,err=false,inside=false){
 const p=el(inside?'dialog-status':'status');p.textContent=msg;p.className=err?'bk-error':'';
}
const englishErrors={
  "尝试过于频繁，请在 15 分钟后重试。": "Too many attempts. Try again in 15 minutes.",
  "预约信息格式有误。": "Check the booking details.",
  "请填写姓名、日期和有效的起止时间。": "Enter a name, date and valid start and end times.",
  "请填写有效的电话号码，可包含国际区号。": "Enter a valid phone number. International dialing codes are accepted.",
  "请选择设备和月份。": "Select a device and month.",
  "请求来源无效。": "The request origin is invalid.",
  "内容过长。": "The input is too long.",
  "请求格式错误。": "Invalid request.",
  "预约服务配置中。": "The booking service is being configured.",
  "请输入 4 位数字预约码。": "Enter a 4-digit booking code.",
  "时段已被占用，请换一个时段。": "This time slot is already booked. Please choose another.",
  "请输入 4 位数字码。": "Enter a 4-digit code.",
  "请选择预约。": "Select a reservation.",
  "管理码或预约码不正确。": "Incorrect administrator or booking code.",
  "请重新验证管理码或预约码。": "Please verify your code again.",
  "请选择月份。": "Select a month.",
  "此码不能管理该预约。": "This code cannot manage this reservation.",
  "这条预约已取消。": "This reservation has already been cancelled.",
  "预约已更新，请刷新后重试。": "The booking has changed. Refresh and try again.",
  "未知操作。": "Unknown action.",
  "时段冲突或记录已更新，请刷新。": "Time slot conflict or booking changed. Please refresh.",
  "服务暂时不可用，请重试。": "The service is temporarily unavailable. Please try again."
};
// CloudBase standard HTTP API. Only the public environment configuration is embedded.
// https://docs.cloudbase.net/http-api/auth/auth-sign-in-anonymously
// https://docs.cloudbase.net/http-api/functions/functions-post
function createCloudBookingClient(){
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
   const error=Error(tr('未能连接国内预约服务，此操作尚未提交。可稍后重试或通过邮件申请。','Could not connect to the booking service. This request was not submitted. Try again later or request by email.'));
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
async function api(data){
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),12000);
 const changesBooking=data && ['create','edit','cancel'].includes(data.action);
 try {
  let status,body;
  if(mainland){
   ({status,body}=await cloud(data,controller.signal));
  }else if(outlook){
   if(!outlookEndpoint){
    const error=Error(tr('预约服务尚未配置，可通过邮件申请。','The booking service is not configured. You can request a booking by email.'));
    error.beforeSubmit=true;
    throw error;
   }
   const resp=await fetch(outlookEndpoint,{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
   status=resp.status;body=await resp.json();
  }else{
   const resp=await fetch(base,{method:'POST',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
   status=resp.status;body=await resp.json();
  }
  if(status<200||status>=300){
   const message=english?englishErrors[body.error]:body.error;
   const error=Error(message||tr('操作未完成。','The request could not be completed.'));
   error.status=status;
   throw error;
  }
  if(changesBooking && (typeof body?.id!=='string' || !body.id || (data.id && data.id!==body.id)))throw Error('Unconfirmed write');
  return body;
 } catch(error) {
  if(error.beforeSubmit)throw error;
  if(changesBooking && (!error.status || error.status>=500)){
   throw Error(tr('操作结果尚未确认。请先用预约时段和预约码核实，亦可邮件联系管理员再决定是否重试。','The result is unconfirmed. Verify the booking with its time and code, or contact the administrator before retrying.'));
  }
  if(!error.status)throw Error(tr('预约管理服务未响应，可稍后重试或邮件联系管理员。','The booking management service did not respond. Try again later or email the administrator.'));
  throw error;
 } finally {clearTimeout(timeout)}
}
function node(tag,txt){const e=document.createElement(tag);e.textContent=txt;return e}
function button(txt,fn){const b=node('button',txt);b.type='button';b.onclick=fn;return b}
function line(txt,b){const row=node('div','');row.className='bk-line';row.append(node('span',txt),b);return row}
function formValues(form){return Object.fromEntries(new FormData(form))}
function submit(form,fn){
 form.addEventListener('submit',async ev=>{ev.preventDefault();const b=ev.submitter||form.querySelector('button');b.disabled=true;
 if(form===entry)el('receipt').textContent='';
 try{await fn()}catch(e){
  if(form===entry){el('email-request').open=true;showReceipt(e.message,true);}
  else note(e.message,true,dialog.open);
 }finally{b.disabled=false}});
}
function showReceipt(text,error=false){
 const receipt=el('receipt');
 receipt.className=error?'bk-error':'';
 receipt.textContent=text;
 receipt.focus();
}
function emailRequest(){
 const fields=entry.elements;
 for(const key of ['day','start','end','owner']){
  if(!fields[key].reportValidity())return null;
 }
 const owner=fields.owner.value.trim();
 if(!owner||fields.start.value>=fields.end.value){
  el('mail-status').textContent=tr('请填写姓名，并确保结束时间晚于开始时间。','Enter a name and an end time later than the start time.');
  return null;
 }
 const period=fields.day.value+' '+fields.start.value+'–'+fields.end.value;
 const subject=tr('设备预约申请','Equipment booking request')+' · '+names[device]+' · '+fields.day.value;
 const body=tr('设备：','Equipment: ')+names[device]+'\n'+tr('时段（北京时间）：','Time (Beijing time): ')+period+'\n'+tr('预约人：','Name: ')+owner+'\n\n'+tr('请核对此时段是否已有我的预约。如尚未登记，请回复确认能否预约。','Please check whether my booking already exists for this time. If not, please confirm whether it can be booked.');
 return {subject,body,address:el('mail-link').dataset.address};
}
el('mail-link').addEventListener('click',event=>{
 const draft=emailRequest();
 if(!draft){event.preventDefault();return}
 const {subject,body,address}=draft;
 event.currentTarget.href='mailto:'+address+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
 el('mail-status').textContent=tr('请在邮件应用中发送申请；未打开草稿时可复制申请内容。','Send the draft in your email app. If it does not open, copy the request.');
});
el('copy-request').onclick=async()=>{
 const draft=emailRequest();if(!draft)return;
 const {subject,body,address}=draft;
 const text=tr('收件人：','To: ')+address+'\n'+tr('主题：','Subject: ')+subject+'\n\n'+body;
 const field=el('mail-text'),status=el('mail-status');
 try{await navigator.clipboard.writeText(text);field.hidden=true;status.textContent=tr('已复制，可粘贴到邮件中发送给管理员。','Copied. Paste the request into your email and send it to the administrator.');}
 catch{field.value=text;field.hidden=false;field.focus();field.select();status.textContent=tr('请手动复制下方已选中的内容。','Copy the selected request below.');}
};
function ownerLabel(row){return row.owner||tr('姓名未记录','Name not recorded')}
function logout(){clearTimeout(expiry);admin='';el('management').replaceChildren();el('admin-login').hidden=false;if(dialog.open)dialog.close()}
function openBooking(row,asAdmin){
 selected=row;token=asAdmin?admin:'';note('',false,true);el('unlock').reset();edit.hidden=true;el('unlock').hidden=asAdmin;
 const lookup=el('lookup-time');
 lookup.hidden=lookup.disabled=!!row.day;
 if(!row.day)el('unlock').elements.day.value=dayFilter||entry.elements.day.value||today;
 el('dialog-title').textContent=row.day?names[row.device]+' · '+row.day+' '+row.start+'–'+row.end:names[device]+' · '+tr('管理我的预约','Manage my booking');
 dialog.showModal();
 if(asAdmin)showDetails(row);
}
function showDetails(row){selected=row;for(const k of ['day','start','end','phone','owner','location','notes'])edit.elements[k].value=row[k]??'';edit.elements.phone.required=Boolean(row.phone);el('unlock').hidden=true;edit.hidden=false}
el('lookup').onclick=()=>openBooking({device},false);
el('close').onclick=()=>dialog.close();
dialog.addEventListener('close',()=>{token='';selected=null;edit.reset();el('unlock').reset()});
function renderSlots(){
 const list=el('slots');list.replaceChildren();
 if(availability!=='ready'&&availability!=='stale'){
  list.append(node('p',availability==='loading'
   ?tr('正在读取已预约时段……','Loading booked times…')
   :availability==='outside'?tr('这个月没有可供查询的日历。','No calendar is published for this month.')
   :tr('暂时无法读取已预约时段。','Booked times are unavailable.')));
  if(!slots.length)return;
 }
 if(dayFilter)list.append(button(tr("显示整月","Show full month"),()=>{dayFilter='';calendar();renderSlots()}));
 const visible=slots.filter(x=>!dayFilter||x.day===dayFilter);
 if(!visible.length)list.append(node('p',availability==='stale'
  ?tr("上次公布的日历里没有列出这个时段的预约。当前可用性未知。","The last publication lists no bookings for this selection. Current availability is unknown.")
  :dayFilter?tr("截至公布时，该日没有已登记时段。","No bookings were published for this date."):tr("截至公布时，本月没有已登记时段。","No bookings were published for this month.")));
 for(const r of visible)list.append(line(r.day+'　'+r.start+'–'+r.end+'　'+ownerLabel(r),button(tr("管理我的预约","Manage my booking"),()=>openBooking(r,false))));
}
function markSelectedDay(date){
 for(const cell of el('calendar').querySelectorAll('button[data-date]')){
  cell.setAttribute('aria-pressed',String(cell.dataset.date===date));
 }
}
function calendar(){
 const grid=el('calendar');
 grid.replaceChildren();
 const weekdays=english?['Mon','Tue','Wed','Thu','Fri','Sat','Sun']:Array.from('一二三四五六日');
 for(const label of weekdays){
  const heading=node('span',label);
  heading.className='bk-weekday';
  grid.append(heading);
 }
 const [year,m]=month.value.split('-').map(Number);
 const count=new Date(year,m,0).getDate();
 const leading=(new Date(year,m-1,1).getDay()+6)%7;
 function pad(){
  const blank=node('span','');
  blank.className='bk-outside';
  blank.setAttribute('aria-hidden','true');
  grid.append(blank);
 }
 for(let i=0;i<leading;i++)pad();
 for(let i=1;i<=count;i++){
  const date=month.value+'-'+String(i).padStart(2,'0');
  const day=button('',()=>{dayFilter=date;entry.elements.day.value=date;markSelectedDay(date);renderSlots()});
  day.dataset.date=date;
  day.setAttribute('aria-pressed',String(date===dayFilter));
  const number=node('span',String(i));number.className='bk-day';day.append(number);
  const accessible=[date];
  if(date===today)day.setAttribute('aria-current','date');
  const bookings=slots.filter(row=>row.day===date);
  if(bookings.length){
   const count=node('span',String(bookings.length));
   count.className='bk-count';
   count.setAttribute('aria-hidden','true');
   day.append(count);
  }
  for(const slot of bookings){
   const time=slot.start+'–'+slot.end;
   const event=node('span','');event.className='bk-event';
   const hours=node('span',time);hours.className='bk-time';
   const owner=node('span',ownerLabel(slot));owner.className='bk-owner';
   event.append(hours,owner);day.append(event);day.className='busy';
   accessible.push(time+' '+ownerLabel(slot));
  }
  if(!['ready','stale'].includes(availability)&&!bookings.length)day.disabled=true;
  day.setAttribute('aria-label',accessible.join(', '));
  grid.append(day);
 }
 for(let i=0;i<(7-(leading+count)%7)%7;i++)pad();
}
async function adminPanel(){
 const session=admin,period=month.value;if(!session)return;
 let r;try{r=await api({action:'list',month:period,token:session})}catch(e){if(admin===session)logout();throw e}
 if(admin!==session||period!==month.value)return;
 const box=el('management');box.replaceChildren(node('h3',tr("全部设备预约 · ","All equipment bookings · ")+period),button(tr("退出管理","Sign out"),logout));el('admin-login').hidden=true;
 if(!r.items.length)box.append(node('p',tr("本月暂无预约。","No bookings this month.")));
 for(const row of r.items)box.append(line(names[row.device]+' · '+row.day+' '+row.start+'–'+row.end+'　'+row.owner+(row.phone?' · '+row.phone:''),button(tr("管理","Manage"),()=>openBooking(row,true))));
}
const refreshInterval=liveCalendar?30000:5*60*1000;
const staleAfter=12*60*60*1000;
const dayPattern=/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const monthPattern=/^\d{4}-(?:0[1-9]|1[0-2])$/;
const timePattern=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
let snapshot=null,loading=null,failed=false,lastAttempt=0;
const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);

function validateSnapshot(data){
 if(!data||![1,2].includes(data.version)||typeof data.updatedAt!=='string'||!/(Z|[+-]\d{2}:\d{2})$/.test(data.updatedAt)
    ||!Number.isFinite(Date.parse(data.updatedAt))||Date.parse(data.updatedAt)>Date.now()+5*60*1000
    ||!monthPattern.test(data.firstMonth)||!monthPattern.test(data.lastMonth)||data.firstMonth>data.lastMonth
    ||!data.devices||!own(data.devices,device))throw Error('Invalid calendar snapshot');
 const days=data.devices[device];
 if(!days||Array.isArray(days)||typeof days!=='object')throw Error('Invalid device calendar');
 const bookings=[];
 for(const [day,intervals] of Object.entries(days)){
  const date=new Date(day+'T00:00:00Z'),period=day.slice(0,7);
  if(!dayPattern.test(day)||!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==day
     ||period<data.firstMonth||period>data.lastMonth||!Array.isArray(intervals))throw Error('Invalid calendar day');
  for(const pair of intervals){
   if(!Array.isArray(pair)||pair.length!==(data.version===2?3:2)||(data.version===2&&pair[2]!==null&&typeof pair[2]!=='string')||typeof pair[0]!=='string'||!timePattern.test(pair[0])||typeof pair[1]!=='string'||!(timePattern.test(pair[1])||pair[1]==='24:00')||pair[0]>=pair[1])throw Error('Invalid time slot');
   bookings.push({device,day,start:pair[0],end:pair[1],owner:pair[2]||''});
  }
 }
 bookings.sort((a,b)=>a.day.localeCompare(b.day)||a.start.localeCompare(b.start));
 return {updatedAt:data.updatedAt,firstMonth:data.firstMonth,lastMonth:data.lastMonth,bookings};
}

// A confirmed write may arrive before GitHub Pages publishes it. Keep only the
// fields shown on the public calendar, one entry per slot across both languages.
const changePrefix=outlook
 ? 'mags-booking:outlook:'+outlookEndpoint+':'
 : 'mags-booking:confirmed:v1:'+(mainland?root.dataset.cloudEnv+':':'');
const recentChanges=new Map();
const retention=24*60*60*1000;
const refreshDelays=[10000,15000,30000,60000,120000,300000];
let checkTimer=0,nextCheck=0;
function slotKey(row){return [row.device,row.day,row.start,row.end].join('/')}
function restoreChange(key,value){
 const id=key.slice(changePrefix.length);
 if(value===null){recentChanges.delete(id);return}
 const row=JSON.parse(value);
 if(!own(names,row.device)||!dayPattern.test(row.day)||!timePattern.test(row.start)||!timePattern.test(row.end)||
    slotKey(row)!==id||typeof row.occupied!=='boolean'||typeof row.owner!=='string'||!Number.isFinite(row.at)||
    !Number.isFinite(row.saved)||Date.now()-row.saved>=retention){return}
 recentChanges.set(id,row);
}
try{
 for(const key of Object.keys(localStorage)){
  if(!key.startsWith(changePrefix))continue;
  try{restoreChange(key,localStorage.getItem(key))}catch{}
  if(!recentChanges.has(key.slice(changePrefix.length)))localStorage.removeItem(key);
 }
}catch{}
function rememberSlot(row,occupied,at){
 const item={device:row.device,day:row.day,start:row.start,end:row.end,owner:occupied?(row.owner||'').trim():'',occupied,at,saved:Date.now()};
 const key=slotKey(item);
 const current=recentChanges.get(key);
 if(current && current.at>at)return;
 recentChanges.set(key,item);
 try{localStorage.setItem(changePrefix+key,JSON.stringify(item))}catch{}
}
function forgetSlot(key,change){
 recentChanges.delete(key);
 try{
  const stored=localStorage.getItem(changePrefix+key);
  if(stored===JSON.stringify(change))localStorage.removeItem(changePrefix+key);
 }catch{}
}
function scheduleCheck(){
 if(checkTimer||nextCheck>=refreshDelays.length||!Array.from(recentChanges.values()).some(row=>row.device===device))return;
 checkTimer=setTimeout(async()=>{
  checkTimer=0;
  await loadSnapshot(true);
  scheduleCheck();
 },refreshDelays[nextCheck++]);
}
function recordChange(before,after,result){
 const at=Date.parse(result.confirmedAt)||Date.now();
 if(before)rememberSlot(before,false,at);
 if(after)rememberSlot(after,true,at);
 nextCheck=0;
 clearTimeout(checkTimer);checkTimer=0;
 scheduleCheck();
}
// A later authoritative snapshot may include another user's subsequent change.
function mergeChanges(period){
 const publishedAt=snapshot?Date.parse(snapshot.updatedAt):0;
 const bySlot=new Map(slots.map(row=>[slotKey(row),row]));
 let hasLocal=false;
 for(const [key,change] of recentChanges){
  if(Date.now()-change.saved>=retention){forgetSlot(key,change);continue}
  if(change.device!==device)continue;
  const changedMonth=change.day.slice(0,7);
  if(snapshot && snapshot.firstMonth<=changedMonth && changedMonth<=snapshot.lastMonth && publishedAt>change.at){
   forgetSlot(key,change);
   continue;
  }
  if(changedMonth!==period)continue;
  hasLocal=true;
  if(change.occupied){
   // A confirmed booking also rules out overlapping entries in an older calendar.
   for(const [id,row] of bySlot)if(row.day===change.day && row.start<change.end && change.start<row.end)bySlot.delete(id);
   bySlot.set(key,change);
  }else bySlot.delete(key);
 }
 slots=Array.from(bySlot.values()).sort((a,b)=>a.day.localeCompare(b.day)||a.start.localeCompare(b.start));
 return hasLocal;
}
window.addEventListener('storage',event=>{
 if(event.key && event.key.startsWith(changePrefix)){
  try{restoreChange(event.key,localStorage.getItem(event.key))}catch{return}
  renderSnapshot();
  if(event.newValue){nextCheck=0;scheduleCheck()}
 }
});

function renderSnapshot(){
 const status=el('snapshot');
 const period=month.value;
 slots=[];
 if(!snapshot){
  availability=failed?'unavailable':'loading';
  status.textContent=outlook&&!outlookEndpoint
   ?tr('预约服务尚未配置，可通过邮件申请。','The booking service is not configured. You can request a booking by email.')
   :failed?tr('日历暂时无法读取，所选月份的可用性未知。','The calendar is unavailable. Availability for this month is unknown.')
   :tr('正在读取已公布的预约时段……','Loading published bookings…');
 }else{
  const timestamp=new Intl.DateTimeFormat(english?'en-GB':'zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(snapshot.updatedAt));
  let message=liveCalendar?tr('日历读取于 '+timestamp+'（北京时间），打开页面时每 30 秒更新。','Calendar checked '+timestamp+' (Beijing time). Refreshes every 30 seconds while the page is visible.'):tr('日历公布于 '+timestamp+'（北京时间），计划每 5 分钟检查变动，发布时间可能延后。','Calendar published '+timestamp+' (Beijing time). Checks are scheduled every 5 minutes. Publication can take longer.');
  if(period<snapshot.firstMonth||period>snapshot.lastMonth){
   availability='outside';
   message+=' '+tr('所选月份超出公布范围（'+snapshot.firstMonth+' 至 '+snapshot.lastMonth+'），可用性未知。','The selected month is outside the published range ('+snapshot.firstMonth+' to '+snapshot.lastMonth+'). Availability is unknown.');
  }else{
   slots=snapshot.bookings.filter(row=>row.day.slice(0,7)===period);
   availability=failed||Date.now()-Date.parse(snapshot.updatedAt)>staleAfter?'stale':'ready';
   if(availability==='stale')message+=' '+tr('更新尚未确认。下方仅供查阅上次公布的时段，空白日期的可用性未知。','The latest update could not be confirmed. The times below are from the last publication. Availability on blank dates is unknown.');
  }
  status.textContent=message;
 }
 if(mergeChanges(period))status.textContent+=' '+tr('已计入本浏览器刚确认的变动，正在等待公开日历更新。','This view includes changes confirmed in this browser while the public calendar updates.');
 status.className='bk-snapshot'+(['unavailable','stale','outside'].includes(availability)?' bk-error':'');
 el('retry').hidden=!['unavailable','stale','outside'].includes(availability);
 el('export').disabled=availability!=='ready';
 calendar();
 renderSlots();
}

const liveMonths=new Map();
function loadLiveMonth(){
 const period=month.value;
 if(liveMonths.has(period))return liveMonths.get(period);
 lastAttempt=Date.now();
 const request=(async()=>{
  try{
   const next=validateSnapshot(await api({action:'calendar',device,month:period}));
   if(next.firstMonth!==period||next.lastMonth!==period)throw Error('Incorrect calendar coverage');
   if(month.value!==period)return;
   snapshot=next;failed=false;
  }catch{if(month.value===period)failed=true}
  finally{liveMonths.delete(period);if(month.value===period)renderSnapshot()}
 })();
 liveMonths.set(period,request);
 return request;
}
// Each visitor reads one public file from this site. Switching months filters it in memory.
function loadSnapshot(afterWrite=false){
 if(liveCalendar)return loadLiveMonth();
 if(loading)return loading;
 lastAttempt=Date.now();
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),12000);
 loading=(async()=>{
  try{
   const url=new URL(root.dataset.calendarUrl,location.href);
   if(url.origin!==location.origin)throw Error('Expected a same-origin calendar');
   if(afterWrite===true)url.searchParams.set('check',String(Math.floor(Date.now()/10000)));
   const resp=await fetch(url,{cache:'no-store',mode:'same-origin',redirect:'error',signal:controller.signal});
   if(!resp.ok)throw Error('Calendar unavailable');
   const latest=validateSnapshot(await resp.json());
   if(!snapshot||Date.parse(latest.updatedAt)>=Date.parse(snapshot.updatedAt))snapshot=latest;
   failed=false;
  }catch{failed=true}
  finally{clearTimeout(timer);loading=null;renderSnapshot()}
 })();
 return loading;
}

function refresh(publication=true){
 renderSnapshot();
 if(publication)loadSnapshot();
 if(admin)adminPanel().catch(error=>note(error.message,true));
}
el('retry').onclick=loadSnapshot;
function checkForPublication(){
 if(document.visibilityState==='visible'&&Date.now()-lastAttempt>=refreshInterval)loadSnapshot();
}
setInterval(checkForPublication,refreshInterval);
document.addEventListener('visibilitychange',checkForPublication);
function changeMonth(offset){
 const [year,m]=month.value.split('-').map(Number);
 const date=new Date(year,m-1+offset,1);
 month.value=date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');
 month.onchange();
}
el('prev').onclick=()=>changeMonth(-1);
el('next').onclick=()=>changeMonth(1);
el('this-month').onclick=()=>{month.value=today.slice(0,7);month.onchange()};
month.onchange=()=>{
 if(!month.value)return;
 rememberMonth();dayFilter='';note('');
 if(liveCalendar&&snapshot?.firstMonth!==month.value){snapshot=null;failed=false}
 refresh(liveCalendar||!snapshot);
};
function confirmChange(action,before,after,result){
 const row=after||before;
 recordChange(before,after,result);
 if(row.device===device){
  month.value=row.day.slice(0,7);rememberMonth();dayFilter=row.day;
 }
 if(liveCalendar&&snapshot?.firstMonth!==month.value){snapshot=null;failed=false}
 refresh(liveCalendar);
 const titles={create:tr('预约成功','Booking confirmed'),edit:tr('预约修改成功','Booking updated'),cancel:tr('预约已取消','Booking cancelled')};
 const detail=names[row.device]+' · '+row.day+' '+row.start+'–'+row.end;
 showReceipt(titles[action]+' · '+detail+tr('（北京时间）。',' (Beijing time).')+(action==='create'?tr(' 请保管好预约码。',' Keep your booking code.'):''));
}
submit(entry,async()=>{
 const row={...formValues(entry),device};
 const result=await api({...row,action:'create'});
 entry.reset();entry.elements.day.value=row.day;
 confirmChange('create',null,row,result);
});
submit(el('login'),async()=>{const r=await api({action:'admin-login',pin:el('login').elements.pin.value});el('login').reset();admin=r.token;clearTimeout(expiry);expiry=setTimeout(logout,15*60*1000);await adminPanel();note(tr("已进入管理员模式。","Signed in as administrator."))});
submit(el('unlock'),async()=>{
 const chosen=selected,values=formValues(el('unlock'));
 if(!chosen)return;
 const {day,start,end}=chosen.day?chosen:values;
 if(!day||!start||!end||start>=end)throw Error(tr('请填写预约日期和有效的起止时间。','Enter the booking date and valid start and end times.'));
 const result=await api({action:'unlock',device,day,start,end,pin:values.pin});
 if(!dialog.open||selected!==chosen)return;
 if(!result.id||!result.token)throw Error(tr('未能核实这条预约。','Unable to verify the reservation.'));
 const row=await api({action:'read',id:result.id,token:result.token});
 if(!dialog.open||selected!==chosen)return;
 token=result.token;el('unlock').reset();showDetails(row);note('',false,true);
});
submit(edit,async()=>{
 const before=selected,after={...formValues(edit),device:before.device};
 const result=await api({...after,action:'edit',id:before.id,revision:before.revision,token});
 dialog.close();
 confirmChange('edit',before,after,result);
});
el('cancel').onclick=async ev=>{
 const before=selected;
 if(!before||!confirm(tr("确定取消这条设备预约？","Cancel this equipment reservation?")))return;
 const b=ev.currentTarget;b.disabled=true;
 try{
  const result=await api({action:'cancel',id:before.id,revision:before.revision,token});
  dialog.close();
  confirmChange('cancel',before,null,result);
 }catch(e){note(e.message,true,true)}finally{b.disabled=false}
};
el('export').onclick=()=>{const ics=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//MAGS//Equipment Bookings//ZH'];
 const stamp=(day,t)=>new Date(day+'T'+t+':00+08:00').toISOString().replace(/[:-]|\.\d{3}/g,'');
 for(const r of slots)ics.push('BEGIN:VEVENT','UID:'+device+'-'+r.day+'-'+r.start.replace(':','')+'-'+r.end.replace(':','')+'@mags','DTSTAMP:'+new Date().toISOString().replace(/[:-]|\.\d{3}/g,''),'DTSTART:'+stamp(r.day,r.start),'DTEND:'+stamp(r.day,r.end),'SUMMARY:'+names[device]+tr(" 设备预约"," reservation"),'END:VEVENT');
 ics.push('END:VCALENDAR');const url=URL.createObjectURL(new Blob([ics.join('\r\n')+'\r\n'],{type:'text/calendar;charset=utf-8'}));const a=node('a','');a.href=url;a.download=device+'-'+month.value+'.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
entry.querySelector('button[type="submit"]').disabled=outlook&&!outlookEndpoint;
refresh();
scheduleCheck();
})();
