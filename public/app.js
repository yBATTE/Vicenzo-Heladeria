const app=document.querySelector('#app');
const params=new URLSearchParams(location.search);
let settings, actor, selected, scanner, movementId;
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const e=escapeHTML;
const read=id=>document.getElementById(id);
const date=value=>new Intl.DateTimeFormat('es-AR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Argentina/Buenos_Aires'}).format(new Date(value));
const ars=new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS'});
const localCard=()=>localStorage.getItem('heladeria-card');
async function api(path,data){
  const res=await fetch('/api'+path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result=await res.json();
  if(!res.ok) throw new Error(result.error);
  return result;
}
function form(id,run,output='status'){
  read(id).onsubmit=async event=>{
    event.preventDefault();
    const control=event.submitter;
    if(control) control.disabled=true;
    show('',output);
    try { await run(Object.fromEntries(new FormData(event.target))); }
    catch(error){show(error.message,output);}
    finally{if(control) control.disabled=false;}
  };
}
function show(message,id='status'){if(read(id)) read(id).textContent=message;}
function join(){
  app.innerHTML=`<section class="narrow"><div class="welcome"><h1>Tu club de<br><i>fidelidad</i></h1>
  <p>Juntá un sello con cada compra acreditada y canjeá tu premio al llegar a ${settings.goal}.</p></div>
  <form class="box" id="join"><h2>Creá tu tarjeta</h2><label>DNI<input name="dni" type="text" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="Ingresá tu DNI" required></label>
  <p>Usamos tu DNI para emitir una sola tarjeta por persona.</p>
  <button>Obtener mi tarjeta</button><output id="status" aria-live="polite"></output></form></section>`;
  form('join',async values=>{
    const created=await api('/cards',{dni:values.dni});
    location.replace('/?tarjeta='+created.id);
  });
}
function customer(card){
  localStorage.setItem('heladeria-card',card.id);
  const balance=Math.min(card.balance,settings.goal);
  app.innerHTML=`<section class="narrow stack">${settings.apple?`<section class="box stack"><h2>Guardá tu tarjeta en el iPhone</h2><a class="button" href="/api/card/${card.id}/apple">Añadir a Apple Wallet</a></section>`:''}<section class="card"><h2>Tu tarjeta de sellos</h2>
  <p>${card.alias?'Hola, '+e(card.alias)+' · ':''}${card.balance} sellos acumulados</p>
  <div class="stamp-grid" aria-hidden="true">${Array.from({length:Math.min(settings.goal,16)},(_,i)=>`<span class="stamp ${i<balance?'filled':''}">${i<balance?'✓':'·'}</span>`).join('')}</div>
  <strong>${card.balance>=settings.goal?'Ya podés canjear tu premio':settings.goal-card.balance+' sellos para tu próximo premio'}</strong><p>${e(settings.reward)}</p></section>
  <div class="box center"><h2>Mostrá este QR en caja</h2><img class="qr" src="/api/card/${card.id}/qr" alt="QR de tu tarjeta"><p class="code">${e(card.code)}</p>
  <div class="row">
  ${settings.google?`<a class="button" href="/api/card/${card.id}/google">Añadir a Google Wallet</a>`:''}
  <button class="secondary" id="refresh">Actualizar saldo</button></div></div>
  <div class="box"><label class="check"><input type="checkbox" id="consent" ${card.consent?'checked':''}> Recibir novedades en Wallet</label><output id="status" aria-live="polite"></output></div></section>`;
  read('refresh').onclick=async()=>{try{customer(await api('/card/'+card.id));}catch(error){show(error.message);}};
  read('consent').onchange=async event=>{
    const input=event.target; input.disabled=true;
    try{await api('/card/'+card.id+'/consent',{consent:input.checked});show('Preferencia guardada');}
    catch(error){input.checked=!input.checked;show(error.message);}
    finally{input.disabled=false;}
  };
}
function login(){
  app.innerHTML=`<form class="box narrow" id="login"><h1>Panel de caja</h1>
  <label>Usuario<input name="user" autocomplete="username" required></label><label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label>
  <button>Ingresar</button><output id="status" aria-live="polite"></output>
  ${settings.demo?'<p>Prueba local · caja / demo-caja · admin / demo-admin</p>':''}</form>`;
  form('login',async values=>{actor=await api('/login',values);panel();});
}
function panel(){
  app.innerHTML=`<div class="row panel-title"><div><h1>Panel de caja</h1><p>${e(actor.user)}</p></div><button class="secondary" id="logout">Salir</button></div>
  <div class="grid"><section class="box stack"><h2>Identificar cliente</h2><button id="scan">Escanear QR</button><div id="reader"></div>
  <form id="lookup"><label>Código de tarjeta<input name="code" placeholder="HEL-…" maxlength="40" required></label><button class="secondary">Buscar tarjeta</button></form>
  <output id="status" aria-live="polite"></output></section><section class="box" id="selected"><h2>Tarjeta del cliente</h2><p>Escaneá un QR o ingresá el código para consultar los sellos.</p></section></div>
  ${actor.role==='admin'?'<section class="box spaced" id="admin"></section>':''}`;
  form('lookup',values=>lookup(values.code));
  read('scan').onclick=toggleScan;
  read('logout').onclick=async()=>{try{await stopScanner();await api('/logout',{});selected=null;login();}catch(error){show(error.message);}};
  if(actor.role==='admin') loadAdmin().catch(error=>show(error.message));
}
async function lookup(code){
  selected=await api('/lookup?code='+encodeURIComponent(code));
  movementId=null;
  drawSelected();
}
function drawSelected(message=''){
  read('selected').innerHTML=`<h2>${e(selected.alias || selected.code)}</h2><p>${selected.balance} sellos · ${Math.floor(selected.balance/settings.goal)} premios disponibles</p>
  <form id="movement"><label>Monto de la compra (ARS)<input name="amount" inputmode="decimal" placeholder="Ej. 4500" maxlength="13" required></label>
  <button>Acreditar 1 sello</button></form><button class="secondary spaced" id="redeem" ${selected.balance<settings.goal?'disabled':''}>Canjear premio</button>
  <output id="movement-status" aria-live="polite"></output>`;
  show(message,'movement-status');
  form('movement',values=>move('credit',values.amount),'movement-status');
  read('redeem').onclick=async event=>{
    if(!confirm('¿Confirmás el canje por '+settings.reward+'?')) return;
    event.target.disabled=true;
    try{await move('redeem');}catch(error){show(error.message,'movement-status');}
    finally{event.target.disabled=false;}
  };
}
async function move(kind,amount){
  const key=selected.id+'|'+kind+'|'+(amount || '');
  if(movementId?.key!==key) movementId={key,id:crypto.randomUUID()};
  const result=await api('/movement',{id:movementId.id,cardId:selected.id,kind,amount});
  movementId=null;
  selected=result.card;
  drawSelected((kind==='credit'?'Sello acreditado.':'Canje registrado.')+(result.synced?'':' Actualización de Wallet pendiente.'));
  if(actor.role==='admin') loadAdmin().catch(error=>show(error.message));
}
async function stopScanner(){
  if(!scanner) return;
  await scanner.stop();
  scanner.clear();
  scanner=null;
  if(read('scan')) read('scan').textContent='Escanear QR';
}
async function toggleScan(){
  const button=read('scan');
  button.disabled=true;
  try{
    if(scanner){await stopScanner();return;}
    if(!window.Html5Qrcode) await new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='/api/scanner.js';
      script.onload=resolve;script.onerror=()=>reject(new Error('No se pudo cargar la cámara'));document.head.append(script);
    });
    scanner=new window.Html5Qrcode('reader',{formatsToSupport:[window.Html5QrcodeSupportedFormats.QR_CODE]});
    let scanning=false;
    await scanner.start({facingMode:'environment'},{fps:8,qrbox:220},async code=>{
      if(scanning) return;
      scanning=true;
      try{await stopScanner();await lookup(code);}catch(error){show(error.message);}
    });
    button.textContent='Cerrar cámara';
  }catch{scanner=null;show('No pudimos abrir la cámara. Revisá el permiso o ingresá el código de la tarjeta.');}
  finally{button.disabled=false;}
}
async function loadAdmin(q=''){
  const data=await api('/admin?q='+encodeURIComponent(q));
  const section=read('admin');
  if(!section) return;
  section.innerHTML=`<h2>Administración</h2><p>${data.totals.cards} tarjetas · ${data.totals.credits} sellos acreditados · ${data.totals.redemptions} canjes</p>
  <div class="row"><a class="button secondary" href="/api/admin/store-poster" target="_blank" rel="noopener">Abrir cartel con QR de alta</a></div>
  <form id="search"><label>Buscar clientes<input name="q" value="${e(q)}" maxlength="60" placeholder="Nombre o código"></label><button class="secondary">Buscar</button></form>
  <div class="scroll spaced"><table><thead><tr><th>Cliente</th><th>Código</th><th>Sellos</th><th>Avisos</th></tr></thead><tbody>
  ${data.cards.map(card=>`<tr><td>${e(card.alias || 'Sin nombre')}</td><td>${e(card.code)}</td><td>${card.balance}</td><td>${card.consent?'Sí':'No'}</td></tr>`).join('')}</tbody></table></div>
  ${settings.apple||settings.google?`<form class="spaced" id="announcement"><label>Enviar novedad a un cliente<select name="cardId" required><option value="">Elegí una tarjeta</option>${data.cards.filter(card=>card.consent).map(card=>`<option value="${card.id}">${e(card.alias || card.code)}</option>`).join('')}</select></label>
  <label>Título<input name="title" required maxlength="50"></label><label>Mensaje<textarea name="message" required maxlength="150"></textarea></label><button>Enviar aviso</button></form>`:''}
  ${data.pending?'<button class="secondary spaced" id="retry">Reintentar sincronizaciones</button>':''}
  <output id="admin-status" aria-live="polite"></output>
  <h2 class="spaced">Últimos movimientos</h2><div class="scroll"><table><thead><tr><th>Fecha</th><th>Tarjeta</th><th>Operación</th><th>Monto</th><th>Usuario</th></tr></thead><tbody>
  ${data.movements.map(item=>`<tr><td>${date(item.created_at)}</td><td>${e(item.alias || item.code)}</td><td>${item.delta>0?'Sello':'Canje'}</td><td>${item.amount_cents == null ? '—' : ars.format(Number(item.amount_cents)/100)}</td><td>${e(item.staff)}</td></tr>`).join('')}</tbody></table></div>`;
  form('search',values=>loadAdmin(values.q),'admin-status');
  if(read('announcement')) form('announcement',async values=>{
    if(!confirm('¿Enviar este aviso al cliente elegido?')) return;
    const result=await api('/announcement',values);
    read('announcement').reset();
    await loadAdmin(q);
    show(result.synced?'Aviso procesado por Wallet.':'Aviso registrado. Quedó una sincronización pendiente.','admin-status');
  },'admin-status');
  if(read('retry')) read('retry').onclick=async event=>{
    event.target.disabled=true;
    try{const result=await api('/retry',{});await loadAdmin(q);show(result.processed+' actualizaciones procesadas.','admin-status');}
    catch(error){show(error.message,'admin-status');event.target.disabled=false;}
  };
}

try{
  settings=await api('/config');
  read('brand').textContent=settings.brand;
  document.title=settings.brand;
  if(params.has('panel')){
    try{actor=await api('/session');panel();}catch{login();}
  }else{
    const id=params.get('tarjeta') || localCard();
    if(id){
      try{customer(await api('/card/'+encodeURIComponent(id)));}
      catch(error){join();show(error.message);}
    }else join();
  }
}catch(error){app.innerHTML='<section class="box narrow"><h2>No pudimos cargar el club</h2><p></p></section>';app.querySelector('p').textContent=error.message;}
