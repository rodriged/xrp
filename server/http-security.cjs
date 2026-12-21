'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// Build the allowlist once from the shipped pages, never from request data.
function scriptPolicy(root) {
  const hashes=new Set();
  for (const file of ['home','kiosk','pos','staff','driver','qr','kitchen']) {
    const page=fs.readFileSync(path.join(root,file+'.html'),'utf8').replace(/\r\n?/g,'\n');
    for (const m of page.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      if (m[1].trim()) hashes.add("'sha256-"+crypto.createHash('sha256').update(m[1]).digest('base64')+"'");
    }
  }
  return ["default-src 'self'","frame-ancestors 'none'","base-uri 'none'","object-src 'none'",
    "form-action 'self'","connect-src 'self'","script-src 'self' "+[...hashes].join(' '),
    "script-src-attr 'none'","style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com","img-src 'self' data: blob: https:",
    "media-src 'self' blob:","frame-src 'none'"].join('; ');
}

// Counters are process-local. Bound memory and do not key on user-submitted headers.
function limiter(clock=Date.now) {
  const buckets=new Map();
  return (key,limit)=>{
    const time=clock();
    let rec=buckets.get(key);
    if (!rec || rec.end<=time) {
      if (buckets.size>=4096) {
        for(const [id,r] of buckets) if (r.end<=time) buckets.delete(id);
        if (buckets.size>=4096 && !rec) return 60;
      }
      rec={count:0,end:time+60000};
      buckets.set(key,rec);
    }
    return ++rec.count>limit ? Math.ceil((rec.end-time)/1000) : 0;
  };
}

function denied(res,seconds) {
  return res.set('Retry-After',String(seconds)).status(429).json({error:'slow_down'});
}
function mount(app,stage) {
  app.disable('x-powered-by');
  const policy=stage && scriptPolicy(process.env.STATIC_DIR);
  const limit=limiter();
  app.use((req,res,next)=>{
    res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
    if (!stage) return next();
    res.set({'X-Frame-Options':'DENY','Content-Security-Policy':policy,
      'Permissions-Policy':'camera=(), geolocation=(), payment=(), usb=(), microphone=(self)',
      'Cache-Control':'no-store'});
    if (/^\/sync\//i.test(req.path) && Object.hasOwn(req.query,'key'))
      return res.status(400).json({error:'use_sync_header'});
    if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
    if (!['POST','PATCH','PUT','DELETE'].includes(req.method)) return res.sendStatus(405);
    const origin=req.get('origin'), site=req.get('sec-fetch-site');
    const protocol=process.env.RENDER==='true' ? 'https' : req.protocol;
    if ((site && !['same-origin','none'].includes(site)) ||
        (origin && origin!==protocol+'://'+req.get('host')))
      return res.status(403).json({error:'origin_denied'});
    const route=req.path.toLowerCase().replace(/\/+$/,'');
    const auth=route==='/_preview' || route==='/pos/login';
    const wait=limit((auth?route:'writes')+':'+req.ip,auth?30:600);
    if (wait) return denied(res,wait);
    next();
  });
}

function valid(value,depth=0) {
  if (depth>16) return false;
  if (typeof value==='number') return Number.isFinite(value);
  if (value===null || typeof value!=='object') return true;
  return Object.keys(value).every(k=>!['__proto__','prototype','constructor'].includes(k) &&
    valid(value[k],depth+1));
}

function parse(app,express) {
  const limit=limiter();
  app.use((req,res,next)=>{
    if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
    if (req.guestSession) {
      const wait=limit(req.guestSession.storage,60);
      if (wait) return denied(res,wait);
    }
    if ((Number(req.get('content-length'))>0 || req.get('transfer-encoding')) && !req.is('application/json'))
      return res.status(415).json({error:'json_required'});
    next();
  });
  app.use(express.json({limit:'100kb',inflate:false,strict:true}));
  app.use((req,res,next)=>{
    if (req.body!==undefined && (!req.body || Array.isArray(req.body) || !valid(req.body)))
      return res.status(400).json({error:'invalid_body'});
    next();
  });
  // Also catches form parser errors from the earlier preview login middleware.
  app.use((err,req,res,next)=>{
    if(res.headersSent) return next(err);
    const status=[400,413,415].includes(err.status)?err.status:500;
    res.status(status).json({error:({400:'invalid_body',413:'body_too_large',415:'unsupported_encoding'})[status] || 'request_failed'});
  });
}
module.exports={mount,parse,limiter};
