import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:http2';
import { query, transaction } from './db.js';
import { apple, google, brand, goal, origin } from './config.js';

import { openProfile, progress } from './loyalty.js';

const env = process.env;
const dates = new Intl.DateTimeFormat('es-AR',{dateStyle:'short',timeZone:'America/Argentina/Buenos_Aires'});
const walletAssets = new Map();
function walletArt(balance) {
  if (!walletAssets.has(balance)) {
    const names=['icon.png','icon@2x.png','icon@3x.png','logo.png','logo@2x.png','logo@3x.png',
      'strip.png','strip@2x.png','strip@3x.png'];
    const images=Promise.all(names.map(async name=>{
      const asset=name.startsWith('strip') ? 'stamps/'+name.replace('strip',String(balance)) : name;
      return [name,await readFile(new URL('./wallet-art/'+asset,import.meta.url))];
    })).then(Object.fromEntries).catch(error=>{walletAssets.delete(balance);throw error;});
    walletAssets.set(balance,images);
  }
  return walletAssets.get(balance);
}
const pem = key => env[key].replaceAll('\\n', '\n');
const classId = () => env.GOOGLE_ISSUER_ID + '.' + env.GOOGLE_CLASS_SUFFIX;
const objectId = card => env.GOOGLE_ISSUER_ID + '.' + card.id;
const googleAuth = google ? import('google-auth-library').then(({GoogleAuth})=>new GoogleAuth({
  credentials: JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON),
  scopes: ['https://www.googleapis.com/auth/wallet_object.issuer'],
})) : null;
async function walletRequest(path, method, data) {
  const client = await (await googleAuth).getClient();
  return client.request({url: 'https://walletobjects.googleapis.com/walletobjects/v1/' + path, method, data, timeout: 5000, retry: false});
}
const points = card => ({label:'Sellos', balance:{string: card.balance + ' / ' + goal}});
export async function googleLink(card) {
  const id = objectId(card);
  const object = {id, classId:classId(), state:'ACTIVE', accountId:card.code, loyaltyPoints:points(card),
    barcode:{type:'QR_CODE', value:card.code}, linksModuleData:{uris:[{uri:origin+'/?tarjeta='+card.id, description:'Ver tarjeta'}]}};
  try { await walletRequest('loyaltyObject', 'POST', object); }
  catch (error) { if (error.response?.status !== 409) throw error; }
  const credentials = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const base = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const jwt = base({alg:'RS256',typ:'JWT'}) + '.' + base({iss:credentials.client_email, aud:'google', typ:'savetowallet',
    iat:Math.floor(Date.now()/1000), origins:[origin], payload:{loyaltyObjects:[{id}]}});
  return 'https://pay.google.com/gp/v/save/' + jwt + '.' + createSign('RSA-SHA256').update(jwt).sign(credentials.private_key,'base64url');
}

export async function applePass(card) {
  const { PKPass } = await import('passkit-generator');
  const profile=openProfile(card.profile_sealed);
  const state=progress(card);
  const pass = new PKPass(await walletArt(state.balance), {
    wwdr:pem('APPLE_WWDR_PEM'), signerCert:pem('APPLE_CERT_PEM'), signerKey:pem('APPLE_KEY_PEM'),
    signerKeyPassphrase:env.APPLE_KEY_PASSPHRASE,
  }, {
    passTypeIdentifier:env.APPLE_PASS_TYPE, teamIdentifier:env.APPLE_TEAM_ID, serialNumber:card.id,
    organizationName:brand, description:'Club Vicenzo · Tarjeta de fidelidad',
    backgroundColor:'rgb(33, 26, 23)', foregroundColor:'rgb(255, 249, 239)', labelColor:'rgb(229, 214, 191)',
    webServiceURL:origin+'/wallet', authenticationToken:card.apple_token,
  });
  pass.type = 'storeCard';
  pass.headerFields.push({key:'stamps',label:'SELLOS',value:state.balance+' / '+goal,changeMessage:'Tus sellos: %@'});
  pass.secondaryFields.push(
    {key:'name',label:'TITULAR',value:card.alias || 'Completar datos en la web'},
    {key:'dni',label:'DNI',value:profile?.dni || 'Pendiente'},
  );
  const available=state.rewards.find(item=>item.status==='available');
  const next=state.rewards.find(item=>item.status==='locked');
  if (available || next) pass.auxiliaryFields.push({key:'reward',label:available?'PREMIO DISPONIBLE':'PRÓXIMO PREMIO',value:(available || next).label});
  if (state.expiresAt) {
    pass.auxiliaryFields.push({key:'expiry',label:'VÁLIDO HASTA',value:dates.format(new Date(state.expiresAt))});
  }
  pass.backFields.push(
    {key:'rules',label:'Cómo sumar y canjear',value:'Un sello por compra superior a $6.000. 3 sellos: 10% de descuento. 6 sellos: 15%. 10 sellos: 1/2 kg gratis. Cada premio se canjea una vez por ciclo. El ciclo dura 60 días desde el primer sello.'},
    {key:'website',label:'Tarjeta web',value:origin+'/?tarjeta='+card.id},
  );
  pass.backFields.push({key:'news',label:'Novedades',value:card.announcement || 'Bienvenido al club',changeMessage:'%@'});
  pass.setBarcodes({format:'PKBarcodeFormatQR',message:card.code,messageEncoding:'iso-8859-1',altText:card.code});
  return pass.getAsBuffer();
}

function push(token) {
  return new Promise((resolve, reject) => {
    const client = connect('https://api.push.apple.com',{cert:pem('APPLE_CERT_PEM'),key:pem('APPLE_KEY_PEM'),passphrase:env.APPLE_KEY_PASSPHRASE});
    client.setTimeout(5000, () => client.destroy(new Error('Tiempo de espera APNs')));
    client.once('error', reject);
    const request = client.request({':method':'POST',':path':'/3/device/'+token,'apns-topic':env.APPLE_PASS_TYPE,'apns-push-type':'background','apns-priority':'5'});
    let status;
    request.on('response', headers => { status=headers[':status']; });
    request.on('data', () => {});
    request.on('error', error => { client.destroy(); reject(error); });
    request.on('end', () => {
      client.close();
      if (status === 200 || status === 410) resolve(status);
      else reject(new Error('APNs '+status));
    });
    request.end('{}');
  });
}

export async function deliverCampaign(cardId,announcement) {
  if (!apple) throw new Error('Apple Wallet pendiente de configurar');
  const tokens=await transaction(async db=>{
    const {rows:[card]}=await db.query('SELECT consent FROM cards WHERE id=$1 FOR UPDATE',[cardId]);
    if (!card?.consent) return [];
    const {rows}=await db.query('SELECT DISTINCT token FROM devices WHERE card_id=$1',[cardId]);
    if (!rows.length) return [];
    await db.query('SELECT pg_advisory_xact_lock(37823912)');
    await db.query("UPDATE cards SET announcement=$2,revision=nextval('pass_revision') WHERE id=$1",[cardId,announcement]);
    return rows;
  });
  const results=await Promise.allSettled(tokens.map(async ({token})=>{
    const status=await push(token);
    if (status===410) await query('DELETE FROM devices WHERE token=$1',[token]);
    return status;
  }));
  if (results.some(result=>result.status==='fulfilled' && result.value===200)) return 'sent';
  if (results.some(result=>result.status==='rejected')) throw new Error('APNs pendiente');
  return 'skipped';
}

export async function processJob(jobId) {
  const {rows:[job]} = await query('SELECT j.*, c.id AS id_card, c.balance, c.consent, c.created_at AS card_created_at, c.cycle_started_at, c.redeemed_mask FROM jobs j JOIN cards c ON c.id=j.card_id WHERE j.id=$1',[jobId]);
  if (!job) return null;
  const card = {id:job.id_card,balance:progress({...job,created_at:job.card_created_at}).balance};
  const results = await Promise.allSettled([
    (async () => {
      if (job.google_done) return;
      if (google && (!job.message || job.consent)) {
        const path = 'loyaltyObject/'+objectId(card);
        try {
          if (job.message) {
            const {data} = await walletRequest(path, 'GET');
            if (!data.messages?.some(message => message.id === job.id)) {
              await walletRequest(path+'/addMessage','POST',{message:{id:job.id,header:job.title,body:job.message,messageType:'TEXT_AND_NOTIFY'}});
            }
          } else await walletRequest(path,'PATCH',{loyaltyPoints:points(card),notifyPreference:'notifyOnUpdate'});
        } catch (error) { if (error.response?.status !== 404) throw error; }
      }
      await query('UPDATE jobs SET google_done=true WHERE id=$1',[jobId]);
    })(),
    (async () => {
      if (job.apple_done) return;
      if (apple && (!job.message || job.consent)) {
        const {rows} = await query('SELECT DISTINCT token FROM devices WHERE card_id=$1',[card.id]);
        await Promise.all(rows.map(async ({token}) => {
          if (await push(token) === 410) await query('DELETE FROM devices WHERE token=$1',[token]);
        }));
      }
      await query('UPDATE jobs SET apple_done=true WHERE id=$1',[jobId]);
    })(),
  ]);
  return results.every(result => result.status === 'fulfilled');
}