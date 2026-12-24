'use strict';
const fs = require('node:fs');
const path = require('node:path');

function fail(reason) {
  throw new Error('XRP startup: ' + reason);
}

function checkMode(e) {
  if (e.XRP_MODE === 'production') fail('production locked pending release controls');
  if (e.XRP_MODE !== undefined && !['local','staging'].includes(e.XRP_MODE))
    fail('invalid XRP_MODE');
}

function validateStage(e) {
  checkMode(e);
  if (e.XRP_MODE !== 'staging') fail('expected staging');
  for (const key of ['STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET','PAYPAL_CLIENT_SECRET',
    'TWILIO_AUTH_TOKEN','ENV_FILE','VENUE_FILE','POS_DB_FILE','DEBUG','NODE_DEBUG']) {
    if (e[key]) fail('remove ' + key + ' from staging');
  }
  if (!/^[0-9]{4,8}$/.test(e.POS_MANAGER_PIN || '')) fail('invalid POS_MANAGER_PIN');
  if (!/^[0-9]+$/.test(e.PORT || '') || +e.PORT < 1 || +e.PORT > 65535) fail('invalid PORT');
}

function local(e) {
  const explicit = e.XRP_MODE === 'local';
  const file = path.resolve(__dirname, e.ENV_FILE || '.env');
  const result = require('dotenv').config({path:file,processEnv:e,quiet:true});
  if (result.error && (e.ENV_FILE || result.error.code !== 'ENOENT')) fail('cannot load local settings file');
  checkMode(e);
  if (e.XRP_MODE === 'staging' || (result.parsed?.XRP_MODE !== undefined && result.parsed.XRP_MODE !== 'local'))
    fail('set XRP_MODE before launch, outside local settings');
  if (e.NODE_ENV === 'production' && !explicit)
    fail('ambiguous NODE_ENV production; set XRP_MODE=local explicitly for a local workstation');
  if (e.RENDER === 'true' || e.RENDER_SERVICE_ID || e.XRP_FREE_PREVIEW ||
      e.XRP_PREVIEW_PASSWORD || e.XRP_KITCHEN_KEY) fail('preview settings require node preview.cjs');
  if (e.STATIC_DIR) {
    const root = fs.realpathSync(path.resolve(__dirname,e.STATIC_DIR));
    const pub = fs.realpathSync(path.join(__dirname,'../public'));
    if (root !== pub) fail('local STATIC_DIR must resolve to ../public');
    const locations = [file,e.DATA_DIR || 'data',e.POS_DB_FILE,
      ...Object.keys(e).filter(k=>k.endsWith('_DATA_FILE')).map(k=>e[k])];
    for (const location of locations.filter(Boolean)) {
      // Resolve the nearest existing parent, including symlinks, before any store is created.
      let dir = path.resolve(__dirname,location);
      while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
      dir = fs.realpathSync(dir);
      if (dir === root || dir.startsWith(root+path.sep)) fail('private storage cannot be under public');
    }
  }
  return null;
}

function initialize(e) {
  checkMode(e);
  const persistent = require.main?.filename === require.resolve('./persistent.cjs');
  if (persistent) {
    validateStage(e);
    return {...require('./cloud').prepare(e),persistent:true,loopback:e.RENDER!=='true'};
  }
  const preview = require.main?.filename === require.resolve('./preview.cjs');
  if (preview) {
    if (e.XRP_MODE !== 'staging' || e.XRP_FREE_PREVIEW !== '1') fail('invalid preview launcher');
  } else if (e.RENDER === 'true' || e.RENDER_SERVICE_ID || e.XRP_FREE_PREVIEW) {
    fail('use node preview.cjs for Render preview');
  }
  if (e.XRP_MODE !== 'staging') return local(e);
  validateStage(e);
  if (!preview && (e.XRP_PREVIEW_PASSWORD || e.XRP_KITCHEN_KEY))
    fail('preview credentials require node preview.cjs');
  return require('./cloud').prepare(e);
}

module.exports = {initialize,validateStage};
