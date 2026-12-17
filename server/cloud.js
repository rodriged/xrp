'use strict';
const fs = require('node:fs');
const path = require('node:path');

// XRP-090 is a single-process, single-venue rehearsal. Never read workstation
// .env files or activate a payment provider in this mode.
function prepare(env) {
  const venue = env.VENUE;
  const fail = message => { throw new Error('XRP staging: ' + message); };
  if (!['ideal','soreal'].includes(venue)) fail('expected VENUE ideal or soreal');
  if (!/^\d+$/.test(env.PORT || '') || +env.PORT < 1 || +env.PORT > 65535) fail('invalid PORT');
  if (!/^\d{4,8}$/.test(env.POS_MANAGER_PIN || '')) fail('set POS_MANAGER_PIN (4-8 digits)');
  if (!new RegExp('^'+venue+':[^,\\s]{12,}$').test(env.SYNC_VENUES || '') ||
      (env.POS_SYNC_VENUE && env.POS_SYNC_VENUE !== venue)) fail('check SYNC_VENUES and POS_SYNC_VENUE');
  for (const k of ["GIFTCARDS","LOYALTY","DELIVERY","RESERVATIONS","COMMUNITY"]) env[k]="off";
  for (const k of Object.keys(env)) {
    if (env[k] && (/^(ENV_FILE|VENUE_FILE|POS_DB_FILE|.*_DATA_FILE)$/.test(k) ||
        /^(STRIPE_SECRET_KEY|PAYPAL_CLIENT_SECRET|TWILIO_AUTH_TOKEN)$/.test(k)))
      fail('remove '+k+' from staging');
  }
  const pub = fs.realpathSync(path.join(__dirname,'../public'));
  if (env.STATIC_DIR && fs.realpathSync(path.resolve(__dirname,env.STATIC_DIR)) !== pub)
    fail('STATIC_DIR must resolve to ../public');
  env.STATIC_DIR = pub;
  if (!path.isAbsolute(env.DATA_DIR || '')) fail('use an absolute DATA_DIR on the mounted disk');
  const root = fs.realpathSync(env.DATA_DIR);
  const repo = fs.realpathSync(path.join(__dirname,'..'));
  if (root==='/' || root===repo || root.startsWith(repo+'/') || repo.startsWith(root+'/'))
    fail('DATA_DIR must be separate from the application');
  env.DATA_DIR = root;
  const marker = path.join(root,'.xrp-venue');
  const files = fs.readdirSync(root);
  if (files.some(f=>fs.lstatSync(path.join(root,f)).isSymbolicLink())) fail('symlink in DATA_DIR');
  if (!files.includes('.xrp-venue')) {
    if (files.some(f=>f!=='lost+found')) fail('start with an empty staging volume');
    fs.writeFileSync(marker,venue,{flag:'wx',mode:0o600});
  }
  if (fs.readFileSync(marker,'utf8')!==venue) fail('wrong venue disk');
  fs.accessSync(root,fs.constants.W_OK);
  return {venue, marker, script:'window.XRP_STAGE='+JSON.stringify(venue)+';\n'+
    fs.readFileSync(path.join(pub,'venue.js'),'utf8')};
}
module.exports={prepare};
