import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { demo } from './db.js';

export const minimumCents = 600000;
export const validityDays = 60;
export const rewards = [
  { level:3, label:'10% de descuento', bit:1 },
  { level:6, label:'15% de descuento', bit:2 },
  { level:10, label:'1/2 kg gratis', bit:4 },
];
export const goal = rewards.at(-1).level;
const allRedeemed = rewards.reduce((mask,reward)=>mask|reward.bit,0);

export const dniKey = process.env.DNI_HASH_SECRET || (demo ? 'local-demo-dni-key-never-used-in-production' : '');
const profileKey = () => createHmac('sha256',dniKey).update('vicenzo-profile-v1').digest();
export function sealProfile(profile) {
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',profileKey(),iv);
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(profile),'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
}
export function openProfile(value) {
  if (!value) return null;
  const data=Buffer.from(value,'base64url');
  const cipher=createDecipheriv('aes-256-gcm',profileKey(),data.subarray(0,12));
  cipher.setAuthTag(data.subarray(12,28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString('utf8'));
}

export function progress(card, now=Date.now()) {
  const start=card.cycle_started_at || (card.balance>0 ? card.created_at : null);
  const end=start ? new Date(start).getTime()+validityDays*86400000 : null;
  const expired=end!==null && end<=now;
  const complete=card.redeemed_mask===allRedeemed && card.balance>=goal;
  const active=!expired && !complete;
  const balance=active ? Math.min(card.balance,goal) : 0;
  const mask=active ? (card.redeemed_mask || 0) : 0;
  return {
    balance, mask, expired, complete,
    start:active && start ? new Date(start).toISOString() : null,
    expiresAt:active && end!==null ? new Date(end).toISOString() : null,
    rewards:rewards.map(({level,label,bit})=>({
      level,label,status:(mask & bit) ? 'redeemed' : balance>=level ? 'available' : 'locked',
    })),
  };
}

export function publicCard(card) {
  const state=progress(card);
  return {
    id:card.id, code:card.code, alias:card.alias, consent:Boolean(card.consent),
    profileComplete:Boolean(card.has_profile || card.profile_sealed), balance:state.balance, expired:state.expired,
    expiresAt:state.expiresAt, rewards:state.rewards,
  };
}