import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { demo, query, transaction } from './db.js';
import { apple, google, googlePublic, brand, goal, origin } from './config.js';
import { applePass, googleLink, processJob } from './wallet.js';
import { listCampaigns, recordAutomaticRun, runCampaigns, saveCampaign, setCampaignPaused } from './campaigns.js';
import { addCashier, changeStaffPassword, getStaff, listStaff, migrateAdminPassword, passwordMatches, resetStaffPassword, setStaffActive } from './staff.js';
import { dniKey, minimumCents, validityDays, rewards, progress, publicCard, sealProfile } from './loyalty.js';

const require = createRequire(import.meta.url);
const secret = process.env.SESSION_SECRET || (demo ? randomBytes(32).toString('hex') : '');
const staff = JSON.parse(process.env.STAFF_JSON || (demo ? '{"caja":{"password":"demo-caja","role":"cashier"},"admin":{"password":"demo-admin","role":"admin"}}' : '{}'));
if (secret.length < 32) throw new Error('SESSION_SECRET debe tener al menos 32 caracteres');
if (!demo && Object.values(staff).some(user => !user || !['admin','cashier'].includes(user.role) || typeof user.password !== 'string' || user.password.length < 16)) {
  throw new Error('Configurá STAFF_JSON con roles válidos y claves de 16 caracteres o más');
}

function json(res, status, data) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  return res.end(JSON.stringify(data));
}
const fail = (status, message) => { throw Object.assign(new Error(message),{status}); };
const mac = value => createHmac('sha256',secret).update(value).digest('hex');
const equal = (left,right) => timingSafeEqual(Buffer.from(mac(left)),Buffer.from(mac(right)));
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
function field(value, max, label, required=true) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) fail(400,label+' inválido');
  return value.trim();
}
async function body(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (Buffer.byteLength(data)>8192) fail(413,'Solicitud demasiado grande');
  }
  try {
    const parsed=JSON.parse(data || '{}');
    if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch { fail(400,'Solicitud inválida'); }
}
function cookie(res, value, maxAge) {
  res.setHeader('Set-Cookie','staff='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+maxAge+(demo?'':'; Secure'));
}
const reservedStaff=new Set(Object.keys(staff).map(user=>user.toLowerCase()));
const sessionLifetime=28800;
function signIn(res,user,version) {
  const payload=Buffer.from(JSON.stringify([user,Date.now()+sessionLifetime*1000,version])).toString('base64url');
  cookie(res,payload+'.'+mac(payload),sessionLifetime);
}
const temporaryExpired=account=>account.must_change && (!account.temp_until || Date.parse(account.temp_until)<=Date.now());
function staffView(actor) {
  return {user:actor.user,name:actor.name,role:actor.role,mustChange:actor.mustChange,
    canChangePassword:actor.role==='admin' || Number.isInteger(actor.version)};
}
async function session(req) {
  const raw = req.headers.cookie?.match(/(?:^|; *)staff=([^;]+)/)?.[1] || '';
  const [payload, signature] = raw.split('.');
  if (!signature || !equal(mac(payload),signature)) fail(401,'Ingresá al panel');
  const [user, expires, version] = JSON.parse(Buffer.from(payload,'base64url').toString());
  if (expires<Date.now()) fail(401,'Ingresá al panel');
  const account=await getStaff(user);
  if (!account && Object.hasOwn(staff,user) && version==null) return {user,role:staff[user].role};
  if (!account?.active || version!==account.version || temporaryExpired(account)) fail(401,'Ingresá al panel');
  return {user,name:account.name,role:account.role,mustChange:Boolean(account.must_change),version};
}
function passwordField(value) {
  if (typeof value!=='string' || !value.length || value.length>160) fail(400,'Contraseña inválida');
  return value;
}

async function limit(req, name, max) {
  const address = req.headers['x-vercel-forwarded-for'] || req.socket.remoteAddress || 'local';
  const bucket = mac(name+':'+address);
  const {rows:[row]} = await query(`INSERT INTO rate_limits VALUES ($1,1,now()+interval '10 minutes')
    ON CONFLICT (bucket) DO UPDATE SET hits=CASE WHEN rate_limits.expires_at<=now() THEN 1 ELSE rate_limits.hits+1 END,
    expires_at=CASE WHEN rate_limits.expires_at<=now() THEN excluded.expires_at ELSE rate_limits.expires_at END RETURNING hits`,[bucket]);
  if (row.hits>max) fail(429,'Esperá unos minutos antes de intentar de nuevo');
}
const cardFields = 'id, code, alias, consent, balance, created_at, cycle_started_at, redeemed_mask, profile_sealed IS NOT NULL AS has_profile';
async function getCard(id, privateFields=false) {
  if (!uuid(id)) fail(404,'Tarjeta inexistente');
  const {rows:[card]} = await query('SELECT '+(privateFields?'*':cardFields)+' FROM cards WHERE id=$1',[id]);
  if (!card) fail(404,'Tarjeta inexistente');
  return privateFields ? card : publicCard(card);
}
function digestDni(value) {
  const dni=field(value,12,'DNI').replace(/[. ]/g,'').replace(/^0+/,'');
  if (!/^[0-9]{7,8}$/.test(dni)) fail(400,'Ingresá un DNI argentino de 7 u 8 dígitos');
  if (dniKey.length<32) fail(503,'La identificación por DNI todavía no está disponible');
  return {dni,digest:createHmac('sha256',dniKey).update(dni).digest('hex')};
}
function profileInput(input) {
  const {dni,digest}=digestDni(input.dni);
  const name=field(input.name,80,'Nombre').replace(/\s+/g,' ');
  const phone=field(input.phone,30,'Celular').replace(/[ ()-]/g,'');
  if (!/^\+?\d{10,15}$/.test(phone)) fail(400,'Ingresá un número de celular con código de área');
  return {name,digest,sealed:sealProfile({dni,phone})};
}

const recoveryHash=token=>createHash('sha256').update(token).digest('hex');
async function recoveryCode(cardId) {
  if (!uuid(cardId)) fail(400,'Tarjeta inválida');
  const token=randomBytes(32).toString('base64url');
  const url=new URL('/',origin);
  url.hash='recuperar='+token;
  const {default:QRCode}=await import('qrcode');
  const qr=await QRCode.toDataURL(url.href,{margin:4,width:320,errorCorrectionLevel:'M'});
  const now=Date.now();
  const expiresAt=new Date(now+10*60000).toISOString();
  await transaction(async db=>{
    const {rows:[card]}=await db.query('SELECT id FROM cards WHERE id=$1 FOR UPDATE',[cardId]);
    if (!card) fail(404,'Tarjeta inexistente');
    await db.query('DELETE FROM card_recovery_links WHERE card_id=$1 OR expires_at<=$2',[cardId,new Date(now).toISOString()]);
    await db.query('INSERT INTO card_recovery_links(token_hash,card_id,expires_at) VALUES ($1,$2,$3)',[recoveryHash(token),cardId,expiresAt]);
  });
  return {qr,expiresAt};
}

async function passkit(req,res,url) {
  if (!apple) fail(503,'Apple Wallet pendiente de configurar');
  const p=url.pathname.split('/').slice(3);
  const method=req.method;
  if (p[0]==='logs' && method==='POST') return res.writeHead(200).end();
  const [section, device, registrations, type, serial] = p;
  if (section==='devices' && registrations==='registrations' && type===process.env.APPLE_PASS_TYPE && /^[a-zA-Z0-9_-]{1,128}$/.test(device)) {
    if (method==='GET' && !serial) {
      const since=url.searchParams.get('passesUpdatedSince') || '0';
      if (!/^\d{1,18}$/.test(since)) fail(400,'Marcador inválido');
      const {rows}=await query('SELECT c.id,c.revision FROM cards c JOIN devices d ON d.card_id=c.id WHERE d.device=$1 AND c.revision>$2 ORDER BY c.revision',[device,since]);
      return rows.length ? json(res,200,{serialNumbers:rows.map(row=>row.id),lastUpdated:String(rows.at(-1).revision)}) : res.writeHead(204).end();
    }
    if (serial && ['POST','DELETE'].includes(method)) {
      const card=await getCard(serial,true);
      if (!equal(req.headers.authorization || '', 'ApplePass '+card.apple_token)) fail(401,'Acceso inválido');
      if (method==='DELETE') {
        await query('DELETE FROM devices WHERE device=$1 AND card_id=$2',[device,serial]);
        return res.writeHead(200).end();
      }
      const {pushToken}=await body(req);
      if (typeof pushToken!=='string' || !/^[a-fA-F0-9]{16,512}$/.test(pushToken)) fail(400,'Token inválido');
      const result=await query('INSERT INTO devices VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING device',[device,serial,pushToken]);
      if (!result.rows.length) await query('UPDATE devices SET token=$3 WHERE device=$1 AND card_id=$2',[device,serial,pushToken]);
      return res.writeHead(result.rows.length?201:200).end();
    }
  }
  if (section==='passes' && device===process.env.APPLE_PASS_TYPE && method==='GET') {
    const card=await getCard(registrations,true);
    if (!equal(req.headers.authorization || '', 'ApplePass '+card.apple_token)) fail(401,'Acceso inválido');
    const pass=await applePass(card);
    return res.writeHead(200,{'Content-Type':'application/vnd.apple.pkpass'}).end(pass);
  }
  fail(404,'Ruta inexistente');
}
async function credit(input, actor) {
  const {cardId,id,kind}=input;
  if (!uuid(cardId) || !uuid(id) || !['credit','redeem'].includes(kind)) fail(400,'Movimiento inválido');
  const rewardLevel=kind==='redeem' ? input.rewardLevel : null;
  const reward=rewards.find(item=>item.level===rewardLevel);
  if (kind==='redeem' && !reward) fail(400,'Seleccioná un premio válido');
  let amountCents=null;
  if (kind==='credit') {
    const amount=field(input.amount,13,'Monto');
    if (!/^\d{1,9}(?:[.,]\d{1,2})?$/.test(amount)) fail(400,'Ingresá un monto en pesos sin separador de miles');
    const [pesos,centavos='']=amount.split(/[.,]/);
    amountCents=Number(pesos)*100+Number(centavos.padEnd(2,'0'));
    if (amountCents<minimumCents) fail(400,'La compra debe ser de $6.000 o más para sumar un sello');
  }
  try {
    await transaction(async db => {
      const {rows:[card]}=await db.query('SELECT balance, created_at, cycle_started_at, redeemed_mask FROM cards WHERE id=$1 FOR UPDATE',[cardId]);
      if (!card) fail(404,'Tarjeta inexistente');
      const {rows:[sent]}=await db.query('SELECT card_id,kind,amount_cents,reward_level FROM movements WHERE id=$1',[id]);
      if (sent) {
        if (sent.card_id!==cardId || sent.kind!==kind || String(sent.amount_cents)!==String(amountCents) || sent.reward_level!==rewardLevel) fail(409,'Movimiento ya utilizado');
        return;
      }
      const now=Date.now();
      const state=progress(card,now);
      const delta=kind==='credit'?1:0;
      if (kind==='credit' && state.balance>=goal) fail(409,'Ya alcanzó los 10 sellos. Canjeá los premios pendientes antes de iniciar otro ciclo');
      if (reward && state.rewards.find(item=>item.level===reward.level).status!=='available') fail(409,'Ese premio no está disponible para canjear');
      const start=state.start || new Date(now).toISOString();
      const mask=state.mask | (reward?.bit || 0);
      await db.query('INSERT INTO movements(id,card_id,staff,kind,amount_cents,delta,reward_level) VALUES ($1,$2,$3,$4,$5,$6,$7)',[id,cardId,actor,kind,amountCents,delta,rewardLevel]);
      await db.query('SELECT pg_advisory_xact_lock(37823912)');
      await db.query("UPDATE cards SET balance=$2,cycle_started_at=$3,redeemed_mask=$4,revision=nextval('pass_revision') WHERE id=$1",[cardId,state.balance+delta,start,mask]);
      await db.query('INSERT INTO jobs(id,card_id) VALUES ($1,$2)',[id,cardId]);
    });
  } catch (error) {
    if (error.code==='23505') fail(409,'Ese movimiento ya fue registrado');
    throw error;
  }
  return {card:await getCard(cardId), synced:await processJob(id)};
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  try {
    const original = new URL(req.url,'http://localhost');
    const rewritten = ['/api/handler','/api/handler.js'].includes(original.pathname) && original.searchParams.get('_route');
    const url = rewritten ? new URL(rewritten,original) : original;
    if (rewritten) for (const [key,value] of original.searchParams) if (key!=='_route') url.searchParams.set(key,value);
    const path=url.pathname;
    if (path.startsWith('/wallet/v1/')) return await passkit(req,res,url);
    const method=req.method;
    if (method==='POST' && req.headers.origin!==origin) fail(403,'Origen inválido');
    if (method==='GET' && path==='/api/scanner.js') {
      const asset=require.resolve('html5-qrcode/html5-qrcode.min.js');
      return res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(await readFile(asset));
    }
    if (method==='GET' && path==='/api/cron/notifications') {
      const cronSecret=process.env.CRON_SECRET || '';
      if (cronSecret.length<32 || !equal(req.headers.authorization || '', 'Bearer '+cronSecret)) fail(401,'Acceso inválido');
      if (!apple) return json(res,200,{processed:0});
      const processed=await runCampaigns();
      await recordAutomaticRun();
      return json(res,200,{processed});
    }
    if (method==='GET' && path==='/api/config') return json(res,200,{brand,goal,rewards,validityDays,minimumCents,apple,google:googlePublic,demo});
    if (method==='POST' && path==='/api/recover') {
      await limit(req,'card-recover',30);
      const {token}=await body(req);
      if (typeof token!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) fail(400,'Código de recuperación inválido');
      const {rows:[link]}=await query('DELETE FROM card_recovery_links WHERE token_hash=$1 AND expires_at>$2 RETURNING card_id',
        [recoveryHash(token),new Date().toISOString()]);
      if (!link) fail(410,'El QR venció o ya se usó. Pedí otro en el local.');
      return json(res,200,{cardId:link.card_id});
    }
    if (method==='POST' && path==='/api/cards') {
      await limit(req,'register',30);
      const input=await body(req);
      const id=randomUUID();
      const code='HEL-'+randomBytes(8).toString('hex').toUpperCase();
      const {name,digest,sealed}=profileInput(input);
      const {rows}=await query(
        "INSERT INTO cards(id,code,apple_token,alias,consent,dni_digest,profile_sealed) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(dni_digest) DO NOTHING RETURNING id",
        [id,code,randomBytes(24).toString('hex'),name,input.consent===true,digest,sealed]
      );
      if (!rows.length) fail(409,'No se pudo emitir otra tarjeta. Si ya la agregaste, abrila desde Wallet. Si perdiste el acceso, consultá en el local.');
      return json(res,201,await getCard(id));
    }
    if (path.startsWith('/api/card/')) {
      const [, , ,id,action]=path.split('/');
      const card=await getCard(id,true);
      if (method==='GET' && action==='qr') {
        const {default:QRCode}=await import('qrcode');
        const png=await QRCode.toBuffer(card.code,{margin:2,width:240});
        return res.writeHead(200,{'Content-Type':'image/png'}).end(png);
      }
      if (method==='GET' && action==='apple' && apple) {
        const pass=await applePass(card);
        return res.writeHead(200,{'Content-Disposition':'attachment; filename="fidelidad.pkpass"','Content-Type':'application/vnd.apple.pkpass'}).end(pass);
      }
      if (method==='GET' && action==='google' && googlePublic) {
        await limit(req,'google-pass',40);
        return res.writeHead(302,{Location:await googleLink(card)}).end();
      }
      if (method==='POST' && action==='profile') {
        await limit(req,'profile',20);
        const {name,digest,sealed}=profileInput(await body(req));
        const job=randomUUID();
        try {
          await transaction(async db=>{
            const {rows:[existing]}=await db.query('SELECT dni_digest,profile_sealed FROM cards WHERE id=$1 FOR UPDATE',[id]);
            if (!existing || existing.profile_sealed || (existing.dni_digest && !equal(existing.dni_digest,digest))) {
              fail(409,'No pudimos actualizar los datos de esta tarjeta');
            }
            await db.query('SELECT pg_advisory_xact_lock(37823912)');
            await db.query("UPDATE cards SET alias=$2,dni_digest=$3,profile_sealed=$4,revision=nextval('pass_revision') WHERE id=$1",[id,name,digest,sealed]);
            await db.query('INSERT INTO jobs(id,card_id) VALUES ($1,$2)',[job,id]);
          });
        } catch (error) {
          if (error.code==='23505') fail(409,'No pudimos actualizar los datos de esta tarjeta');
          throw error;
        }
        await processJob(job);
        return json(res,200,await getCard(id));
      }
      if (method==='POST' && action==='consent') {
        const input=await body(req);
        await query('UPDATE cards SET consent=$2 WHERE id=$1',[id,input.consent===true]);
        return json(res,200,await getCard(id));
      }
      if (method==='GET' && !action) return json(res,200,await getCard(id));
      fail(404,'Ruta inexistente');
    }
    if (method==='POST' && path==='/api/login') {
      await limit(req,'login',12);
      const input=await body(req);
      const entered=field(input.user,60,'Usuario');
      const password=passwordField(input.password);
      const user=Object.hasOwn(staff,entered) ? entered : entered.toLowerCase();
      const account=await getStaff(user) || (user!==entered ? await getStaff(entered) : null);
      if (!account && Object.hasOwn(staff,user)) {
        if (!equal(staff[user].password,password)) fail(401,'Credenciales incorrectas');
        signIn(res,user);
        return json(res,200,staffView({user,role:staff[user].role}));
      }
      if (!(await passwordMatches(password,account?.password_hash)) || !account?.active || temporaryExpired(account)) {
        fail(401,'Credenciales incorrectas o clave temporal vencida');
      }
      signIn(res,account.username,account.version);
      return json(res,200,staffView({user:account.username,name:account.name,role:account.role,
        version:account.version,mustChange:Boolean(account.must_change)}));
    }
    const actor=await session(req);
    if (method==='GET' && path==='/api/session') return json(res,200,staffView(actor));
    if (method==='POST' && path==='/api/logout') { cookie(res,'',0); return json(res,200,{}); }
    if (method==='POST' && path==='/api/staff/password') {
      if (!Number.isInteger(actor.version) && actor.role!=='admin') fail(403,'Esta cuenta se configura desde STAFF_JSON');
      await limit(req,'password-change:'+actor.user,8);
      const input=await body(req);
      const current=passwordField(input.current);
      const next=passwordField(input.password);
      if (next.trim().length<12 || /^[0-9. -]+$/.test(next) || next===current) {
        fail(400,'Elegí una clave distinta de al menos 12 caracteres y que incluya alguna letra o símbolo');
      }
      let version;
      if (Number.isInteger(actor.version)) {
        const account=await getStaff(actor.user);
        if (!account || account.version!==actor.version || !(await passwordMatches(current,account.password_hash))) {
          fail(401,'La clave actual es incorrecta o la sesión venció');
        }
        version=await changeStaffPassword(actor.user,actor.version,next);
      } else {
        const bootstrap=staff[actor.user];
        if (!bootstrap || !equal(bootstrap.password,current)) fail(401,'La clave actual es incorrecta');
        version=await migrateAdminPassword(actor.user,actor.name || actor.user,next);
      }
      if (!version) fail(401,'La sesión cambió. Volvé a ingresar');
      signIn(res,actor.user,version);
      return json(res,200,staffView({...actor,version,mustChange:false}));
    }
    if (actor.mustChange) fail(403,'Cambiá la clave temporal para ingresar a caja');
    if (method==='GET' && path==='/api/lookup') {
      const code=field(url.searchParams.get('code'),40,'Código').toUpperCase();
      const {rows:[card]}=await query('SELECT '+cardFields+' FROM cards WHERE code=$1',[code]);
      if (!card) fail(404,'No encontramos esa tarjeta');
      return json(res,200,publicCard(card));
    }
    if (method==='POST' && path==='/api/movement') return json(res,200,await credit(await body(req),actor.user));
    if (actor.role!=='admin') fail(403,'Acceso reservado a administración');
    if (method==='GET' && path==='/api/admin/users') return json(res,200,{users:await listStaff()});
    if (method==='POST' && path==='/api/admin/users') {
      await limit(req,'staff-add:'+actor.user,30);
      const name=field((await body(req)).name,80,'Nombre').replace(/\s+/g,' ');
      const account=await addCashier(name,reservedStaff);
      if (!account) fail(409,'No pudimos asignar un nombre de usuario');
      return json(res,201,account);
    }
    if (method==='POST' && path==='/api/admin/user-active') {
      const {user,active}=await body(req);
      if (typeof user!=='string' || !/^[a-z0-9.]{1,50}$/.test(user) || typeof active!=='boolean') fail(400,'Usuario o estado inválido');
      if (!(await setStaffActive(user,active))) {
        const current=await getStaff(user);
        if (current?.role!=='cashier' || Boolean(current.active)!==active) fail(404,'Usuario de caja inexistente');
      }
      return json(res,200,{active});
    }
    if (method==='POST' && path==='/api/admin/user-reset') {
      await limit(req,'staff-reset:'+actor.user,30);
      const {user}=await body(req);
      if (typeof user!=='string' || !/^[a-z0-9.]{1,50}$/.test(user)) fail(400,'Usuario inválido');
      const account=await resetStaffPassword(user);
      if (!account) fail(404,'Usuario de caja inexistente');
      return json(res,200,account);
    }
    if (method==='POST' && path==='/api/admin/recovery-lookup') {
      await limit(req,'recovery-lookup:'+actor.user,25);
      const {digest}=digestDni((await body(req)).dni);
      const {rows:[card]}=await query('SELECT '+cardFields+' FROM cards WHERE dni_digest=$1',[digest]);
      if (!card) fail(404,'No encontramos una tarjeta para ese DNI');
      return json(res,200,publicCard(card));
    }
    if (method==='POST' && path==='/api/admin/recovery-qr') {
      await limit(req,'recovery-qr:'+actor.user,25);
      const {cardId}=await body(req);
      return json(res,201,await recoveryCode(cardId));
    }
    if (method==='GET' && path==='/api/admin/store-poster') {
      const {default:QRCode}=await import('qrcode');
      const url=new URL('/',origin).href;
      const qr=await QRCode.toDataURL(url,{margin:4,width:600,errorCorrectionLevel:'M'});
      const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
      res.setHeader('Content-Security-Policy',"default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'");
      return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(`<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>QR de alta · ${escape(brand)}</title>
<style>
*{box-sizing:border-box}body{font:18px system-ui,sans-serif;color:#34232e;margin:0;padding:2rem;text-align:center}
main{max-width:32rem;margin:auto;padding:2rem;border:2px solid currentColor;border-radius:24px}
h1{font:3rem Georgia,serif;margin:.5rem 0}p{margin:.8rem 0}img{display:block;width:min(100%,20rem);margin:auto}
.url{overflow-wrap:anywhere;font-size:.9rem}aside{margin:1.5rem auto;max-width:32rem}
@media print{aside{display:none}main{break-inside:avoid}}
</style>
</head>
<body><main>
<p>${escape(brand)}</p><h1>Sumate al club</h1>
<p>Escaneá con la cámara para crear tu tarjeta de fidelidad.</p>
<img width="600" height="600" alt="QR para crear tu tarjeta de fidelidad" src="${qr}">
<p class="url">${escape(url)}</p>${demo?'<strong>Vista de prueba local</strong>':''}
</main><aside>${demo?'El QR apunta a localhost. El cartel para el local se genera desde la web publicada.':'Usá la opción Imprimir de tu navegador para sacar el cartel o guardarlo como PDF.'}</aside></body></html>`);
    }
    if (method==='GET' && path==='/api/admin') {
      const search=field(url.searchParams.get('q') || '',60,'Búsqueda',false).toLowerCase();
      const [cards,movements,pending,totals]=await Promise.all([
        query('SELECT '+cardFields+' FROM cards WHERE strpos(lower(alias),$1)>0 OR strpos(lower(code),$1)>0 ORDER BY created_at DESC LIMIT 100',[search]),
        query('SELECT m.*,c.alias,c.code FROM movements m JOIN cards c ON c.id=m.card_id ORDER BY m.created_at DESC LIMIT 50'),
        query('SELECT id FROM jobs WHERE NOT (google_done AND apple_done) ORDER BY created_at LIMIT 5'),
        query('SELECT (SELECT count(*) FROM cards) AS cards,(SELECT count(*) FROM movements WHERE kind=\'credit\') AS credits,(SELECT count(*) FROM movements WHERE kind=\'redeem\') AS redemptions'),
      ]);
      return json(res,200,{cards:cards.rows.map(publicCard),movements:movements.rows,pending:pending.rows.length,totals:totals.rows[0]});
    }
    if (method==='GET' && path==='/api/admin/campaigns') return json(res,200,await listCampaigns());
    if (method==='POST' && path==='/api/admin/campaigns') {
      if (!apple) fail(503,'Configurá Apple Wallet antes de crear una campaña');
      const input=await body(req);
      const title=field(input.title,50,'Título');
      const message=field(input.message,150,'Mensaje');
      const {mode,id}=input;
      if (!uuid(id)) fail(400,'Identificador de campaña inválido');
      if (!['now','once','daily','weekly'].includes(mode)) fail(400,'Frecuencia inválida');
      const now=Date.now();
      let when=now;
      if (mode!=='now') {
        const local=field(input.start,16,'Fecha y hora');
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) fail(400,'Ingresá la fecha y hora del primer envío');
        when=Date.parse(local+'-03:00');
        if (!Number.isFinite(when) || new Date(when-10800000).toISOString().slice(0,16)!==local || when<=now) {
          fail(400,'Elegí una fecha y hora futuras de Argentina');
        }
      }
      const campaign=await saveCampaign({id,title,message,mode,nextAt:new Date(when).toISOString(),user:actor.user});
      return json(res,202,{campaign,processed:mode==='now'?await runCampaigns():0});
    }
    if (method==='POST' && path==='/api/admin/campaign-status') {
      const {id,paused}=await body(req);
      if (!uuid(id) || typeof paused!=='boolean') fail(400,'Campaña inválida');
      if (!(await setCampaignPaused(id,paused))) fail(404,'Campaña sin próximos envíos');
      return json(res,200,{});
    }
    if (method==='POST' && path==='/api/admin/campaign-process') {
      if (!apple) fail(503,'Apple Wallet pendiente de configurar');
      return json(res,200,{processed:await runCampaigns()});
    }
    if (method==='POST' && path==='/api/announcement') {
      if (!apple && !google) fail(503,'Configurá un proveedor Wallet antes de enviar avisos');
      const input=await body(req);
      const title=field(input.title,50,'Título');
      const message=field(input.message,150,'Mensaje');
      if (!uuid(input.cardId)) fail(400,'Tarjeta inválida');
      const id=randomUUID();
      await transaction(async db=>{
        const {rows:[card]}=await db.query('SELECT consent FROM cards WHERE id=$1 FOR UPDATE',[input.cardId]);
        if (!card?.consent) fail(409,'El cliente debe aceptar los avisos');
        await db.query('SELECT pg_advisory_xact_lock(37823912)');
        await db.query("UPDATE cards SET announcement=$2, revision=nextval('pass_revision') WHERE id=$1",[input.cardId,title+': '+message]);
        await db.query('INSERT INTO jobs(id,card_id,title,message) VALUES ($1,$2,$3,$4)',[id,input.cardId,title,message]);
      });
      return json(res,202,{synced:await processJob(id)});
    }
    if (method==='POST' && path==='/api/retry') {
      const {rows}=await query('SELECT id FROM jobs WHERE NOT (apple_done AND google_done) ORDER BY created_at LIMIT 5');
      const results=await Promise.all(rows.map(row=>processJob(row.id)));
      return json(res,200,{processed:results.filter(Boolean).length});
    }
    fail(404,'Ruta inexistente');
  } catch(error) {
    if (!error.status) console.error(error.code || error.name);
    if (!res.headersSent) return json(res,error.status || 500,{error:error.status ? error.message : 'No pudimos completar la operación'});
    res.end();
  }
}