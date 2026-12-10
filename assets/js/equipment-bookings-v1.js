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
let slots=[],selected=null,token='',admin='',expiry=0,generation=0,dayFilter='';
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
async function api(data,query){
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),12000);
 const changesBooking=data && ['create','edit','cancel'].includes(data.action);
 try {
  const options={cache:'no-store',signal:controller.signal};
  if(data){
   options.method='POST';
   options.headers={'Content-Type':'application/json'};
   options.body=JSON.stringify(data);
  }
  const url=query?base+'?'+new URLSearchParams(query):base;
  const resp=await fetch(url,options);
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
   throw Error(tr('操作结果尚未确认。请先重新读取预约记录，核对后再决定是否重试。','The result is unconfirmed. Reload the bookings and check the record before trying again.'));
  }
  if(!error.status)throw Error(tr('预约服务未响应，请稍后重试。','The booking service did not respond. Please try again.'));
  throw error;
 } finally {clearTimeout(timeout)}
}
function node(tag,txt){const e=document.createElement(tag);e.textContent=txt;return e}
function button(txt,fn){const b=node('button',txt);b.type='button';b.onclick=fn;return b}
function line(txt,b){const row=node('div','');row.className='bk-line';row.append(node('span',txt),b);return row}
function formValues(form){return Object.fromEntries(new FormData(form))}
function submit(form,fn){
 form.addEventListener('submit',async ev=>{ev.preventDefault();const b=ev.submitter||form.querySelector('button');b.disabled=true;
 try{await fn()}catch(e){note(e.message,true,dialog.open)}finally{b.disabled=form===entry && availability!=='ready'}});
}
function logout(){clearTimeout(expiry);admin='';el('management').replaceChildren();el('admin-login').hidden=false;if(dialog.open)dialog.close()}
function openBooking(row,asAdmin){
 selected=row;token=asAdmin?admin:'';note('',false,true);el('unlock').reset();edit.hidden=true;el('unlock').hidden=asAdmin;
 el('dialog-title').textContent=names[row.device]+' · '+row.day+' '+row.start+'–'+row.end;dialog.showModal();
 if(asAdmin)showDetails(row);
}
function showDetails(row){selected=row;for(const k of ['day','start','end','phone','owner','location','notes'])edit.elements[k].value=row[k]??'';edit.elements.phone.required=Boolean(row.phone);el('unlock').hidden=true;edit.hidden=false}
el('close').onclick=()=>dialog.close();
dialog.addEventListener('close',()=>{token='';selected=null;edit.reset();el('unlock').reset()});
function renderSlots(){
 const list=el('slots');list.replaceChildren();
 if(availability!=='ready'){
  list.append(node('p',availability==='loading'
   ?tr('正在读取已预约时段……','Loading booked times…')
   :tr('暂时无法读取已预约时段，空白日期的可用性未知。','Booked times are unavailable. Blank dates have unknown availability.')));
  return;
 }
 if(dayFilter)list.append(button(tr("显示整月","Show full month"),()=>{dayFilter='';calendar();renderSlots()}));
 const visible=slots.filter(x=>!dayFilter||x.day===dayFilter);
 if(!visible.length)list.append(node('p',dayFilter?tr("该日暂无预约。","No bookings on this date."):tr("本月暂无预约。","No bookings this month.")));
 for(const r of visible)list.append(line(r.day+'　'+r.start+'–'+r.end+'　'+r.owner,button(tr("管理我的预约","Manage my booking"),()=>openBooking(r,false))));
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
   const owner=node('span',slot.owner);owner.className='bk-owner';
   event.append(hours,owner);day.append(event);day.className='busy';
   accessible.push(time+' '+slot.owner);
  }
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
async function refresh(){
 const seq=++generation;
 const createButton=entry.querySelector('button[type="submit"]');
 availability='loading';
 slots=[];
 calendar();
 renderSlots();
 createButton.disabled=true;
 el('export').disabled=true;
 el('fallback').hidden=true;
 try{
  const result=await api(null,{month:month.value,device});
  if(seq!==generation)return;
  if(!Array.isArray(result.items))throw Error('Invalid calendar response');
  slots=result.items;
 }catch(error){
  if(seq!==generation)return;
  availability='unavailable';
  renderSlots();
  el('fallback').hidden=false;
  return;
 }
 availability='ready';
 calendar();
 renderSlots();
 createButton.disabled=false;
 el('export').disabled=false;
 try{await adminPanel()}catch(error){if(seq===generation)note(error.message,true)}
}
el('retry').onclick=refresh;
function changeMonth(offset){
 const [year,m]=month.value.split('-').map(Number);
 const date=new Date(year,m-1+offset,1);
 month.value=date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');
 month.onchange();
}
el('prev').onclick=()=>changeMonth(-1);
el('next').onclick=()=>changeMonth(1);
el('this-month').onclick=()=>{month.value=today.slice(0,7);month.onchange()};
month.onchange=()=>{if(!month.value)return;dayFilter='';note('');refresh()};
submit(entry,async()=>{if(availability!=='ready')return;const v=formValues(entry);await api({...v,action:'create',device});entry.reset();entry.elements.day.value=v.day;month.value=v.day.slice(0,7);dayFilter=v.day;note(tr("预约已保存。请保管好你的 4 位预约码。","Booking saved. Keep your 4-digit booking code."));await refresh()});
submit(el('login'),async()=>{const r=await api({action:'admin-login',pin:el('login').elements.pin.value});el('login').reset();admin=r.token;clearTimeout(expiry);expiry=setTimeout(logout,15*60*1000);await adminPanel();note(tr("已进入管理员模式。","Signed in as administrator."))});
submit(el('unlock'),async()=>{const id=selected.id;const r=await api({action:'unlock',id,pin:el('unlock').elements.pin.value});const row=await api({action:'read',id,token:r.token});if(!dialog.open||selected?.id!==id)return;token=r.token;el('unlock').reset();showDetails(row);note('',false,true)});
submit(edit,async()=>{const v=formValues(edit);await api({...v,action:'edit',id:selected.id,revision:selected.revision,token});dialog.close();month.value=v.day.slice(0,7);dayFilter='';note(tr("修改已保存。","Changes saved."));await refresh()});
el('cancel').onclick=async ev=>{if(!selected||!confirm(tr("确定取消这条设备预约？","Cancel this equipment reservation?")))return;const b=ev.currentTarget;b.disabled=true;try{await api({action:'cancel',id:selected.id,revision:selected.revision,token});dialog.close();note(tr("预约已取消。","Reservation cancelled."));await refresh()}catch(e){note(e.message,true,true)}finally{b.disabled=false}};
el('export').onclick=()=>{const ics=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//MAGS//Equipment Bookings//ZH'];
 const stamp=(day,t)=>new Date(day+'T'+t+':00+08:00').toISOString().replace(/[:-]|\.\d{3}/g,'');
 for(const r of slots)ics.push('BEGIN:VEVENT','UID:'+r.id+'@mags','DTSTAMP:'+new Date().toISOString().replace(/[:-]|\.\d{3}/g,''),'DTSTART:'+stamp(r.day,r.start),'DTEND:'+stamp(r.day,r.end),'SUMMARY:'+names[device]+tr(" 设备预约"," reservation"),'END:VEVENT');
 ics.push('END:VCALENDAR');const url=URL.createObjectURL(new Blob([ics.join('\r\n')+'\r\n'],{type:'text/calendar;charset=utf-8'}));const a=node('a','');a.href=url;a.download=device+'-'+month.value+'.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
refresh();
})();
