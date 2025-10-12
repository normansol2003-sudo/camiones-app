/* ====== CONFIG Y UTILIDADES ====== */
const TZ="America/El_Salvador", IVA_RATE=0.13, APP_KEY="truckManagerData", CURRENT_VERSION="1.0.0";
/* Reemplaza con tu Web App URL de Google Apps Script (ya la tienes lista): */
const SYNC_URL="https://script.google.com/macros/s/AKfycbwRSVmSQ03ID4bgdG73WKT883hPB6Jy0E-uf2ERMLoMTLpsUAcZhFDffEF8AY5-ipLL/exec";

const toCents=(n)=>Math.round(Number(n||0)*100);
const money=(c)=>"$"+(c/100).toFixed(2);
function ymd(d){ const z=new Date(d.toLocaleString('en-US',{timeZone:TZ})); return z.getFullYear()+"-"+String(z.getMonth()+1).padStart(2,'0')+"-"+String(z.getDate()).padStart(2,'0'); }
function addDays(dt,days){ const d=new Date(dt); d.setDate(d.getDate()+days); return d;}
function mondayOfWeek(d){ const z=new Date(d); const day=(z.getDay()+6)%7; z.setDate(z.getDate()-day); z.setHours(0,0,0,0); return z; }
function sundayOfWeek(d){ const m=mondayOfWeek(d); const s=addDays(m,6); s.setHours(23,59,59,999); return s; }
function fmtMonthLabel(d){ return new Intl.DateTimeFormat('es-SV',{timeZone:TZ,month:'long',year:'numeric'}).format(d); }
function ym(date){ const y=date.getFullYear(), m=String(date.getMonth()+1).padStart(2,'0'); return {y,m,ym:`${y}-${m}`}; }
function addMonths(date,delta){ const d=new Date(date); d.setMonth(d.getMonth()+delta); d.setDate(1); return d; }
function opCycleContaining(date){ const d=new Date(date); const year=d.getFullYear(), month=d.getMonth(); let start=new Date(Date.UTC(year,month,24,0,0,0)); if(d.getDate()<24) start=new Date(Date.UTC(year,month-1,24,0,0,0)); let end=new Date(start); end.setUTCMonth(end.getUTCMonth()+1); end.setUTCDate(23); end.setUTCHours(23,59,59,999); return {start,end}; }
function simpleHash(str){ let h=0,i=0; for(;i<str.length;i++) h=(h*31 + str.charCodeAt(i))|0; return String(h); }

/* ====== NORMALIZACIÓN Y ESTADO ====== */
function normalizeState(obj){
  const safe = (v, def) => (v===undefined || v===null ? def : v);
  const st = {
    appVersion: safe(obj?.appVersion, CURRENT_VERSION),
    trucks: Array.isArray(obj?.trucks) ? obj.trucks : [],
    tripsByDate: typeof obj?.tripsByDate === 'object' && obj?.tripsByDate !== null ? obj.tripsByDate : {},
    expenses: typeof obj?.expenses === 'object' && obj?.expenses !== null ? obj.expenses : {},
    lastWeekResetMonday: safe(obj?.lastWeekResetMonday, null)
  };
  for(const k in st.expenses){
    const b=st.expenses[k]||{};
    if(!Array.isArray(b.categories)) b.categories=[];
    if(!Array.isArray(b.entries)) b.entries=[];
    st.expenses[k]=b;
  }
  return st;
}
function defaultData(){
  const npr=crypto.randomUUID(), dmax=crypto.randomUUID();
  const c1=crypto.randomUUID(), c2=crypto.randomUUID(), c3=crypto.randomUUID(), c4=crypto.randomUUID();
  const today=new Date(), dStr=ymd(today), y1=ymd(addDays(today,-1)), y2=ymd(addDays(today,-3));
  return {
    appVersion:CURRENT_VERSION,
    trucks:[
      {id:npr,name:"NPR-01",rates:{halfTripIncome:30, fullTripIncome:60, halfTripDriverPay:15, fullTripDriverPay:25}},
      {id:dmax,name:"D-MAX", rates:{halfTripIncome:30, fullTripIncome:60, halfTripDriverPay:15, fullTripDriverPay:25}},
    ],
    tripsByDate:{
      [dStr]:{
        [npr]:{halfTrips:3, rateSnapshot:{hInc:30,fInc:60,hPay:15,fPay:25}},
        [dmax]:{halfTrips:1, rateSnapshot:{hInc:30,fInc:60,hPay:15,fPay:25}}
      },
      [y1]:{ [npr]:{halfTrips:2, rateSnapshot:{hInc:30,fInc:60,hPay:15,fPay:25}} },
      [y2]:{ [dmax]:{halfTrips:5, rateSnapshot:{hInc:30,fInc:60,hPay:15,fPay:25}} }
    },
    expenses:{
      [ym(today).ym]:{
        categories:[
          {id:c1,name:"Repuestos",iva:true},
          {id:c2,name:"Mecánica",iva:true},
          {id:c3,name:"Peajes",iva:false},
          {id:c4,name:"Otros",iva:false},
        ],
        entries:[
          {id:crypto.randomUUID(),date:dStr,categoryId:c1,amount:125.50,note:"Bujías"},
          {id:crypto.randomUUID(),date:y1,categoryId:c2,amount:60.00,note:"Cambio aceite"},
          {id:crypto.randomUUID(),date:y2,categoryId:c3,amount:10.00,note:"Autopista"},
          {id:crypto.randomUUID(),date:dStr,categoryId:c4,amount:22.60,note:"Limpieza"},
        ]
      }
    },
    lastWeekResetMonday:null
  };
}
function loadState(){
  try{
    const raw=localStorage.getItem(APP_KEY);
    if(!raw){ const d=defaultData(); localStorage.setItem(APP_KEY, JSON.stringify(d)); return structuredClone(d); }
    return normalizeState(JSON.parse(raw));
  }catch{ const d=defaultData(); localStorage.setItem(APP_KEY, JSON.stringify(d)); return structuredClone(d); }
}
function saveState(silent=false){
  localStorage.setItem(APP_KEY, JSON.stringify(state));
  try{ localStorage.setItem(APP_KEY+":ping", String(Date.now())); }catch{}
  if(!silent) schedulePush();
}

/* ====== MERGE EN CONFLICTOS (suave) ====== */
function mergeStates(server, client){
  const out = normalizeState(server), c = normalizeState(client);
  const tMap = new Map(); out.trucks.forEach(t=>tMap.set(t.id,t)); c.trucks.forEach(t=>{ if(!tMap.has(t.id)) tMap.set(t.id,t); }); out.trucks=[...tMap.values()];
  for(const d in c.tripsByDate){
    if(!out.tripsByDate[d]) out.tripsByDate[d]={};
    const srec=out.tripsByDate[d], crec=c.tripsByDate[d];
    for(const tid in crec){
      const cli=crec[tid], ser=srec[tid];
      if(!ser){ srec[tid]=cli; continue; }
      srec[tid]={ halfTrips:Math.max(Number(ser.halfTrips||0), Number(cli.halfTrips||0)), rateSnapshot:ser.rateSnapshot||cli.rateSnapshot||null };
    }
  }
  for(const m in c.expenses){
    if(!out.expenses[m]) out.expenses[m]={categories:[], entries:[]};
    const se=out.expenses[m], ce=c.expenses[m];
    const cMap=new Map(); se.categories.forEach(x=>cMap.set(x.id,x)); ce.categories.forEach(x=>{ if(!cMap.has(x.id)) cMap.set(x.id,x); }); se.categories=[...cMap.values()];
    const eMap=new Map(); se.entries.forEach(x=>eMap.set(x.id,x)); ce.entries.forEach(x=>{ if(!eMap.has(x.id)) eMap.set(x.id,x); }); se.entries=[...eMap.values()];
  }
  return out;
}

/* ====== SYNC (pull/push) ====== */
let state=loadState();
let serverUpdatedAt=null, lastPulledHash="", pushing=false, pendingPush=false, consecutiveErrors=0;
const syncUI = { el:null, msg:null, set(st,txt){ if(!this.el){ this.el=document.getElementById('sync-indicator'); this.msg=document.getElementById('sync-msg'); } this.el.classList.remove('ok','err'); this.el.classList.add(st==='err'?'err':'ok'); this.msg.textContent=txt||'Listo'; } };
syncUI.set('ok','Listo');

function isVisible(){ return document.visibilityState==='visible'; }
function withTimeout(p, ms){
  const c=new AbortController(); const t=setTimeout(()=>c.abort(), ms);
  return Promise.race([p(c.signal), new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')), ms+20))]).finally(()=>clearTimeout(t));
}
function sleep(ms){ return new Promise(r=>setTimeout(r,ms)); }

let autoPullTimer=null;
function startAutoPull(){
  clearInterval(autoPullTimer);
  autoPullTimer=setInterval(()=>syncPull(), isVisible()?5000:20000);
}
document.addEventListener('visibilitychange', startAutoPull);
window.addEventListener('online', ()=>{ syncUI.set('ok','Conexión OK'); syncPull(); startAutoPull(); });
window.addEventListener('offline', ()=>syncUI.set('err','Sin conexión'));

async function syncPull(manual=false){
  const attempt = async (signal)=>{
    const r = await fetch(SYNC_URL,{method:'GET',signal});
    const txt = await r.text(); let j; try{ j=JSON.parse(txt); }catch{ throw new Error('Respuesta no válida'); }
    return j;
  };
  try{
    syncUI.set('ok', manual?'Bajando...':'Sincronizando...');
    const j = await withTimeout((s)=>attempt(s), Math.min(12000, 6000 + consecutiveErrors*1000));
    const incomingAt = j.updatedAt||null;
    if(incomingAt && incomingAt===serverUpdatedAt){ if(manual) syncUI.set('ok','Sin cambios'); consecutiveErrors=0; return; }
    const normalized = normalizeState(j.data||{});
    const merged = serverUpdatedAt && serverUpdatedAt!==incomingAt ? mergeStates(normalized, state) : normalized;
    state=merged; localStorage.setItem(APP_KEY, JSON.stringify(state));
    serverUpdatedAt=incomingAt; consecutiveErrors=0;
    renderAll(); syncUI.set('ok','Actualizado');
  }catch(e){
    consecutiveErrors++;
    syncUI.set('err','Pull falló'); if(manual) syncUI.set('err','Error al sincronizar (pull).');
    const wait = Math.min(30000, 2000*(2**Math.min(4,consecutiveErrors-1))) + Math.floor(Math.random()*500);
    clearInterval(autoPullTimer); autoPullTimer=setInterval(()=>syncPull(), wait);
  }
}

async function syncPush(manual=false){
  if(pushing){ pendingPush=true; return; }
  pushing=true;
  const attempt = async (signal)=>{
    const payload = JSON.stringify(normalizeState(state));
    const url = serverUpdatedAt ? `${SYNC_URL}?ifUnmodifiedSince=${encodeURIComponent(serverUpdatedAt)}` : SYNC_URL;
    const r = await fetch(url,{ method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'}, body:payload, signal });
    const txt=await r.text(); let j; try{ j=JSON.parse(txt); }catch{ throw new Error('Respuesta no válida'); }
    return j;
  };
  try{
    syncUI.set('ok', manual?'Subiendo...':'Guardando...');
    const j = await withTimeout((s)=>attempt(s), Math.min(15000, 8000 + consecutiveErrors*1000));
    if(j.conflict){ await syncPull(); pushing=false; pendingPush=false; schedulePush(400); syncUI.set('ok','Conflicto resuelto'); return; }
    if(!j.ok) throw new Error('Servidor no aceptó');
    serverUpdatedAt=j.updatedAt||serverUpdatedAt; consecutiveErrors=0; syncUI.set('ok','Guardado');
  }catch(e){
    consecutiveErrors++; syncUI.set('err','Push falló'); if(manual) syncUI.set('err','Error al sincronizar (push).');
  }finally{
    pushing=false; if(pendingPush){ pendingPush=false; schedulePush(700); }
  }
}

/* Tiempo real entre pestañas (mismo dispositivo) */
let chan=null; try{ chan=new BroadcastChannel('camiones_sync'); chan.onmessage=(ev)=>{ if(ev?.data==='pull') syncPull(); if(ev?.data==='render') renderAll(); }; }catch{}
window.addEventListener('storage',(e)=>{ if(e.key===APP_KEY||e.key===APP_KEY+":ping"){ state=loadState(); renderAll(); }});

/* Debounce push */
let pushTimer=null;
function schedulePush(delay=800){ clearTimeout(pushTimer); pushTimer=setTimeout(()=>syncPush(), delay); }

/* ====== UI Y LÓGICA ====== */
let ui={ selectedDate:new Date(), opCursor:new Date(new Date().getFullYear(), new Date().getMonth(), 1), exCursor:new Date(new Date().getFullYear(), new Date().getMonth(), 1), ivCursor:new Date(new Date().getFullYear(), new Date().getMonth(), 1), selectedCategoryId:null, tab:'camiones' };

document.querySelectorAll('.tab').forEach(btn=>btn.addEventListener('click',()=>{
  document.querySelectorAll('.tab').forEach(b=>b.classList.remove('active')); btn.classList.add('active');
  const tab=btn.dataset.tab; ui.tab=tab;
  document.querySelectorAll('.tab-panel').forEach(p=>p.classList.add('hidden'));
  document.getElementById(`tab-${tab}`).classList.remove('hidden');
  renderAll();
}));

document.getElementById('btn-pull').onclick=()=>{ chan&&chan.postMessage('pull'); syncPull(true); };
document.getElementById('btn-push').onclick=()=>syncPush(true);

const opCalEl=document.getElementById('op-calendar'); const opLabel=document.getElementById('op-label');
document.getElementById('op-prev').onclick=()=>{ ui.opCursor=addMonths(ui.opCursor,-1); ui.selectedDate=new Date(ui.opCursor); renderCalendar(); renderTrucks(); };
document.getElementById('op-next').onclick=()=>{ ui.opCursor=addMonths(ui.opCursor,+1); ui.selectedDate=new Date(ui.opCursor); renderCalendar(); renderTrucks(); };

function buildCalendarHTML(){
  const y=ui.opCursor.getFullYear(), m0=ui.opCursor.getMonth();
  const monthStart=new Date(y, m0, 1), monthEnd=new Date(y, m0+1, 0);
  opLabel.textContent = fmtMonthLabel(ui.opCursor);
  const weekdays=['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];
  let html=`<div class="cal-head">${weekdays.map(w=>`<div>${w}</div>`).join('')}</div><div class="cal-grid">`;
  const offset=( (monthStart.getDay()+6)%7 );
  for(let i=0;i<offset;i++) html+=`<div></div>`;
  for(let d=1; d<=monthEnd.getDate(); d++){
    const dayDate=new Date(y,m0,d), ds=ymd(dayDate);
    const sel = ymd(ui.selectedDate)===ds ? ' sel' : '';
    const cut24 = (d===24) ? ' cut24' : '';
    const sum = sumTripsForDate(ds);
    const badge = sum>0 ? `<span class="badge">${(sum/2).toFixed(1)}v</span>` : '';
    html += `<div class="day${sel}${cut24}" data-date="${ds}"><div class="dnum">${d}</div>${badge}</div>`;
  }
  return html+`</div>`;
}
function renderCalendar(){
  opCalEl.innerHTML = buildCalendarHTML();
  opCalEl.querySelectorAll('.day').forEach(el=>el.addEventListener('click',()=>{
    const ds=el.getAttribute('data-date');
    if(ds){ ui.selectedDate=new Date(ds+"T00:00:00"); renderCalendar(); renderTrucks(); }
  }));
  renderOpTotals();
}
function sumTripsForDate(ds){ let t=0, rec=state.tripsByDate?.[ds]; if(rec){ for(const tid in rec){ t+=(rec[tid]?.halfTrips||0); } } return t; }
function computeTotalsRange(ds1, ds2){
  let income=0, driver=0, half=0;
  let d=new Date(ds1+"T00:00:00"), end=new Date(ds2+"T23:59:59");
  while(d<=end){
    const key=ymd(d), rec=state.tripsByDate?.[key];
    if(rec){ for(const tid in rec){
      const it=rec[tid], hs=it?.halfTrips||0; half+=hs;
      const r=it?.rateSnapshot||null; const full=Math.floor(hs/2), halfOnly=hs%2;
      if(r){ income+=full*toCents(r.fInc)+halfOnly*toCents(r.hInc); driver+=full*toCents(r.fPay)+halfOnly*toCents(r.hPay); }
      else{
        const tr=state.trucks?.find(t=>t.id===tid)?.rates||{halfTripIncome:30, fullTripIncome:60, halfTripDriverPay:15, fullTripDriverPay:25};
        income+=full*toCents(tr.fullTripIncome)+halfOnly*toCents(tr.halfTripIncome);
        driver+=full*toCents(tr.fullTripDriverPay)+halfOnly*toCents(tr.halfTripDriverPay);
      }
    }}
    d=addDays(d,1);
  }
  return {incomeCents:income, driverCents:driver, netCents:income-driver, totalHalf:half};
}
function renderOpTotals(){
  const holder=document.getElementById('op-totals'); holder.innerHTML='';
  const d=ui.selectedDate, ds=ymd(d);
  const weekStart=mondayOfWeek(d), weekEnd=sundayOfWeek(d);
  const {start:opStart,end:opEnd}=opCycleContaining(d);
  const dayTotals=computeTotalsRange(ds,ds);
  const weekTotals=computeTotalsRange(ymd(weekStart), ymd(weekEnd));
  const cycleTotals=computeTotalsRange( ymd(new Date(opStart.toLocaleString('en-US',{timeZone:TZ}))), ymd(new Date(opEnd.toLocaleString('en-US',{timeZone:TZ}))) );
  const blocks=[{title:"Totales del día",sums:dayTotals},{title:"Totales semana (lun–dom)",sums:weekTotals},{title:"Totales ciclo 24→23",sums:cycleTotals}];
  blocks.forEach(b=>{
    const el=document.createElement('div'); el.className='totalBox';
    el.innerHTML=`<small>${b.title}</small>
      <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:6px; margin-top:4px">
        <div><small>Viajes</small><div><b>${(b.sums.totalHalf/2).toFixed(1)} v</b></div></div>
        <div><small>Ingresos</small><div><b>${money(b.sums.incomeCents)}</b></div></div>
        <div><small>Pago motorista</small><div><b>${money(b.sums.driverCents)}</b></div></div>
      </div>
      <div style="margin-top:6px"><small>Neto</small> <b>${money(b.sums.netCents)}</b></div>`;
    holder.appendChild(el);
  });
  document.getElementById('kpi-day-income').textContent=money(dayTotals.incomeCents);
  document.getElementById('kpi-day-driver').textContent=money(dayTotals.driverCents);
  document.getElementById('kpi-day-net').textContent=money(dayTotals.netCents);
}

/* Delegación para botón Agregar camión (siempre activo) */
document.addEventListener('click',(e)=>{
  const t=e.target;
  if(t && t.id==='add-truck'){ e.preventDefault(); try{ openTruckEditor(); }catch(err){ syncUI.set('err','Error al agregar camión'); } }
});

function renderTrucks(){
  const list=document.getElementById('truck-list'); list.innerHTML='';
  const ds=ymd(ui.selectedDate);
  (state.trucks||[]).forEach(tr=>{
    const box=document.createElement('div'); box.className='truck';
    const rec=(state.tripsByDate?.[ds]||{})[tr.id] || {halfTrips:0, rateSnapshot:{
      hInc:tr.rates.halfTripIncome, fInc:tr.rates.fullTripIncome, hPay:tr.rates.halfTripDriverPay, fPay:tr.rates.fullTripDriverPay
    }};
    const vHalf=rec.halfTrips||0, vStr=(vHalf/2).toFixed(1);
    box.innerHTML=`
      <header>
        <div class="row">
          <div class="pill"># ${tr.name}</div>
          <div class="pill small">Tarifas: $${tr.rates.fullTripIncome}/v • $${tr.rates.halfTripIncome}/0.5</div>
          <div class="pill small">Motorista: $${tr.rates.fullTripDriverPay}/v • $${tr.rates.halfTripDriverPay}/0.5</div>
        </div>
        <div class="row">
          <button class="btn" data-edit>Editar</button>
          <button class="btn danger" data-del>Eliminar</button>
        </div>
      </header>
      <div class="row" style="justify-content:space-between; margin-top:8px">
        <div class="controls">
          <button class="pm" data-minus>-</button>
          <div class="pill" style="width:84px; text-align:center">${vStr} v</div>
          <button class="pm" data-plus>+</button>
        </div>
        <div class="row small">
          <div class="pill">Hoy</div>
          <div class="pill" data-day-tot>Ingresos: —</div>
          <div class="pill" data-day-pay>Motorista: —</div>
          <div class="pill" data-day-net>Neto: —</div>
        </div>
      </div>`;
    box.querySelector('[data-edit]').onclick=()=>openTruckEditor(tr);
    box.querySelector('[data-del]').onclick=()=>{
      if(confirm(`¿Eliminar camión ${tr.name}?`)){
        state.trucks=state.trucks.filter(t=>t.id!==tr.id);
        for(const d in state.tripsByDate){ if(state.tripsByDate[d][tr.id]) delete state.tripsByDate[d][tr.id]; if(Object.keys(state.tripsByDate[d]).length===0) delete state.tripsByDate[d]; }
        saveState(); renderAll();
      }
    };
    box.querySelector('[data-minus]').onclick=()=>changeTrips(ds,tr.id,-1);
    box.querySelector('[data-plus]').onclick=()=>changeTrips(ds,tr.id,+1);
    const sums=totalsForTruckOnDate(ds,tr.id);
    box.querySelector('[data-day-tot]').textContent=`Ingresos: ${money(sums.income)}`;
    box.querySelector('[data-day-pay]').textContent=`Motorista: ${money(sums.driver)}`;
    box.querySelector('[data-day-net]').textContent=`Neto: ${money(sums.income - sums.driver)}`;
    list.appendChild(box);
  });
  renderOpTotals();
}
function ensureDayTruck(ds,truck){
  if(!state.tripsByDate[ds]) state.tripsByDate[ds]={};
  if(!state.tripsByDate[ds][truck.id]){
    state.tripsByDate[ds][truck.id]={halfTrips:0, rateSnapshot:{
      hInc:truck.rates.halfTripIncome, fInc:truck.rates.fullTripIncome, hPay:truck.rates.halfTripDriverPay, fPay:truck.rates.fullTripDriverPay
    }};
  }
}
function changeTrips(ds,truckId,deltaHalf){
  const truck=state.trucks.find(t=>t.id===truckId); if(!truck) return;
  ensureDayTruck(ds,truck);
  const item=state.tripsByDate[ds][truckId];
  const next=(item.halfTrips||0)+deltaHalf; if(next<0) return;
  item.halfTrips=next; saveState(); renderTrucks();
}
function totalsForTruckOnDate(ds,truckId){
  const rec=(state.tripsByDate?.[ds]||{})[truckId]; if(!rec) return {income:0,driver:0};
  const hs=rec.halfTrips||0, full=Math.floor(hs/2), halfOnly=hs%2, r=rec.rateSnapshot;
  const income=full*toCents(r.fInc)+halfOnly*toCents(r.hInc);
  const driver=full*toCents(r.fPay)+halfOnly*toCents(r.hPay);
  return {income,driver};
}
function openTruckEditor(existing){
  const ask=(msg, def)=>{ const v=prompt(msg, def); if(v===null) throw new Error("Operación cancelada"); return v; };
  const name = ask("Nombre/alias del camión:", existing?.name || "").trim();
  if(!name) { syncUI.set('err',"El nombre no puede estar vacío"); return; }
  const r = existing?.rates || {halfTripIncome:30, fullTripIncome:60, halfTripDriverPay:15, fullTripDriverPay:25};
  const hInc = Number(ask("Tarifa medio viaje (ingreso $):", r.halfTripIncome)); if(isNaN(hInc)||hInc<0){ syncUI.set('err',"Valor inválido"); return; }
  const fInc = Number(ask("Tarifa viaje completo (ingreso $):", r.fullTripIncome)); if(isNaN(fInc)||fInc<0){ syncUI.set('err',"Valor inválido"); return; }
  const hPay = Number(ask("Pago motorista medio ( $ ):", r.halfTripDriverPay)); if(isNaN(hPay)||hPay<0){ syncUI.set('err',"Valor inválido"); return; }
  const fPay = Number(ask("Pago motorista completo ( $ ):", r.fullTripDriverPay)); if(isNaN(fPay)||fPay<0){ syncUI.set('err',"Valor inválido"); return; }
  if(existing){
    existing.name = name;
    existing.rates = {halfTripIncome:hInc, fullTripIncome:fInc, halfTripDriverPay:hPay, fullTripDriverPay:fPay};
  }else{
    state.trucks.push({ id:crypto.randomUUID(), name, rates:{halfTripIncome:hInc, fullTripIncome:fInc, halfTripDriverPay:hPay, fullTripDriverPay:fPay} });
  }
  saveState(); renderTrucks();
}

/* Reinicio semanal */
document.getElementById('btn-reset-week').onclick=()=>{
  if(!confirm("Esto pondrá en cero los viajes de la semana actual (lun–dom). ¿Continuar?")) return;
  resetCurrentWeekTrips(); saveState(); renderAll();
};
(function autoWeeklyReset(){
  const now=new Date(); const monday=ymd(mondayOfWeek(now));
  if(state.lastWeekResetMonday!==monday){ resetCurrentWeekTrips(); state.lastWeekResetMonday=monday; saveState(); }
})();
function resetCurrentWeekTrips(){
  const m=mondayOfWeek(new Date()); const s=sundayOfWeek(new Date()); let d=new Date(m);
  while(d<=s){ const key=ymd(d); if(state.tripsByDate[key]){ for(const tid in state.tripsByDate[key]){ state.tripsByDate[key][tid].halfTrips=0; } } d=addDays(d,1); }
}

/* Gastos e IVA */
const catList=document.getElementById('cat-list'), exTableBody=document.querySelector('#expense-table tbody');
const exTotal=document.getElementById('ex-total'), exDate=document.getElementById('ex-date');
const exAmount=document.getElementById('ex-amount'), exNote=document.getElementById('ex-note');
document.getElementById('add-cat').onclick=()=>{
  const name=prompt("Nombre de la categoría:"); if(!name) return;
  const ymKey=ym(ui.exCursor).ym; ensureMonthExpenses(ymKey);
  state.expenses[ymKey].categories.push({id:crypto.randomUUID(),name,iva:false}); saveState(); renderGastos();
};
document.getElementById('add-expense').onclick=()=>{
  if(!ui.selectedCategoryId){ syncUI.set('err',"Selecciona una categoría"); return; }
  const dateVal=exDate.value || ymd(ui.exCursor); let amt=Number(exAmount.value);
  if(isNaN(amt)||amt<0){ syncUI.set('err',"Monto inválido"); return; }
  const note=exNote.value||""; const ymKey=ym(new Date(dateVal)).ym; ensureMonthExpenses(ymKey);
  state.expenses[ymKey].entries.push({id:crypto.randomUUID(), date:dateVal, categoryId:ui.selectedCategoryId, amount:amt, note});
  exAmount.value=""; exNote.value=""; saveState(); renderGastos();
};
document.getElementById('ex-prev').onclick=()=>{ ui.exCursor=addMonths(ui.exCursor,-1); renderGastos(); };
document.getElementById('ex-next').onclick=()=>{ ui.exCursor=addMonths(ui.exCursor,+1); renderGastos(); };
function ensureMonthExpenses(ymKey){ if(!state.expenses[ymKey]) state.expenses[ymKey]={categories:[], entries:[]}; }
function renderGastos(){
  document.getElementById('ex-label').textContent=fmtMonthLabel(ui.exCursor);
  const ymKey=ym(ui.exCursor).ym; ensureMonthExpenses(ymKey); const data=state.expenses[ymKey];
  catList.innerHTML=''; data.categories.forEach(cat=>{
    const el=document.createElement('div'); el.className='cat'+(ui.selectedCategoryId===cat.id?' active':'');
    el.innerHTML=`<header><div>${cat.name}</div><div class="row">
      <label class="small"><input type="checkbox" ${cat.iva?"checked":""} data-iva/> Genera IVA</label>
      <button class="btn" data-rename>Renombrar</button><button class="btn danger" data-del>Eliminar</button></div></header>`;
    el.onclick=(e)=>{ if(e.target.closest('button')||e.target.closest('input')) return; ui.selectedCategoryId=cat.id; renderGastos(); };
    el.querySelector('[data-iva]').onchange=(e)=>{ cat.iva=e.target.checked; saveState(); renderIVA(); };
    el.querySelector('[data-rename]').onclick=()=>{ const nn=prompt("Nuevo nombre:",cat.name); if(!nn) return; cat.name=nn; saveState(); renderGastos(); renderIVA(); };
    el.querySelector('[data-del]').onclick=()=>{
      if(!confirm(`¿Eliminar categoría "${cat.name}"? Se borrarán sus gastos del mes.`)) return;
      data.entries=data.entries.filter(en=>en.categoryId!==cat.id);
      data.categories=data.categories.filter(c=>c.id!==cat.id);
      if(ui.selectedCategoryId===cat.id) ui.selectedCategoryId=null;
      saveState(); renderGastos(); renderIVA();
    };
    catList.appendChild(el);
  });
  const sel=data.categories.find(c=>c.id===ui.selectedCategoryId);
  document.getElementById('cat-title').textContent=sel?`Categoría: ${sel.name}`:"Selecciona una categoría";
  exDate.value=ymd(new Date()); exTableBody.innerHTML=''; let totalCents=0;
  data.entries.filter(e=>!sel || e.categoryId===sel.id).sort((a,b)=>a.date.localeCompare(b.date)).forEach(en=>{
    const tr=document.createElement('tr');
    tr.innerHTML=`<td>${en.date}</td><td>${en.note||""}</td><td class="right">${money(toCents(en.amount))}</td><td class="right"><button class="btn danger" data-del>✕</button></td>`;
    tr.querySelector('[data-del]').onclick=()=>{ if(!confirm("¿Eliminar gasto?")) return; data.entries=data.entries.filter(e=>e.id!==en.id); saveState(); renderGastos(); renderIVA(); };
    exTableBody.appendChild(tr); totalCents+=toCents(en.amount);
  });
  document.getElementById('ex-total').textContent=money(totalCents);
  const tbl=document.querySelector('#cat-totals tbody'); const g=new Map(); data.categories.forEach(c=>g.set(c.id,0));
  data.entries.forEach(e=>g.set(e.categoryId,(g.get(e.categoryId)||0)+toCents(e.amount))); tbl.innerHTML=''; let grand=0;
  data.categories.forEach(c=>{ const amt=g.get(c.id)||0; grand+=amt; const tr=document.createElement('tr'); tr.innerHTML=`<td>${c.name}</td><td class="right">${money(amt)}</td>`; tbl.appendChild(tr); });
  document.getElementById('cat-grand').textContent=money(grand);
  renderIVA();
}

/* IVA */
const ivLabel=document.getElementById('iv-label');
document.getElementById('iv-prev').onclick=()=>{ ui.ivCursor=addMonths(ui.ivCursor,-1); renderIVA(); };
document.getElementById('iv-next').onclick=()=>{ ui.ivCursor=addMonths(ui.ivCursor,+1); renderIVA(); };
document.getElementById('btn-copy-iva').onclick=copyIVASummary;
function renderIVACatsList(){
  const list=document.getElementById('iva-cats'); list.innerHTML='';
  const ymKey=ym(ui.ivCursor).ym; ensureMonthExpenses(ymKey); const data=state.expenses[ymKey];
  data.categories.forEach(c=>{ const el=document.createElement('div'); el.className='cat';
    el.innerHTML=`<header><div>${c.name}</div><label class="small"><input type="checkbox" ${c.iva?"checked":""} data-iva/> Genera IVA</label></header>`;
    el.querySelector('[data-iva]').onchange=(e)=>{ c.iva=e.target.checked; saveState(); renderIVA(); };
    list.appendChild(el);
  });
}
function renderIVA(){
  ivLabel.textContent=fmtMonthLabel(ui.ivCursor); renderIVACatsList();
  const ymKey=ym(ui.ivCursor).ym; ensureMonthExpenses(ymKey); const data=state.expenses[ymKey];
  const withIVAIds=new Set(data.categories.filter(c=>c.iva).map(c=>c.id));
  const tbody=document.querySelector('#iva-table tbody'); tbody.innerHTML='';
  let base=0,tax=0,gross=0; const group=new Map();
  data.entries.forEach(e=>{
    if(withIVAIds.has(e.categoryId)){
      const amtC=toCents(e.amount); const baseC=Math.round(amtC/1.13); const ivaC=amtC-baseC;
      base+=baseC; tax+=ivaC; gross+=amtC; const name=data.categories.find(c=>c.id===e.categoryId)?.name||"Categoría";
      group.set(name,(group.get(name)||0)+amtC);
    }
  });
  group.forEach((amt,name)=>{
    const baseC=Math.round(amt/1.13), ivaC=amt-baseC;
    const tr=document.createElement('tr'); tr.innerHTML=`<td>${name}</td><td class="right">${money(baseC)}</td><td class="right">${money(ivaC)}</td><td class="right">${money(amt)}</td>`;
    tbody.appendChild(tr);
  });
  document.getElementById('iva-base').textContent=money(base);
  document.getElementById('iva-tax').textContent=money(tax);
  document.getElementById('iva-gross').textContent=money(gross);
}
function copyIVASummary(){
  const ymKey=ym(ui.ivCursor).ym; ensureMonthExpenses(ymKey); const data=state.expenses[ymKey];
  const withIVA=data.categories.filter(c=>c.iva);
  const header=["Categoría","Base ($)","IVA 13% ($)","Total ($)"]; const rows=[header.join("\t")];
  let base=0,tax=0,gross=0;
  withIVA.forEach(c=>{
    const sumCents=data.entries.filter(e=>e.categoryId===c.id).reduce((a,b)=>a+toCents(b.amount),0);
    if(sumCents>0){ const bC=Math.round(sumCents/1.13), iC=sumCents-bC; base+=bC; tax+=iC; gross+=sumCents; rows.push([c.name,money(bC),money(iC),money(sumCents)].join("\t")); }
  });
  rows.push(["TOTAL",money(base),money(tax),money(gross)].join("\t"));
  navigator.clipboard.writeText(rows.join("\n")).then(()=>syncUI.set('ok',"Resumen copiado"));
}

/* Backup/Restore */
document.getElementById('btn-backup').onclick=()=>{
  const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=`backup_camiones_${Date.now()}.json`; a.click();
};
document.getElementById('btn-restore').onclick=()=>document.getElementById('restore-file').click();
document.getElementById('restore-file').addEventListener('change',(ev)=>{
  const f=ev.target.files?.[0]; if(!f) return; const fr=new FileReader();
  fr.onload=()=>{ try{ state=normalizeState(JSON.parse(fr.result)); saveState(true); renderAll(); syncUI.set('ok',"Restaurado"); schedulePush(250);}catch{ syncUI.set('err',"Archivo inválido"); } };
  fr.readAsText(f);
});

/* Render maestro */
function renderAll(){
  const raw=JSON.stringify(state), h=simpleHash(raw);
  if(h===lastPulledHash && document.getElementById('op-calendar').children.length>0) return;
  lastPulledHash=h;
  renderCalendar(); renderTrucks(); renderGastos(); renderIVA();
}

/* INIT */
(function init(){
  try{
    renderAll(); document.getElementById('ex-date').value=ymd(new Date());
    syncPull().catch(()=>{});
    startAutoPull();
    console.log("App lista en GitHub Pages");
  }catch(e){
    console.error("Error en init, usando datos por defecto", e);
    state=defaultData(); saveState(true); renderAll();
  }
})();
