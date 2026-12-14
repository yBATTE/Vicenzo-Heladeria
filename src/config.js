import { demo } from './db.js';

export const brand = process.env.SHOP_NAME || 'Club de la Heladería';
export const reward = process.env.REWARD_NAME || 'Premio del club';
export const goal = Number(process.env.STAMPS_REQUIRED || 10);
if (!Number.isSafeInteger(goal) || goal < 1 || goal > 100) throw new Error('STAMPS_REQUIRED debe estar entre 1 y 100');
export const origin = process.env.APP_URL ? new URL(process.env.APP_URL).origin : demo ? 'http://localhost:' + (process.env.PORT || 3000) : '';
if (!demo && !origin.startsWith('https://')) throw new Error('APP_URL debe ser HTTPS');
export const google = ['GOOGLE_ISSUER_ID','GOOGLE_CLASS_SUFFIX','GOOGLE_SERVICE_ACCOUNT_JSON'].every(key => process.env[key]);
export const apple = ['APPLE_PASS_TYPE','APPLE_TEAM_ID','APPLE_CERT_PEM','APPLE_KEY_PEM','APPLE_WWDR_PEM','APPLE_ICON_BASE64'].every(key => process.env[key]);