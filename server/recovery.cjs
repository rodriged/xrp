'use strict';
// Offline, single-venue staging snapshots. Do not expose this module over HTTP.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const join=path.join;
const stores=['.xrp-venue','pos.db','menu.json','sync-store.json','promos.json',
  'giftcards.json','loyalty.json','reservations.json','community.json'];
const must=(ok,message)=>{ if(!ok) throw Error(message); };
const inside=(dir,p)=>p===dir || p.startsWith(dir+path.sep);
const repo=fs.realpathSync(join(__dirname,'..'));
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// Separate SQLite file so POS can keep using WAL. Kernel releases the lock on exit.
function acquire(root) {
  const file=join(root,'.xrp-lock');
  if(fs.readdirSync(root).includes('.xrp-lock')) regular(file);
  const db=new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=0; PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE');
    return db;
  } catch { db.close(); throw Error('Venue is busy. Stop the staging server before maintenance.'); }
}
function regular(file) {
  const stat=fs.lstatSync(file);
  must(stat.isFile() && stat.nlink===1,'Expected a private regular file');
}
function directory(dir) {
  must(path.isAbsolute(dir) && !fs.lstatSync(dir).isSymbolicLink(),'Use absolute directories without symlinks');
  const root=fs.realpathSync(dir);
  must(root!=='/' && !inside(repo,root) && !inside(root,repo) && fs.statSync(root).isDirectory(),'Use a private directory outside the application');
  return root;
}
function inspect(root,venue,files) {
  must(files.includes('.xrp-venue') && files.includes('pos.db'),'Missing venue marker or POS database');
  for(const name of files) {
    must(stores.includes(name),'Unrecognized snapshot file');
    const file=join(root,name);
    regular(file);
    if(name==='.xrp-venue') must(fs.readFileSync(file,'utf8')===venue,'Wrong venue');
    if(!name.endsWith('.json')) continue;
    let value;
    try {value=JSON.parse(fs.readFileSync(file,'utf8'));} catch {throw Error('Invalid JSON in '+name);}
    must(value && typeof value==='object','Invalid store '+name);
    if(name==='menu.json') must(value.venue===venue && Array.isArray(value.items),'Wrong or invalid menu');
    if(name==='sync-store.json') {
      const v=value[venue];
      must(Object.keys(value).length===1 && Number.isSafeInteger(v?.rev) && v.rev>=0 &&
        v.data && typeof v.data==='object' && !Array.isArray(v.data),'Wrong or invalid sync store');
    }
  }
}
function checkDB(file) {
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    must(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok','SQLite integrity failure');
    must(!db.prepare('PRAGMA foreign_key_check').get(),'SQLite relationship failure');
    for(const table of ['users','tabs','payments','refunds','refund_attempts','audit','pending_online'])
      db.prepare('SELECT 1 FROM '+table+' LIMIT 1').get();
  } finally {db.close();}
}
function verify(root,venue) {
  const file=join(root,'manifest.json');
  regular(file);
  let m;
  try {m=JSON.parse(fs.readFileSync(file,'utf8'));} catch {throw Error('Invalid snapshot manifest');}
  must(m?.version===1 && m.venue===venue && m.files && typeof m.files==='object','Invalid manifest or wrong venue');
  const files=Object.keys(m.files);
  must(fs.readdirSync(root).length===files.length+1,'Unexpected or missing snapshot files');
  for(const name of files) {
    must(stores.includes(name),'Unexpected file name');
    regular(join(root,name));
    must(digest(join(root,name))===m.files[name],'Checksum mismatch for '+name);
  }
  inspect(root,venue,files);
  checkDB(join(root,'pos.db'));
  return m;
}
function run(action,venue,source,destination) {
  must(['ideal','soreal'].includes(venue) && ['backup','restore','verify'].includes(action),'Expected backup, verify or restore and ideal or soreal');
  const root=directory(source);
  if(action==='verify') return verify(root,venue);
  must(destination && path.isAbsolute(destination),'Use a new absolute output directory');
  const parent=fs.realpathSync(path.dirname(destination));
  const out=join(parent,path.basename(destination));
  must(!inside(root,out) && !inside(repo,out) && !fs.existsSync(out),'Output must be new and outside the source and repository');
  const backup=action==='backup';
  if(backup) {
    regular(join(root,'.xrp-venue'));
    regular(join(root,'pos.db'));
    must(fs.readFileSync(join(root,'.xrp-venue'),'utf8')===venue,'Wrong venue');
  }
  const lock=backup ? acquire(root) : null;
  let created=false;
  try {
    let files;
    if(backup) {
      const names=fs.readdirSync(root);
      files=stores.filter(x=>names.includes(x));
      for(const name of names) {
        if (['pos.db-wal','pos.db-shm','pos.db-journal'].includes(name)) regular(join(root,name));
        must(stores.includes(name) || ['pos.db-wal','pos.db-shm','pos.db-journal','.xrp-lock','lost+found'].includes(name),
          'Unexpected files in DATA_DIR. Review before backup.');
      }
      inspect(root,venue,files);
    } else files=Object.keys(verify(root,venue).files);
    fs.mkdirSync(out,{mode:0o700});
    created=true;
    const hashes={};
    // Write the venue marker last so an interrupted copy cannot boot as a venue.
    const ordered=files.filter(name=>name!=='.xrp-venue').concat('.xrp-venue');
    for(const name of ordered) {
      const file=join(out,name);
      if(backup && name==='pos.db') {
        const db=new DatabaseSync(join(root,name),{readOnly:true});
        try {db.prepare('VACUUM INTO ?').run(file);} finally {db.close();}
        const clean=new DatabaseSync(file);
        try {clean.exec('PRAGMA journal_mode=DELETE');} finally {clean.close();}
      } else fs.copyFileSync(join(root,name),file,fs.constants.COPYFILE_EXCL);
      fs.chmodSync(file,0o600);
      hashes[name]=digest(file);
    }
    if(backup) {
      const m={version:1,venue,created:new Date().toISOString(),files:hashes};
      fs.writeFileSync(join(out,'manifest.json'),JSON.stringify(m,null,2),{flag:'wx',mode:0o600});
      return verify(out,venue);
    }
    const original=verify(root,venue);
    for(const name of files) must(hashes[name]===original.files[name],'Restore checksum mismatch');
    inspect(out,venue,files);
    checkDB(join(out,'pos.db'));
    return original;
  } catch(e) {
    if(created) fs.rmSync(out,{recursive:true,force:true});
    throw e;
  } finally {lock?.close();}
}
module.exports={acquire,run};
if(require.main===module) {
  process.umask(0o077);
  try {
    const args=process.argv.slice(2);
    must(args.length===(args[0]==='verify'?3:4),'Usage: node server/recovery.cjs backup|verify|restore VENUE SOURCE [NEW_OUTPUT]');
    const m=run(...args);
    console.log(JSON.stringify({action:args[0],ok:true,venue:m.venue,files:Object.keys(m.files).length,created:m.created}));
  } catch(e) {console.error('Recovery stopped:',e.message);process.exitCode=1;}
}
