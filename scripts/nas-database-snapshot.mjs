// Writes a consistent copy of the ledger for the NAS: node nas-database-snapshot.mjs <source.sqlite> <target.sqlite>
// Safe while the PC server is running (VACUUM INTO reads a consistent snapshot, including the WAL).
// Accounts are kept; login sessions are removed so nobody stays signed in on the NAS from a PC session.
import {DatabaseSync} from 'node:sqlite';
import {existsSync,rmSync} from 'node:fs';

const [source,target]=process.argv.slice(2);
if(!source||!target) throw new Error('usage: nas-database-snapshot.mjs <source.sqlite> <target.sqlite>');
if(!existsSync(source)) throw new Error('장부 파일이 없습니다: '+source);
rmSync(target,{force:true});

const db=new DatabaseSync(source,{readOnly:true});
try{db.prepare('VACUUM INTO ?').run(target);}
finally{db.close();}

const copy=new DatabaseSync(target);
try{
  const hasSessions=copy.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='account_sessions'").get();
  copy.exec((hasSessions?'DELETE FROM account_sessions; ':'')+'PRAGMA journal_mode=DELETE; VACUUM;');
  const check=copy.prepare('PRAGMA integrity_check').get();
  if(Object.values(check)[0]!=='ok') throw new Error('복사본 무결성 검사 실패: '+JSON.stringify(check));
  const tables=copy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
    .map(({name})=>name+' '+copy.prepare('SELECT COUNT(*) AS n FROM "'+name.replaceAll('"','""')+'"').get().n);
  console.log('표별 행 수: '+tables.join(', '));
}finally{copy.close();}
