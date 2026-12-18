'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {initialize} = require('../startup.cjs');
const cwd = path.resolve(__dirname,'..');

function settings(t,body='') {
  const dir=fs.mkdtempSync('/tmp/xrp-test-');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'local.env');
  fs.writeFileSync(file,body);
  return {ENV_FILE:file};
}

function reject(entry,env,expected) {
  const result=spawnSync(process.execPath,[entry],{cwd,env,encoding:'utf8',timeout:5000});
  assert.ifError(result.error);
  assert.equal(result.status,1);
  assert.match(result.stderr,expected);
  assert.doesNotMatch(result.stdout+result.stderr,/sensitive-test-value|POS enabled|payment server running/);
}
test('production and unknown modes stop before database setup',()=>{
  for(const entry of ['server.js','preview.cjs']) {
    reject(entry,{XRP_MODE:'production'},/production locked/);
    reject(entry,{XRP_MODE:'sensitive-test-value'},/invalid XRP_MODE/);
  }
});
test('Render and preview flags cannot select the local or direct staging launcher',()=>{
  for (const env of [{RENDER:'true'},{RENDER_SERVICE_ID:'test'},{XRP_FREE_PREVIEW:'1',XRP_MODE:'staging'}])
    reject('server.js',env,/use node preview/);
});
test('reject missing explicit settings and mode changes inside dotenv',t=>{
  const local=settings(t,'XRP_MODE=production\n');
  reject('server.js',local,/production locked/);
  reject('server.js',{...local,XRP_MODE:'local'},/outside local settings/);
  reject('server.js',{ENV_FILE:local.ENV_FILE+'.missing'},/cannot load local settings/);
});
test('NODE_ENV production alone cannot silently select workstation defaults',t=>{
  const e={...settings(t),NODE_ENV:'production'};
  assert.throws(()=>initialize(e),/ambiguous/);
  assert.equal(initialize({...e,XRP_MODE:'local'}),null);
});
test('preview rejects provider credentials and debug switches without printing values',()=>{
  for(const key of ['STRIPE_SECRET_KEY','TWILIO_AUTH_TOKEN','PAYPAL_CLIENT_SECRET','DEBUG'])
    reject('preview.cjs',{[key]:'sensitive-test-value'},new RegExp('remove '+key));
});
test('local static root and private store paths must be separate',t=>{
  const e=settings(t,'STATIC_DIR=../public\n');
  for(const key of ['POS_DB_FILE','DATA_DIR','SYNC_DATA_FILE'])
    assert.throws(()=>initialize({...e,[key]:'../public/new-store/file'}),/private storage/);
  assert.throws(()=>initialize({...e,STATIC_DIR:'..'}),/STATIC_DIR/);
  assert.equal(initialize({...e,DATA_DIR:'data-soreal'}),null);
});
