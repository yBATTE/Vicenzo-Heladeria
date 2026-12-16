const app=document.querySelector('#app');
const params=new URLSearchParams(location.search);
let settings, actor, selected, scanner, scannerStarting, scannerStopping, movementId, campaignDraft;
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
function identityFields(name=''){
  return `<label>DNI<input name="dni" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="12345678" required></label>
  <label>Nombre y apellido<input name="name" autocomplete="name" maxlength="80" value="${e(name)}" required></label>
  <label>Celular con código de área<input name="phone" type="tel" autocomplete="tel" maxlength="30" placeholder="11 2345 6789" required></label>`;
}
const shortDate=value=>new Intl.DateTimeFormat('es-AR',{dateStyle:'medium',timeZone:'America/Argentina/Buenos_Aires'}).format(new Date(value));
function milestones(rewards){
  return `<div class="milestones">${rewards.map(reward=>`<div class="milestone ${e(reward.status || '')}">
  <span>${reward.level} sellos</span><strong>${e(reward.label)}</strong>
  ${reward.status==='available'?'<small>Disponible</small>':reward.status==='redeemed'?'<small>Canjeado</small>':''}
  </div>`).join('')}</div>`;
}
function recoverCard(token){
  app.innerHTML=`<form class="box narrow" id="recover-card"><h2>Recuperá tu tarjeta Vicenzo</h2>
  <p>Volvé a abrir tu tarjeta con los sellos y premios que ya tenías.</p>
  <button>Recuperar mi tarjeta</button>
  <output id="status" aria-live="polite"></output></form>`;
  form('recover-card',async()=>{
    const {cardId}=await api('/recover',{token});
    localStorage.setItem('heladeria-card',cardId);
    location.replace('/?tarjeta='+encodeURIComponent(cardId));
  });
}
function join(){
  app.innerHTML=`<section class="narrow stack">
  <div class="card vicenzo-card"><h1>Club Vicenzo</h1>
  <p>Sumá un sello por compra de ${ars.format(settings.minimumCents/100)} o más. Tenés ${settings.validityDays} días desde el primer sello para canjear.</p>
  ${milestones(settings.rewards)}</div>
  <form class="box" id="join"><h2>Creá tu tarjeta</h2>${identityFields()}
  <label class="check"><input type="checkbox" name="promos" value="yes" checked> Quiero recibir promos de Vicenzo en Wallet</label>
  <button>Obtener mi tarjeta</button><output id="status" aria-live="polite"></output></form></section>`;
  form('join',async values=>{
    const {dni,name,phone,promos}=values;
    const created=await api('/cards',{dni,name,phone,consent:promos==='yes'});
    history.replaceState(null,'','/?tarjeta='+encodeURIComponent(created.id));
    customer(created,true);
  });
}
function stampGrid(card){
  const labels={3:'10%',6:'15%',10:'½ kg'};
  return `<div class="stamp-grid reward-stamps" role="list" aria-label="Sellos: ${card.balance} de ${settings.goal}">${Array.from({length:settings.goal},(_,index)=>{
    const level=index+1;
    const reward=card.rewards.find(item=>item.level===level);
    const earned=level<=card.balance;
    const label='Sello '+level+(earned?', acreditado':', pendiente')+(reward?', '+reward.label:'');
    return `<span role="listitem" aria-label="${e(label)}" class="stamp ${earned?'filled':''} ${reward?'reward-stamp':''}">${labels[level] || ''}</span>`;
  }).join('')}</div>`;
}
function walletPrompt(card){
  if(!card.profileComplete) return '';
  const android=/Android/i.test(navigator.userAgent);
  const ios=/iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  const apple=settings.apple && !android;
  const google=settings.google && !ios;
  if(!apple && !google && !android) return '';
  const path='/api/card/'+encodeURIComponent(card.id);
  return `<section class="box wallet-prompt" aria-labelledby="wallet-title">
    <h2 id="wallet-title" tabindex="-1">Agregá la tarjeta a tu billetera virtual</h2>
    ${apple?`<a class="button wallet-button" href="${path}/apple">Agregar a Apple Wallet</a>`:''}
    ${google?`<a class="button wallet-button" href="${path}/google">Agregar a Google Wallet</a>`:''}
    ${android && !google?'<p>Google Wallet estará disponible próximamente. Mientras tanto, podés usar el QR de abajo en caja.</p>':''}
  </section>`;
}
function customer(card,focusWallet=false){
  localStorage.setItem('heladeria-card',card.id);
  app.innerHTML=`<section class="narrow stack">
  ${walletPrompt(card)}
  <section class="card vicenzo-card">
    <h1>Club Vicenzo</h1>
    ${card.alias?`<p class="card-holder">${e(card.alias)}</p>`:''}
    <div class="card-balance"><strong>${card.balance} / ${settings.goal}</strong> sellos</div>
    ${stampGrid(card)}
    <p>${card.expiresAt?'Válido hasta el '+shortDate(card.expiresAt):card.expired?'El ciclo venció. Tu próxima compra válida inicia uno nuevo.':'Tu ciclo de 60 días empieza con el primer sello.'}</p>
    ${milestones(card.rewards)}
  </section>
  ${!card.profileComplete?`<form class="box" id="profile"><h2>Completá los datos del titular</h2>${identityFields(card.alias)}<button>Guardar datos</button><output id="profile-status" aria-live="polite"></output></form>`:''}
  <div class="box center"><h2>Mostrá este QR en caja</h2><img class="qr" src="/api/card/${card.id}/qr" alt="QR de tu tarjeta"><p class="code">${e(card.code)}</p>
  <button class="secondary" id="refresh">Actualizar saldo</button></div>
  <div class="box"><label class="check"><input type="checkbox" id="consent" ${card.consent?'checked':''}> Quiero recibir promos de Vicenzo en Wallet</label><output id="status" aria-live="polite"></output></div></section>`;
  if(focusWallet){
    read('wallet-title')?.focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  if(read('profile')) form('profile',async values=>customer(await api('/card/'+card.id+'/profile',values),true),'profile-status');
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
function passwordPanel(){
  const temporary=Boolean(actor.mustChange);
  app.innerHTML=`<form id="change-password" class="box narrow">
    <h2>${temporary?'Elegí tu clave de caja':'Cambiar contraseña'}</h2>
    <p>${temporary?'Ingresá la clave temporal y elegí una nueva.':'Ingresá tu clave actual y elegí una nueva de al menos 12 caracteres.'}</p>
    <label>${temporary?'Clave temporal':'Clave actual'}<input name="current" type="password" autocomplete="current-password" required maxlength="160"></label>
    <label>Nueva clave<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="160"></label>
    <label>Repetí la nueva clave<input name="confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="160"></label>
    <button>${temporary?'Guardar clave y entrar':'Guardar nueva clave'}</button>
    <button type="button" class="secondary" id="exit-password">${temporary?'Salir':'Volver al panel'}</button>
    <output id="status" aria-live="polite"></output></form>`;
  form('change-password',async values=>{
    if(values.password!==values.confirm) throw new Error('Las claves no coinciden');
    actor=await api('/staff/password',{current:values.current,password:values.password});
    panel();
    show('Clave actualizada.',actor.role==='admin'?'panel-status':'status');
  });
  read('exit-password').onclick=async()=>{
    if(!temporary){panel();return;}
    try{await api('/logout',{});login();}catch(error){show(error.message);}
  };
}
function panel(){
  if(actor.mustChange){passwordPanel();return;}
  const isAdmin=actor.role==='admin';
  app.innerHTML=`<div class="row panel-title"><div><h1>${isAdmin?'Administración':'Panel de caja'}</h1><p>Club Vicenzo · ${e(actor.user)}</p></div><div class="row">${actor.canChangePassword?'<button class="secondary" id="change-own-password">Cambiar clave</button>':''}<button class="secondary" id="logout">Salir</button></div></div>
  ${isAdmin?`<nav class="row admin-nav" aria-label="Secciones de administración">
    <button type="button" data-section="checkout" aria-pressed="false">Caja</button>
    <button type="button" data-section="admin" aria-pressed="true">Clientes</button>
    <button type="button" data-section="notifications" aria-pressed="false">Notificaciones</button>
    <button type="button" data-section="staff-users" aria-pressed="false">Usuarios de caja</button></nav>
    <output class="panel-status" id="panel-status" aria-live="polite"></output>`:''}
  <div class="grid" id="checkout" data-admin-view ${isAdmin?'hidden':''}><section class="box stack"><h2>Identificar cliente</h2><button id="scan">Escanear QR</button><div id="reader"></div>
  <form id="lookup"><label>Código de tarjeta<input name="code" placeholder="HEL-…" maxlength="40" required></label><button class="secondary">Buscar tarjeta</button></form>
  <output id="status" aria-live="polite"></output></section><section class="box" id="selected"><h2>Tarjeta del cliente</h2><p>Escaneá un QR o ingresá el código para consultar los sellos.</p></section></div>
  ${isAdmin?'<section class="box" id="admin" data-admin-view></section><section id="notifications" data-admin-view hidden></section><section id="staff-users" data-admin-view hidden></section>':''}`;
  form('lookup',values=>lookup(values.code));
  read('scan').onclick=toggleScan;
  if(read('change-own-password')) read('change-own-password').onclick=async()=>{
    try{await stopScanner();passwordPanel();}catch(error){show(error.message);}
  };
  read('logout').onclick=async()=>{try{await stopScanner();await api('/logout',{});selected=null;login();}catch(error){show(error.message);}};
  if(isAdmin) connectAdminNavigation();
}
function connectAdminNavigation(){
  const tabs=[...app.querySelectorAll('[data-section]')];
  const views=new Map(tabs.map(tab=>[tab,read(tab.dataset.section)]));
  const loaders={admin:loadAdmin,notifications:loadCampaigns,'staff-users':loadStaff};
  const pending=new Map();
  async function loadView(view){
    const loader=loaders[view.id];
    if(!loader || view.dataset.loaded==='true' || pending.has(view)) return;
    if(!view.firstElementChild){
      view.innerHTML='<div class="admin-loading" role="status"><span></span>Cargando sección…</div>';
    }
    view.setAttribute('aria-busy','true');
    const task=loader();
    pending.set(view,task);
    try{
      await task;
      if(view.isConnected) view.dataset.loaded='true';
    }catch(error){
      if(view.isConnected && !view.hidden) show(error.message,'panel-status');
      if(view.isConnected && !view.dataset.loaded) {
        view.innerHTML='<p class="notice">No pudimos cargar esta sección. Volvé a tocar el menú para reintentar.</p>';
      }
    }finally{
      pending.delete(view);
      view.removeAttribute('aria-busy');
    }
  }
  for(const [tab,view] of views){
    tab.setAttribute('aria-controls',view.id);
    tab.onclick=()=>{
      show('','panel-status');
      for(const [item,section] of views){
        item.setAttribute('aria-pressed',String(item===tab));
        section.hidden=item!==tab;
      }
      if(view.id!=='checkout') stopScanner().catch(error=>show(error.message,'panel-status'));
      void loadView(view);
    };
  }
  void loadView(read('admin'));
}

async function lookup(code){
  selected=await api('/lookup?code='+encodeURIComponent(code));
  movementId=null;
  drawSelected();
}
function drawSelected(message=''){
  const available=selected.rewards.filter(reward=>reward.status==='available');
  read('selected').innerHTML=`<h2>${e(selected.alias || selected.code)}</h2><p>${selected.balance} / ${settings.goal} sellos${selected.expiresAt?' · Vence el '+shortDate(selected.expiresAt):''}</p>
  <form id="movement"><label>Monto de la compra (ARS)<input name="amount" inputmode="decimal" placeholder="Ej. 6500" maxlength="13" required></label>
  <button>Acreditar 1 sello</button></form>
  ${available.length?`<form id="redeem" class="spaced"><label>Premio disponible<select name="rewardLevel">
    ${available.map(reward=>`<option value="${reward.level}">${e(reward.label)}</option>`).join('')}
    </select></label><button class="secondary">Registrar canje</button></form>`:''}
  <output id="movement-status" aria-live="polite"></output>`;
  show(message,'movement-status');
  form('movement',values=>move('credit',values.amount),'movement-status');
  if(read('redeem')) form('redeem',async values=>{
    const reward=available.find(item=>item.level===Number(values.rewardLevel));
    if(confirm('¿Confirmás el canje de '+reward.label+'?')) await move('redeem',undefined,reward.level);
  },'movement-status');
}
async function move(kind,amount,rewardLevel){
  const key=selected.id+'|'+kind+'|'+(amount || rewardLevel);
  if(movementId?.key!==key) movementId={key,id:crypto.randomUUID()};
  const result=await api('/movement',{id:movementId.id,cardId:selected.id,kind,amount,rewardLevel});
  movementId=null;
  selected=result.card;
  drawSelected((kind==='credit'?'Sello acreditado.':'Canje registrado.')+(result.synced?'':' Actualización de Wallet pendiente.'));
  if(actor.role==='admin' && read('admin')) delete read('admin').dataset.loaded;
}
async function stopScanner(){
  if(scannerStopping) return scannerStopping;
  if(!scanner) return;
  const current=scanner;
  scannerStopping=(async()=>{
    if(scannerStarting && !(await scannerStarting.then(()=>true,()=>false))) return;
    await current.stop();
    current.clear();
    if(scanner===current) scanner=null;
    if(read('scan')) read('scan').textContent='Escanear QR';
  })();
  try{await scannerStopping;}finally{scannerStopping=null;}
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
    if(!button.isConnected || read('checkout')?.hidden) return;
    scanner=new window.Html5Qrcode('reader',{formatsToSupport:[window.Html5QrcodeSupportedFormats.QR_CODE]});
    let scanning=false;
    scannerStarting=scanner.start({facingMode:'environment'},{fps:8,qrbox:220},async code=>{
      if(scanning) return;
      scanning=true;
      try{await stopScanner();await lookup(code);}catch(error){show(error.message);}
    });
    await scannerStarting;
    if(scanner && !read('checkout')?.hidden) button.textContent='Cerrar cámara';
  }catch{
    scanner=null;
    if(!read('checkout')?.hidden) show('No pudimos abrir la cámara. Revisá el permiso o ingresá el código de la tarjeta.');
  }finally{
    scannerStarting=null;
    button.disabled=false;
  }
}
function clientActions(card){
  return `<button type="button" class="secondary client-more" data-client-actions="${card.id}"
    aria-label="Acciones de ${e(card.alias || card.code)}" aria-haspopup="dialog" aria-controls="client-dialog">⋯</button>`;
}
function clientDialog(dialog,title,content,kind='detail'){
  dialog.dataset.kind=kind;
  dialog.style.removeProperty('left');
  dialog.style.removeProperty('top');
  dialog.innerHTML=`<h2 id="client-dialog-title" tabindex="-1">${e(title)}</h2>${content}`;
  if(!dialog.open) dialog.showModal();
  dialog.querySelector('h2').focus();
}
function openClientActions(dialog,card,button){
  const available=(settings.apple||settings.google) && card.consent;
  const reason=card.consent?'Wallet todavía no está configurado.':'El cliente no activó las promos en Wallet.';
  const anchor=button.getBoundingClientRect();
  clientDialog(dialog,card.alias || card.code,`<div class="client-actions">
    <button type="button" data-client-command="recover">Recuperar tarjeta</button>
    <button type="button" data-client-command="announce" ${available?'':'disabled'}>Enviar aviso</button>
    ${available?'':`<p class="notice">${reason}</p>`}
  </div>`,'actions');
  const width=dialog.offsetWidth;
  const height=dialog.offsetHeight;
  const top=anchor.bottom+height+8<=window.innerHeight ? anchor.bottom+4 : anchor.top-height-4;
  dialog.style.left=Math.min(Math.max(8,anchor.right-width),window.innerWidth-width-8)+'px';
  dialog.style.top=Math.max(8,top)+'px';
  dialog.querySelector('[data-client-command]').focus();
}
async function showClientRecovery(dialog,card){
  clientDialog(dialog,'Recuperar tarjeta',`<p>${e(card.alias || card.code)}</p>
    <p id="client-recovery-status" role="status">Generando QR…</p>
    <button type="button" class="secondary" data-client-command="close">Cerrar</button>`);
  const status=dialog.querySelector('#client-recovery-status');
  try{
    const {qr,expiresAt}=await api('/admin/recovery-qr',{cardId:card.id});
    if(!dialog.open || !dialog.contains(status)) return;
    const expires=new Intl.DateTimeFormat('es-AR',{timeStyle:'short',timeZone:'America/Argentina/Buenos_Aires'}).format(new Date(expiresAt));
    clientDialog(dialog,'Recuperar tarjeta',`<div class="recovery-ticket">
      <img width="240" height="240" alt="QR temporal de recuperación" src="${e(qr)}">
      <p>Mostrale este QR a ${e(card.alias || card.code)}. Se puede usar una vez y vence a las ${e(expires)}.</p>
      <button type="button" class="secondary" data-client-command="close">Cerrar</button>
    </div>`);
  }catch(error){
    if(dialog.open && dialog.contains(status)) status.textContent=error.message;
  }
}
function showClientAnnouncement(dialog,card){
  if(!card.consent || !(settings.apple||settings.google)) return;
  clientDialog(dialog,'Enviar aviso',`<p>Destinatario: <strong>${e(card.alias || card.code)}</strong></p>
    <form id="client-announcement">
      <label>Título<input name="title" maxlength="50" required></label>
      <label>Mensaje<textarea name="message" maxlength="150" rows="3" required></textarea></label>
      <div class="row"><button>Enviar aviso</button><button type="button" class="secondary" data-client-command="close">Cancelar</button></div>
      <output id="client-announcement-status" aria-live="polite"></output>
    </form>`);
  const composer=read('client-announcement');
  composer.querySelector('input').focus();
  form('client-announcement',async values=>{
    const result=await api('/announcement',{cardId:card.id,...values});
    if(!dialog.isConnected) return;
    if(dialog.open && dialog.contains(composer)) dialog.close();
    show(result.synced?'Aviso procesado por Wallet.':'Aviso registrado. Quedó una sincronización pendiente.','admin-status');
    if(!result.synced) read('retry').hidden=false;
  },'client-announcement-status');
}
async function loadAdmin(q=''){
  const section=read('admin');
  if(!section) return;
  const data=await api('/admin?q='+encodeURIComponent(q));
  if(!section.isConnected) return;
  section.innerHTML=`<h2>Clientes y actividad</h2>
  <div class="admin-kpis"><div><strong>${data.totals.cards}</strong><span>Tarjetas</span></div>
  <div><strong>${data.totals.credits}</strong><span>Sellos acreditados</span></div>
  <div><strong>${data.totals.redemptions}</strong><span>Canjes registrados</span></div></div>
  <div class="row"><a class="button secondary" href="/api/admin/store-poster" target="_blank" rel="noopener">Abrir cartel con QR de alta</a></div>
  <form id="search"><label>Buscar clientes<input name="q" value="${e(q)}" maxlength="60" placeholder="Nombre o código"></label><button class="secondary">Buscar</button></form>
  <details class="recovery-tools"><summary>Buscar por DNI para recuperar una tarjeta</summary>
  <form id="recovery-lookup"><label>DNI del cliente<input name="dni" inputmode="numeric" maxlength="12" required></label>
  <button class="secondary">Buscar por DNI</button></form><div id="recovery-target"></div></details>
  <div class="scroll spaced"><table><thead><tr><th>Cliente</th><th>Código</th><th>Sellos</th><th>Avisos</th><th><span class="sr-only">Acciones</span></th></tr></thead><tbody>
  ${data.cards.map(card=>`<tr><td>${e(card.alias || 'Sin nombre')}</td><td>${e(card.code)}</td><td>${card.balance}</td><td>${card.consent?'Sí':'No'}</td><td class="client-actions-cell">${clientActions(card)}</td></tr>`).join('')}</tbody></table></div>
  <dialog id="client-dialog" aria-labelledby="client-dialog-title" class="client-dialog"></dialog>
  <button type="button" class="secondary spaced" id="retry" ${data.pending?'':'hidden'}>Reintentar sincronizaciones</button>
  <output id="admin-status" aria-live="polite"></output>
  <h2 class="spaced">Últimos movimientos</h2><div class="scroll"><table><thead><tr><th>Fecha</th><th>Tarjeta</th><th>Operación</th><th>Monto</th><th>Usuario</th></tr></thead><tbody>
  ${data.movements.map(item=>`<tr><td>${date(item.created_at)}</td><td>${e(item.alias || item.code)}</td><td>${item.kind==='credit'?'Sello':e(settings.rewards.find(reward=>reward.level===item.reward_level)?.label || 'Canje')}</td><td>${item.amount_cents == null ? '—' : ars.format(Number(item.amount_cents)/100)}</td><td>${e(item.staff)}</td></tr>`).join('')}</tbody></table></div>`;
  form('search',values=>loadAdmin(values.q),'admin-status');
  const clients=new Map(data.cards.map(card=>[card.id,card]));
  const dialog=read('client-dialog');
  let selectedClient;
  form('recovery-lookup',async values=>{
    read('recovery-target').replaceChildren();
    const card=await api('/admin/recovery-lookup',values);
    if(!section.isConnected || !dialog.isConnected) return;
    clients.set(card.id,card);
    read('recovery-lookup').reset();
    read('recovery-target').innerHTML=`<div class="row recovery-result">
      <strong>${e(card.alias || 'Tarjeta sin nombre')}</strong><span>${e(card.code)} · ${card.balance} sellos</span>
      ${clientActions(card)}</div>`;
  },'admin-status');
  section.onclick=event=>{
    const button=event.target.closest('button[data-client-actions]');
    if(!button) return;
    selectedClient=clients.get(button.dataset.clientActions);
    if(selectedClient) openClientActions(dialog,selectedClient,button);
  };
  dialog.onclick=event=>{
    if(event.target===dialog){
      const bounds=dialog.getBoundingClientRect();
      if(event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom) dialog.close();
    }
    const action=event.target.closest('button[data-client-command]')?.dataset.clientCommand;
    if(action==='close') dialog.close();
    if(action==='recover') void showClientRecovery(dialog,selectedClient);
    if(action==='announce') showClientAnnouncement(dialog,selectedClient);
  };
  dialog.onclose=()=>{if(!dialog.open) dialog.replaceChildren();};
  if(read('retry')) read('retry').onclick=async event=>{
    event.target.disabled=true;
    try{const result=await api('/retry',{});await loadAdmin(q);show(result.processed+' actualizaciones procesadas.','admin-status');}
    catch(error){show(error.message,'admin-status');event.target.disabled=false;}
  };
}

async function loadStaff(temporary=null,message=''){
  const section=read('staff-users');
  if(!section) return;
  const {users}=await api('/admin/users');
  if(!section.isConnected) return;
  const activeCount=users.filter(user=>user.active).length;
  section.innerHTML=`<div class="grid campaign-grid">
    <section class="box stack">
      <h2>Crear usuario de caja</h2>
      <form id="staff-create"><label>Nombre y apellido<input name="name" required maxlength="80" placeholder="Ej. Martina Pérez"></label>
        <button>Crear usuario</button></form>
      <p>El usuario se genera a partir del nombre. La clave temporal vence en 24 horas y se cambia al ingresar.</p>
      ${temporary?`<section class="recovery-tools stack"><strong>Clave temporal de ${e(temporary.user)}</strong>
        <code>${e(temporary.password)}</code><p>Disponible hasta ${date(temporary.expiresAt)}.</p>
        <button type="button" class="secondary" id="staff-copy">Copiar usuario y clave</button>
      </section>`:''}
      <output id="staff-status" aria-live="polite"></output>
    </section>
    <section class="box stack">
      <div><h2>Equipo de caja</h2><p>${activeCount} activos · ${users.length-activeCount} desactivados</p></div>
      <div class="campaign-list">${users.length?users.map(user=>`<article>
        <strong>${e(user.name)}</strong><p>Usuario: ${e(user.username)}</p>
        <span>${user.active?'Activo':'Desactivado'}${user.must_change?(Date.parse(user.temp_until)<=Date.now()?' · Clave temporal vencida':' · Cambio de clave pendiente'):''}</span>
        <div class="row">
          <button type="button" class="secondary" data-staff="${e(user.username)}" data-active="${!user.active}">${user.active?'Desactivar':'Activar'}</button>
          <button type="button" class="secondary" data-staff="${e(user.username)}" data-reset="1">Generar nueva clave</button>
        </div></article>`).join(''):'<p>Todavía no hay usuarios creados desde el panel.</p>'}</div>
    </section></div>`;
  show(message,'staff-status');
  form('staff-create',async values=>{
    const created=await api('/admin/users',values);
    await loadStaff(created,'Usuario creado.');
  },'staff-status');
  if(read('staff-copy')) read('staff-copy').onclick=async()=>{
    try{
      await navigator.clipboard.writeText('Usuario: '+temporary.user+'\nClave temporal: '+temporary.password);
      show('Usuario y clave copiados.','staff-status');
    }catch{show('Seleccioná y copiá los datos que aparecen arriba.','staff-status');}
  };
  section.onclick=async event=>{
    const button=event.target.closest('button[data-staff]');
    if(!button) return;
    const user=button.dataset.staff;
    const resetting=button.dataset.reset==='1';
    const active=button.dataset.active==='true';
    if(resetting && !confirm('¿Generar una nueva clave para '+user+'? La anterior y sus sesiones dejarán de funcionar.')) return;
    if(!resetting && !active && !confirm('¿Desactivar a '+user+' y cerrar sus sesiones de caja?')) return;
    button.disabled=true;
    try{
      if(resetting){
        const credentials=await api('/admin/user-reset',{user});
        await loadStaff(credentials,'Clave temporal generada.');
      }else{
        await api('/admin/user-active',{user,active});
        await loadStaff(null,active?'Usuario activado.':'Usuario desactivado.');
      }
    }catch(error){show(error.message,'staff-status');button.disabled=false;}
  };
}

const campaignModes={now:'En el momento',once:'Una vez',daily:'Diaria',weekly:'Semanal'};
async function loadCampaigns(message=''){
  const section=read('notifications');
  if(!section) return;
  const data=await api('/admin/campaigns');
  if(!section.isConnected) return;
  const pending=data.runs.reduce((sum,run)=>sum+Number(run.pending),0);
  section.innerHTML=`<div class="grid campaign-grid">
    <section class="box stack">
      <div><h2>Nueva notificación</h2><p>Apple Wallet · <strong>${data.audience}</strong> tarjetas con pase registrado y avisos aceptados.</p></div>
      ${settings.apple?`<form id="new-campaign">
        <label>Título<input name="title" required maxlength="50" placeholder="Ej. Hoy hay un sabor nuevo"></label>
        <label>Mensaje<textarea name="message" required maxlength="150" rows="3"></textarea></label>
        <label>Cuándo enviar<select name="mode" id="campaign-mode">
          ${Object.entries(campaignModes).map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}
        </select></label>
        <label id="campaign-datetime" hidden>Primer envío · hora argentina<input type="datetime-local" name="start" id="campaign-start" disabled></label>
        <button id="campaign-submit">Enviar ahora</button>
        </form>`:'<p>Configurá Apple Wallet para enviar campañas.</p>'}
      <p class="notice">${data.lastAutomaticRun
        ? 'Última revisión automática: '+date(data.lastAutomaticRun)+'.'
        : data.cronConfigured?'Aún no pasó el programador automático.':'Para activar la programación automática, configurá CRON_SECRET y desplegá.'}</p>
      <output id="campaign-status" aria-live="polite"></output>
    </section>
    <section class="box stack">
      <div><h2>Programación</h2><p>${pending} entregas pendientes en el historial.</p></div>
      <div class="row"><button class="secondary" id="process-campaigns" ${settings.apple?'':'disabled'}>Procesar avisos pendientes</button></div>
      <div class="campaign-list">${data.campaigns.length?data.campaigns.map(campaign=>`<article>
        <strong>${e(campaign.title)}</strong><p>${e(campaign.message)}</p>
        <span>${campaignModes[campaign.mode]} · ${campaign.next_at?(campaign.paused?'Pausada · '+date(campaign.next_at):'Próximo envío '+date(campaign.next_at)):'Sin próximas ejecuciones'}</span>
        ${campaign.next_at?`<button type="button" class="secondary" data-campaign="${campaign.id}" data-pause="${!campaign.paused}">${campaign.paused?'Reanudar':'Pausar'}</button>`:''}
        </article>`).join(''):'<p>Todavía no hay campañas.</p>'}</div>
    </section></div>
    <section class="box spaced">
      <h2>Historial de envíos</h2>
      <p>«Aceptados» indica que Apple recibió el aviso para al menos un dispositivo de esa tarjeta.</p>
      ${data.runs.length?`<div class="scroll"><table><thead><tr><th>Fecha prevista</th><th>Campaña</th><th>Tarjetas</th><th>Aceptados</th><th>Pendientes</th><th>Omitidos</th><th>Fallidos</th></tr></thead>
      <tbody>${data.runs.map(run=>`<tr><td>${date(run.scheduled_at)}</td><td>${e(run.title)}</td><td>${run.recipients}</td><td>${run.sent}</td><td>${run.pending}</td><td>${run.skipped}</td><td>${run.failed}</td></tr>`).join('')}</tbody></table></div>`:'<p>Todavía no hubo envíos.</p>'}
    </section>`;
  show(message,'campaign-status');
  if(read('new-campaign')){
    read('campaign-mode').onchange=event=>{
      const planned=event.target.value!=='now';
      read('campaign-datetime').hidden=!planned;
      read('campaign-start').disabled=!planned;
      read('campaign-start').required=planned;
      read('campaign-submit').textContent=planned?'Programar aviso':'Enviar ahora';
    };
    form('new-campaign',async values=>{
      const prompt=values.mode==='now'?`¿Enviar el aviso a las ${data.audience} tarjetas habilitadas actualmente?`:'¿Confirmás esta programación para todas las tarjetas habilitadas al momento del envío?';
      if(!confirm(prompt)) return;
      const key=JSON.stringify(values);
      if(campaignDraft?.key!==key) campaignDraft={id:crypto.randomUUID(),key};
      await api('/admin/campaigns',{...values,id:campaignDraft.id});
      campaignDraft=null;
      await loadCampaigns(values.mode==='now'?'Campaña registrada. Consultá el resultado en el historial.':'Programación guardada.');
    },'campaign-status');
  }
  for(const button of section.querySelectorAll('[data-campaign]')) button.onclick=async()=>{
    button.disabled=true;
    try{
      await api('/admin/campaign-status',{id:button.dataset.campaign,paused:button.dataset.pause==='true'});
      await loadCampaigns(button.dataset.pause==='true'?'Próximos envíos pausados.':'Programación reanudada.');
    }catch(error){show(error.message,'campaign-status');button.disabled=false;}
  };
  read('process-campaigns').onclick=async event=>{
    const button=event.currentTarget;
    button.disabled=true;
    try{
      const result=await api('/admin/campaign-process',{});
      await loadCampaigns(`${result.processed} entregas procesadas en esta ejecución.`);
    }catch(error){show(error.message,'campaign-status');button.disabled=false;}
  };
}

try{
  settings=await api('/config');
  read('brand').textContent=settings.brand;
  document.title=settings.brand;
  const recoveryToken=new URLSearchParams(location.hash.slice(1)).get('recuperar');
  if(recoveryToken){
    recoverCard(recoveryToken);
  }else if(params.has('panel')){
    try{actor=await api('/session');panel();}catch{login();}
  }else{
    const id=params.get('tarjeta') || localCard();
    if(id){
      try{customer(await api('/card/'+encodeURIComponent(id)));}
      catch(error){join();show(error.message);}
    }else join();
  }
}catch(error){app.innerHTML='<section class="box narrow"><h2>No pudimos cargar el club</h2><p></p></section>';app.querySelector('p').textContent=error.message;}
