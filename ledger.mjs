import {schema,feeRequirement,workEmployment} from './wwwroot/schema.js';
import {scaled,safe,units,kelpAmounts,greenAmount,saleAmounts,completionStockOffset,workWage,shiftMinutes,workNameKey,calendarWorkerKey} from './wwwroot/calculations.js';
import {calculateContracts} from './contract.mjs';

// Errors raised on purpose carry an HTTP status; anything else is an unexpected server fault.
export const fail = message => { throw Object.assign(new Error(message),{status:400}); };
const moneyLimit = 1_000_000_000_000;
export const validMoney=value=>Number.isSafeInteger(value)&&value>=0&&value<=moneyLimit;
const decimal = /^\d{1,10}(\.\d{1,3})?$/;
export const validDate = s => /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) &&
  new Date(s).toISOString().slice(0,10) === s;
const codePatterns = {batch:/^\d{8}-\d{3}$/,kelp:/^[-_\p{L}\p{N}]+$/u,green:/^[-_\p{L}\p{N}]+$/u,production:/^PR\d{2,}$/,load:/^L\d{2,}$/,sale:/^S\d{2,}$/,
  contractOrder:/^IM\d{8}-\d{3}$/,contractProduct:/^IP\d{2,}$/,contractDispatch:/^IL\d{2,}$/,contractSale:/^IS\d{2,}$/,
  contractReturn:/^IT\d{2,}$/,contractFee:/^IF\d{2,}$/,contractReceipt:/^IR\d{2,}$/};
const links = ['batch','production','load','purchase','sale','invoice'];

export function clean(type, input) {
  if (!Object.hasOwn(schema,type) || !input || typeof input !== 'object') fail('등록 항목을 확인하세요.');
  const result = {};
  for (const field of schema[type].fields) {
    const {key,label,options,optional} = field;
    const previous=input[key];
    const value=type==='kelp'&&key==='feeRequired'&&(!previous||previous==='미정')?feeRequirement(input):
      type==='workLog'&&key==='employment'&&previous?workEmployment(previous):previous;
    if (value == null || value === '') {
      if (!optional) fail(label+'을(를) 입력하세요.');
      continue;
    }
    let valid;
    switch (field.type) {
      case 'int': case 'money': valid = validMoney(value); break;
      case 'decimal': valid = typeof value === 'string' && decimal.test(value); break;
      case 'date': valid = typeof value === 'string' && validDate(value); break;
      case 'month': valid = typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value); break;
      case 'time': valid = typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value); break;
      case 'select': valid = options.includes(value); break;
      case 'weights': valid = Array.isArray(value) && value.length > 0 && value.length <= 200 &&
        value.every(w=>typeof w==='string' && decimal.test(w) && Number(w)>0); break;
      case 'file': {
        const mime = {'application/pdf':/^255044462d/,'image/png':/^89504e470d0a1a0a/,'image/jpeg':/^ffd8ff/,'image/webp':/^52494646.{8}57454250/};
        // An attachment already stored by the server is kept as a reference; the server checks that its bytes exist.
        if (value && value.data === undefined && typeof value.hash === 'string' && /^[0-9a-f]{64}$/.test(value.hash) &&
          typeof value.name === 'string' && value.name.length > 0 && value.name.length <= 240 && Object.hasOwn(mime,value.mime) &&
          Number.isSafeInteger(value.size) && value.size > 0 && value.size <= 5*1024*1024) {
          result[key]={name:value.name,mime:value.mime,hash:value.hash,size:value.size};
          continue;
        }
        const bytes = value && typeof value.data === 'string' && value.data.length <= 7_000_000 &&
          /^[A-Za-z0-9+/]+={0,2}$/.test(value.data) && Buffer.from(value.data,'base64');
        valid = typeof value?.name === 'string' && value.name.length > 0 && value.name.length <= 240 &&
          Object.hasOwn(mime,value.mime) && bytes && bytes.length <= 5*1024*1024 && mime[value.mime].test(bytes.subarray(0,12).toString('hex'));
        if (valid) { result[key]={name:value.name,mime:value.mime,data:bytes.toString('base64')}; continue; }
        break;
      }
      case 'code': valid = typeof value === 'string' && value.length <= 60 && codePatterns[type].test(value); break;
      case 'ids': valid=Array.isArray(value)&&value.length<=1000&&value.every(id=>typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id));break;
      case 'ref': valid = typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value); break;
      default: valid = typeof value === 'string' && value.trim().length>0 && value.length<=1000;
    }
    if (!valid) fail(label+'의 형식 또는 범위를 확인하세요.');
    if(type==='contractFeeRate'&&key==='name'){
      const rate=value.trim().replaceAll(',','');
      if(!/^\d+$/.test(rate)||!validMoney(Number(rate))) fail('속당 임가공료를 원 단위 정수로 입력하세요.');
      result[key]=String(Number(rate));
    }else if(type==='companyProfile'&&key==='businessNumber'){
      const number=value.trim();
      if(!/^(?:\d{10}|\d{3}-\d{2}-\d{5})$/.test(number)) fail('사업자등록번호는 숫자 10자리로 입력하세요.');
      const digits=number.replaceAll('-','');
      result[key]=digits.slice(0,3)+'-'+digits.slice(3,5)+'-'+digits.slice(5);
    }else result[key] = typeof value === 'string' ? value.trim() : value;
  }
  return result;
}

export const today = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});
export function nextCode(type, date, records, historicalCodes=[]) {
  const prefix=schema[type].prefix;
  if (!prefix) return '';
  const dateCode=type==='batch'||type==='contractOrder';
  if (dateCode && !validDate(date)) fail('관리일을 확인하세요.');
  const start=dateCode?(type==='batch'?'':prefix)+date.replaceAll('-','')+'-':prefix;
  const used=new Set(records.filter(r=>r.type===type).map(r=>r.code));
  // Continue after the highest number ever issued (current or in the audit history),
  // so a deleted record's code is never handed to a different record.
  let first=1;
  for(const code of [...used,...historicalCodes]){
    if(typeof code!=='string'||!code.startsWith(start)) continue;
    const suffix=code.slice(start.length);
    if(dateCode?/^\d{3}$/.test(suffix):/^\d{1,6}$/.test(suffix))
      first=Math.max(first,Number(suffix)+1);
  }
  for(let n=first;n<=999999;n++){
    if(dateCode && n>999) break;
    const code=start+String(n).padStart(dateCode?3:2,'0');
    if(!used.has(code)) return code;
  }
  fail('사용 가능한 관리번호가 없습니다.');
}

export function compute(records, filters={}) {
  const byId=new Map(records.map(r=>[r.id,r]));
  const groups=new Map(Object.keys(schema).map(k=>[k,[]]));
  const calc={};
  const codes=new Set();
  for (const r of records) {
    if (!groups.has(r.type) || !/^[0-9a-f-]{36}$/.test(r.id) || byId.size!==records.length) fail('자료의 내부 번호가 올바르지 않습니다.');
    groups.get(r.type).push(r);
    calc[r.id]={};
    if (r.code) {
      const code=r.type+'|'+r.code;
      if (codes.has(code)) fail('이미 사용 중인 관리번호입니다.');
      codes.add(code);
    }
    for(const field of schema[r.type].fields.filter(f=>f.type==='ref' && r[f.key])){
      const parent=byId.get(r[field.key]);
      if(!parent || ![field.options].flat().includes(parent.type)) fail('연결된 자료가 삭제되었거나 참조가 올바르지 않습니다.');
    }
  }
  const get = t=>groups.get(t);
  if(get('auctionSettings').length>1||get('auctionSettings').some(row=>row.gapDays<1||row.gapDays>3650))
    fail('공통 위판 공백 기준은 1~3,650일 범위에서 한 건만 등록할 수 있습니다.');
  if(get('companyProfile').length>1) fail('회사 정보는 한 건만 등록할 수 있습니다. 기존 회사 정보를 수정하세요.');
  for(const type of ['purchaseItem','auctionKind','contractProductItem','contractFeeRate','commissionPayeeItem']){
    const itemNames=new Set();
    for(const item of get(type)){
      const key=item.name.normalize('NFKC').toLowerCase();
      if(itemNames.has(key)) fail('이미 등록된 '+schema[type].label+'입니다.');
      itemNames.add(key);
    }
  }
  const c = r=>calc[r.id];
  function batchOf(r){
    if(r.type==='batch') return r.id;
    for(const key of links) if(r[key]) return batchOf(byId.get(r[key]));
    return null;
  }
  const totals = new Map(get('batch').map(r=>[r.id,{
    id:r.id,code:r.code,date:r.date,kelp:0,green:0,auctionFee:0,productionCost:0,freightCost:0,freightPaid:0,commissionCashPaid:0,gross:0,commission:0,
    purchasePaid:0,auctionPaid:0,productionPaid:0,received:0,payable:0,receivable:0,
    production:0,warehouse:0,consignment:0,inTransit:0,loaded:0,sold:0,samples:0,returned:0,
    earlyDirectSales:0,completedDirectSales:0
  }]));
  const inRange = d=>d && (!filters.from || d>=filters.from) && (!filters.to || d<=filters.to);
  const add = (r,k,v,d=r.date) => {
    if(inRange(d)) { const t=totals.get(batchOf(r)); t[k]=safe(t[k]+v); }
  };
  for(const r of records) c(r).batchId=batchOf(r);
  for(const r of get('batch')){
    if(r.issued==='발행' && (!r.invoiceDate || !r.issuer || r.invoiceAmount===undefined)) fail('매입계산서 발행일·발행처·발행금액을 입력하세요.');
  }
  for(const r of [...get('kelp'),...get('green')]){
    const requirement=r.type==='kelp'?feeRequirement(r):'지급 불필요';
    for(const prefix of requirement==='지급 필요'?['invoice','feeInvoice']:['invoice']){
      if(r[prefix+'Status']==='발행'&&(!r[prefix+'Date']||!r[prefix+'Issuer']||r[prefix+'Amount']===undefined))
        fail('발행한 매입계산서의 발행일자·발행처·발행금액을 입력하세요.');
    }
    if(r.type==='kelp'){
      const amounts=kelpAmounts(requirement==='지급 필요'?r:{...r,feeRate:0});
      const {fee}=amounts;
      Object.assign(c(r),amounts,{fee,feeRequirement:requirement});
      add(r,'auctionFee',fee);
      if(requirement==='지급 필요'&&r.feePaid==='지급'){
        if(!r.feeDate || !r.feeMethod || r.feeDate<r.date) fail('수수료 지급일부터 지급방법까지 확인하세요.');
        add(r,'auctionPaid',fee,r.feeDate);
      }
    }else{
      if(scaled(r.nets)<=0n) fail('파래 매입 망수는 0보다 커야 합니다.');
      c(r).gross=greenAmount(r);
    }
    c(r).paid=0;
    add(r,r.type,c(r).gross);
  }
  for(const r of get('purchasePayment')){
    const p=byId.get(r.purchase);
    if(r.amount<=0 || r.date<p.date) fail('지급금액과 매입일 이후 지급일을 확인하세요.');
    c(p).paid=safe(c(p).paid+r.amount);
    add(r,'purchasePaid',r.amount);
  }
  for(const r of [...get('kelp'),...get('green')]){
    c(r).balance=c(r).gross-c(r).paid;
    if(c(r).balance<0) fail(r.code+'의 지급합계가 원초대금을 초과합니다.');
    add(r,'payable',c(r).balance);
  }
  for(const r of get('expense')){
    const paid=r.paid||0;
    if(paid>r.amount || (paid && (!r.paidDate || r.paidDate<r.date))) fail('생산비 지급금액과 지급일을 확인하세요.');
    add(r,'productionCost',r.amount);
    if(paid) add(r,'productionPaid',paid,r.paidDate);
  }
  const expenseCategoryNames=new Set();
  for(const row of get('operatingExpenseCategory')){
    const key=workNameKey(row.name);
    if(expenseCategoryNames.has(key)) fail('이미 등록된 경비 품목입니다.');
    expenseCategoryNames.add(key);
  }
  for(const row of get('operatingExpense')){
    if(!row.amount) fail('경비 금액은 0보다 크게 입력하세요.');
  }
  for(const r of get('auctionInterval')){
    if(scaled(r.quantity)<=0n) fail('위판 수량은 0보다 크게 입력하세요.');
  }
  for(const type of ['salariedWorkerStart','salariedWorkerName']){
    const workers=new Set();
    for(const row of get(type)){
      if(row.worker<1||row.worker>2||workers.has(row.worker)) fail(schema[type].label+'은(는) 근로자마다 한 건만 등록할 수 있습니다.');
      workers.add(row.worker);
    }
  }
  const salariedShifts=new Set();
  const salariedAssignments=new Set();
  for(const row of get('salariedAttendance')){
    const key=[row.date,row.shift,row.worker].join('|');
    if(row.worker<1||row.worker>2) fail('급여근로자 1 또는 2를 선택하세요.');
    if(salariedAssignments.has(key)) fail('해당 근로자의 교대가 이미 등록되어 있습니다.');
    salariedAssignments.add(key);
  }
  for(const row of get('salariedShift')){
    const key=row.date+'|'+row.shift;
    if(salariedShifts.has(key)) fail('같은 날짜와 교대의 급여 근무 기록이 이미 있습니다.');
    if(!shiftMinutes(row.shiftStart,row.shiftEnd)) fail('근무 시작 시각과 종료 시각을 다르게 입력하세요.');
    salariedShifts.add(key);
  }
  const calendarPositions=new Set();
  for(const row of get('workCalendarTime')){
    const key=[row.date,row.kind].join('|');
    if(calendarPositions.has(key)) fail('이미 입력된 근무표 시간입니다. 화면을 새로고침하세요.');
    calendarPositions.add(key);
  }
  const calendarPayments=new Set();
  for(const row of get('workCalendarPayment')){
    const key=row.date+'|'+calendarWorkerKey(row);
    if(calendarPayments.has(key)) fail('같은 근로일의 급여 지급 기록이 중복되었습니다.');
    calendarPayments.add(key);
  }
  for(const row of get('workCalendarEntry')){
    if(row.shift<1||row.shift>4||row.position<1||row.position>3) fail('근무표의 교대와 근로자 칸을 확인하세요.');
    const key=[row.date,row.shift,row.position].join('|');
    if(calendarPositions.has(key)) fail('이미 입력된 근무표 칸입니다. 화면을 새로고침하세요.');
    calendarPositions.add(key);
  }
  for(const r of get('workLog')){
    if(Boolean(r.shiftStart)!==Boolean(r.shiftEnd)||shiftMinutes(r.shiftStart,r.shiftEnd)===0)
      fail('교대 시작과 종료를 모두 입력하고 서로 다른 시각을 선택하세요.');
    const worked=scaled(r.workUnits);
    if(worked<=0n||worked>1000n) fail('근무 일수는 0보다 크고 1 이하로 입력하세요.');
    const salaried=workEmployment(r.employment)==='급여제';
    if(!salaried&&r.rate===undefined) fail('일용직 일당을 입력하세요.');
    const gross=salaried?0:workWage(r), paid=r.paid||0;
    if(paid>gross) fail('지급금액이 계산된 일당을 초과합니다.');
    if(paid&&(!r.paidDate||r.paidDate<r.date)) fail('근무일 당일 또는 이후의 지급일을 입력하세요.');
    Object.assign(c(r),{gross,paid,balance:gross-paid});
  }
  const movements=[];
  const locations=new Map();
  function move(r, location, delta){
    movements.push({date:r.date,record:r.id,location,delta});
  }
  const earlySalesByProduction=new Map(), earlySalesFromWarehouse=new Map();
  for(const sale of get('sale')){
    if(sale.kind!=='공장 직판매'||sale.productionStatusAtSale!=='생산중') continue;
    const productionId=sale.production||byId.get(sale.load)?.production;
    earlySalesByProduction.set(productionId,safe((earlySalesByProduction.get(productionId)||0)+sale.quantity));
    if(sale.production) earlySalesFromWarehouse.set(productionId,
      safe((earlySalesFromWarehouse.get(productionId)||0)+sale.quantity));
  }
  for(const r of get('production')){
    if(r.productWeight!==undefined&&scaled(r.productWeight)<=0n) fail('제품 중량은 0보다 커야 합니다.');
    const enteredQuantity=units(r);
    const earlySaleQuantity=earlySalesByProduction.get(r.id)||0;
    if(r.completedDate&&r.completedDate<r.date) fail('생산완료일은 생산일보다 빠를 수 없습니다.');
    const physical=r.status==='생산완료'&&r.completionQuantityBasis==='실물 수량';
    const completionOffset=physical?completionStockOffset(r.id,r.completedDate,records):0;
    const quantity=safe(enteredQuantity+(physical||r.status==='생산중'?earlySaleQuantity+completionOffset:0));
    if(quantity<0) fail(r.code+' 완료 시 실물 수량과 완료 전 재고 조정을 확인하세요.');
    Object.assign(c(r),{quantity,enteredQuantity,earlySaleQuantity,completionOffset});
    locations.set(r.id,r);
    const warehouseEarly=(physical||r.status==='생산중')?(earlySalesFromWarehouse.get(r.id)||0):0;
    move(r,r.id,safe(quantity-warehouseEarly));
    add(r,'production',quantity);
  }
  for(const r of get('load')){
    if(r.freightOwner){
      const owner=byId.get(r.freightOwner);
      if(owner.id===r.id||owner.freightOwner||r.method!=='화물'||owner.method!=='화물'||r.freightRequired||r.freightCost!==undefined)
        fail('공동화물 비용은 대표 상차에만 등록하세요.');
    }
    if(r.method==='화물'&&r.freightRequired==='지급 필요') c(r).freightOffset=0;
    if(r.method==='화물'&&r.freightRequired==='지급 필요'){
      if(r.freightPaid==='지급'&&(!r.freightCost||!r.freightPaidDate||r.freightPaidDate<r.date||!r.freightPaidMethod))
        fail('화물비 지급금액, 상차일 이후 지급일, 지급방법을 확인하세요.');
      if(r.freightInvoiceStatus==='발행'&&(!r.freightInvoiceDate||!r.freightInvoiceIssuer||r.freightInvoiceAmount===undefined))
        fail('화물비 매입계산서 발행일자·발행처·발행금액을 입력하세요.');
    }
    const p=byId.get(r.production);
    const quantity=units(r);
    if(!quantity) fail('박스 수 또는 낱속 수량을 입력하세요. 총 상차수량은 1속 이상이어야 합니다.');
    if(r.date<p.date) fail('상차일은 생산일('+p.date+')과 같거나 이후여야 합니다.');
    if((r.kind==='샘플상차')!==(r.purpose==='샘플')) fail('상차구분과 샘플 목적을 일치시키세요.');
    c(r).quantity=quantity;
    move(r,p.id,-quantity);
    add(r,'loaded',quantity);
    if(r.purpose==='샘플') add(r,'samples',quantity);
    locations.set(r.id,r);
    move(r,r.id,quantity);
  }
  for(const r of get('sale')){
    if(r.packageUnits!==undefined&&r.packageUnits<1) fail('박스당 속 수는 1 이상이어야 합니다.');
    if(Boolean(r.production)===Boolean(r.load)) fail('판매의 출처를 생산번호 또는 상차번호 하나로 지정하세요.');
    const source=byId.get(r.load||r.production);
    if(!r.quantity || r.date<source.date) fail('판매수량과 출처 일자 이후 판매일을 확인하세요.');
    if(r.kind==='위탁판매' ? !['위탁판매','샘플'].includes(source.purpose) : r.load && source.purpose!=='공장 직판매') fail('판매구분과 상차목적을 확인하세요.');
    const percent=scaled(r.commission||'0');
    if(percent>100000n || (r.kind==='공장 직판매' && (percent!==0n||r.commissionAmount!==undefined))) fail('위탁판매 수수료율을 확인하세요.');
    const ratePending=r.rate===undefined;
    const amounts=ratePending?{gross:0,commission:0,net:0}:saleAmounts(r);
    const {gross,commission}=amounts;
    if(!ratePending&&commission>gross) fail('위탁판매 수수료는 판매총액을 초과할 수 없습니다.');
    const separate=r.commissionSettlement==='별도 지급';
    if(r.commissionSettlement==='수수료 필요 없음'&&r.kind!=='위탁판매') fail('위탁판매의 수수료 지급 방식을 확인하세요.');
    if(separate&&r.kind!=='위탁판매') fail('위탁판매에서만 수수료를 별도 지급할 수 있습니다.');
    Object.assign(c(r),{...amounts,settlementAmount:separate?gross:amounts.net,commissionPaid:0,commissionBalance:separate?commission:0,ratePending,received:0,cashReceived:0,saleOffset:0,salesInvoices:0,feeInvoices:0,salesInvoiceAmount:0,feeInvoiceAmount:0,
      ...(r.load?{destination:source.destination}:{})});
    const earlyWarehouse=r.production&&r.kind==='공장 직판매'&&r.productionStatusAtSale==='생산중'&&
      (source.status==='생산중'||source.completionQuantityBasis==='실물 수량');
    if(!earlyWarehouse) move(r,source.id,-r.quantity);
    if(r.kind==='공장 직판매'&&(!filters.to||r.date<=filters.to)){
      const totalsRow=totals.get(batchOf(r));
      const key=r.productionStatusAtSale==='생산중'?'earlyDirectSales':'completedDirectSales';
      totalsRow[key]=safe(totalsRow[key]+r.quantity);
    }
    add(r,'gross',gross);
    add(r,'commission',commission);
    add(r,'sold',r.quantity);
  }
  for(const payment of get('saleCommissionPayment')){
    const sale=byId.get(payment.sale), a=c(sale);
    if(sale.kind!=='위탁판매'||sale.commissionSettlement!=='별도 지급'||a.ratePending||payment.date<sale.date||payment.amount<1)
      fail('위탁판매의 별도 지급 수수료와 지급일을 확인하세요.');
    a.commissionPaid=safe(a.commissionPaid+payment.amount);
    a.commissionBalance=a.commission-a.commissionPaid;
    if(a.commissionBalance<0) fail(sale.code+'의 위탁판매 수수료 지급액이 수수료를 초과합니다.');
    add(payment,'commissionCashPaid',payment.amount);
  }
  for(const t of ['salesInvoice','feeInvoice']){
    for(const r of get(t)){
      const sale=byId.get(r.sale);
      if(t==='feeInvoice' && sale.kind!=='위탁판매') fail('위탁판매에만 수수료 매입계산서를 등록할 수 있습니다.');
      if(t==='feeInvoice'&&sale.commissionSettlement==='수수료 필요 없음')
        fail(sale.code+'에 수수료 매입계산서가 연결되어 있습니다. 계산서 내역을 먼저 확인하세요.');
      c(sale)[t==='feeInvoice'?'feeInvoices':'salesInvoices']++;
      const key=t==='feeInvoice'?'feeInvoiceAmount':'salesInvoiceAmount';
      c(sale)[key]=safe(c(sale)[key]+r.amount);
    }
  }
  const freightMembers=new Map(), tripOwners=new Map(), ambiguousTrips=new Set();
  for(const load of get('load')){
    if(load.method!=='화물'||!load.tripId||load.freightOwner||load.freightRequired!=='지급 필요') continue;
    if(tripOwners.has(load.tripId)) ambiguousTrips.add(load.tripId);
    tripOwners.set(load.tripId,load.id);
  }
  for(const load of get('load')){
    if(load.method!=='화물') continue;
    const ownerId=load.freightOwner||(!ambiguousTrips.has(load.tripId)&&tripOwners.get(load.tripId));
    if(!ownerId) continue;
    c(load).freightSourceId=ownerId;
    if(ownerId===load.id) continue;
    if(!freightMembers.has(ownerId)) freightMembers.set(ownerId,[]);
    freightMembers.get(ownerId).push(load);
  }
  for(const r of get('receipt')){
    const s=byId.get(r.sale);
    if(c(s).ratePending) fail(s.code+'의 판매단가를 먼저 입력하세요.');
    if(r.amount<=0 || r.date<s.date) fail('입금금액과 판매일 이후 입금일을 확인하세요.');
    c(s).received=safe(c(s).received+r.amount);
    if(r.method==='화물비 상계'){
      const load=byId.get(r.freightLoad);
      const saleBatch=batchOf(s);
      const linked=load&&(batchOf(load)===saleBatch||(freightMembers.get(load.id)||[]).some(member=>batchOf(member)===saleBatch));
      if(load?.method!=='화물'||load.freightRequired!=='지급 필요'||!load.freightCost||!linked)
        fail('같은 매입관리번호에 등록된 지급 대상 화물비를 선택하세요.');
      if(r.date<load.date||(load.freightPaid==='지급'&&r.date>load.freightPaidDate))
        fail('상계일은 상차일 이후이며 화물비 지급일 이전이어야 합니다.');
      c(load).freightOffset=safe(c(load).freightOffset+r.amount);
      c(s).saleOffset=safe(c(s).saleOffset+r.amount);
    }else{
      if(r.freightLoad) fail('화물비 연결은 상계로 기록할 때만 사용할 수 있습니다.');
      c(s).cashReceived=safe(c(s).cashReceived+r.amount);
      add(r,'received',r.amount);
    }
  }
  for(const r of get('load')){
    const a=c(r);
    if(a.freightOffset===undefined) continue;
    const remaining=(r.freightCost||0)-a.freightOffset;
    if(remaining<0) fail(r.code+'의 상계 합계가 화물비를 초과합니다.');
    a.freightBalance=r.freightPaid==='지급'?0:remaining;
    a.freightCashPaid=r.freightPaid==='지급'?remaining:0;
    a.freightPaymentStatus=!r.freightCost?'금액 확인 필요':a.freightBalance>0?
      (a.freightOffset?'일부 상계':'미지급'):a.freightOffset?(a.freightCashPaid?'지급·상계 완료':'상계 완료'):'지급 완료';
    const members=[r,...(freightMembers.get(r.id)||[])].sort((x,y)=>x.code.localeCompare(y.code,'ko',{numeric:true}));
    const weight=members.reduce((sum,load)=>sum+BigInt(c(load).quantity),0n);
    let accumulated=0n, cost=0n, cash=0n;
    for(const load of members){
      accumulated+=BigInt(c(load).quantity);
      const ratio=weight?accumulated:load===members.at(-1)?1n:0n;
      const nextCost=BigInt(r.freightCost||0)*ratio/(weight||1n);
      const nextCash=BigInt(a.freightCashPaid)*ratio/(weight||1n);
      add(load,'freightCost',Number(nextCost-cost),r.date);
      add(load,'freightPaid',Number(nextCash-cash),r.freightPaidDate||'');
      cost=nextCost;cash=nextCash;
    }
  }
  for(const r of get('sale')){
    const a=c(r);
    if(a.ratePending){
      a.balance=null;
      a.status='미수 · 단가 미정';
      continue;
    }
    a.balance=a.settlementAmount-a.received;
    if(a.balance<0) fail(r.code+'의 입금합계가 정산금액을 초과합니다.');
    a.status=a.settlementAmount===0?'입금대상없음':a.balance===0?(a.saleOffset?'정산완료':'입금완료'):
      a.received?(a.saleOffset?'일부정산':'일부입금'):'미입금';
    add(r,'receivable',a.balance);
  }
  for(const r of get('adjustment')){
    if(!r.quantity || Boolean(r.production)===Boolean(r.load) || (r.kind==='반품' && !r.load)) fail('재고 조정 수량과 출처를 확인하세요.');
    const source=locations.get(r.load||r.production);
    if(!source || r.date<source.date) fail('조정 가능한 재고 출처와 조정일을 확인하세요.');
    move(r,source.id,r.kind==='증가 조정'?r.quantity:-r.quantity);
    if(r.kind==='반품'){
      move(r,source.production,r.quantity);
      add(r,'returned',r.quantity);
    }
  }
  const daily=new Map();
  for(const movement of movements){
    const {date,record}=movement;
    if(!daily.has(date)) daily.set(date,new Map());
    const events=daily.get(date);
    if(!events.has(record)) events.set(record,[]);
    events.get(record).push(movement);
  }
  const balances=new Map();
  const snapshot=new Map();
  const canApply=events=>events.every(({location,delta})=>(balances.get(location)||0)+delta>=0);
  for(const date of [...daily.keys()].sort()){
    const pending=[...daily.get(date).values()];
    while(pending.length){
      const blocked=[];
      for(const events of pending){
        if(!canApply(events)){blocked.push(events);continue;}
        for(const {location,delta} of events){
          const balance=safe((balances.get(location)||0)+delta);
          balances.set(location,balance);
          if(!filters.to || date<=filters.to) snapshot.set(location,balance);
        }
      }
      if(blocked.length===pending.length){
        const {location,delta}=blocked[0].find(({location,delta})=>(balances.get(location)||0)+delta<0);
        fail(locations.get(location).code+' 재고 부족 ('+date+', '+((balances.get(location)||0)+delta)+'속)');
      }
      pending.splice(0,pending.length);
      for(const events of blocked) pending.push(events);
    }
  }
  const stock=[];
  for(const [id,r] of locations){
    c(r).stock=balances.get(id)||0;
    if(filters.to && r.date>filters.to) continue;
    const balance=snapshot.get(id)||0;
    const sample=r.purpose==='샘플';
    const kind=r.type==='production'?'warehouse':r.purpose==='위탁판매'||sample?'consignment':'inTransit';
    const t=totals.get(batchOf(r));
    t[kind]=safe(t[kind]+balance);
    stock.push({id,batchId:t.id,batch:t.code,code:r.code,kind,sample,location:r.destination||'창고',balance,quantity:c(r).quantity});
  }
  const freightByBatch=new Map();
  for(const load of get('load')){
    const owner=byId.get(c(load).freightSourceId)||load;
    if(owner.method!=='화물') continue;
    const id=batchOf(load);
    if(!freightByBatch.has(id)) freightByBatch.set(id,new Set());
    freightByBatch.get(id).add(owner);
  }
  const recordsByBatch=new Map(get('batch').map(r=>[r.id,[]]));
  for(const r of records) recordsByBatch.get(c(r).batchId)?.push(r);
  for(const b of get('batch')){
    const related=recordsByBatch.get(b.id);
    const purchases=related.filter(r=>r.type==='kelp'||r.type==='green');
    const production=related.filter(r=>r.type==='production');
    const loads=related.filter(r=>r.type==='load');
    const sales=related.filter(r=>r.type==='sale');
    const remaining=related.reduce((sum,r)=>sum+BigInt(r.purpose==='샘플'?0:c(r).stock||0),0n);
    const fees=purchases.filter(r=>r.type==='kelp');
    const purchaseComplete=purchases.length>0&&purchases.every(r=>c(r).balance===0);
    const feeStatus=fees.some(r=>feeRequirement(r)==='지급 필요'&&r.feePaid!=='지급')?'미완료':
      fees.some(r=>feeRequirement(r)==='지급 필요')?'완료':'해당 없음';
    const purchaseInvoices=purchases.length>0&&purchases.every(r=>r.invoiceStatus==='발행'&&
      (r.type!=='kelp'||r.invoiceAmount===c(r).gross||r.invoiceDifferenceReason))&&fees.every(r=>
      feeRequirement(r)==='지급 불필요'||(feeRequirement(r)==='지급 필요'&&r.feeInvoiceStatus==='발행'));
    const salesInvoices=sales.length>0&&sales.every(r=>{
      const sale=c(r);
      return !sale.ratePending&&sale.salesInvoices>0&&sale.salesInvoiceAmount===sale.gross&&
        (!sale.commission||sale.feeInvoices>0&&sale.feeInvoiceAmount===sale.commission);
    });
    const freight=[...(freightByBatch.get(b.id)||[])].filter(load=>load.freightRequired!=='지급 불필요');
    const freightComplete=freight.every(load=>load.freightRequired==='지급 필요'&&
      load.freightCost>0&&c(load).freightBalance===0);
    const freightInvoiceComplete=freight.every(load=>load.freightRequired==='지급 필요'&&load.freightInvoiceStatus==='발행');
    const steps={
      '매입·지급':purchaseComplete?'완료':'미완료',
      '위판수수료':feeStatus,
      '화물비 지급·상계':freight.length?(freightComplete?'완료':'미완료'):'해당 없음',
      '화물비 계산서':freight.length?(freightInvoiceComplete?'완료':'미완료'):'해당 없음',
      '생산':production.length&&production.every(r=>r.status==='생산완료')?'완료':'미완료',
      '상차':loads.length?loads.every(r=>r.purpose==='샘플'||!c(r).stock)?'완료':'미완료':sales.length&&sales.every(r=>!r.load)?'해당 없음':'미완료',
      '판매':sales.length&&remaining===0n?'완료':'미완료',
      '위탁판매 수수료 지급':sales.some(r=>r.commissionSettlement==='별도 지급'&&c(r).commission>0)?
        (sales.some(r=>c(r).commissionBalance>0)?'미완료':'완료'):'해당 없음',
      '입금':sales.length&&sales.every(r=>c(r).balance===0)?'완료':'미완료',
      '계산서':purchaseInvoices&&salesInvoices?'완료':'미완료'
    };
    c(b).steps=steps;
    c(b).completion=Object.values(steps).includes('미완료')?'미완료':'완료';
  }
  const rows=[...totals.values()].map(t=>({
    ...t,net:safe(t.gross-t.commission),profit:safe(t.gross-t.commission-t.kelp-t.green-t.auctionFee-t.productionCost-t.freightCost),
    cash:safe(t.received-t.purchasePaid-t.auctionPaid-t.productionPaid-t.freightPaid-t.commissionCashPaid)
  }));
  calculateContracts(get,byId,calc);
  return {calc,rows,stock};
}
