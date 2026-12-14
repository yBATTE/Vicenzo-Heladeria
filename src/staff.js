import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { query } from './db.js';

const derive=promisify(scrypt);
const temporaryLifetime=24*60*60*1000;
const expiresTomorrow=()=>new Date(Date.now()+temporaryLifetime).toISOString();

async function hashPassword(password) {
  const salt=randomBytes(16).toString('hex');
  const hash=await derive(password,salt,64);
  return salt+':'+hash.toString('hex');
}

export async function passwordMatches(password,stored) {
  const [salt,expected]=(stored || '0'.repeat(32)+':'+ '0'.repeat(128)).split(':');
  const candidate=await derive(password,salt,64);
  return timingSafeEqual(candidate,Buffer.from(expected,'hex')) && Boolean(stored);
}

function temporaryPassword() {
  return randomBytes(12).toString('base64url');
}

export async function listStaff() {
  const {rows}=await query("SELECT username,name,active,must_change,temp_until,created_at FROM staff_accounts WHERE role='cashier' ORDER BY lower(name),username");
  return rows;
}

export async function getStaff(username) {
  const {rows:[account]}=await query('SELECT * FROM staff_accounts WHERE username=$1',[username]);
  return account;
}

export async function addCashier(name,reserved) {
  const base=name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^a-z0-9]+/g,'.').replace(/^\.|\.$/g,'').slice(0,45).replace(/\.$/,'') || 'caja';
  const password=temporaryPassword();
  const hash=await hashPassword(password);
  const expiresAt=expiresTomorrow();
  for(let count=1;count<=100;count++){
    const user=count===1?base:base+'.'+count;
    if (reserved.has(user)) continue;
    const {rows}=await query(`INSERT INTO staff_accounts (username,name,password_hash,temp_until)
      VALUES ($1,$2,$3,$4) ON CONFLICT(username) DO NOTHING RETURNING username`,[user,name,hash,expiresAt]);
    if (rows.length) return {user,password,expiresAt};
  }
  return null;
}

export async function setStaffActive(user,active) {
  const {rows}=await query(`UPDATE staff_accounts SET active=$2,version=version+1
    WHERE username=$1 AND role='cashier' AND active<>$2 RETURNING username`,[user,active]);
  return rows.length>0;
}

export async function resetStaffPassword(user) {
  const password=temporaryPassword();
  const hash=await hashPassword(password);
  const expiresAt=expiresTomorrow();
  const {rows}=await query(`UPDATE staff_accounts SET password_hash=$2,temp_until=$3,
    must_change=true,version=version+1 WHERE username=$1 AND role='cashier' RETURNING username`,[user,hash,expiresAt]);
  return rows.length ? {user,password,expiresAt} : null;
}

export async function changeStaffPassword(user,version,password) {
  const hash=await hashPassword(password);
  const {rows:[account]}=await query(`UPDATE staff_accounts SET password_hash=$3,temp_until=NULL,
    must_change=false,version=version+1 WHERE username=$1 AND version=$2 AND active=true
    AND (must_change=false OR temp_until>$4) RETURNING version`,[user,version,hash,new Date().toISOString()]);
  return account?.version;
}

export async function migrateAdminPassword(user,name,password) {
  const passwordHash=await hashPassword(password);
  const {rows:[account]}=await query(`INSERT INTO staff_accounts (username,name,password_hash,role,must_change)
    VALUES ($1,$2,$3,'admin',false) ON CONFLICT(username) DO NOTHING RETURNING version`,[user,name,passwordHash]);
  return account?.version;
}
