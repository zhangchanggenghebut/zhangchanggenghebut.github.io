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
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dialog=el('dialog'),entry=el('new'),edit=el('edit'),month=el('month');
let slots=[],selected=null,token='',admin='',expiry=0,dayFilter='';
let availability='loading';
month.value=today.slice(0,7);
entry.elements.day.value=today;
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
async function api(data){
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),12000);
 const changesBooking=data && ['create','edit','cancel'].includes(data.action);
 try {
  const resp=await fetch(base,{method:'POST',cache:'no-store',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const body=await resp.json();
  if(!resp.ok){
   const message=english?englishErrors[body.error]:body.error;
   const error=Error(message||tr('操作未完成。','The request could not be completed.'));
   error.status=resp.status;
   throw error;
  }
  return body;
 } catch(error) {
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
 try{await fn()}catch(e){note(e.message,true,dialog.open)}finally{b.disabled=false}});
}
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
  return;
 }
 if(dayFilter)list.append(button(tr("显示整月","Show full month"),()=>{dayFilter='';calendar();renderSlots()}));
 const visible=slots.filter(x=>!dayFilter||x.day===dayFilter);
 if(!visible.length)list.append(node('p',availability==='stale'
  ?tr("上次公布的日历里没有列出这个时段的预约。当前可用性未知。","The last publication lists no bookings for this selection. Current availability is unknown.")
  :dayFilter?tr("截至公布时，该日没有已登记时段。","No bookings were published for this date."):tr("截至公布时，本月没有已登记时段。","No bookings were published for this month.")));
 for(const r of visible)list.append(line(r.day+'　'+r.start+'–'+r.end,button(tr("管理我的预约","Manage my booking"),()=>openBooking(r,false))));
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
   event.append(hours);day.append(event);day.className='busy';
   accessible.push(time);
  }
  if(!['ready','stale'].includes(availability))day.disabled=true;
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
const refreshInterval=15*60*1000;
const staleAfter=12*60*60*1000;
const dayPattern=/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const monthPattern=/^\d{4}-(?:0[1-9]|1[0-2])$/;
const timePattern=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
let snapshot=null,loading=null,failed=false,lastAttempt=0;
const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);

function validateSnapshot(data){
 if(!data||data.version!==1||typeof data.updatedAt!=='string'||!/(Z|[+-]\d{2}:\d{2})$/.test(data.updatedAt)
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
   if(!Array.isArray(pair)||pair.length!==2||typeof pair[0]!=='string'||!timePattern.test(pair[0])||typeof pair[1]!=='string'||!(timePattern.test(pair[1])||pair[1]==='24:00')||pair[0]>=pair[1])throw Error('Invalid time slot');
   bookings.push({device,day,start:pair[0],end:pair[1]});
  }
 }
 bookings.sort((a,b)=>a.day.localeCompare(b.day)||a.start.localeCompare(b.start));
 return {updatedAt:data.updatedAt,firstMonth:data.firstMonth,lastMonth:data.lastMonth,bookings};
}

function renderSnapshot(){
 const status=el('snapshot');
 const period=month.value;
 slots=[];
 if(!snapshot){
  availability=failed?'unavailable':'loading';
  status.textContent=failed
   ?tr('日历暂时无法读取，所选月份的可用性未知。','The calendar is unavailable. Availability for this month is unknown.')
   :tr('正在读取已公布的预约时段……','Loading published bookings…');
 }else{
  const timestamp=new Intl.DateTimeFormat(english?'en-GB':'zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(snapshot.updatedAt));
  let message=tr('日历公布于 '+timestamp+'（北京时间），计划每 15 分钟检查变动。','Calendar published '+timestamp+' (Beijing time). Changes are checked every 15 minutes.');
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
 status.className='bk-snapshot'+(['unavailable','stale','outside'].includes(availability)?' bk-error':'');
 el('retry').hidden=!['unavailable','stale','outside'].includes(availability);
 el('export').disabled=availability!=='ready';
 calendar();
 renderSlots();
}

// Each visitor reads one public file from this site. Switching months filters it in memory.
function loadSnapshot(){
 if(loading)return loading;
 lastAttempt=Date.now();
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),12000);
 loading=(async()=>{
  try{
   const url=new URL(root.dataset.calendarUrl,location.href);
   if(url.origin!==location.origin)throw Error('Expected a same-origin calendar');
   const resp=await fetch(url,{cache:'no-store',mode:'same-origin',redirect:'error',signal:controller.signal});
   if(!resp.ok)throw Error('Calendar unavailable');
   snapshot=validateSnapshot(await resp.json());failed=false;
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
month.onchange=()=>{if(!month.value)return;dayFilter='';note('');refresh(!snapshot)};
submit(entry,async()=>{const v=formValues(entry);await api({...v,action:'create',device});entry.reset();entry.elements.day.value=v.day;month.value=v.day.slice(0,7);dayFilter=v.day;note(tr("预约已保存，公开日历将在下次同步后显示。请保管好 4 位预约码。","Booking saved. It will appear after the next calendar update. Keep your 4-digit code."));await refresh()});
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
submit(edit,async()=>{const v=formValues(edit);await api({...v,action:'edit',id:selected.id,revision:selected.revision,token});dialog.close();month.value=v.day.slice(0,7);dayFilter='';note(tr("修改已保存，公开日历将在下次同步后更新。","Changes saved. The public calendar will update at the next sync."));await refresh()});
el('cancel').onclick=async ev=>{if(!selected||!confirm(tr("确定取消这条设备预约？","Cancel this equipment reservation?")))return;const b=ev.currentTarget;b.disabled=true;try{await api({action:'cancel',id:selected.id,revision:selected.revision,token});dialog.close();note(tr("预约已取消，公开日历将在下次同步后更新。","Reservation cancelled. The public calendar will update at the next sync."));await refresh()}catch(e){note(e.message,true,true)}finally{b.disabled=false}};
el('export').onclick=()=>{const ics=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//MAGS//Equipment Bookings//ZH'];
 const stamp=(day,t)=>new Date(day+'T'+t+':00+08:00').toISOString().replace(/[:-]|\.\d{3}/g,'');
 for(const r of slots)ics.push('BEGIN:VEVENT','UID:'+device+'-'+r.day+'-'+r.start.replace(':','')+'-'+r.end.replace(':','')+'@mags','DTSTAMP:'+new Date().toISOString().replace(/[:-]|\.\d{3}/g,''),'DTSTART:'+stamp(r.day,r.start),'DTEND:'+stamp(r.day,r.end),'SUMMARY:'+names[device]+tr(" 设备预约"," reservation"),'END:VEVENT');
 ics.push('END:VCALENDAR');const url=URL.createObjectURL(new Blob([ics.join('\r\n')+'\r\n'],{type:'text/calendar;charset=utf-8'}));const a=node('a','');a.href=url;a.download=device+'-'+month.value+'.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
entry.querySelector('button[type="submit"]').disabled=false;
refresh();
})();
