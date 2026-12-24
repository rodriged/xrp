'use strict';
// Separate opt-in staging launcher. The free preview always uses preview.cjs.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const os=require('node:os');
const {parseEnv}=require('node:util');
const e=process.env;
const render=e.RENDER==='true' || !!e.RENDER_SERVICE_ID;
const check=(ok,msg)=>{if(!ok) throw Error('XRP-092: '+msg);};
const base=path.join(os.homedir(),'.local','state','xrp','ideal');
const settings=path.join(base,'staging.env');
const root=render ? '/var/data' : path.join(base,'data');
function privatePath(file,dir) {
  const stat=fs.lstatSync(file);
  check((dir ? stat.isDirectory() : stat.isFile() && stat.nlink===1) &&
    stat.uid===process.getuid() && !(stat.mode & 0o077) && fs.realpathSync(file)===file,
    'Expected an owner-only path without symlinks: '+file);
}
function localInit() {
  check(!render,'Local setup only');
  const repo=fs.realpathSync(path.join(__dirname,'..'));
  check(!base.startsWith(repo+'/'),'Keep local settings outside the repository');
  fs.mkdirSync(path.dirname(base),{recursive:true,mode:0o700});
  check(fs.realpathSync(path.dirname(base))===path.dirname(base),'Use a real home directory');
  fs.mkdirSync(base,{mode:0o700});
  fs.mkdirSync(root,{mode:0o700});
  const secret=()=>crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(settings,[
    'PORT=3100','XRP_GUEST_ACCESS=demo','XRP_PREVIEW_PASSWORD='+secret(),
    'XRP_KITCHEN_KEY='+secret(),'POS_MANAGER_PIN='+crypto.randomInt(100000,1000000),''
  ].join('\n'),{flag:'wx',mode:0o600});
  console.log('Created private test settings at '+settings);
}
function configure() {
  check(!e.XRP_FREE_PREVIEW && (!e.XRP_MODE || e.XRP_MODE==='staging') &&
    (!e.VENUE || e.VENUE==='ideal'),'Use Ideal staging only');
  if(render) {
    check(e.RENDER==='true' && e.DATA_DIR===root,'Set DATA_DIR=/var/data for the disk service');
    check(fs.readFileSync('/proc/self/mountinfo','utf8').split('\n').some(line=>line.split(' ')[4]===root),
      'No disk mounted at /var/data. Refusing temporary storage.');
  } else {
    check(!e.DATA_DIR || e.DATA_DIR===root,'Use the local staging data directory');
    privatePath(base,true); privatePath(root,true); privatePath(settings,false);
    const config=parseEnv(fs.readFileSync(settings,'utf8'));
    for(const k of ['PORT','XRP_GUEST_ACCESS','XRP_PREVIEW_PASSWORD','XRP_KITCHEN_KEY','POS_MANAGER_PIN']) {
      check(config[k],'Missing local setting '+k);
      e[k]=config[k];
    }
  }
  check(fs.realpathSync(root)===root,'Invalid storage path');
  const names=fs.readdirSync(root).filter(n=>n!=='lost+found');
  if(names.length) {
    for(const name of ['.xrp-venue','pos.db']) {
      const file=path.join(root,name);
      check(names.includes(name) && fs.lstatSync(file).isFile() && fs.statSync(file).size>0,
        'Incomplete venue storage. Restore a verified backup before restarting.');
    }
    check(fs.readFileSync(path.join(root,'.xrp-venue'),'utf8')==='ideal','Wrong venue disk');
  }
  Object.assign(e,{XRP_MODE:'staging',VENUE:'ideal',DATA_DIR:root,
    POS_SYNC_VENUE:'ideal',SYNC_VENUES:'ideal:'+e.XRP_KITCHEN_KEY});
  require('./startup.cjs').validateStage(e);
  require('./preview.cjs').validateAccess(e);
}
if(require.main===module) {
  process.umask(0o077);
  if(process.argv[2]==='init') localInit();
  else {
    check(process.argv.length===2,'Run persistent.cjs with init once, then without arguments');
    configure();
    require('./server.js');
  }
}
