import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {AsyncLocalStorage} from 'node:async_hooks';
import {tmpdir} from 'node:os';
import {pipeline} from 'node:stream/promises';
import {gzipSync} from 'node:zlib';
import {readFileSync,mkdirSync,mkdtempSync,unlinkSync,rmdirSync,createReadStream,readdirSync,statSync,renameSync,rmSync,existsSync} from 'node:fs';
import {dirname,resolve,join,basename} from 'node:path';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {schema,operatingExpenseCategories,expenseCategoriesWithKind,contractHandoverHiddenFields,
  contractDispatchKind,contractConsigned} from './wwwroot/schema.js';
import {clean,compute,nextCode,fail,today,validDate,validMoney} from './ledger.mjs';
import {scaled,units,workNameKey,workCalendarCopyCandidates,calendarPayroll,calendarWorkerKey,calendarPayrollReview,
  payrollSelectionVersion,commissionGroupSales,commissionPayee,commissionPayeeKey} from './wwwroot/calculations.js';
import {recognizeAuctionImage} from './auction-import.mjs';
import {createAccountStore,secureRequest,clientAddress} from './accounts.mjs';
import {createRecordRules} from './record-rules.mjs';
import {serveStatic} from './static-files.mjs';
import {renderPrintPdf,issuedDocumentPrint} from './print-pdf.mjs';
import {csv,xlsx} from './export.mjs';

const local = name=>new URL(name,import.meta.url);
const defaultPath=fileURLToPath(local('./data/ledger.sqlite'));
const hide = r=>r?.attachment ? {...r,attachment:{name:r.attachment.name,mime:r.attachment.mime}} : r;
// Attachment bytes live once in the attachments table; record bodies and audit snapshots keep only this reference.
function attachmentRef(attachment){
  if(!attachment?.data) return attachment;
  const bytes=Buffer.from(attachment.data,'base64');
  return {name:attachment.name,mime:attachment.mime,hash:createHash('sha256').update(bytes).digest('hex'),size:bytes.length};
}
const withoutAttachmentData = r=>r?.attachment?.data ? {...r,attachment:attachmentRef(r.attachment)} : r;
const auditJson = r=>r?JSON.stringify(withoutAttachmentData(r)):null;
const label = r => r?.code || (r ? schema[r.type].label+' · '+(r.date||r.attachment?.name||r.id.slice(0,8)): '');
const parse = s=>s?JSON.parse(s):null;
const jsonRestoreLimit=100_000_000;
async function body(req,limit=8_000_000){
  if(req.headers['content-type']?.split(';')[0]!=='application/json') fail('JSON 요청이 필요합니다.');
  let length=0;
  const parts=[];
  for await(const chunk of req){
    length+=chunk.length;
    if(length>limit) fail('요청 크기가 허용 한도를 초과했습니다.');
    parts.push(chunk);
  }
  try {return JSON.parse(Buffer.concat(parts).toString('utf8'));}
  catch {fail('JSON 형식을 확인하세요.');}
}
function download(res,data,type,name){
  res.setHeader('Content-Type',type);
  res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(name).replaceAll("'","%27"));
  res.end(data);
}
// A ledger brought in from elsewhere (e.g. the PC copy uploaded to the NAS) is placed beside the live file as
// "<name>-import.sqlite". It must never be dropped straight over the live file: SQLite would replay the old
// file's leftover -wal journal onto it, silently restoring the old ledger's pages or reporting a malformed
// database. At startup the import is checked, the current file and its -wal/-shm are moved into a
// "replaced-<time>" folder (nothing is deleted), and the import takes the live file's place.
export function adoptImportedLedger(path,log=console.log){
  const live=resolve(path);
  const incoming=live.replace(/(\.sqlite)?$/,'-import.sqlite');
  if(!existsSync(incoming)) return null;
  for(const journal of ['-wal','-journal']) if(existsSync(incoming+journal))
    throw new Error('가져올 장부 '+incoming+' 옆에 '+journal+' 파일이 있습니다. 장부를 완전히 닫은 뒤 만든 복사본(make-nas-database.ps1)을 쓰세요.');
  const check=new DatabaseSync(incoming,{readOnly:true});
  try{
    const result=Object.values(check.prepare('PRAGMA integrity_check').get())[0];
    if(result!=='ok') throw new Error('가져올 장부가 손상되었습니다 ('+incoming+'): '+result);
    if(!check.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='records'").get())
      throw new Error('가져올 파일이 장부가 아닙니다 (records 표 없음): '+incoming);
  }finally{check.close();}
  const stamp=new Date(Date.now()-new Date().getTimezoneOffset()*60_000).toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','-');
  const aside=join(dirname(live),'replaced-'+stamp);
  const moved=[];
  for(const suffix of ['','-wal','-shm','-journal']) if(existsSync(live+suffix)){
    mkdirSync(aside,{recursive:true});
    renameSync(live+suffix,join(aside,basename(live)+suffix));
    moved.push(basename(live)+suffix);
  }
  renameSync(incoming,live);
  log('가져온 장부로 교체했습니다: '+incoming+' → '+live+(moved.length?' (기존 파일 '+moved.join(', ')+' → '+aside+')':''));
  return {aside:moved.length?aside:null,moved};
}
export function application(path=defaultPath, options={}){
  const printJobs=new Map();
  if(path!==':memory:'){
    mkdirSync(dirname(resolve(path)),{recursive:true});
    adoptImportedLedger(path,options.log);
  }
  const db=new DatabaseSync(path);
  db.exec(readFileSync(local('./schema.sql'),'utf8'));
  const requestActor=new AsyncLocalStorage();
  const auditColumns=db.prepare('PRAGMA table_info(audit)').all().map(column=>column.name);
  if(!auditColumns.includes('actor')) db.exec('ALTER TABLE audit ADD COLUMN actor TEXT');
  // History rows brought in from a JSON backup are marked so they cannot pass for entries made on this server.
  if(!auditColumns.includes('imported')) db.exec('ALTER TABLE audit ADD COLUMN imported INTEGER NOT NULL DEFAULT 0');
  // Created here rather than in schema.sql because older databases gain the actor column above.
  db.exec(`
    CREATE INDEX IF NOT EXISTS audit_actor_action ON audit(actor,action,sequence);
    CREATE INDEX IF NOT EXISTS audit_record ON audit(record_id);
    CREATE INDEX IF NOT EXISTS audit_after_code ON audit(json_extract(after_body,'$.type'),json_extract(after_body,'$.code'));
    CREATE INDEX IF NOT EXISTS audit_before_code ON audit(json_extract(before_body,'$.type'),json_extract(before_body,'$.code'));
  `);
  try{
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS record_document_numbers ON records(json_extract(body,'$.documentNumber'))
      WHERE type='tradeDocument' AND json_extract(body,'$.documentNumber') IS NOT NULL`);
  }catch(error){console.error('발행 문서번호 중복이 있어 고유 인덱스를 만들지 못했습니다.',error);}
  const storeAttachment=db.prepare('INSERT OR IGNORE INTO attachments(hash,data) VALUES (?,?)');
  const attachmentRow=db.prepare('SELECT data FROM attachments WHERE hash=?');
  const bodyJson=r=>{
    if(!r.attachment?.data) return JSON.stringify(r);
    const ref=attachmentRef(r.attachment);
    storeAttachment.run(ref.hash,Buffer.from(r.attachment.data,'base64'));
    return JSON.stringify({...r,attachment:ref});
  };
  const attachmentBytes=attachment=>{
    if(!attachment) return null;
    if(attachment.data) return Buffer.from(attachment.data,'base64');
    const row=typeof attachment.hash==='string'?attachmentRow.get(attachment.hash):null;
    return row?Buffer.from(row.data):null;
  };
  const withAttachmentData=r=>r?.attachment&&!r.attachment.data?
    {...r,attachment:{name:r.attachment.name,mime:r.attachment.mime,data:attachmentBytes(r.attachment)?.toString('base64')}}:r;
  const requireStoredAttachment=r=>{
    if(r?.attachment&&!r.attachment.data&&!attachmentRow.get(r.attachment.hash)) fail('첨부파일을 찾을 수 없습니다. 파일을 다시 선택하세요.');
  };
  const pruneAttachments=()=>db.prepare(`DELETE FROM attachments WHERE hash NOT IN
    (SELECT json_extract(body,'$.attachment.hash') FROM records WHERE json_extract(body,'$.attachment.hash') IS NOT NULL)`).run();
  const actorLabel=actor=>actor?actor.username+' (#'+actor.id+')':null;
  const accountSnapshot=row=>row?{id:String(row.id),type:'accountAudit',name:row.username,role:row.role,
    active:Boolean(row.active),permissions:JSON.parse(row.permissions),mustChange:Boolean(row.must_change)}:null;
  const accounts=options.accounts?createAccountStore(db,{...options,audit:(action,actor,before,after)=>{
    db.prepare('INSERT INTO audit(happened,action,record_id,before_body,after_body,actor) VALUES (?,?,?,?,?,?)')
      .run(new Date().toISOString(),action,(after||before).username,auditJson(accountSnapshot(before)),
        auditJson(accountSnapshot(after)),actorLabel(actor));
  },event:(action,username,actor)=>{
    db.prepare('INSERT INTO audit(happened,action,record_id,actor) VALUES (?,?,?,?)')
      .run(new Date().toISOString(),action,username||null,actorLabel(actor));
  },usedAccountIds:()=>db.prepare('SELECT DISTINCT actor FROM audit WHERE actor IS NOT NULL').all()
    .map(row=>Number(/\(#(\d+)\)$/.exec(row.actor)?.[1]||0))}):null;
  const all=()=>db.prepare('SELECT body FROM records ORDER BY rowid').all().map(x=>parse(x.body));
  const insert=r=>db.prepare('INSERT INTO records VALUES (?,?,?,?)').run(r.id,r.type,r.revision,bodyJson(r));
  const nextRevision=()=>db.prepare('SELECT COALESCE(MAX(sequence),0)+1 AS revision FROM audit').get().revision;
  const audit=(action,before,after)=>db.prepare('INSERT INTO audit(happened,action,record_id,before_body,after_body,actor) VALUES (?,?,?,?,?,?)')
    .run(new Date().toISOString(),action,(after||before)?.id||null,auditJson(before),auditJson(after),actorLabel(requestActor.getStore()?.user));
  const history=(limit=200)=>db.prepare('SELECT * FROM audit ORDER BY sequence DESC LIMIT ?').all(limit).map(r=>({
    sequence:r.sequence,at:r.happened,action:r.action,id:r.record_id,actor:r.actor,before:parse(r.before_body),after:parse(r.after_body),
    ...(r.imported?{imported:true}:{})
  }));
  function transaction(fn){
    const context=requestActor.getStore();
    if(context){
      const fresh=accounts.session(context.req);
      if(!fresh||fresh.id!==context.user.id||fresh.mustChange||
        fresh.role!==context.user.role||JSON.stringify(fresh.permissions)!==JSON.stringify(context.user.permissions))
        throw Object.assign(new Error('계정 권한이 바뀌었습니다. 다시 로그인하세요.'),{status:403});
    }
    db.exec('BEGIN IMMEDIATE');
    try {const result=fn();db.exec('COMMIT');return result;}
    catch(e){db.exec('ROLLBACK');throw e;}
  }
  transaction(()=>{
    const migration=db.prepare('INSERT OR IGNORE INTO migrations(name) VALUES (?)');
    if(!migration.run('work-calendar-worker-roster').changes) return;
    const rows=all(), names=new Set(rows.filter(row=>row.type==='workCalendarWorker').map(row=>workNameKey(row.name)));
    for(const row of rows){
      if(row.type!=='workCalendarEntry'||names.has(workNameKey(row.name))) continue;
      const worker={...clean('workCalendarWorker',{name:row.name}),type:'workCalendarWorker',
        id:randomUUID(),revision:nextRevision()};
      names.add(workNameKey(worker.name));
      insert(worker);
      audit('추가',null,worker);
    }
  });
  function seedExpenseCategories(){
    for(const name of operatingExpenseCategories){
      const row={type:'operatingExpenseCategory',id:randomUUID(),revision:nextRevision(),name,
        requiresKind:expenseCategoriesWithKind.includes(name)?'필수':'선택'};
      insert(row);
      audit('추가',null,row);
    }
  }
  transaction(()=>{
    if(db.prepare('INSERT OR IGNORE INTO migrations(name) VALUES (?)').run('operating-expense-categories').changes)
      seedExpenseCategories();
  });
  transaction(()=>{
    if(!db.prepare('INSERT OR IGNORE INTO migrations(name) VALUES (?)').run('contract-product-items').changes) return;
    const rows=all(), names=new Set(rows.filter(row=>row.type==='contractProductItem').map(row=>workNameKey(row.name)));
    for(const order of rows.filter(row=>row.type==='contractOrder')){
      const name=order.product, key=workNameKey(name);
      if(names.has(key)) continue;
      const item={type:'contractProductItem',id:randomUUID(),revision:nextRevision(),name};
      names.add(key);insert(item);audit('추가',null,item);
    }
  });
  function issuedCodes(type,date){
    const prefix=['batch','contractOrder'].includes(type)?
      (type==='contractOrder'?'IM':'')+String(date??'').replaceAll('-','')+'-%':
      String(schema[type]?.prefix||'').replace(/[%_\\]/g,'\\$&')+'%';
    return db.prepare(`
      SELECT json_extract(before_body,'$.code') AS code FROM audit
      WHERE json_extract(before_body,'$.type')=? AND json_extract(before_body,'$.code') LIKE ? ESCAPE '\\'
      UNION
      SELECT json_extract(after_body,'$.code') AS code FROM audit
      WHERE json_extract(after_body,'$.type')=? AND json_extract(after_body,'$.code') LIKE ? ESCAPE '\\'
    `).all(type,prefix,type,prefix).map(row=>row.code);
  }
  // Issued documents are numbered per kind and day (ST-YYYYMMDD-001) and never reuse a number.
  function nextDocumentNumber(kind,date,records){
    const prefix=kind+'-'+date.replaceAll('-','')+'-';
    const issued=db.prepare(`SELECT json_extract(after_body,'$.documentNumber') AS number FROM audit
      WHERE json_extract(after_body,'$.type')='tradeDocument' AND json_extract(after_body,'$.documentNumber') LIKE ?`)
      .all(prefix+'%').map(row=>row.number);
    const numbers=[...issued,...records.filter(row=>row.type==='tradeDocument').map(row=>row.documentNumber)]
      .filter(number=>typeof number==='string'&&number.startsWith(prefix)&&/^\d{3,}$/.test(number.slice(prefix.length)))
      .map(number=>Number(number.slice(prefix.length)));
    return prefix+String(Math.max(0,...numbers)+1).padStart(3,'0');
  }
  function nextRecordCode(type,date,records,history=issuedCodes(type,date)){
    return nextCode(type,date,records,history);
  }
  function prepareContractDispatch(value,before,records){
    const product=records.find(row=>row.type==='contractProduct'&&row.id===value.contractProduct);
    if(product) value.units=before?.contractProduct===product.id?before.units:product.units;
    value.kind=contractDispatchKind(value);
    if(value.kind==='샘플상차'){
      value.purpose='샘플';
      value.sampleTiming||=before?.sampleTiming||
        (product?.status==='생산완료'?'생산완료 후 샘플상차':'생산중 샘플상차');
      delete value.dispatchTiming;
    }else{
      delete value.sampleTiming;
      value.dispatchTiming||=before?.dispatchTiming||
        (product?.status==='생산완료'?'생산완료 후':'생산중');
    }
    if(value.purpose==='의뢰인 인도'){
      if(before&&contractConsigned(before)&&records.some(row=>row.type==='contractSale'&&row.contractDispatch===before.id))
        fail('판매 기록이 있는 상차는 의뢰인 인도로 바꿀 수 없습니다.');
      for(const key of contractHandoverHiddenFields) value[key]=before?.[key];
    }
    if(value.method!=='택배'){
      delete value.carrier;
      delete value.trackingNumber;
    }
  }
  transaction(()=>{
    if(!db.prepare('INSERT OR IGNORE INTO migrations(name) VALUES (?)').run('salaried-attendance-person-snapshot').changes) return;
    const records=all();
    const update=db.prepare('UPDATE records SET body=? WHERE id=?');
    for(const row of records.filter(row=>row.type==='salariedAttendance'&&!row.workerIdentity)){
      const person=records.find(person=>person.type==='salariedWorkerName'&&person.worker===row.worker);
      if(!person) continue;
      const start=records.find(entry=>entry.type==='salariedWorkerStart'&&entry.worker===row.worker)?.date;
      update.run(JSON.stringify({...row,workerIdentity:person.id+':'+person.name,workerName:person.name,workerStart:start}),row.id);
    }
  });
  let attachmentsMigrated=false;
  transaction(()=>{
    if(!db.prepare('INSERT OR IGNORE INTO migrations(name) VALUES (?)').run('attachment-blobs').changes) return;
    // Move base64 bytes out of record bodies, and drop copies kept in audit snapshots.
    const recordIds=db.prepare("SELECT id FROM records WHERE json_extract(body,'$.attachment.data') IS NOT NULL").all();
    const readRecord=db.prepare('SELECT body FROM records WHERE id=?');
    const writeRecord=db.prepare('UPDATE records SET body=? WHERE id=?');
    for(const {id} of recordIds) writeRecord.run(bodyJson(parse(readRecord.get(id).body)),id);
    const auditIds=db.prepare(`SELECT sequence FROM audit WHERE json_extract(before_body,'$.attachment.data') IS NOT NULL
      OR json_extract(after_body,'$.attachment.data') IS NOT NULL`).all();
    const readAudit=db.prepare('SELECT before_body,after_body FROM audit WHERE sequence=?');
    const writeAudit=db.prepare('UPDATE audit SET before_body=?,after_body=? WHERE sequence=?');
    for(const {sequence} of auditIds){
      const row=readAudit.get(sequence);
      writeAudit.run(auditJson(parse(row.before_body)),auditJson(parse(row.after_body)),sequence);
    }
    pruneAttachments();
    attachmentsMigrated=recordIds.length>0||auditIds.length>0;
  });
  if(attachmentsMigrated&&path!==':memory:') db.exec('VACUUM');
  transaction(()=>{
    if(!db.prepare('INSERT OR IGNORE INTO migrations(name) VALUES (?)').run('company-signature-from-bundle').changes) return;
    // Printouts used to fall back to a signature image shipped with the program. Keep that signature only
    // where it was actually printed (the registered loading contact), stored as the company's own signature.
    const profile=all().find(row=>row.type==='companyProfile');
    if(!profile||profile.attachment||String(profile.loadingContact||'').replace(/\s+/g,'')!=='김형중') return;
    const after={...profile,revision:nextRevision(),attachment:{name:'상차지 담당자 서명.png',mime:'image/png',
      data:readFileSync(local('./wwwroot/load-manager-signature.png')).toString('base64')}};
    db.prepare('UPDATE records SET revision=?,body=? WHERE id=?').run(after.revision,bodyJson(after),after.id);
    audit('수정',profile,after);
  });
  function validateContractSaleSource(value,records,before){
    value.kind||=value.contractProduct?'공장 직판매':'위탁판매';
    if(value.kind==='공장 직판매'){
      const product=records.find(row=>row.type==='contractProduct'&&row.id===value.contractProduct);
      if(!product||value.contractDispatch) fail('공장 직판매에 연결할 임가공 생산번호를 하나 선택하세요.');
      if(value.commission&&Number(value.commission)!==0) fail('공장 직판매에는 위탁수수료를 적용할 수 없습니다.');
      delete value.commission;
      value.productionStatusAtSale||=(before?.contractProduct===product.id?before.productionStatusAtSale:null)||product.status;
      return;
    }
    if(value.contractProduct) fail('위탁판매에는 상차번호만 연결하세요.');
    delete value.productionStatusAtSale;
    const dispatch=records.find(row=>row.type==='contractDispatch'&&row.id===value.contractDispatch);
    if(!dispatch||!contractConsigned(dispatch)) fail('위탁판매 또는 샘플 상차번호를 선택하세요.');
  }
  const rules=createRecordRules({nextDocumentNumber,prepareContractDispatch,validateContractSaleSource,
    auctionKindNames:records=>auctionKindNames(records),
    createBatch:(date,records)=>{
      const parent={...clean('batch',{code:nextRecordCode('batch',date,records),date}),id:randomUUID(),type:'batch',revision:nextRevision()};
      insert(parent);
      audit('추가',null,parent);
      return parent;
    }});
  // Write a changed record and log it; the revision always equals the audit sequence number.
  function saveChange(before,after){
    after.revision=nextRevision();
    db.prepare('UPDATE records SET revision=?,body=? WHERE id=?').run(after.revision,bodyJson(after),after.id);
    audit('수정',before,after);
  }
  // Add, change or delete one record through /api/records. The type-specific rules live in record-rules.mjs.
  function mutate(type,id,input,remove){
    if(!Object.hasOwn(schema,type) || !input || Array.isArray(input) || typeof input!=='object') fail('업무 항목과 입력값을 확인하세요.');
    return transaction(()=>{
      const records=all();
      const before=records.find(r=>r.id===id && r.type===type);
      if(id && !before) fail('자료가 이미 삭제되었거나 존재하지 않습니다.');
      if(before && before.revision!==input.revision) fail('다른 화면에서 수정한 자료입니다. 새로고침 후 다시 시도하세요.');
      const ctx={type,id,input,before,records,remove};
      rules.guard(ctx);
      if(remove){
        const regrouped=rules.checkRemoval(ctx);
        const changed=new Map(regrouped.map(({after})=>[after.id,after]));
        compute(records.filter(r=>r!==before).map(row=>changed.get(row.id)||row));
        for(const change of regrouped) saveChange(change.before,change.after);
        db.prepare('DELETE FROM records WHERE id=?').run(id);
        audit('삭제',before,null);
        if(before.attachment) pruneAttachments();
        return {};
      }
      ctx.value={...input};
      rules.prepare(ctx);
      const value=ctx.value;
      if(!id&&['batch','contractOrder'].includes(type)) value.code=nextRecordCode(type,value.date,records);
      else if(!id && schema[type].prefix && !value.code) value.code=nextRecordCode(type,value.date,records);
      const after=ctx.after={...clean(type,value),id:id||randomUUID(),type,revision:nextRevision()};
      requireStoredAttachment(after);
      rules.validate(ctx);
      rules.related(ctx);
      const changed=new Map(ctx.updates.map(({after})=>[after.id,after]));
      try{
        ctx.calculated=compute([...records.filter(r=>r!==before).map(r=>changed.get(r.id)||r),after,...ctx.inserts]).calc[after.id];
      }catch(error){
        if(ctx.computeErrorPrefix) fail(ctx.computeErrorPrefix+error.message);
        throw error;
      }
      rules.verify(ctx);
      if(before) db.prepare('UPDATE records SET revision=?,body=? WHERE id=?').run(after.revision,bodyJson(after),id);
      else insert(after);
      audit(before?'수정':'추가',before,after);
      if(before?.attachment) pruneAttachments();
      for(const change of ctx.updates) saveChange(change.before,change.after);
      for(const entry of ctx.inserts){
        entry.revision=nextRevision();
        insert(entry);
        audit('추가',null,entry);
      }
      return hide(after);
    });
  }  function auctionKindNames(records){
    return new Set(records.flatMap(r=>r.type==='auctionKind'?[r.name]:
      r.type==='auctionInterval'?[r.seaweedKind]:[]));
  }
  function registerAuctionRecords(input){
    if(!Array.isArray(input?.lines)||!input.lines.length||input.lines.length>100)
      fail('위판 기록은 한 번에 1~100건 등록할 수 있습니다.');
    return transaction(()=>{
      const records=all(), kinds=auctionKindNames(records), revision=nextRevision();
      const added=input.lines.map((line,index)=>{
        try{
          const value=clean('auctionInterval',{...line,date:input.date});
          if(!kinds.has(value.seaweedKind)) fail('목록에서 원초 종류를 선택하세요.');
          if(scaled(value.quantity)<=0n) fail('위판 수량은 0보다 크게 입력하세요.');
          return {...value,id:randomUUID(),type:'auctionInterval',revision:revision+index};
        }catch(error){fail((index+1)+'번째 행: '+error.message);}
      });
      let importLog;
      if(input.source==='json'){
        const content=added.map(row=>JSON.stringify([row.date,row.seller,row.seaweedKind,String(scaled(row.quantity)),row.quantityUnit])).sort();
        const key=createHash('sha256').update(JSON.stringify(content)).digest('hex');
        if(records.some(row=>['auctionInterval','auctionImport'].includes(row.type)&&row.importKey===key))
          fail('동일한 위판 JSON이 이미 등록되어 있습니다.');
        for(const row of added) row.importKey=key;
        importLog={...clean('auctionImport',{date:input.date,
          fileName:typeof input.fileName==='string'&&input.fileName.trim()?input.fileName.trim().slice(0,240):'위판 기록 JSON',
          importKey:key,count:added.length,importedAt:new Date().toISOString(),
          importedBy:actorLabel(requestActor.getStore()?.user)||undefined}),
          id:randomUUID(),type:'auctionImport',revision:revision+added.length};
      }
      const entries=importLog?[...added,importLog]:added;
      compute([...records,...entries]);
      for(const row of entries){insert(row);audit('추가',null,row);}
      return added.map(hide);
    });
  }
  function copyWorkCalendarDay(input){
    const date=input?.date;
    if(typeof date!=='string'||!validDate(date)) fail('복사할 날짜를 확인하세요.');
    return transaction(()=>{
      const records=all(), revision=nextRevision();
      const added=workCalendarCopyCandidates(records.filter(row=>row.type==='workCalendarEntry'),date)
        .map((row,index)=>({...row,type:'workCalendarEntry',id:randomUUID(),revision:revision+index}));
      if(added.length) compute([...records,...added]);
      for(const row of added){insert(row);audit('추가',null,row);}
      return added.map(hide);
    });
  }
  function clearWorkCalendarNames(input){
    const {from,to,revisions}=input||{};
    if(typeof from!=='string'||typeof to!=='string'||!validDate(from)||!validDate(to)||from>to)
      fail('이름을 지울 근무일 범위를 확인하세요.');
    return transaction(()=>{
      const records=all(), entries=records.filter(row=>row.type==='workCalendarEntry'&&row.date>=from&&row.date<=to);
      if(entries.map(row=>row.revision).sort((a,b)=>a-b).join(',')!==revisions)
        fail('근무표가 바뀌었습니다. 새로고침 후 다시 확인하세요.');
      const paid=new Set(records.filter(row=>row.type==='workCalendarPayment')
        .map(row=>row.date+'|'+calendarWorkerKey(row)));
      if(entries.some(row=>paid.has(row.date+'|'+calendarWorkerKey(row))))
        fail('지급 기록이 연결된 이름이 포함되어 있습니다. 지급 기록이 없는 기간을 선택하세요.');
      const remove=db.prepare('DELETE FROM records WHERE id=?');
      for(const entry of entries){
        remove.run(entry.id);
        audit('삭제',entry,null);
      }
      return {count:entries.length};
    });
  }
  function applyWorkerDailyPay(input){
    const dailyPay=input?.dailyPay;
    if(!validMoney(dailyPay)) fail('일 급여는 원 단위 정수로 입력하세요.');
    return transaction(()=>{
      const workers=all().filter(row=>row.type==='workCalendarWorker');
      // Compare every worker's revision, not just the count, so a rename or pay edit elsewhere is noticed.
      const version=workers.map(row=>row.id+':'+row.revision).sort().join(',');
      if(workers.length!==input.workerCount||(input.workerVersion!==undefined&&input.workerVersion!==version))
        fail('근로자 목록이 변경되었습니다. 새로고침 후 다시 확인하세요.');
      const revise=db.prepare('UPDATE records SET revision=?,body=? WHERE id=?');
      const changed=workers.filter(worker=>worker.dailyPay!==dailyPay);
      for(const before of changed){
        const after={...before,dailyPay,revision:nextRevision()};
        revise.run(after.revision,JSON.stringify(after),after.id);
        audit('수정',before,after);
      }
      return {count:workers.length,changed:changed.length};
    });
  }
  function markCalendarPayroll(input){
    const {from,to,status='지급 완료',expectedAmount,expectedSelection,paidDate}=input||{};
    if(typeof from!=='string'||typeof to!=='string'||!validDate(from)||!validDate(to)||from>to)
      fail('급여 지급을 기록할 근무일 범위를 확인하세요.');
    if(!['지급 완료','미지급'].includes(status)) fail('급여 지급 상태를 선택하세요.');
    if(paidDate!==undefined&&(typeof paidDate!=='string'||!validDate(paidDate))) fail('일급 지급일을 확인하세요.');
    return transaction(()=>{
      const records=all();
      if(status==='지급 완료'&&calendarPayrollReview(records,from,to).length)
        fail('선택 기간에 근로자 연결 또는 일급을 확인해야 하는 기록이 있습니다. 급여 확인 목록을 먼저 확인하세요.');
      const rows=calendarPayroll(records,from,to);
      const amountKey=status==='미지급'?'paid':'balance';
      const amountToChange=rows.reduce((total,row)=>total+BigInt(row[amountKey]??0),0n);
      if((expectedSelection!==undefined&&expectedSelection!==payrollSelectionVersion(records,from,to))||
        (expectedAmount!==undefined&&String(amountToChange)!==expectedAmount))
        fail('급여 내역이 바뀌었습니다. 새로고침 후 다시 확인하세요.');
      if(status==='미지급'){
        const payments=rows.filter(row=>row.payment).map(row=>row.payment);
        const remove=db.prepare('DELETE FROM records WHERE id=?');
        for(const payment of payments){
          remove.run(payment.id);
          audit('삭제',payment,null);
        }
        return {count:payments.length,amount:Number(amountToChange)};
      }
      if(rows.some(row=>row.balance===null)) fail('일 급여가 등록되지 않은 근로자가 있습니다.');
      const revise=db.prepare('UPDATE records SET revision=?,body=? WHERE id=?');
      let count=0, amount=0;
      for(const row of rows){
        const before=row.payment;
        if(!row.balance&&!(before&&paidDate&&before.paidDate!==paidDate)) continue;
        const after={...clean('workCalendarPayment',{date:row.date,name:row.name,workerId:row.workerId,amount:row.balance?row.gross:before.amount,
          dailyPay:row.rate,paidDate:paidDate??before?.paidDate}),
          type:'workCalendarPayment',id:before?.id||randomUUID(),revision:nextRevision()};
        if(before) revise.run(after.revision,JSON.stringify(after),after.id);
        else insert(after);
        audit(before?'수정':'추가',before,after);
        count++;amount+=row.balance;
      }
      return {count,amount};
    });
  }
  function linkLegacyWork(input){
    if(!validDate(input?.date)) fail('연결할 근무일을 확인하세요.');
    return transaction(()=>{
      const records=all();
      const worker=records.find(row=>row.type==='workCalendarWorker'&&row.id===input.workerId);
      if(!worker) fail('연결할 근로자를 선택하세요.');
      const legacy=records.filter(row=>['workCalendarEntry','workCalendarPayment'].includes(row.type)&&
        row.date===input.date&&!row.workerId&&workNameKey(row.name)===workNameKey(worker.name));
      if(!legacy.length) fail('연결할 이름 기반 기록이 없습니다.');
      const existing=records.filter(row=>row.date===input.date&&row.workerId===worker.id);
      const rates=new Set([...legacy,...existing].map(row=>row.dailyPay).filter(rate=>rate!==undefined));
      if(rates.size>1||[...legacy,...existing].filter(row=>row.type==='workCalendarPayment').length>1)
        fail('일급 또는 지급 기록이 중복됩니다. 먼저 해당 근무일의 급여를 대조하세요.');
      const dailyPay=[...rates][0]??worker.dailyPay;
      const revision=nextRevision();
      const updates=legacy.map((row,index)=>({...row,workerId:worker.id,dailyPay,revision:revision+index}));
      const mapped=new Map(updates.map(row=>[row.id,row]));
      const next=records.map(row=>mapped.get(row.id)||row);
      compute(next);
      const payroll=calendarPayroll(next,input.date,input.date).find(row=>row.workerId===worker.id);
      if(payroll?.payment&&(payroll.gross===null||payroll.paid>payroll.gross))
        fail('기존 지급액이 연결 후 계산한 급여보다 많습니다. 지급액을 먼저 대조하세요.');
      if(input.preview===true){
        const prior=calendarPayroll(records,input.date,input.date).filter(row=>row.workerId===worker.id||
          !row.workerId&&workNameKey(row.name)===workNameKey(worker.name));
        return {count:updates.length,dailyPay:dailyPay??null,
          beforeGross:prior.some(row=>row.gross===null)?null:prior.reduce((sum,row)=>sum+row.gross,0),
          afterGross:payroll?.gross??null,paid:payroll?.paid||0};
      }
      const write=db.prepare('UPDATE records SET revision=?,body=? WHERE id=?');
      for(const [index,row] of updates.entries()){
        write.run(row.revision,JSON.stringify(row),row.id);
        audit('수정',legacy[index],row);
      }
      return {count:updates.length};
    });
  }
  function correctWorkCalendarRate(input){
    if(!validMoney(input?.dailyPay)) fail('일 급여는 원 단위 정수로 입력하세요.');
    return transaction(()=>{
      const records=all();
      const included=row=>row.type==='workCalendarPayment'||row.type==='workCalendarEntry'&&row.attendance!=='미체크';
      const seed=records.find(row=>row.id===input.id&&included(row));
      if(!seed||seed.revision!==input.revision) fail('근무 기록이 바뀌었습니다. 새로고침 후 다시 확인하세요.');
      const key=calendarWorkerKey(seed);
      const group=records.filter(row=>included(row)&&row.date===seed.date&&calendarWorkerKey(row)===key);
      const revisions=group.map(row=>row.revision).sort((a,b)=>a-b);
      if(JSON.stringify(revisions)!==JSON.stringify(input.revisions))
        fail('같은 날의 급여 기록이 바뀌었습니다. 새로고침 후 다시 확인하세요.');
      const changed=group.filter(row=>row.dailyPay!==input.dailyPay);
      const ids=new Set(changed.map(row=>row.id));
      const next=records.map(row=>ids.has(row.id)?{...row,dailyPay:input.dailyPay}:row);
      const payroll=calendarPayroll(next,seed.date,seed.date).find(row=>calendarWorkerKey(row)===key);
      if(!payroll||payroll.gross===null||payroll.paid>payroll.gross)
        fail('정정 후 급여가 이미 지급한 금액보다 작습니다. 지급 내역을 먼저 확인하세요.');
      compute(next);
      const write=db.prepare('UPDATE records SET revision=?,body=? WHERE id=?');
      for(const before of changed){
        const after={...before,dailyPay:input.dailyPay,revision:nextRevision()};
        write.run(after.revision,JSON.stringify(after),after.id);
        audit('수정',before,after);
      }
      return {count:changed.length,gross:payroll.gross,paid:payroll.paid};
    });
  }
  function splitLoadTrip(input){
    return transaction(()=>{
      const records=all(), row=records.find(row=>row.type==='load'&&row.id===input?.id);
      if(!row?.tripId||row.revision!==input.revision) fail('상차 자료를 다시 불러오세요.');
      if(row.freightOwner||records.some(item=>item.freightOwner===row.id))
        fail('공동화물 비용 연결이 있는 상차는 개별 분리할 수 없습니다.');
      const updated={...row,tripId:randomUUID(),revision:nextRevision()};
      compute(records.map(item=>item.id===row.id?updated:item));
      db.prepare('UPDATE records SET revision=?,body=? WHERE id=?').run(updated.revision,JSON.stringify(updated),updated.id);
      audit('수정',row,updated);
      return updated;
    });
  }
  function historicalBatchIds(code){
    const descendants=new Map(), ids=new Set();
    const snapshots=db.prepare('SELECT before_body,after_body FROM audit').iterate();
    const index=row=>{
      if(!row?.id||!Object.hasOwn(schema,row.type)) return;
      if(row.type==='batch'&&row.code===code) ids.add(row.id);
      for(const field of schema[row.type].fields){
        if(field.type!=='ref'||!row[field.key]||['freightOwner','freightLoad'].includes(field.key)) continue;
        const parent=row[field.key];
        if(!descendants.has(parent)) descendants.set(parent,new Set());
        descendants.get(parent).add(row.id);
      }
    };
    for(const row of all()) index(row);
    for(const item of snapshots){index(parse(item.before_body));index(parse(item.after_body));}
    for(const id of ids) for(const child of descendants.get(id)||[]) ids.add(child);
    return [...ids];
  }
  function groupExistingLoads(input){
    if(!Array.isArray(input?.ids)||new Set(input.ids).size<2||input.ids.length>100)
      fail('같은 운행에 묶을 화물 상차를 2~100건 선택하세요.');
    return transaction(()=>{
      const records=all(), loads=records.filter(row=>row.type==='load'&&row.method==='화물');
      const selected=input.ids.map(id=>loads.find(row=>row.id===id));
      if(selected.some(row=>!row)) fail('선택한 화물 상차 자료를 다시 확인하세요.');
      const key=row=>row.tripId||row.freightOwner||row.id;
      const keys=new Set(selected.map(key)), members=loads.filter(row=>keys.has(key(row)));
      const [first]=members;
      const vehicle=row=>row.vehicle?.replace(/\s+/g,'').toUpperCase();
      if(!vehicle(first)||members.some(row=>row.date!==first.date||vehicle(row)!==vehicle(first)||row.destination!==first.destination))
        fail('같은 상차일·차량번호·하차지의 상차만 같은 운행에 묶을 수 있습니다.');
      if(members.filter(row=>!row.freightOwner&&row.freightRequired==='지급 필요').length>1)
        fail('별도 화물비가 둘 이상 있습니다. 화물비를 먼저 대조하세요.');
      const tripId=randomUUID(), revision=nextRevision();
      const updates=members.map((row,index)=>({...row,tripId,revision:revision+index}));
      const byId=new Map(updates.map(row=>[row.id,row]));
      compute(records.map(row=>byId.get(row.id)||row));
      const update=db.prepare('UPDATE records SET revision=?,body=? WHERE id=?');
      for(const [index,row] of updates.entries()){
        update.run(row.revision,JSON.stringify(row),row.id);
        audit('수정',members[index],row);
      }
      return {count:updates.length};
    });
  }
  function registerCombinedLoad(input){
    if(!Array.isArray(input?.lines)||!input.lines.length||input.lines.length>100)
      fail('공동화물로 상차할 생산 건을 1~100건 입력하세요.');
    return transaction(()=>{
      const records=all(), byId=new Map(records.map(r=>[r.id,r])), selected=new Set(), added=[];
      const {calc}=compute(records);
      const revision=nextRevision(), loadCodes=issuedCodes('load');
      const shared={tripId:randomUUID(),date:input.date,time:input.time,destination:input.destination,broker:input.broker,vehicle:input.vehicle,
        freightWeightClass:input.freightWeightClass,method:'화물'};
      if(!shared.freightWeightClass||!['지급 필요','지급 불필요'].includes(input.freightRequired))
        fail('화물차 중량과 화물비 지급 필요 여부를 선택하세요.');
      for(const line of input.lines){
        const production=byId.get(line?.production);
        const quantity=line?.quantity??0, sampleQuantity=line?.sampleQuantity??0;
        if(production?.type!=='production'||selected.has(production.id)||
          ![quantity,sampleQuantity].every(n=>Number.isSafeInteger(n)&&n>=0)||quantity+sampleQuantity<=0)
          fail('생산 건별 상차 수량을 확인하세요.');
        if(sampleQuantity&&production.status!=='생산중') fail(production.code+'은 생산중일 때만 이 화면에서 샘플을 함께 상차할 수 있습니다.');
        if(quantity+sampleQuantity>calc[production.id].stock) fail(production.code+'의 일반·샘플 합계가 공장 재고를 초과합니다.');
        selected.add(production.id);
        const size=production.units;
        for(const [count,sample] of [[quantity,false],[sampleQuantity,true]]){
          if(!count) continue;
          const value={...shared,production:production.id,code:nextRecordCode('load',input.date,[...records,...added],loadCodes),
            kind:sample?'샘플상차':'일반상차',purpose:sample?'샘플':'위탁판매',
            sampleTiming:sample?'생산중 샘플상차':undefined,
            dispatchTiming:sample?undefined:(production.completedDate?input.date<production.completedDate:production.status==='생산중')?'생산중':'생산완료 후',
            units:size,
            boxes:size?Math.floor(count/size):0,loose:size?count%size:count,
            ...(added.length?{freightOwner:added[0].id}:{freightRequired:input.freightRequired,
              freightCost:input.freightRequired==='지급 필요'?input.freightCost:undefined,memo:input.memo})};
          added.push({...clean('load',value),id:randomUUID(),type:'load',revision:revision+added.length});
        }
      }
      if(added.length<2) fail('묶음 화물상차에는 일반 또는 샘플 상차가 두 건 이상 필요합니다.');
      compute([...records,...added]);
      for(const load of added){insert(load);audit('추가',null,load);}
      return added.map(hide);
    });
  }
  function registerCombinedSales(input){
    if(!Array.isArray(input?.lines)||!input.lines.length||input.lines.length>100)
      fail('판매할 상차 내역을 1~100건 입력하세요.');
    return transaction(()=>{
      const records=all(), byId=new Map(records.map(r=>[r.id,r]));
      const producer=typeof input.group==='string'&&input.group.startsWith('producer:')?input.group.slice(9):'';
      const mixed=typeof input.group==='string'&&input.group.startsWith('mixed:')?input.group.slice(6):'';
      const batchId=mixed||input.batch;
      if(!producer&&byId.get(batchId)?.type!=='batch') fail('생산자 또는 혼합 생산을 선택하세요.');
      const selected=new Set();
      const added=[];
      const saleGroup=randomUUID();
      const revision=nextRevision(), saleCodes=issuedCodes('sale');
      for(const line of input.lines){
        const load=byId.get(line?.load);
        const production=byId.get(load?.production);
        const sameGroup=producer?production?.producerName===producer:
          production?.batch===batchId&&(!mixed||!production.producerName);
        if(load?.type!=='load'||!['위탁판매','샘플'].includes(load.purpose)||!sameGroup||selected.has(load.id))
          fail('선택한 생산자 또는 혼합 생산에 연결된 상차를 한 번씩 선택하세요.');
        selected.add(load.id);
        const value={load:load.id,date:input.date,buyer:input.buyer,kind:'위탁판매',quantity:line.quantity,
          rate:line.rate,commission:line.commission,saleGroup,code:nextRecordCode('sale',input.date,[...records,...added],saleCodes)};
        added.push({...clean('sale',value),id:randomUUID(),type:'sale',revision:revision+added.length});
      }
      compute([...records,...added]);
      for(const sale of added){insert(sale);audit('추가',null,sale);}
      return added.map(hide);
    });
  }
  function correctReceiptGroup(input){
    if(typeof input?.group!=='string'||!input.group||!validDate(input.date)||!Array.isArray(input.lines)||!input.lines.length)
      fail('묶음 입금 정정 정보를 확인하세요.');
    return transaction(()=>{
      const records=all(), members=records.filter(row=>row.type==='receipt'&&row.receiptGroup===input.group);
      const changes=new Map(input.lines.map(line=>[line?.id,line]));
      if(members.length!==input.lines.length||changes.size!==members.length||
        members.some(row=>changes.get(row.id)?.revision!==row.revision))
        fail('묶음 입금 자료가 변경되었습니다. 다시 조회하세요.');
      const updated=new Map();
      for(const row of members){
        const amount=changes.get(row.id).amount;
        if(!validMoney(amount)) fail('입금액과 상계액을 확인하세요.');
        if(row.amount===amount&&row.date===input.date){updated.set(row.id,row);continue;}
        if(row.method==='화물비 상계'&&records.some(load=>load.id===row.freightLoad&&load.freightPaid==='지급'))
          fail('현금 지급 완료된 화물비를 먼저 확인하세요.');
        if(records.some(doc=>doc.type==='tradeDocument'&&doc.receipt===row.id&&!doc.cancelledDate))
          fail('연결된 입금 영수증을 먼저 취소한 뒤 정정하세요.');
        updated.set(row.id,amount?{...row,amount,date:input.date}:null);
      }
      compute(records.flatMap(row=>updated.has(row.id)?[updated.get(row.id)].filter(Boolean):[row]));
      for(const row of members){
        const next=updated.get(row.id);
        if(next===row) continue;
        if(next){
          next.revision=nextRevision();
          db.prepare('UPDATE records SET revision=?,body=? WHERE id=?').run(next.revision,JSON.stringify(next),next.id);
        }else db.prepare('DELETE FROM records WHERE id=?').run(row.id);
        audit(next?'수정':'삭제',row,next);
      }
      return [...updated.values()].filter(Boolean).map(hide);
    });
  }
  function correctFreightDeduction(input){
    const {cashId,offsetId,cashRevision,offsetRevision,date,cashAmount,offsetAmount}=input||{};
    if(cashId&&(!validMoney(cashAmount)||cashAmount<1)||!validMoney(offsetAmount)||!validDate(date))
      fail('정정할 입금액, 상계액과 날짜를 확인하세요.');
    return transaction(()=>{
      const records=all();
      const cash=records.find(row=>row.type==='receipt'&&row.id===cashId&&row.method!=='화물비 상계');
      const offset=records.find(row=>row.type==='receipt'&&row.id===offsetId&&row.method==='화물비 상계');
      if(!offset||offset.revision!==offsetRevision||cashId&&(!cash?.receiptGroup||cash.sale!==offset.sale||
        cash.receiptGroup!==offset.receiptGroup||cash.revision!==cashRevision))
        fail('입금·상계 자료가 바뀌었습니다. 다시 조회하세요.');
      const freight=records.find(row=>row.id===offset.freightLoad);
      if(freight?.freightPaid==='지급'&&offset.amount!==offsetAmount)
        fail('운임이 이미 현금 지급 완료되었습니다. 화물비 지급 기록을 먼저 확인하세요.');
      if(cash&&(cash.amount!==cashAmount||cash.date!==date)&&records.some(row=>row.type==='tradeDocument'&&row.receipt===cash.id&&!row.cancelledDate))
        fail('연결된 입금 영수증을 먼저 취소한 뒤 정정하고 대체 발행하세요.');
      const revisedCash=cash?{...cash,date,amount:cashAmount}:null;
      const revisedOffset=offsetAmount?{...offset,date,amount:offsetAmount}:null;
      compute([...records.filter(row=>row!==cash&&row!==offset),...(revisedCash?[revisedCash]:[]),...(revisedOffset?[revisedOffset]:[])]);
      const update=(before,after)=>{
        if(after){
          after.revision=nextRevision();
          db.prepare('UPDATE records SET revision=?,body=? WHERE id=?').run(after.revision,JSON.stringify(after),after.id);
          audit('수정',before,after);
        }else{
          db.prepare('DELETE FROM records WHERE id=?').run(before.id);
          audit('삭제',before,null);
        }
      };
      if(cash) update(cash,revisedCash);
      update(offset,revisedOffset);
      return {cash:revisedCash,offset:revisedOffset};
    });
  }
  function registerCommissionGroup(input){
    const {scope,id,payee,date,method,amount,expected,memo,selected,allocations,correction,cancelReason}=input||{};
    const cancelling=Boolean(correction&&typeof cancelReason==='string'&&cancelReason.trim());
    if(!['load','batch'].includes(scope)||typeof id!=='string'||typeof payee!=='string'||
      !validDate(date)||!validMoney(amount)||(!cancelling&&amount<1)||cancelling&&amount!==0) fail('묶음 수수료 지급 정보를 확인하세요.');
    return transaction(()=>{
      const original=all();
      const previous=correction?original.filter(row=>row.type==='saleCommissionPayment'&&row.commissionPaymentGroup===correction.id):[];
      if(correction&&(!previous.length||JSON.stringify(previous.map(row=>[row.id,row.revision]).sort())!==JSON.stringify(correction.expected)))
        fail('묶음 지급 내역이 바뀌었습니다. 다시 조회하세요.');
      if(correction&&previous.some(row=>(row.commissionPayeeKey||row.commissionPayee)&&(row.commissionPayeeKey||row.commissionPayee)!==payee))
        fail('기존 지급 당시 수령처를 확인하세요.');
      const previousIds=new Set(previous.map(row=>row.id));
      const records=original.filter(row=>!previousIds.has(row.id)), {calc}=compute(records);
      if(cancelling){
        for(const row of previous){
          db.prepare('DELETE FROM records WHERE id=?').run(row.id);
          audit('삭제',{...row,memo:[row.memo,'묶음 지급 취소 사유 '+cancelReason.trim().slice(0,500)].filter(Boolean).join(' · ')},null);
        }
        return [];
      }
      if(correction&&previous.some(row=>row.commissionSourceId&&row.commissionSourceId!==id||row.commissionPaymentScope!==(scope==='load'?'상차별':'매입생산 관리번호별')))
        fail('기존 묶음의 정산 기준을 확인하세요.');
      if(selected!==undefined&&!Array.isArray(selected)) fail('지급할 판매를 선택하세요.');
      const selectedIds=new Set(selected);
      let sales=commissionGroupSales(records,calc,scope,id,payee);
      if(correction){
        const previousSales=new Set(previous.map(row=>row.sale));
        sales=records.filter(row=>row.type==='sale'&&calc[row.id]?.commissionBalance>0&&(previousSales.has(row.id)||sales.includes(row)))
          .sort((a,b)=>a.date.localeCompare(b.date)||a.code.localeCompare(b.code,'ko',{numeric:true}));
      }
      if(selected!==undefined){
        if(!Array.isArray(selected)||!selectedIds.size) fail('지급할 판매를 선택하세요.');
        sales=sales.filter(row=>selectedIds.has(row.id));
        if(sales.length!==selectedIds.size) fail('선택한 지급 대상이 변경되었습니다.');
      }
      if(!sales.length||JSON.stringify(sales.map(row=>[row.id,calc[row.id].commissionBalance]))!==JSON.stringify(expected))
        fail('묶음의 미지급 내역이 바뀌었습니다. 다시 조회하세요.');
      const commissionPaymentGroup=correction?.id||randomUUID(), revision=nextRevision();
      const recipient=previous[0]?.commissionPayee||records.find(row=>'payee:'+row.id===payee)?.name||payee;
      if(allocations!==undefined&&(!Array.isArray(allocations)||allocations.some(row=>!Array.isArray(row)||row.length!==2)))
        fail('판매별 배분액을 확인하세요.');
      const direct=new Map(allocations);
      if(allocations!==undefined&&(!Array.isArray(allocations)||direct.size!==allocations.length||
        [...direct].some(([key,value])=>!sales.some(row=>row.id===key)||!validMoney(value)||value>calc[key].commissionBalance)||
        [...direct.values()].reduce((sum,value)=>sum+BigInt(value),0n)!==BigInt(amount))) fail('판매별 배분액과 지급 합계를 확인하세요.');
      let remaining=amount;
      const added=[];
      for(const sale of sales){
        if(!remaining) break;
        const applied=allocations===undefined?Math.min(remaining,calc[sale.id].commissionBalance):direct.get(sale.id)||0;
        if(!applied) continue;
        remaining-=applied;
        added.push({...clean('saleCommissionPayment',{sale:sale.id,date,method,amount:applied,memo,commissionPaymentGroup,commissionPayee:recipient||undefined,commissionPayeeKey:payee||undefined,commissionSourceId:id,commissionEligibleSales:added.length?undefined:sales.map(row=>row.id),
          commissionPaymentScope:scope==='load'?'상차별':'매입생산 관리번호별'}),type:'saleCommissionPayment',id:randomUUID(),revision:revision+added.length});
      }
      if(remaining) fail('지급금액이 묶음의 미지급 합계를 초과합니다.');
      compute([...records,...added]);
      for(const row of previous){db.prepare('DELETE FROM records WHERE id=?').run(row.id);audit('삭제',row,null);}
      for(const row of added){row.revision=nextRevision();insert(row);audit('추가',null,row);}
      return added.map(hide);
    });
  }
  function registerCombinedReceipts(input){
    if(!Array.isArray(input?.lines)||(!input.lines.length&&!input.freightDeduction)||input.lines.length>100||
      !['현금','계좌이체','기타'].includes(input.method)) fail('입금방법과 1~100건의 입금내역을 확인하세요.');
    return transaction(()=>{
      const records=all(), selected=new Set(), revision=nextRevision(), receiptGroup=randomUUID();
      const added=input.lines.map((line,index)=>{
        if(!line||selected.has(line.sale)) fail('판매번호를 한 번씩 선택하세요.');
        selected.add(line.sale);
        const value={sale:line.sale,amount:line.amount,date:input.date,time:input.time,method:input.method,payer:input.payer,
          payerDiffers:input.payerDiffers,memo:input.memo,receiptGroup};
        return {...clean('receipt',value),id:randomUUID(),type:'receipt',revision:revision+index};
      });
      if(input.freightDeduction){
        const {sale,freightLoad,amount}=input.freightDeduction;
        const freight=records.find(row=>row.id===freightLoad&&row.type==='load');
        if(!freight||freight.freightPaid==='지급') fail('이미 지급한 운임은 묶음 공제할 수 없습니다.');
        added.push({...clean('receipt',{sale,freightLoad,amount,date:input.date,time:input.time,method:'화물비 상계',receiptGroup,memo:input.memo}),
          id:randomUUID(),type:'receipt',revision:revision+added.length});
      }
      compute([...records,...added]);
      for(const receipt of added){insert(receipt);audit('추가',null,receipt);}
      return added.map(hide);
    });
  }
  function registerContractBundle(input){
    const types={dispatch:'contractDispatch',sale:'contractSale',receipt:'contractReceipt'};
    if(!Object.hasOwn(types,input?.kind)||!Array.isArray(input.lines)||!input.lines.length||input.lines.length>100)
      fail('묶음 등록 항목을 1~100건 입력하세요.');
    const type=types[input.kind];
    return transaction(()=>{
      const records=all(), startRevision=nextRevision(), contractGroup=randomUUID(), added=[], bundleCodes=issuedCodes(type);
      for(const [index,line] of input.lines.entries()){
        if(!line||typeof line!=='object'||Array.isArray(line)) fail('묶음 등록의 '+(index+1)+'번째 행을 확인하세요.');
        const shared={date:input.date,memo:input.memo,contractGroup};
        let value;
        if(type==='contractDispatch'){
          value={...shared,contractProduct:line.source,kind:line.kind,purpose:input.purpose,
            destination:input.destination,broker:input.broker,vehicle:input.vehicle,method:input.method,
            time:input.time,carrier:input.carrier,trackingNumber:input.trackingNumber,boxes:line.boxes??0,loose:line.loose??0};
          prepareContractDispatch(value,null,records);
        }else if(type==='contractSale'){
          value={...shared,contractDispatch:line.source,buyer:input.buyer,proceedsRecipient:input.proceedsRecipient,quantity:line.quantity,
            packageUnits:line.packageUnits,rate:line.rate,commission:line.commission};
          validateContractSaleSource(value,records);
        }else value={...shared,contractFee:line.source,amount:line.amount,method:input.method,payer:input.payer,time:input.time};
        value.code=nextRecordCode(type,value.date,[...records,...added],bundleCodes);
        added.push({...clean(type,value),type,id:randomUUID(),revision:startRevision+index});
      }
      compute([...records,...added]);
      for(const row of added){insert(row);audit('추가',null,row);}
      return added.map(hide);
    });
  }
  // A consistent copy of the ledger with accounts kept and login sessions removed.
  function writeSnapshot(target){
    db.prepare('VACUUM INTO ?').run(target);
    if(!accounts) return;
    const copy=new DatabaseSync(target);
    try{copy.exec('PRAGMA journal_mode=DELETE; DELETE FROM account_sessions; VACUUM;');}
    finally{copy.close();}
  }
  const autoBackupName=/^ledger-auto-\d{8}-\d{6}\.sqlite$/;
  const backupSettings=options.backup&&path!==':memory:'?{
    dir:resolve(options.backup.dir||join(dirname(resolve(path)),'backups')),
    intervalHours:Number(options.backup.intervalHours)>0?Number(options.backup.intervalHours):24,
    keep:Number.isSafeInteger(Number(options.backup.keep))&&Number(options.backup.keep)>0?Number(options.backup.keep):14
  }:null;
  let backupTimer, lastBackupError=null;
  function automaticBackups(){
    if(!backupSettings) return [];
    let names;
    try{names=readdirSync(backupSettings.dir);}catch(error){if(error.code==='ENOENT') return [];throw error;}
    return names.filter(name=>autoBackupName.test(name)).sort().reverse().map(name=>{
      const stat=statSync(join(backupSettings.dir,name));
      return {name,size:stat.size,at:stat.mtime.toISOString()};
    });
  }
  function runAutomaticBackup(){
    const {dir,keep}=backupSettings;
    const stamp=new Date().toLocaleString('sv-SE',{timeZone:'Asia/Seoul'}).replace(/[-:]/g,'').replace(' ','-');
    let name='ledger-auto-'+stamp+'.sqlite';
    const partial=join(dir,name+'.partial');
    try{
      mkdirSync(dir,{recursive:true});
      rmSync(partial,{force:true});
      writeSnapshot(partial);
      const check=new DatabaseSync(partial,{readOnly:true});
      try{
        const result=check.prepare('PRAGMA quick_check').get();
        if(Object.values(result)[0]!=='ok') throw Object.assign(new Error('백업 파일 무결성 검사 실패'),{status:500});
      }finally{check.close();}
      renameSync(partial,join(dir,name));
      for(const old of automaticBackups().slice(keep)) rmSync(join(dir,old.name),{force:true});
      lastBackupError=null;
      console.log('자동 백업 완료: '+join(dir,name));
      return automaticBackups()[0];
    }catch(error){
      rmSync(partial,{force:true});
      lastBackupError={at:new Date().toISOString(),message:error.message};
      console.error('자동 백업 실패',error);
      throw error;
    }
  }
  function scheduleBackup(){
    if(!backupSettings) return;
    const interval=backupSettings.intervalHours*3_600_000;
    const latest=automaticBackups()[0];
    const due=latest?Date.parse(latest.at)+interval-Date.now():0;
    // Retry a failed run after 10 minutes rather than waiting a full interval.
    const delay=Math.min(Math.max(due,lastBackupError?600_000:5_000),2_147_000_000);
    backupTimer=setTimeout(()=>{
      try{runAutomaticBackup();}catch{}
      scheduleBackup();
    },delay);
    backupTimer.unref();
  }
  scheduleBackup();
  // Writes must come from this site. Behind a trusted proxy the public host is in X-Forwarded-Host.
  function sameOrigin(req){
    if(req.headers['sec-fetch-site']==='cross-site') return false;
    const origin=req.headers.origin;
    if(origin===undefined) return true;
    let host;
    try{host=new URL(origin).host;}catch{return false;}
    const forwarded=options.trustProxy&&String(req.headers['x-forwarded-host']||'').split(',')[0].trim();
    return host===(forwarded||req.headers.host);
  }
  const server=createServer(async(req,res)=>{
    if(options.accessLog){
      // Path only: query strings can hold search terms and dates the log does not need.
      const started=Date.now();
      res.on('finish',()=>console.log([new Date().toISOString(),clientAddress(req,options.trustProxy),req.method,
        String(req.url||'').split('?')[0],res.statusCode,(Date.now()-started)+'ms'].join(' ')));
    }
    const json=(data,status=200)=>{
      if(res.headersSent){
        // A response is already streaming; it cannot be replaced by a JSON error.
        res.destroy();
        return;
      }
      const text=JSON.stringify(data);
      // The full ledger (/api/state) grows with every record; compress larger answers for browsers that accept gzip.
      if(text.length>16_384&&/\bgzip\b/.test(req.headers['accept-encoding']||'')){
        res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Encoding':'gzip','Vary':'Accept-Encoding'});
        res.end(gzipSync(text));
        return;
      }
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
      res.end(text);
    };
    try {
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('X-Frame-Options','DENY');
      // blob: images are local previews of files the user just chose (위판 사진).
      res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob:; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()');
      if(secureRequest(req,options)) res.setHeader('Strict-Transport-Security','max-age=31536000');
      if(!['GET','HEAD'].includes(req.method) && !sameOrigin(req)){
        return json({error:'다른 사이트에서 요청할 수 없습니다.'},403);
      }
      const url=new URL(req.url,'http://localhost'), p=url.pathname, m=req.method;
      if(serveStatic(req,res,p)) return;
      const user=accounts?.session(req);
      if(accounts&&p.startsWith('/api/auth/')){
        try{return json(await accounts.handle(req,res,p,user,body));}
        catch(error){return json({error:error.status?error.message:'계정 요청을 처리하지 못했습니다.'},error.status||500);}
      }
      if(accounts){
        if(!user) return json({error:'로그인이 필요합니다.'},401);
        if(user.mustChange) return json({error:'임시 비밀번호를 먼저 변경하세요.'},403);
        requestActor.enterWith({req,user});
        if(user.role!=='admin'){
          const write=p.match(/^\/api\/records\/(production|sale|contractProduct|contractSale)$/);
          if(m==='POST'&&write&&user.permissions.includes(write[1])){
            const input=await body(req);
            // Staff entries always receive the next issued number; choosing one is an administrator task.
            if(input&&typeof input==='object') delete input.code;
            return json(mutate(write[1],undefined,input,false),201);
          }
          if(m==='POST'&&p==='/api/combined-sales'&&user.permissions.includes('combinedSales'))
            return json(registerCombinedSales(await body(req)),201);
          if(m==='GET'&&p==='/api/my-records'){
            const actor=actorLabel(user);
            const since=db.prepare("SELECT COALESCE(MAX(sequence),0) AS sequence FROM audit WHERE actor=? AND action='계정 등록'").get(actor).sequence;
            const ids=new Set(db.prepare("SELECT DISTINCT record_id FROM audit WHERE actor=? AND sequence>? AND action='추가'").all(actor,since).map(row=>row.record_id));
            return json(all().filter(row=>ids.has(row.id)&&['production','sale','contractProduct','contractSale'].includes(row.type))
              .sort((a,b)=>b.revision-a.revision).map(row=>({code:row.code,type:row.type,date:row.date,
                quantity:row.quantity??units(row),rate:row.rate})));
          }
          if(m!=='GET'||p!=='/api/state') return json({error:'이 업무에 접근할 권한이 없습니다.'},403);
          const available=all(), {calc}=compute(available);
          const saleAccess=user.permissions.includes('sale')||user.permissions.includes('combinedSales');
          const contractSales=user.permissions.includes('contractSale');
          const contractProduction=user.permissions.includes('contractProduct');
          const productionAccess=user.permissions.includes('production');
          const fields={
            companyProfile:['name'],batch:['code','date'],kelp:['batch','producer','item'],
            production:['batch','code','date','status','product','producerName','units','boxes','loose','completionQuantityBasis'],
            load:['code','date','production','destination','units','kind','purpose'],
            contractOrder:['code','date','client','product'],
            contractProduct:['contractOrder','code','date','status','units','boxes','loose','completedDate'],
            contractDispatch:['contractProduct','code','date','destination','units','purpose','kind']
          };
          const visible=available.filter(row=>row.type==='companyProfile'||
            ((saleAccess||productionAccess)&&['batch','kelp','production'].includes(row.type))||
            (saleAccess&&row.type==='load')||((contractSales||contractProduction)&&['contractOrder','contractProduct'].includes(row.type))||
            (contractSales&&row.type==='contractDispatch'));
          return json({today:today(),rows:[],stock:[],records:visible.map(row=>Object.fromEntries(
            ['id','type',...fields[row.type]].filter(key=>row[key]!==undefined).map(key=>[key,row[key]]))),
            calc:Object.fromEntries(visible.map(row=>[row.id,Object.fromEntries(
              ['stock','quantity','batchId','availableSale','contractOrderId'].filter(key=>calc[row.id]?.[key]!==undefined).map(key=>[key,calc[row.id][key]]))]))});
        }
      }
      if(m==='GET' && p==='/api/state'){
        const filters=Object.fromEntries(url.searchParams);
        if(filters.from && filters.to && filters.from>filters.to) fail('조회 시작일이 종료일보다 늦습니다.');
        const records=all();
        const period={from:filters.reportFrom,to:filters.reportTo};
        if(period.from&&period.to&&period.from>period.to) fail('조회 시작일이 종료일보다 늦습니다.');
        return json({...(filters.summaryOnly==='1'?{}:{records:records.map(hide)}),...compute(records,filters),today:today(),
          ...((period.from||period.to)?{periodReport:compute(records,period)}:{})});
      }
      if(m==='GET' && p==='/api/history'){
        const before=Number(url.searchParams.get('before')||Number.MAX_SAFE_INTEGER);
        if(!Number.isSafeInteger(before)) fail('이력 조회 위치를 확인하세요.');
        const filters=[['q',"instr(lower(COALESCE(record_id,'')||' '||COALESCE(actor,'')||' '||action||' '||COALESCE(before_body,'')||' '||COALESCE(after_body,'')),lower(?))>0"],
          ['actor',"instr(lower(COALESCE(actor,'')),lower(?))>0"],
          ['from',"date(happened,'+9 hours')>=?"],['to',"date(happened,'+9 hours')<=?"]];
        const query=url.searchParams.get('q')?.trim()||'';
        const batchIds=/^[0-9]{8}-[0-9]{3,}$/.test(query)?historicalBatchIds(query):[];
        if(batchIds.length) filters[0][1]='record_id IN (SELECT value FROM json_each(?))';
        const selected=filters.filter(([key])=>url.searchParams.get(key));
        const rows=db.prepare('SELECT * FROM audit WHERE sequence < ?'+selected.map(([,sql])=>' AND '+sql).join('')+
          ' ORDER BY sequence DESC LIMIT 100').all(before,...selected.map(([key])=>key==='q'&&batchIds.length?JSON.stringify(batchIds):url.searchParams.get(key))).map(r=>({
          sequence:r.sequence, at:r.happened, action:r.action, id:r.record_id, actor:r.actor, before:hide(parse(r.before_body)), after:hide(parse(r.after_body)),
          ...(r.imported?{imported:true}:{})
        }));
        return json(rows);
      }
      if(m==='GET' && p==='/api/backup.sqlite'){
        const directory=mkdtempSync(resolve(tmpdir(),'ledger-backup-'));
        const snapshot=resolve(directory,'ledger.sqlite');
        try{
          writeSnapshot(snapshot);
          res.setHeader('Content-Type','application/octet-stream');
          res.setHeader('Content-Disposition','attachment; filename="ledger-'+today()+'.sqlite"');
          try{await pipeline(createReadStream(snapshot),res);}
          catch(error){if(!res.destroyed) throw error;}
          return;
        }finally{
          // Cleanup failures (e.g. a locked file on Windows) must not break a response already sent.
          try{unlinkSync(snapshot);}catch(error){if(error.code!=='ENOENT') console.error(error);}
          try{rmdirSync(directory);}catch(error){console.error(error);}
        }
      }
      if(m==='GET' && p==='/api/backup-status'){
        return json({enabled:Boolean(backupSettings),...(backupSettings?{dir:backupSettings.dir,
          intervalHours:backupSettings.intervalHours,keep:backupSettings.keep}:{}),
          error:lastBackupError,backups:automaticBackups()});
      }
      if(m==='POST' && p==='/api/backup-now'){
        if(!backupSettings) fail('자동 백업이 설정되어 있지 않습니다.');
        const backup=runAutomaticBackup();
        clearTimeout(backupTimer);
        scheduleBackup();
        return json(backup,201);
      }
      if(m==='GET' && p==='/api/backup'){
        const payload={format:1,exportedAt:new Date().toISOString(),records:all().map(withAttachmentData),history:history(-1)};
        const serialized=JSON.stringify(payload);
        if(Buffer.byteLength(serialized)>jsonRestoreLimit)
          return json({error:'이 장부는 JSON 복원 한도인 100MB를 초과합니다. 계정 포함 SQLite 백업을 사용하세요.'},413);
        return download(res,serialized,'application/json; charset=utf-8','seaweed-'+today()+'.json');
      }
      if(m==='POST' && ['/api/restore','/api/restore-preview'].includes(p)){
        const backup=await body(req,jsonRestoreLimit);
        if(backup?.format!==1 || !Array.isArray(backup.records) || !Array.isArray(backup.history)) fail('백업 파일 형식을 확인하세요.');
        const records=backup.records.map(r=>{
          if(!r || typeof r.id!=='string') fail('백업 자료의 내부 번호를 확인하세요.');
          return {...clean(r.type,r),id:r.id,type:r.type,revision:1};
        });
        const ids=new Set(), codes=new Set();
        for(const record of records){
          if(!record.id.trim()||ids.has(record.id)) fail('중복되었거나 비어 있는 내부 번호: '+record.id);
          ids.add(record.id);
          if(record.code==null) continue;
          const key=JSON.stringify([record.type,record.code]);
          if(codes.has(key)) fail(schema[record.type].label+' 관리번호 중복: '+record.code);
          codes.add(key);
        }
        compute(records);
        records.forEach(requireStoredAttachment);
        const signature=records.find(r=>r.type==='companyProfile')?.attachment;
        if(signature&&!['image/png','image/jpeg','image/webp'].includes(signature.mime))
          fail('백업의 담당자 서명은 PNG, JPG 또는 WebP 이미지여야 합니다.');
        const historyActions=['추가','수정','삭제','복원','계정 등록','계정 생성','계정 권한 변경','계정 비밀번호 초기화','계정 삭제',
          '로그인','로그인 실패','로그인 잠금','비밀번호 변경'];
        for(const h of backup.history){
          if(!h || !Number.isFinite(Date.parse(h.at)) || !historyActions.includes(h.action)) fail('백업 변경이력이 올바르지 않습니다.');
        }
        if(p==='/api/restore-preview') return json({count:records.length,historyCount:backup.history.length,currentCount:all().length,exportedAt:backup.exportedAt||null});
        return json(transaction(()=>{
          const previous=all(), existing=new Map(previous.map(r=>[r.id,r]));
          const auditRows=new Set(history(-1).map(h=>JSON.stringify([h.at,h.action,h.id,h.before,h.after,h.actor??null])));
          const saveAudit=db.prepare('INSERT INTO audit(happened,action,record_id,before_body,after_body,actor,imported) VALUES (?,?,?,?,?,?,1)');
          for(const h of [...backup.history].reverse()){
            // Older backups carry attachment bytes in history; compare and store them as references only.
            const before=parse(auditJson(h.before)), after=parse(auditJson(h.after));
            const row=JSON.stringify([h.at,h.action,h.id,before,after,h.actor??null]);
            if(!auditRows.has(row)){
              saveAudit.run(h.at,h.action,h.id||null,auditJson(before),auditJson(after),typeof h.actor==='string'?h.actor:null);
              auditRows.add(row);
            }
          }
          const replacement=new Set(records.map(r=>r.id));
          db.exec('DELETE FROM records');
          for(const record of records){
            const r={...record,revision:nextRevision()};
            insert(r);
            audit('복원',existing.get(r.id),r);
          }
          for(const r of previous) if(!replacement.has(r.id)) audit('복원',r,null);
          if(!records.length&&!previous.length) audit('복원',null,null);
          const categoryType='operatingExpenseCategory';
          if(!records.some(r=>r.type===categoryType)&&
            !backup.history.some(h=>h.before?.type===categoryType||h.after?.type===categoryType))
            seedExpenseCategories();
          pruneAttachments();
          return {count:records.length};
        }));
      }
      if(m==='GET'&&p==='/api/print-status'){
        if(!accounts||!user||user.role!=='admin') return json({error:'관리자 로그인이 필요합니다.'},403);
        return json({state:printJobs.get(JSON.stringify([user.id,url.searchParams.get('job')]))||null});
      }
      if(m==='POST'&&p==='/api/print.pdf'){
        if(!accounts||!user||user.role!=='admin') return json({error:'관리자 로그인이 필요합니다.'},403);
        let input=await body(req,1_500_000);
        const job=typeof input.job==='string'&&/^[a-z0-9-]{1,80}$/.test(input.job)?JSON.stringify([user.id,input.job]):null;
        if(input.documentId){
          const recorded=all().find(row=>row.type==='tradeDocument'&&row.id===input.documentId);
          if(!recorded) return json({error:'발행 문서를 찾을 수 없습니다.'},404);
          input=issuedDocumentPrint(recorded);
        }
        const images=new Map();
        const signature=all().find(row=>row.type==='companyProfile')?.attachment;
        const signatureBytes=attachmentBytes(signature);
        if(signatureBytes&&['image/png','image/jpeg','image/webp'].includes(signature.mime))
          images.set('/api/company-signature','data:'+signature.mime+';base64,'+signatureBytes.toString('base64'));
        if(job&&printJobs.has(job)) return json({error:'이미 처리 중인 PDF 요청입니다.'},409);
        if(job) printJobs.set(job,'queued');
        let pdf;
        try{pdf=await renderPrintPdf(input,readFileSync(local('./wwwroot/style.css'),'utf8'),images,()=>{if(job) printJobs.set(job,'rendering');});}
        finally{if(job) printJobs.delete(job);}
        return download(res,pdf,'application/pdf',input.title.replace(/[\\/:*?"<>|]/g,'-')+'.pdf');
      }
      if(m==='GET' && p==='/api/company-signature'){
        const signature=all().find(row=>row.type==='companyProfile')?.attachment;
        const bytes=attachmentBytes(signature);
        if(!bytes) return json({error:'등록된 서명이 없습니다.'},404);
        res.setHeader('Content-Type',signature.mime);
        return res.end(bytes);
      }
      if(m==='GET' && p.startsWith('/api/file/')){
        const file=all().find(r=>r.id===p.split('/').at(-1) && r.type==='file');
        if(!file) return json({error:'첨부파일을 찾을 수 없습니다.'},404);
        const a=file.attachment, bytes=attachmentBytes(a);
        if(!bytes) return json({error:'첨부파일 원본을 찾을 수 없습니다.'},404);
        return download(res,bytes,a.mime,a.name);
      }
      if(['GET','POST'].includes(m) && (p==='/api/export.csv'||p==='/api/export.xlsx')){
        const input=m==='POST'?await body(req):null;
        if(input&&(!Array.isArray(input.ids)||input.ids.some(id=>typeof id!=='string'||!/^[-a-f0-9]{36}$/.test(id))))
          fail('내보낼 자료 목록을 확인하세요.');
        const selection=input?new Set(input.ids):null;
        const allRecords=all(), byId=new Map(allRecords.map(r=>[r.id,r]));
        const {calc}=compute(allRecords);
        const scope=url.searchParams.get('scope'), contractOrder=url.searchParams.get('contractOrder');
        const from=url.searchParams.get('from'), to=url.searchParams.get('to');
        const dateInScope=r=>{
          const date=r.date||byId.get(r.invoice)?.date;
          return (!from||date>=from)&&(!to||date<=to);
        };
        const records=allRecords.filter(r=>(!selection||selection.has(r.id))&&(scope==='contract'?Boolean(calc[r.id].contractOrderId)&&
          (!contractOrder||calc[r.id].contractOrderId===contractOrder)&&dateInScope(r):
          scope==='purchase'?!calc[r.id].contractOrderId&&!['contractProductItem','contractFeeRate'].includes(r.type):true));
        const orderColumn=scope==='contract'?'임가공 의뢰번호':'원초 매입번호';
        const orderNumber=r=>byId.get(scope==='contract'?calc[r.id].contractOrderId:calc[r.id].batchId)?.code;
        const selected=url.searchParams.get('type');
        const purchaseType=selected==='purchasePayment'?url.searchParams.get('purchaseType'):null;
        const invoiceView=['kelp','green'].includes(selected)&&url.searchParams.get('view')==='purchaseInvoice';
        const typeLabel=r=>r.type==='purchasePayment'?(byId.get(r.purchase)?.type==='green'?'파래대금 지급':'원초대금 지급'):schema[r.type].label;
        const fields=selected&&Object.hasOwn(schema,selected)?schema[selected].fields.filter(f=>
          !invoiceView||['code','date'].includes(f.key)||f.key.startsWith('invoice')):[];
        const rows=fields.length ? [
          ['업무',orderColumn,...fields.map(f=>f.label),'계산 결과'],
          ...records.filter(r=>r.type===selected&&(!purchaseType||byId.get(r.purchase)?.type===purchaseType)).map(r=>[typeLabel(r),orderNumber(r),
            ...fields.map(f=>f.type==='ref'?label(byId.get(r[f.key])):f.type==='file'?r[f.key]?.name:f.type==='weights'?r[f.key]?.join(', '):f.key==='commissionSettlement'&&r[f.key]==='수수료 필요 없음'?'수수료 정산 불필요':f.key==='commissionPaymentScope'&&r[f.key]==='매입생산 관리번호별'?'매입관리번호별':
              invoiceView&&f.key==='invoiceStatus'?r[f.key]||'미발행':r[f.key]),
            JSON.stringify(calc[r.id])])
        ] : [
          ['업무',orderColumn,'관리번호','일자','항목','값'],
          ...records.flatMap(r=>schema[r.type].fields.map(f=>[
            typeLabel(r),orderNumber(r),label(r),r.date,f.label,
            f.type==='ref'?label(byId.get(r[f.key])):f.type==='file'?r[f.key]?.name:f.type==='weights'?r[f.key]?.join(', '):f.key==='commissionSettlement'&&r[f.key]==='수수료 필요 없음'?'수수료 정산 불필요':f.key==='commissionPaymentScope'&&r[f.key]==='매입생산 관리번호별'?'매입관리번호별':r[f.key]
          ]))
        ];
        return p.endsWith('.csv')?download(res,csv(rows),'text/csv; charset=utf-8','seaweed.csv'):
          download(res,xlsx(rows),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','seaweed.xlsx');
      }
      if(m==='POST'&&p==='/api/combined-sales') return json(registerCombinedSales(await body(req)),201);
      if(m==='POST'&&p==='/api/auction-records') return json(registerAuctionRecords(await body(req)),201);
      if(m==='POST'&&p==='/api/work-calendar-copy') return json(copyWorkCalendarDay(await body(req)),201);
      if(m==='POST'&&p==='/api/work-calendar-clear-names') return json(clearWorkCalendarNames(await body(req)));
      if(m==='POST'&&p==='/api/work-calendar-daily-pay') return json(applyWorkerDailyPay(await body(req)));
      if(m==='POST'&&p==='/api/work-calendar-payment') return json(markCalendarPayroll(await body(req)));
      if(m==='POST'&&p==='/api/auction-image'){
        const image=(await body(req))?.image;
        const records=all();
        const sellers=new Set(records.filter(record=>record.type==='auctionInterval').map(record=>record.seller));
        return json(await recognizeAuctionImage(image,auctionKindNames(records),sellers));
      }
      if(m==='PUT'&&p==='/api/receipt-group') return json(correctReceiptGroup(await body(req)));
      if(m==='PUT'&&p==='/api/freight-deduction') return json(correctFreightDeduction(await body(req)));
      if(m==='POST'&&p==='/api/commission-payment-group') return json(registerCommissionGroup(await body(req)),201);
      if(m==='POST'&&p==='/api/combined-receipts') return json(registerCombinedReceipts(await body(req)),201);
      if(m==='POST'&&p==='/api/contract-bundle') return json(registerContractBundle(await body(req)),201);
      if(m==='POST'&&p==='/api/work-calendar-correct-rate') return json(correctWorkCalendarRate(await body(req)));
      if(m==='POST'&&p==='/api/work-calendar-link-person') return json(linkLegacyWork(await body(req)));
      if(m==='POST'&&p==='/api/load-trip/split') return json(splitLoadTrip(await body(req)));
      if(m==='POST'&&p==='/api/load-trip') return json(groupExistingLoads(await body(req)));
      if(m==='POST'&&p==='/api/combined-load') return json(registerCombinedLoad(await body(req)),201);
      const match=p.match(/^\/api\/records\/([A-Za-z]+)(?:\/([a-f0-9-]{36}))?$/);
      if(match && ((m==='POST'&&!match[2]) || (['PUT','DELETE'].includes(m)&&match[2]))){
        return json(mutate(match[1],match[2],await body(req),m==='DELETE'),m==='POST'?201:200);
      }
      return json({error:'요청한 경로를 찾을 수 없습니다.'},404);
    }catch(e){
      try{
        if(res.headersSent){
          console.error(e);
          res.destroy();
          return;
        }
        // Only errors raised deliberately (with a status) show their message; internal faults stay generic.
        if(!Number.isInteger(e.status)){
          console.error(e);
          return json({error:'자료를 처리하는 중 서버 오류가 발생했습니다.'},500);
        }
        if(e.status>=500) console.error(e);
        return json({error:e.message},e.status);
      }catch(fatal){
        console.error(fatal);
        res.destroy();
      }
    }
  });
  server.on('close',()=>{clearTimeout(backupTimer);db.close();});
  return server;
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const host=process.env.LEDGER_HOST||'127.0.0.1';
  // Only used to authorise creating the first administrator. LEDGER_PASSWORD is the older name for the same setting.
  const password=process.env.LEDGER_SETUP_KEY||process.env.LEDGER_PASSWORD;
  const networkHost=!['127.0.0.1','localhost','::1'].includes(host);
  const createSetupKey=networkHost&&!password?()=>{
    const key=randomBytes(18).toString('base64url');
    console.log('최초 관리자 등록용 설치 코드: '+key);
    return key;
  }:undefined;
  // Keep serving other requests if a stray promise rejects; every write runs in its own rolled-back transaction.
  process.on('unhandledRejection',error=>console.error('처리되지 않은 비동기 오류',error));
  const port=Number(process.env.PORT||8787);
  const backup=process.env.LEDGER_BACKUP==='0'?undefined:{dir:process.env.LEDGER_BACKUP_DIR,
    intervalHours:process.env.LEDGER_BACKUP_HOURS,keep:process.env.LEDGER_BACKUP_KEEP};
  const ledgerPath=process.env.LEDGER_DB||defaultPath;
  let server;
  try{
    server=application(ledgerPath,{password,createSetupKey,accounts:true,backup,
      secureCookies:process.env.LEDGER_SECURE_COOKIE==='1',trustProxy:process.env.LEDGER_TRUST_PROXY==='1',
      allowRegistration:process.env.LEDGER_ALLOW_REGISTER!=='0',accessLog:process.env.LEDGER_ACCESS_LOG==='1',
      idleMinutes:process.env.LEDGER_IDLE_MINUTES?Number(process.env.LEDGER_IDLE_MINUTES):undefined});
  }catch(error){
    console.error('장부를 열지 못해 서버를 시작하지 않습니다: '+ledgerPath);
    // SQLITE_CORRUPT (11) / SQLITE_NOTADB (26): usually a ledger file copied over another one's -wal/-shm.
    if([11,26].includes(error?.errcode)) console.error(
      '장부 파일이 손상되었거나 다른 장부의 '+basename(ledgerPath)+'-wal / -shm 파일과 섞였습니다.\n'+
      '서버를 멈춘 뒤 '+basename(ledgerPath)+'-wal, '+basename(ledgerPath)+'-shm 파일의 이름을 바꾸고 다시 시작하세요.\n'+
      '다른 곳의 장부를 옮겨 올 때는 장부 파일을 덮어쓰지 말고 '+basename(ledgerPath).replace(/(\.sqlite)?$/,'-import.sqlite')+
      ' 이름으로 같은 폴더에 두면 시작할 때 안전하게 교체합니다. 자동 백업은 backups 폴더에 있습니다.');
    console.error(error);
    process.exit(1);
  }
  server.listen(port,host,()=>console.log('Seaweed Ledger · http://'+(host.includes(':')?'['+host+']':host)+':'+port));
  // On stop (docker stop, Ctrl+C), finish requests in progress and close the database cleanly.
  let stopping=false;
  const shutdown=signal=>{
    if(stopping) return;
    stopping=true;
    console.log(signal+' 수신: 진행 중인 요청을 마치고 종료합니다.');
    server.close(()=>process.exit(0));
    server.closeIdleConnections();
    setTimeout(()=>{console.error('종료 대기 시간 초과로 강제 종료합니다.');process.exit(1);},10_000).unref();
  };
  process.on('SIGTERM',()=>shutdown('SIGTERM'));
  process.on('SIGINT',()=>shutdown('SIGINT'));
}
