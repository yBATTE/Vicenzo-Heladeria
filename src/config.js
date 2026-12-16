import { demo } from './db.js';

export const brand = process.env.SHOP_NAME || 'Vicenzo Heladería';
export { goal } from './loyalty.js';
export const origin = process.env.APP_URL ? new URL(process.env.APP_URL).origin : demo ? 'http://localhost:' + (process.env.PORT || 3000) : '';
if (!demo && !origin.startsWith('https://')) throw new Error('APP_URL debe ser HTTPS');
export const google = ['GOOGLE_ISSUER_ID','GOOGLE_CLASS_SUFFIX','GOOGLE_SERVICE_ACCOUNT_JSON'].every(key => process.env[key]);
export const googlePublic = google && process.env.GOOGLE_WALLET_PUBLISHING_ENABLED === 'true';
export const apple = ['APPLE_PASS_TYPE','APPLE_TEAM_ID','APPLE_CERT_PEM','APPLE_KEY_PEM','APPLE_WWDR_PEM'].every(key => process.env[key]);