'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const lifetime=2*60*60*1000;

const disabled=new Set(['/reservations/config','/delivery/config','/loyalty/config',
  '/giftcards/config','/pos/analytics/config']);
const assets=new Set(['/venue.js','/ideal-sync.js','/venues/ideal.js','/menu','/promos']);
const orderKey='soreal_kitchen_orders';

function policy(value='private') {
  if (!['private','media','demo'].includes(value)) throw Error('Invalid XRP_GUEST_ACCESS');
  return value;
}

function mount(app,mode,staffCookie,form,local=false) {
  const name=local ? 'xrp-local-guest-'+process.env.PORT+'=' : '__Host-xrp-guest=';
  const sessions=new Map();
  const root=fs.realpathSync(path.resolve(__dirname,'../public'));
  const media=path.join(root,'venues/ideal');
  const mediaPattern=/^\/venues\/ideal\/[a-z0-9][a-z0-9_-]*\.(?:jpg|jpeg|png|webp|mp4|webm)$/i;
  app.use((req,res,next)=>{
    const cookies=(req.headers.cookie||'').split(/;\s*/);
    const read=['GET','HEAD'].includes(req.method);
    const url=req.path;
    const trusted=cookies.includes(staffCookie);
    if (read && url==='/readyz') return next();
    if (mode!=='private' && read && mediaPattern.test(url)) {
      const file=path.join(media,path.basename(url));
      try {
        if (fs.realpathSync(file)!==file || !fs.statSync(file).isFile()) return res.sendStatus(404);
      } catch {return res.sendStatus(404);}
      res.set('X-Content-Type-Options','nosniff');
      return res.sendFile(file,{cacheControl:false});
    }
    const demo=mode==='demo';
    if (demo && read && url==='/') return res.redirect('/kiosk.html');
    if (demo || trusted) {
      const cookie=cookies.find(s=>s.startsWith(name));
      let session=sessions.get(cookie);
      if (session && session.until<=Date.now()) session=null;
      if (read && url==='/kiosk.html') {
        if (!session && req.method==='GET') {
          for (const [id,entry] of sessions) if (entry.until<=Date.now()) sessions.delete(id);
          if (sessions.size>=1000) return res.sendStatus(503);
          const id=name+crypto.randomBytes(32).toString('hex');
          session={until:Date.now()+lifetime,storage:crypto.randomUUID()};
          sessions.set(id,session);
          res.set('Set-Cookie',id+'; HttpOnly'+(local?'':'; Secure')+'; SameSite=Lax; Path=/; Max-Age=7200');
        }
        return next();
      }
      if (url==='/venue.js' && read && session) req.guestStorage=session.storage;
      if (read && disabled.has(url) && (!trusted || url==='/reservations/config')) return res.json({enabled:false});
      if (read && assets.has(url)) return next();
      if (session && req.method==='POST' && url==='/validate-coupon') return next();
      const sync=(read && ['/sync/ideal/state','/sync/ideal/events'].includes(url)) ||
        (req.method==='POST' && url==='/sync/ideal/ops');
      if (sync && !(trusted && (req.get('x-sync-key') || req.query.key))) {
        if (!session) return res.status(401).json({error:'Open the guest menu again'});
        if (req.get('x-sync-key') || req.query.key) return res.sendStatus(403);
        req.guestSession=session;
        return next();
      }
      if (trusted) return next();
    }
    if (req.method==='GET' && req.accepts('html')) return res.set('Referrer-Policy','strict-origin').status(401).send(form(req.originalUrl));
    res.status(401).json({error:'Preview login required'});
  });
}

// Allow only new demo tickets and service calls. Never store submitted contact details.
function validate(ops) {
  if (!ops.length || ops.length>4) return false;
  for (const op of ops) {
    if (![orderKey,'soreal_service_calls','soreal_waitlist'].includes(op?.key) ||
        !Array.isArray(op.upsert) || !op.upsert.length || op.upsert.length>10 ||
        (op.remove && op.remove.length)) return false;
    for(const row of op.upsert) {
      if (typeof row?.id!=='string' || !/^(ord|svc|wl)_[a-z0-9_-]{1,58}$/i.test(row.id)) return false;
      if (op.key===orderKey) {
        if (!row.id.startsWith('ord_') || row.payment!=='pay-at-counter' || row.paid!==false ||
            row.collected || !Array.isArray(row.items) || !row.items.length || row.items.length>50 ||
            row.items.some(i=>!Number.isInteger(i?.qty) || i.qty<1 || i.qty>99 ||
              !Number.isInteger(i.menuId ?? i.id))) return false;
        row.customerName='Demo'; row.phone=''; row.smsOptIn=false;
        for(const field of ['deliveryAddress','deliveryZip','giftCard','loyaltyReward','personOrders','notes']) delete row[field];
      } else if (op.key==='soreal_waitlist') {
        if (!row.id.startsWith('wl_')) return false;
        row.name='Demo'; row.phone='';
      } else if (!row.id.startsWith('svc_')) return false;
    }
  }
  return true;
}
module.exports={mount,policy,validate};
