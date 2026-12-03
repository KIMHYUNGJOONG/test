import {randomBytes,createHash,scryptSync,timingSafeEqual} from 'node:crypto';

const cookieName='ledger_session';
const tokenHash=token=>createHash('sha256').update(token).digest('hex');
const permissions=['production','sale','contractProduct','contractSale','combinedSales'];
const publicUser=row=>({id:row.id,username:row.username,role:row.role,permissions:JSON.parse(row.permissions),
  active:Boolean(row.active),mustChange:Boolean(row.must_change)});
const error=(message,status=400)=>Object.assign(new Error(message),{status});
function passwordHash(password,salt=randomBytes(16).toString('hex')){
  return salt+':'+scryptSync(password,salt,64).toString('hex');
}
// Compared against when the username does not exist, so both cases take the same time.
const dummyHash=passwordHash(randomBytes(16).toString('hex'));
function matchesPassword(password,stored){
  if(typeof password!=='string'||password.length>256) return false;
  return timingSafeEqual(Buffer.from(passwordHash(password,stored.split(':')[0])),Buffer.from(stored));
}
function validPassword(password){
  if(typeof password!=='string'||password.length<10||password.length>256)
    throw error('비밀번호는 10~256자로 입력하세요.');
  return password;
}
const sessionToken=req=>(req.headers.cookie||'').match(/(?:^|;\s*)ledger_session=([a-f0-9]{64})(?:;|$)/)?.[1];

// With a trusted reverse proxy, the client address and scheme come from the headers the proxy appends.
export function clientAddress(req,trustProxy){
  const forwarded=trustProxy&&String(req.headers['x-forwarded-for']||'').split(',').map(part=>part.trim()).filter(Boolean).at(-1);
  return forwarded||req.socket.remoteAddress||'';
}
export function secureRequest(req,options){
  return Boolean(req.socket.encrypted||options.secureCookies||
    (options.trustProxy&&String(req.headers['x-forwarded-proto']||'').split(',')[0].trim()==='https'));
}

export function createAccountStore(db,options){
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
      role TEXT NOT NULL, active INTEGER NOT NULL, permissions TEXT NOT NULL, must_change INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS account_sessions (
      token TEXT PRIMARY KEY, account_id INTEGER NOT NULL, expires INTEGER NOT NULL, last_seen INTEGER NOT NULL DEFAULT 0
    ) STRICT;
  `);
  if(!db.prepare('PRAGMA table_info(account_sessions)').all().some(column=>column.name==='last_seen'))
    db.exec('ALTER TABLE account_sessions ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0');
  // Older ledgers created accounts without AUTOINCREMENT, so a deleted account's number could be reused.
  if(!/AUTOINCREMENT/i.test(db.prepare("SELECT sql FROM sqlite_master WHERE name='accounts'").get().sql)){
    db.exec('BEGIN IMMEDIATE');
    try{
      db.exec(`
        CREATE TABLE accounts_rebuilt (
          id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
          role TEXT NOT NULL, active INTEGER NOT NULL, permissions TEXT NOT NULL, must_change INTEGER NOT NULL
        ) STRICT;
        INSERT INTO accounts_rebuilt SELECT id,username,password,role,active,permissions,must_change FROM accounts;
        DROP TABLE accounts;
        ALTER TABLE accounts_rebuilt RENAME TO accounts;
      `);
      db.exec('COMMIT');
    }catch(failure){db.exec('ROLLBACK');throw failure;}
  }
  if(options.usedAccountIds){
    // Never hand out a number that already appears in the audit trail.
    const highest=Math.max(0,...options.usedAccountIds());
    const current=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='accounts'").get()?.seq??0;
    if(highest>current){
      if(db.prepare("UPDATE sqlite_sequence SET seq=? WHERE name='accounts'").run(highest).changes===0)
        db.prepare("INSERT INTO sqlite_sequence(name,seq) VALUES ('accounts',?)").run(highest);
    }
  }
  const adminExists=()=>Boolean(db.prepare("SELECT 1 FROM accounts WHERE role='admin' LIMIT 1").get());
  if(!options.password&&!adminExists()&&options.createSetupKey) options.password=options.createSetupKey();
  const byName=db.prepare('SELECT * FROM accounts WHERE username=?');
  const byId=db.prepare('SELECT * FROM accounts WHERE id=?');
  const clearSessions=db.prepare('DELETE FROM account_sessions WHERE account_id=?');
  const sessionHours=8, idleMinutes=Number(options.idleMinutes)>0?Number(options.idleMinutes):120;
  const lockFailures=5, lockMinutes=15;
  const allowRegistration=options.allowRegistration!==false;
  const maxPending=Number.isSafeInteger(options.maxPending)&&options.maxPending>0?options.maxPending:20;
  const attempts=new Map(), failures=new Map();
  const loopback=ip=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip);
  const event=(action,username,actor)=>options.event?.(action,username,actor);
  function limit(req){
    const now=Date.now(), ip=clientAddress(req,options.trustProxy);
    for(const [key,value] of attempts) if(value.until<=now) attempts.delete(key);
    const recent=attempts.get(ip)||{count:0,until:now+60_000};
    if(recent.count>=20) throw error('요청이 많습니다. 잠시 뒤 다시 시도하세요.',429);
    recent.count++;
    attempts.set(ip,recent);
  }
  function lockedUntil(username){
    const entry=failures.get(username);
    if(!entry) return 0;
    if(entry.until&&entry.until<=Date.now()){failures.delete(username);return 0;}
    return entry.until||0;
  }
  function recordFailure(username){
    const entry=failures.get(username)||{count:0,until:0};
    entry.count++;
    if(entry.count>=lockFailures){entry.until=Date.now()+lockMinutes*60_000;entry.count=0;}
    failures.set(username,entry);
    if(failures.size>10_000) failures.delete(failures.keys().next().value);
    return entry.until;
  }
  function session(req){
    const token=sessionToken(req);
    if(!token) return null;
    const now=Date.now(), hash=tokenHash(token);
    const row=db.prepare(`SELECT accounts.*,account_sessions.last_seen FROM account_sessions JOIN accounts ON accounts.id=account_sessions.account_id
      WHERE token=? AND expires>? AND last_seen>? AND active=1`).get(hash,now,now-idleMinutes*60_000);
    if(!row) return null;
    if(now-row.last_seen>60_000) db.prepare('UPDATE account_sessions SET last_seen=? WHERE token=?').run(now,hash);
    return publicUser(row);
  }
  function cookie(req,res,value,seconds){
    res.setHeader('Set-Cookie',cookieName+'='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds+
      (secureRequest(req,options)?'; Secure':''));
  }
  function signIn(req,res,row){
    const token=randomBytes(32).toString('hex'), seconds=sessionHours*60*60, now=Date.now();
    db.prepare('DELETE FROM account_sessions WHERE expires<=? OR last_seen<=?').run(now,now-idleMinutes*60_000);
    db.prepare('INSERT INTO account_sessions(token,account_id,expires,last_seen) VALUES (?,?,?,?)').run(tokenHash(token),row.id,now+seconds*1000,now);
    cookie(req,res,token,seconds);
    return {user:publicUser(row)};
  }
  function create(input,admin){
    const username=typeof input?.username==='string'?input.username.trim().toLowerCase():'';
    if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) throw error('아이디는 영문·숫자로 시작하는 3~32자의 영문, 숫자, 점, 밑줄, 하이픈으로 입력하세요.');
    if(byName.get(username)) throw error('이미 사용 중인 아이디입니다.');
    const hashed=passwordHash(validPassword(input.password));
    const result=db.prepare('INSERT INTO accounts(username,password,role,active,permissions,must_change) VALUES (?,?,?,?,?,0)')
      .run(username,hashed,admin?'admin':'staff',admin?1:0,'[]');
    return byId.get(result.lastInsertRowid);
  }
  async function handle(req,res,path,user,read){
    const method=req.method;
    if(path==='/api/auth/session'&&method==='GET') return {user,setup:!adminExists(),setupKeyRequired:!!options.password,registration:allowRegistration};
    if(method!=='POST'&&!(path==='/api/auth/users'&&method==='GET')) throw error('요청을 확인하세요.',405);
    if(['/api/auth/setup','/api/auth/register','/api/auth/login'].includes(path)){
      limit(req);
      const input=await read(req,16_000);
      if(path==='/api/auth/setup'){
        if(adminExists()) throw error('관리자 계정이 이미 등록되어 있습니다.',409);
        if(options.password){
          const supplied=Buffer.from(typeof input?.setupKey==='string'?input.setupKey:'');
          const expected=Buffer.from(options.password);
          if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))
            throw error('설치 인증 암호가 올바르지 않습니다.',403);
        }else if(!loopback(req.socket.remoteAddress)||req.headers.forwarded||req.headers['x-forwarded-for']||
          !loopback(new URL('http://'+req.headers.host).hostname.replace(/^\[|\]$/g,''))&&
          new URL('http://'+req.headers.host).hostname!=='localhost')
          throw error('서버 PC에서 관리자 계정을 등록하세요.',403);
        const row=create(input,true);
        options.audit?.('계정 등록',row,null,row);
        return signIn(req,res,row);
      }
      if(!adminExists()) throw error('관리자 계정을 먼저 등록하세요.',409);
      if(path==='/api/auth/register'){
        if(!allowRegistration) throw error('계정 신청을 받지 않습니다. 관리자에게 계정 등록을 요청하세요.',403);
        if(db.prepare('SELECT count(*) AS n FROM accounts WHERE active=0').get().n>=maxPending)
          throw error('승인 대기 중인 신청이 많습니다. 관리자에게 문의하세요.',429);
        const row=create(input,false);
        options.audit?.('계정 등록',row,null,row);
        return {pending:true};
      }
      const username=String(input?.username||'').trim().toLowerCase().slice(0,64);
      if(lockedUntil(username)) throw error('로그인 실패가 반복되어 잠시 잠겼습니다. '+lockMinutes+'분 뒤 다시 시도하세요.',429);
      const row=byName.get(username);
      const valid=matchesPassword(input?.password,row?.password||dummyHash);
      if(!row||!valid){
        const locked=recordFailure(username);
        event(locked?'로그인 잠금':'로그인 실패',username,null);
        throw error('아이디 또는 비밀번호가 올바르지 않습니다.',401);
      }
      failures.delete(username);
      if(!row.active) throw error('관리자 승인 또는 계정 활성화가 필요합니다.',403);
      event('로그인',username,row);
      return signIn(req,res,row);
    }
    if(path==='/api/auth/logout'){
      const token=sessionToken(req);
      if(token) db.prepare('DELETE FROM account_sessions WHERE token=?').run(tokenHash(token));
      cookie(req,res,'',0);
      return {};
    }
    if(!user) throw error('로그인이 필요합니다.',401);
    if(path==='/api/auth/password'){
      limit(req);
      const input=await read(req,16_000);
      if(!matchesPassword(input?.currentPassword,byId.get(user.id).password)) throw error('현재 비밀번호를 확인하세요.');
      if(input.password===input.currentPassword) throw error('새 비밀번호를 다르게 입력하세요.');
      db.prepare('UPDATE accounts SET password=?,must_change=0 WHERE id=?').run(passwordHash(validPassword(input.password)),user.id);
      clearSessions.run(user.id);
      event('비밀번호 변경',user.username,byId.get(user.id));
      return signIn(req,res,byId.get(user.id));
    }
    if(user.role!=='admin'||user.mustChange) throw error('관리자 권한이 필요합니다.',403);
    if(path==='/api/auth/users'&&method==='GET') return {users:db.prepare('SELECT * FROM accounts ORDER BY id').all().map(publicUser)};
    if(path==='/api/auth/users'&&method==='POST'){
      // An administrator creates a ready-to-use account; the temporary password must be changed at first login.
      const input=await read(req,16_000);
      const actor=session(req);
      if(actor?.role!=='admin'||actor.mustChange) throw error('관리자 권한이 필요합니다.',403);
      if(!['admin','staff'].includes(input?.role)||!Array.isArray(input.permissions)||
        input.permissions.some(value=>!permissions.includes(value)))
        throw error('역할과 업무 권한을 확인하세요.');
      db.exec('BEGIN IMMEDIATE');
      try{
        const created=create(input,false);
        db.prepare('UPDATE accounts SET active=1,role=?,permissions=?,must_change=1 WHERE id=?')
          .run(input.role,JSON.stringify([...new Set(input.permissions)]),created.id);
        const row=byId.get(created.id);
        options.audit?.('계정 생성',actor,null,row);
        db.exec('COMMIT');
        return {user:publicUser(row)};
      }catch(failure){db.exec('ROLLBACK');throw failure;}
    }
    const match=path.match(/^\/api\/auth\/users\/(\d+)\/(access|reset|delete)$/);
    if(!match) throw error('계정 관리 요청을 확인하세요.',404);
    const input=await read(req,16_000);
    const actor=session(req);
    if(actor?.role!=='admin'||actor.mustChange) throw error('관리자 권한이 필요합니다.',403);
    const target=byId.get(Number(match[1]));
    if(!target) throw error('계정을 찾을 수 없습니다.',404);
    if(match[2]==='delete'){
      if(target.id===actor.id) throw error('현재 로그인한 관리자 계정은 삭제할 수 없습니다.');
      db.exec('BEGIN IMMEDIATE');
      try{
        clearSessions.run(target.id);
        db.prepare('DELETE FROM accounts WHERE id=?').run(target.id);
        options.audit?.('계정 삭제',actor,target,null);
        db.exec('COMMIT');
      }catch(error){
        db.exec('ROLLBACK');
        throw error;
      }
      return {deleted:true};
    }
    db.exec('BEGIN IMMEDIATE');
    try{
    if(match[2]==='reset'){
      if(target.id===user.id) throw error('내 비밀번호 변경을 이용하세요.');
      db.prepare('UPDATE accounts SET password=?,must_change=1 WHERE id=?').run(passwordHash(validPassword(input?.password)),target.id);
    }else{
      if(target.id===user.id) throw error('내 관리자 권한은 이 화면에서 변경할 수 없습니다.');
      if(typeof input?.active!=='boolean'||!['admin','staff'].includes(input.role)||
        !Array.isArray(input.permissions)||input.permissions.some(value=>!permissions.includes(value)))
        throw error('계정 상태와 접근 권한을 확인하세요.');
      db.prepare('UPDATE accounts SET active=?,role=?,permissions=? WHERE id=?')
        .run(Number(input.active),input.role,JSON.stringify([...new Set(input.permissions)]),target.id);
    }
    clearSessions.run(target.id);
    const updated=byId.get(target.id);
    options.audit?.(match[2]==='reset'?'계정 비밀번호 초기화':'계정 권한 변경',actor,target,updated);
    db.exec('COMMIT');
    return {user:publicUser(updated)};
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  return {session,handle};
}
