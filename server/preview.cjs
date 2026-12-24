'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const env = process.env;

function validateAccess(e) {
  require('./guest.cjs').policy(e.XRP_GUEST_ACCESS);
  for (const key of ['XRP_KITCHEN_KEY','XRP_PREVIEW_PASSWORD']) {
    if (!/^[a-f0-9]{48}$/.test(e[key] || '')) throw new Error(key + ' requires 48 lowercase hex characters');
  }
  if (e.XRP_KITCHEN_KEY === e.XRP_PREVIEW_PASSWORD) throw new Error('Use separate test secrets');
}

function configure(e) {
  if (e.DATA_DIR || (e.VENUE && e.VENUE !== 'ideal') || (e.XRP_MODE && e.XRP_MODE !== 'staging'))
    throw new Error('Ideal preview requires staging with temporary storage');
  validateAccess(e);
  Object.assign(e, {
    XRP_FREE_PREVIEW:'1', XRP_MODE:'staging', VENUE:'ideal', POS_SYNC_VENUE:'ideal',
    SYNC_VENUES:'ideal:' + e.XRP_KITCHEN_KEY, DATA_DIR:fs.mkdtempSync('/tmp/xrp-ideal-')
  });
}

function protect(app, express, stage) {
  if (!stage || stage.venue !== 'ideal' || !/^[a-f0-9]{48}$/.test(env.XRP_PREVIEW_PASSWORD || ''))
    throw new Error('Invalid preview settings');
  const session = crypto.randomBytes(32).toString('hex');
  // Local staging binds only to IPv4 loopback. Never infer this mode from request headers.
  const local = stage.persistent===true && stage.loopback===true && env.RENDER!=='true';
  const cookie = (local ? 'xrp-local-'+env.PORT+'=' : '__Host-xrp=') + session;
  const form = (target,denied=false) => '<meta name="viewport" content="width=device-width"><title>XRP preview</title>' +
    '<h1>Ideal · Test only</h1><p>' + (stage.persistent ? 'Saved test data.' : 'Temporary data.') + ' No real orders or payments.</p>' +
    (denied ? '<p role="alert">Preview password incorrect. Check the preview password for this server.</p>' : '') +
    '<form method="post" action="/_preview"><input type="hidden" name="next" value="' + encodeURIComponent(target) + '"><label>Preview password <input type="password" name="password" required></label><button>Enter</button></form>';
  app.use((req,res,next) => {
    res.set('Cache-Control','no-store');
    if (local && (req.socket.remoteAddress!=='127.0.0.1' ||
        !['localhost:'+env.PORT,'127.0.0.1:'+env.PORT].includes(req.get('host'))))
      return res.status(403).send('Use the local staging address.');
    if (['GET','HEAD'].includes(req.method) && req.path === '/readyz') return next();
    if (req.headers['sec-fetch-site'] === 'cross-site' && !['GET','HEAD'].includes(req.method))
      return res.sendStatus(403);
    next();
  });
  app.post('/_preview', express.urlencoded({extended:false,limit:'1kb'}), (req,res) => {
    let target = '/';
    try {
      const path = decodeURIComponent(req.body?.next || '');
      if (/^\/[a-zA-Z0-9_-]+\.html(?:\?[^#\s]*)?$/.test(path)) target = path;
    } catch { /* malformed target returns home */ }
    const value = req.body?.password;
    if (typeof value !== 'string' || Buffer.byteLength(value) !== 48 ||
        !crypto.timingSafeEqual(Buffer.from(value), Buffer.from(env.XRP_PREVIEW_PASSWORD)))
      return res.set('Referrer-Policy','strict-origin').status(401).send(form(target,true));
    res.set('Set-Cookie', cookie + (local ? '' : '; Secure') + '; HttpOnly; Path=/; SameSite=Lax').redirect(303,target);
  });
  const guest=require('./guest.cjs');
  guest.mount(app,guest.policy(env.XRP_GUEST_ACCESS),cookie,form,local);
}

module.exports = {configure,protect,validateAccess};
if (require.main === module) {
  require('./startup.cjs').validateStage({...env, XRP_MODE: env.XRP_MODE ?? 'staging'});
  configure(env);
  console.log('XRP Ideal preview only. All server data resets on restart.');
  require('./server.js');
}
