'use strict';

// Keep the original users table intact. Restricted staff have a separate profile.
function profiles(db, ownerSetting) {
  db.exec("CREATE TABLE IF NOT EXISTS pos_profiles(user_id INTEGER PRIMARY KEY REFERENCES users(id), profile TEXT NOT NULL CHECK(profile IN ('waiter','kitchen')))");
  const lookup = db.prepare('SELECT profile FROM pos_profiles WHERE user_id=?');
  const owner = ownerSetting ? Number(ownerSetting) : null;
  if (ownerSetting && (!/^[1-9]\d*$/.test(ownerSetting) || !Number.isSafeInteger(owner) ||
      !db.prepare("SELECT 1 FROM users WHERE id=? AND active=1 AND role='manager'").get(owner)))
    throw Error('POS_OWNER_ID must identify an active manager');
  function role(user) {
    if (user.role !== 'cashier') return user.role;
    return lookup.get(user.id)?.profile || 'cashier';
  }
  function list() {
    return db.prepare('SELECT id,name,role,active FROM users ORDER BY id').all()
      .map(u=>({...u,role:role(u),owner:u.id===owner}));
  }
  return {role,list,owner};
}

function allowed(role,method,path) {
  if (role==='manager' || role==='cashier') return true; // existing route-level policy still applies
  if (method==='HEAD') method='GET';
  if ((method==='GET' && path==='/me') || (method==='POST' && path==='/logout')) return true;
  if (role==='driver') return /^\/delivery\//.test(path);
  if (role!=='kitchen' && role!=='waiter') return false;
  if (method==='GET' && ['/my/status','/my/entries','/menu'].includes(path)) return true;
  if (method==='POST' && path==='/my/clock') return true;
  if (role==='kitchen') return false;
  if (method==='GET') return path==='/inventory' || /^\/tabs(?:\/\d+)?$/.test(path);
  if (method==='POST') return /^\/tabs(?:\/\d+\/(?:items|send))?$/.test(path);
  return method==='PATCH' && /^\/tabs\/\d+(?:\/items\/\d+)?$/.test(path);
}

function sessionsForShift(clock) {
  const sessions=new Map();
  const idle=30*60*1000, shift=12*60*60*1000;
  function read(token) {
    const s=sessions.get(token), time=clock();
    if (!s || time>=s.exp || time>=s.end) { sessions.delete(token); return null; }
    return s;
  }
  function issue(token,user) {
    for (const key of sessions.keys()) read(key);
    const time=clock();
    sessions.set(token,{userId:user.id,name:user.name,role:user.role,exp:time+idle,end:time+shift});
  }
  function revoke(id) {
    for (const [token,s] of sessions) if (s.userId===id) sessions.delete(token);
  }
  function touch(token) {
    const s=read(token);
    if (s) s.exp=Math.min(s.end,clock()+idle);
    return s;
  }
  return {sessions,issue,revoke,touch};
}
module.exports={profiles,allowed,sessionsForShift};
