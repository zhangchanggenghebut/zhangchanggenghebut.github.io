(() => {
'use strict';
const root=document.getElementById('mags-booking');
if(!root) return;
const el=id=>document.getElementById('bk-'+id);
const device=root.dataset.device;
const names={evico:'Evico',rotating:'旋转磁化测量仪',nanomoke:'NanoMOKE3'};
const base='https://hebut-zhang-paper-downloads.abloom-elm-2874.chatgpt.site/v1/bookings';
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dialog=el('dialog'),entry=el('new'),edit=el('edit'),month=el('month');
let slots=[],selected=null,token='',admin='',expiry=0,generation=0,dayFilter='';
month.value=today.slice(0,7);
entry.elements.day.value=today;
function note(msg,err=false,inside=false){
 const p=el(inside?'dialog-status':'status');p.textContent=msg;p.className=err?'bk-error':'';
}
async function api(data,query){
 const resp=await fetch(base+(query?'?'+new URLSearchParams(query):''),data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'}:{cache:'no-store'});
 let body;try{body=await resp.json()}catch{throw Error('预约服务未响应，请稍后刷新。')}
 if(!resp.ok){const error=Error(body.error||'操作未完成。');error.status=resp.status;throw error}
 return body;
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
 el('dialog-title').textContent=names[row.device]+' · '+row.day+' '+row.start+'–'+row.end;dialog.showModal();
 if(asAdmin)showDetails(row);
}
function showDetails(row){selected=row;for(const k of ['day','start','end','title','owner','location','notes'])edit.elements[k].value=row[k];el('unlock').hidden=true;edit.hidden=false}
el('close').onclick=()=>dialog.close();
dialog.addEventListener('close',()=>{token='';selected=null;edit.reset();el('unlock').reset()});
function renderSlots(){
 const list=el('slots');list.replaceChildren();
 if(dayFilter)list.append(button('显示整月',()=>{dayFilter='';renderSlots()}));
 const visible=slots.filter(x=>!dayFilter||x.day===dayFilter);
 if(!visible.length)list.append(node('p',dayFilter?'该日暂无预约。':'本月暂无预约。'));
 for(const r of visible)list.append(line(r.day+'　'+r.start+'–'+r.end,button('管理我的预约',()=>openBooking(r,false))));
}
function calendar(){
 const grid=el('calendar');grid.replaceChildren();for(const d of '一二三四五六日')grid.append(node('span',d));
 const [y,m]=month.value.split('-').map(Number),n=new Date(y,m,0).getDate();
 for(let i=0;i<(new Date(y,m-1,1).getDay()+6)%7;i++)grid.append(node('span',''));
 for(let i=1;i<=n;i++){const day=month.value+'-'+String(i).padStart(2,'0'),busy=slots.some(x=>x.day===day);
 const b=button(String(i),()=>{dayFilter=day;entry.elements.day.value=day;renderSlots()});b.setAttribute('aria-label',day+(busy?' 有预约':''));if(busy)b.className='busy';grid.append(b)}
}
async function adminPanel(){
 const session=admin,period=month.value;if(!session)return;
 let r;try{r=await api({action:'list',month:period,token:session})}catch(e){if(admin===session)logout();throw e}
 if(admin!==session||period!==month.value)return;
 const box=el('management');box.replaceChildren(node('h3','全部设备预约 · '+period),button('退出管理',logout));el('admin-login').hidden=true;
 if(!r.items.length)box.append(node('p','本月暂无预约。'));
 for(const row of r.items)box.append(line(names[row.device]+' · '+row.day+' '+row.start+'–'+row.end+'　'+row.owner+' · '+row.title,button('管理',()=>openBooking(row,true))));
}
async function refresh(){
 const seq=++generation;
 try{const r=await api(null,{month:month.value,device});if(seq!==generation)return;slots=r.items;calendar();renderSlots();el('export').disabled=false;await adminPanel()}
 catch(e){if(seq===generation){el('calendar').replaceChildren();el('slots').replaceChildren();el('export').disabled=true;note('读取失败，请刷新重试。'+e.message,true)}}
}
month.onchange=()=>{if(!month.value)return;dayFilter='';note('');refresh()};
submit(entry,async()=>{const v=formValues(entry);await api({...v,action:'create',device});entry.reset();entry.elements.day.value=v.day;month.value=v.day.slice(0,7);dayFilter=v.day;note('预约已保存。请保管好你的 4 位预约码。');await refresh()});
submit(el('login'),async()=>{const r=await api({action:'admin-login',pin:el('login').elements.pin.value});el('login').reset();admin=r.token;clearTimeout(expiry);expiry=setTimeout(logout,15*60*1000);await adminPanel();note('已进入管理员模式。')});
submit(el('unlock'),async()=>{const id=selected.id;const r=await api({action:'unlock',id,pin:el('unlock').elements.pin.value});const row=await api({action:'read',id,token:r.token});if(!dialog.open||selected?.id!==id)return;token=r.token;el('unlock').reset();showDetails(row);note('',false,true)});
submit(edit,async()=>{const v=formValues(edit);await api({...v,action:'edit',id:selected.id,revision:selected.revision,token});dialog.close();month.value=v.day.slice(0,7);dayFilter='';note('修改已保存。');await refresh()});
el('cancel').onclick=async ev=>{if(!selected||!confirm('确定取消这条设备预约？'))return;const b=ev.currentTarget;b.disabled=true;try{await api({action:'cancel',id:selected.id,revision:selected.revision,token});dialog.close();note('预约已取消。');await refresh()}catch(e){note(e.message,true,true)}finally{b.disabled=false}};
el('export').onclick=()=>{const ics=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//MAGS//Equipment Bookings//ZH'];
 const stamp=(day,t)=>new Date(day+'T'+t+':00+08:00').toISOString().replace(/[:-]|\.\d{3}/g,'');
 for(const r of slots)ics.push('BEGIN:VEVENT','UID:'+r.id+'@mags','DTSTAMP:'+new Date().toISOString().replace(/[:-]|\.\d{3}/g,''),'DTSTART:'+stamp(r.day,r.start),'DTEND:'+stamp(r.day,r.end),'SUMMARY:'+names[device]+' 设备预约','END:VEVENT');
 ics.push('END:VCALENDAR');const url=URL.createObjectURL(new Blob([ics.join('\r\n')+'\r\n'],{type:'text/calendar;charset=utf-8'}));const a=node('a','');a.href=url;a.download=device+'-'+month.value+'.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
refresh();
})();
