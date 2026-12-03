// Business rules applied when a single record is added, changed or deleted through /api/records.
// mutate() in server.mjs runs them in this order:
//   guard → (delete: checkRemoval) → prepare → issue code → clean → validate → related → compute → verify → write
// Each rule only looks at its own record type, so the order between types does not matter.
import {schema,dailyBatches,feeRequirements,feeRequirement,referencesTo} from './wwwroot/schema.js';
import {units,workDayRevision,workCalendarSlot,shiftMinutes,workNameKey,calendarWorkerKey,commissionPayee} from './wwwroot/calculations.js';
import {clean,compute,fail,today,validDate,validMoney} from './ledger.mjs';
import {randomUUID} from 'node:crypto';

const sharedLoadFields=['date','time','method','destination','broker','vehicle','freightWeightClass'];
const renamedReferences={
  auctionKind:['auctionInterval','seaweedKind'],
  operatingExpenseCategory:['operatingExpense','category'],
  contractProductItem:['contractOrder','product']
};
const signatureTypes=['image/png','image/jpeg','image/webp'];
const label=r=>r?.code||(r?schema[r.type].label+' · '+(r.date||r.attachment?.name||r.id.slice(0,8)):'');

// deps: functions that need the database or other server state.
export function createRecordRules({nextDocumentNumber,createBatch,prepareContractDispatch,validateContractSaleSource,auctionKindNames}){
  const rules={prepare:{},validate:{},related:{},verify:{}};
  const on=(stage,types,rule)=>{for(const type of [types].flat()) (rules[stage][type]||=[]).push(rule);};
  const run=(stage,ctx)=>{for(const rule of rules[stage][ctx.type]||[]) rule(ctx);};

  // ── Checks before anything else, for both changes and deletions ──
  function guard({type,before,input,remove,records}){
    if(type==='workCalendarEntry'&&before&&before.attendance!=='미체크'&&
      (remove||input.attendance==='미체크'||['date','shift','position','name','workerId'].some(key=>input[key]!==before[key]))&&
      records.some(r=>r.type==='workCalendarPayment'&&r.date===before.date&&calendarWorkerKey(r)===calendarWorkerKey(before)))
      fail('지급 기록이 연결된 근무입니다. 지급 상태를 확인한 뒤 변경하세요.');
    if(type==='auctionImport') fail('가져오기 이력은 위판 JSON 등록 시 기록됩니다.');
    if(type==='contractCashEntry') fail('거래 내역은 연결된 판매대금 입금 또는 송금에서 기록합니다.');
    if(before?.type==='receipt'&&before.receiptGroup&&records.some(row=>row.type==='receipt'&&row.id!==before.id&&row.sale===before.sale&&
      row.receiptGroup===before.receiptGroup&&(row.method==='화물비 상계')!==(before.method==='화물비 상계')))
      fail('연결된 통장 입금과 화물비 상계는 입금·상계 정정에서 함께 처리하세요.');
    if(remove&&type==='tradeDocument') fail('발행 문서는 삭제 대신 발행 취소로 처리하세요.');
    if(remove&&type==='saleCommissionPayment'&&before.commissionPaymentGroup) fail('묶음 지급 내역에서 정정하세요.');
  }

  // ── Deletion: returns the shared-freight loads that must be regrouped ──
  function checkRemoval({type,id,before,records}){
    if(type==='contractProductItem'&&records.some(r=>r.type==='contractOrder'&&r.product===before.name))
      fail('임가공생산에서 사용 중인 품목입니다. 연결된 내역의 품목을 변경한 뒤 삭제하세요.');
    if(type==='operatingExpenseCategory'&&records.some(r=>r.type==='operatingExpense'&&r.category===before.name))
      fail('경비 내역에서 사용 중인 품목입니다. 연결된 내역의 품목을 변경한 뒤 삭제하세요.');
    const members=type==='load'?records.filter(row=>row.type==='load'&&row.freightOwner===id):[];
    const groupMembers=new Set(members.map(row=>row.id));
    const linked=referencesTo(records,id).filter(row=>!groupMembers.has(row.id));
    if(type==='auctionKind'&&records.some(r=>r.type==='auctionInterval'&&r.seaweedKind===before.name))
      fail('위판 기록에서 사용 중인 원초 종류는 삭제할 수 없습니다.');
    if(linked.length){
      const examples=linked.slice(0,3).map(r=>r.code?schema[r.type].label+' '+r.code:label(r));
      fail('이 자료를 참조하는 '+examples.join(', ')+(linked.length>3?' 외 '+(linked.length-3)+'건':'')+'이(가) 있어 삭제할 수 없습니다.');
    }
    // The first non-sample member takes over the deleted load's freight cost; the rest point to it.
    const replacement=members.find(row=>row.kind!=='샘플상차')||members[0];
    if(!replacement) return [];
    const freightDetails=Object.fromEntries(Object.entries(before).filter(([key])=>key.startsWith('freight')&&key!=='freightOwner'));
    return members.map(member=>{
      const updated={...member};
      if(member===replacement){
        delete updated.freightOwner;
        Object.assign(updated,freightDetails);
      }else updated.freightOwner=replacement.id;
      return {before:member,after:updated};
    });
  }

  // ── prepare: adjust the submitted value before it is cleaned ──
  on('prepare','contractSale',ctx=>{
    const {input,before,records,value}=ctx;
    if(!input.cashMovement) return;
    const movement=input.cashMovement;
    if(!before||!['deposit','remittance'].includes(movement.kind)||
      !validMoney(movement.amount)||movement.amount<1||!validDate(movement.date))
      fail('입금·송금 일자와 건별 금액을 확인하세요.');
    Object.assign(value,before);
    if(movement.corrects){
      const positive=movement.kind==='deposit'?'공장 입금':'의뢰인 송금';
      const original=records.find(row=>row.type==='contractCashEntry'&&row.id===movement.corrects&&
        row.contractSale===before.id&&row.movement===positive);
      if(!original||records.some(row=>row.type==='contractCashEntry'&&row.corrects===original.id)||
        typeof movement.reason!=='string'||!movement.reason.trim())
        fail('정정 가능한 원거래와 정정 사유를 확인하세요.');
      const entries=records.filter(row=>row.type==='contractCashEntry'&&row.contractSale===before.id);
      const positiveTotal=entries.filter(row=>row.movement===positive&&!entries.some(entry=>entry.corrects===row.id))
        .reduce((sum,row)=>sum+row.amount,0);
      const field=movement.kind==='deposit'?'proceedsAmount':'remittanceAmount';
      if(positiveTotal!==(before[field]||0)) fail('기존 누계 정정 내역이 있어 건별 거래를 먼저 대조해야 합니다.');
      ctx.cashCorrection={original,reason:movement.reason};
    }
    const difference=movement.amount-(ctx.cashCorrection?.original.amount||0);
    if(movement.kind==='deposit'){
      value.proceedsDate=movement.date;
      value.proceedsTime=undefined;
      value.proceedsAmount=(before.proceedsAmount||0)+difference;
      value.proceedsMethod=movement.method;
    }else{
      value.remittanceDate=movement.date;
      value.remittanceAmount=(before.remittanceAmount||0)+difference;
    }
  });
  on('prepare','companyProfile',({input,before,value})=>{
    if(input.clearSignature) delete value.attachment;
    else value.attachment??=before?.attachment;
    if(value.attachment&&!signatureTypes.includes(value.attachment.mime))
      fail('담당자 서명은 PNG, JPG 또는 WebP 이미지로 등록하세요.');
  });
  on('prepare','auctionInterval',({before,value})=>{value.importKey=before?.importKey;});
  on('prepare','salariedAttendance',({before,records,value})=>{
    const person=records.find(row=>row.type==='salariedWorkerName'&&row.worker===value.worker);
    value.workerIdentity=before?.workerIdentity||(person?person.id+':'+person.name:undefined);
    value.workerName=before?.workerName||person?.name;
    value.workerStart=before?.workerStart||records.find(row=>row.type==='salariedWorkerStart'&&row.worker===value.worker)?.date;
  });
  on('prepare','tradeDocument',({input,before,records,value})=>{
    if(before){
      // A saved document can only be cancelled; everything else stays as issued.
      if(before.cancelledDate||typeof input.cancelReason!=='string'||!input.cancelReason.trim())
        fail('미취소 문서의 취소 사유를 입력하세요.');
      Object.keys(value).forEach(key=>delete value[key]);
      Object.assign(value,before,{cancelReason:input.cancelReason,cancelledDate:today()});
      return;
    }
    delete value.cancelReason;
    delete value.cancelledDate;
    const replaced=records.find(row=>row.type==='tradeDocument'&&row.id===value.replaces);
    if(value.replaces&&(!replaced?.cancelledDate||replaced.sale!==value.sale||replaced.receipt!==value.receipt||
      records.some(row=>row.type==='tradeDocument'&&row.replaces===replaced.id&&!row.cancelledDate)))
      fail('같은 원본에 연결된 취소 문서의 대체 발행만 할 수 있습니다.');
    if(!validDate(value.date)) fail('발행일을 확인하세요.');
    value.documentNumber=nextDocumentNumber(value.receipt?'RC':'ST',value.date,records);
    const company=records.find(row=>row.type==='companyProfile');
    if(!company) fail('회사 정보를 먼저 등록하세요.');
    if(Boolean(value.sale)===Boolean(value.receipt)) fail('판매 또는 입금 자료 하나를 연결하세요.');
    if(records.some(row=>row.type==='tradeDocument'&&!row.cancelledDate&&
      (value.receipt?row.receipt===value.receipt:row.sale===value.sale)))
      fail('이미 발행된 문서가 있습니다. 기존 문서를 재출력하거나 취소 후 대체 발행하세요.');
    const payment=value.receipt?records.find(row=>row.id===value.receipt&&row.type==='receipt'):null;
    const sale=records.find(row=>row.id===(value.sale||payment?.sale)&&row.type==='sale');
    if(!sale||value.receipt&&!payment) fail('연결된 판매 또는 입금 자료를 확인하세요.');
    if(value.date<(payment||sale).date) fail('발행일은 연결된 자료의 일자 이후로 입력하세요.');
    if(payment?.method==='화물비 상계') fail('화물비 상계 내역은 입금 영수증으로 발행할 수 없습니다.');
    const calc=compute(records).calc[sale.id];
    if(!payment&&calc.ratePending) fail('판매단가를 확정한 뒤 거래명세서를 발행하세요.');
    const productionId=sale.production||records.find(row=>row.id===sale.load)?.production;
    const production=records.find(row=>row.id===productionId);
    Object.assign(value,{issuer:company.name,sourceCode:sale.code,item:production?.product,
      quantity:payment?undefined:sale.quantity,rate:payment?undefined:sale.rate,amount:payment?payment.amount:calc.gross});
    for(const key of ['businessNumber','address','representative','businessType','businessItem','phone']) value[key]=company[key];
  });
  on('prepare','contractFee',({before,value})=>{
    if((!before||before.settlementKind)&&!value.settlementKind) fail('정산 구분을 선택하세요.');
  });
  on('prepare','sale',({before,records,value})=>{
    value.saleGroup=before?.saleGroup;
    if(value.commissionSettlement==='수수료 필요 없음'){
      delete value.commission;
      delete value.commissionAmount;
    }
    if(value.kind!=='공장 직판매') delete value.productionStatusAtSale;
    else if(value.productionStatusAtSale===undefined){
      const sameSource=before?.kind===value.kind&&before.production===value.production&&before.load===value.load;
      const load=records.find(r=>r.id===value.load&&r.type==='load');
      const production=records.find(r=>r.id===(value.production||load?.production)&&r.type==='production');
      value.productionStatusAtSale=sameSource?before.productionStatusAtSale:production?.status;
    }
  });
  on('prepare','receipt',({before,records,value})=>{
    value.receiptGroup=before?.receiptGroup;
    if(value.method==='화물비 상계'){
      const load=records.find(r=>r.id===value.freightLoad&&r.type==='load');
      if(load?.freightPaid==='지급'&&(before?.method!==value.method||before.freightLoad!==value.freightLoad||before.amount!==value.amount))
        fail('이미 지급 처리한 화물비에는 상계액을 추가하거나 변경할 수 없습니다.');
    }
  });
  on('prepare','saleCommissionPayment',({before,records,value})=>{
    value.commissionPaymentGroup=before?.commissionPaymentGroup;
    value.commissionPaymentScope=before?.commissionPaymentScope;
    if(before?.commissionPaymentGroup) fail('묶음 지급 내역에서 정정하세요.');
    const sale=records.find(row=>row.type==='sale'&&row.id===value.sale);
    value.commissionPayee=before?.commissionPayee||records.find(row=>row.id===sale?.commissionPayeeId)?.name||
      commissionPayee(records.find(row=>row.id===sale?.load),sale)||undefined;
  });
  on('prepare','production',({before,records,value})=>{
    if(value.producerName&&(value.producerName!==before?.producerName||value.batch!==before?.batch)&&
      !records.some(r=>r.type==='kelp'&&r.batch===value.batch&&r.producer===value.producerName))
      fail('연결된 원초 매입의 생산자를 선택하세요.');
  });
  on('prepare','load',ctx=>{
    const {before,records,value}=ctx;
    if(before?.tripId){
      if(value.freightRequired==='지급 필요'&&before.freightRequired!=='지급 필요'&&!before.freightOwner&&
        records.some(row=>row.type==='load'&&row.id!==before.id&&row.tripId===before.tripId&&!row.freightOwner&&row.freightRequired==='지급 필요'))
        fail('이 운행의 대표 상차에 이미 화물비가 있습니다. 대표 상차에서 수정하세요.');
      const members=records.filter(row=>row.type==='load'&&row.tripId===before.tripId);
      if(members.length>1&&!members.every(row=>row===before||row.freightOwner===before.id)&&(value.method!==before.method||value.date!==before.date||
        (value.vehicle||'').replace(/\s+/g,'').toUpperCase()!==(before.vehicle||'').replace(/\s+/g,'').toUpperCase()||
        value.destination!==before.destination))
        fail('같은 운행의 날짜·차량·하차지를 개별 변경할 수 없습니다. 먼저 운행에서 분리하세요.');
    }
    // Loads sharing this load's freight cost follow its shared fields (see related.load).
    ctx.memberRows=before?records.filter(r=>r.type==='load'&&r.freightOwner===before.id):[];
    value.tripId=before?.tripId||(!before?.freightOwner&&!ctx.memberRows.length&&value.method==='화물'?randomUUID():undefined);
    delete value.freightOwner;
    if(before?.freightOwner){
      value.freightOwner=before.freightOwner;
      for(const key of sharedLoadFields) value[key]=before[key];
      for(const key of Object.keys(value)) if(key.startsWith('freight')&&key!=='freightOwner'&&key!=='freightWeightClass') delete value[key];
    }
    if(before&&(before.freightOwner||ctx.memberRows.length)&&
      (value.method!=='화물'||value.purpose!==before.purpose||value.kind!==before.kind))
      fail('공동화물 상차의 전달방법과 상차구분·목적은 변경할 수 없습니다.');
    const production=records.find(r=>r.type==='production'&&r.id===value.production);
    if(value.kind==='샘플상차') delete value.dispatchTiming;
    else{
      delete value.sampleTiming;
      const sameSource=before?.production===value.production&&before.date===value.date&&before.kind===value.kind;
      if(production&&!value.dispatchTiming) value.dispatchTiming=sameSource?before.dispatchTiming:
        (production.completedDate?value.date<production.completedDate:production.status==='생산중')?'생산중':'생산완료 후';
    }
  });
  on('prepare',['production','contractProduct'],({before,value})=>{
    if(value.status!=='생산완료'){
      delete value.completionQuantityBasis;
      delete value.completedDate;
    }
    if(value.status==='생산완료'&&value.completionQuantityBasis==='실물 수량'&&!value.completedDate&&
      (before?.completionQuantityBasis!=='실물 수량'||before.completedDate)) fail('생산완료일을 입력하세요.');
  });
  on('prepare','kelp',({before,records,value})=>{
    const dayBatches=dailyBatches(records,value.date);
    const newBatch=value.newBatch===true;
    if(newBatch&&(before||value.batch)) fail('새 매입관리번호 생성은 원초 매입 등록에서만 선택할 수 있습니다.');
    if(!newBatch&&!value.batch&&dayBatches.length>1) fail('해당 매입일의 매입관리번호를 선택하세요.');
    let parent=newBatch?null:value.batch?dayBatches.find(r=>r.id===value.batch):dayBatches[0];
    if(value.batch&&parent?.date!==value.date) fail('매입일과 같은 날짜의 매입관리번호를 사용하세요.');
    if(!parent){
      parent=createBatch(value.date,records);
      records.push(parent);
    }
    value.batch=parent.id;
    if(!before){
      if(!value.item) fail('원초품목을 선택하세요.');
      if(!feeRequirements.includes(value.feeRequired)) fail('위판수수료 지급 필요 여부를 선택하세요.');
      value.priceMode??='정수';
      value.feeMode??='정수';
      value.feeRate??=0;
      value.feePaid??='미지급';
    }
    if(value.item&&value.item!==before?.item&&!records.some(r=>r.type==='purchaseItem'&&r.name===value.item))
      fail('목록에서 원초품목을 선택하세요.');
  });
  on('prepare','batch',({before,records,value})=>{
    if(!before) return;
    for(const field of ['issued','invoiceDate','issuer','invoiceAmount'])
      if(value[field]===undefined&&before[field]!==undefined) value[field]=before[field];
    if(value.date!==before.date&&records.some(r=>r.type==='kelp'&&r.batch===before.id)) fail('원초매입이 연결된 관리번호의 날짜는 변경할 수 없습니다.');
  });
  on('prepare','contractOrder',({before,value})=>{
    if(value.rawNets) value.rawUnit=value.rawUnit||before?.rawUnit||'망';
    else delete value.rawUnit;
  });
  on('prepare','contractDispatch',({before,records,value})=>prepareContractDispatch(value,before,records));
  on('prepare','contractSale',({before,records,value})=>{
    validateContractSaleSource(value,records,before);
    // Re-offset the processing fee when a deposit total changes under "가공료 차감 후 송금".
    if(before?.proceedsFee===value.proceedsFee&&value.proceedsFee&&value.proceedsRecipient==='공장'&&
      value.proceedsSettlement==='가공료 차감 후 송금'&&value.feeOffset===undefined&&
      validMoney(value.proceedsAmount)&&value.proceedsAmount>0&&value.proceedsAmount!==before.proceedsAmount){
      const balance=compute(records).calc[value.proceedsFee]?.balance||0;
      const offset=Math.min(value.proceedsAmount,balance);
      if(offset>0) value.feeOffset=offset;
    }
  });
  on('prepare',['contractDispatch','contractSale','contractReceipt'],({before,value})=>{value.contractGroup=before?.contractGroup;});
  on('prepare','file',({before,value})=>{if(before&&!value.attachment) value.attachment=before.attachment;});
  on('prepare','workDayClose',({type,before,records,value})=>{
    if(records.some(r=>r.type===type&&r.date===value.date&&r!==before)) fail('이미 계산 완료된 날짜입니다.');
    const current=workDayRevision(records,value.date);
    if(!current||current!==value.workRevisions) fail('근무 기록이 바뀌었습니다. 새로고침 후 다시 확인하세요.');
  });
  on('prepare','operatingExpense',({before,records,value})=>{
    if(value.invoiceState==null||value.invoiceState==='') value.invoiceState='미처리';
    if(value.invoiceState!=='처리 완료') delete value.invoiceProcessedDate;
    if(value.billingDate) delete value.billingMonth;
    else if(value.billingMonth===undefined&&before?.billingMonth) value.billingMonth=before.billingMonth;
    const category=records.find(row=>row.type==='operatingExpenseCategory'&&row.name===value.category);
    if(!category&&value.category!==before?.category) fail('목록에서 경비 품목을 선택하세요.');
    if(category?.requiresKind==='필수'&&!String(value.item??'').trim()&&
      (!before||value.category!==before.category||Boolean(before.item))) fail('선택한 품목의 종류를 입력하세요.');
  });
  on('prepare','workCalendarEntry',({input,before,records,value})=>{
    if(value.workerId||before?.workerId){
      if(!Object.hasOwn(input,'workerId')) value.workerId=before?.workerId;
      const worker=records.find(row=>row.type==='workCalendarWorker'&&row.id===value.workerId);
      const same=before?.workerId===value.workerId&&before?.date===value.date;
      if(value.workerId&&!worker&&!same) fail('근로자 목록에서 선택하세요.');
      if(value.workerId){
        value.name=same?before.name:worker.name;
        if(!same&&records.some(row=>['workCalendarEntry','workCalendarPayment'].includes(row.type)&&row!==before&&
          !row.workerId&&row.date===value.date&&workNameKey(row.name)===workNameKey(value.name)))
          fail('같은 날 이름으로 저장된 근무 또는 지급 기록이 있습니다. 근로자 기록을 먼저 연결하세요.');
        const existing=records.find(row=>row.type==='workCalendarEntry'&&row.date===value.date&&row.workerId===value.workerId&&row.dailyPay!==undefined);
        value.dailyPay=(same?before.dailyPay:undefined)??existing?.dailyPay??worker?.dailyPay;
      }else delete value.dailyPay;
    }
    if(value.attendance===undefined&&before?.attendance) value.attendance=before.attendance;
  });

  // ── validate: checks on the cleaned record ──
  on('validate','receipt',({input,before,records,after})=>{
    if(before&&(before.amount!==after.amount||before.date!==after.date||before.sale!==after.sale||before.method!==after.method||input.freightDeduction)&&
      records.some(row=>row.type==='tradeDocument'&&row.receipt===before.id&&!row.cancelledDate))
      fail('연결된 입금 영수증을 먼저 취소한 뒤 정정하고 대체 발행하세요.');
  });
  on('validate','contractFee',({before,records,after})=>{
    if(after.settlementKind!=='의뢰인 인도'||!['settlementKind','contractOrder','quantity','date'].some(key=>after[key]!==before?.[key])) return;
    // Settled quantity may never run ahead of the quantity handed to the client, day by day.
    const products=new Set(records.filter(row=>row.type==='contractProduct'&&row.contractOrder===after.contractOrder).map(row=>row.id));
    const quantitiesByDate=new Map([[after.date,-BigInt(after.quantity)]]);
    const addQuantity=(date,quantity)=>quantitiesByDate.set(date,(quantitiesByDate.get(date)||0n)+quantity);
    for(const row of records){
      if(row.type==='contractDispatch'&&row.purpose==='의뢰인 인도'&&products.has(row.contractProduct))
        addQuantity(row.date,BigInt(units(row)));
      if(row!==before&&row.type==='contractFee'&&row.settlementKind==='의뢰인 인도'&&row.contractOrder===after.contractOrder)
        addQuantity(row.date,-BigInt(row.quantity));
    }
    let balance=0n;
    for(const [date,quantity] of [...quantitiesByDate].sort(([a],[b])=>a.localeCompare(b))){
      balance+=quantity;
      if(balance<0n) fail(date+' 기준 정산 수량이 인도한 미정산 수량을 초과합니다.');
    }
  });
  on('validate','workLog',({type,before,records,after})=>{
    if(!after.shiftStart||!after.shiftEnd||before&&!['date','name','shiftStart','shiftEnd'].some(key=>after[key]!==before[key])) return;
    const start=workCalendarSlot(after.date,after.shiftStart);
    const finish=start+shiftMinutes(after.shiftStart,after.shiftEnd);
    if(records.some(row=>{
      if(row===before||row.type!==type||!row.shiftStart||!row.shiftEnd||workNameKey(row.name)!==workNameKey(after.name)) return false;
      const existing=workCalendarSlot(row.date,row.shiftStart);
      return start<existing+shiftMinutes(row.shiftStart,row.shiftEnd)&&finish>existing;
    })) fail('이 근로자의 다른 근무 기록과 교대 시간이 겹칩니다.');
  });
  on('validate','auctionInterval',({records,after})=>{
    if(!auctionKindNames(records).has(after.seaweedKind)) fail('목록에서 원초 종류를 선택하세요.');
  });
  on('validate','contractOrder',({input,before,records,after})=>{
    if(after.product!==before?.product&&!records.some(row=>
      (row.type==='contractProductItem'&&row.name===after.product)||(row.type==='contractOrder'&&row.product===after.product)))
      fail('목록에서 임가공 생산품목을 선택하세요.');
    if(!['default','unsettled'].includes(input.rateUpdateScope||'unsettled')) fail('단가 적용 범위를 선택하세요.');
  });

  // ── related: other records that change together with this one ──
  // Each rule pushes {before,after} into ctx.updates and new rows into ctx.inserts, in write order.
  on('related','load',ctx=>{
    for(const member of ctx.memberRows) ctx.updates.push({before:member,after:{...member,
      ...Object.fromEntries(sharedLoadFields.map(key=>[key,ctx.after[key]]))}});
  });
  on('related',Object.keys(renamedReferences),ctx=>{
    const {type,before,records,after}=ctx, [refType,refKey]=renamedReferences[type];
    if(!before||before.name===after.name) return;
    for(const row of records.filter(r=>r.type===refType&&r[refKey]===before.name))
      ctx.updates.push({before:row,after:{...row,[refKey]:after.name}});
  });
  on('related','contractOrder',ctx=>{
    const {input,before,records,after}=ctx;
    if(!before||before.rate===after.rate||(input.rateUpdateScope||'unsettled')!=='unsettled') return;
    // Settlements already paid, invoiced or offset keep their rate.
    const protectedFees=new Set(records.flatMap(row=>['contractReceipt','contractInvoice'].includes(row.type)?[row.contractFee]:
      row.type==='contractSale'&&row.feeOffset?[row.proceedsFee]:[]));
    const changedFees=records.filter(row=>row.type==='contractFee'&&row.contractOrder===after.id&&row.rate!==after.rate&&!protectedFees.has(row.id));
    if(changedFees.length&&after.rate===undefined) fail('이미 연결된 정산이 있습니다. 새 속당 수수료를 선택하세요.');
    for(const row of changedFees) ctx.updates.push({before:row,after:{...row,rate:after.rate}});
    if(changedFees.length) ctx.computeErrorPrefix='새 단가를 적용할 수 없습니다. 연결된 정산을 확인하세요. ';
  });
  on('related','contractFee',ctx=>{
    const {input,before,records,after}=ctx;
    const rateOrder=input.updateDefaultRate!==false?records.find(row=>row.type==='contractOrder'&&
      row.id===after.contractOrder&&row.rate!==after.rate):null;
    if(rateOrder) ctx.updates.push({before:rateOrder,after:{...rateOrder,rate:after.rate}});
    if(!input.settlementRouting) return;
    const routing=input.settlementRouting;
    const linkedSale=records.find(row=>row.type==='contractSale'&&row.id===after.settledSale);
    if(!linkedSale||routing.saleRevision!==linkedSale.revision)
      fail('판매 기록이 바뀌었습니다. 목록을 갱신한 뒤 다시 선택하세요.');
    if(before?.settledSale&&before.settledSale!==linkedSale.id)
      fail('저장된 정산의 판매번호는 바꿀 수 없습니다.');
    if(!['공장','의뢰인'].includes(routing.recipient))
      fail('판매대금 입금처를 선택하세요.');
    const factory=routing.recipient==='공장';
    if(factory&&!['가공료 차감 후 송금','전액 송금 후 가공료 별도 정산'].includes(routing.method))
      fail('공장 입금 건의 정산 방식을 선택하세요.');
    if(linkedSale.feeOffset&&linkedSale.proceedsFee!==after.id)
      fail('이 판매에 상계된 기존 가공료 정산을 먼저 수정하세요.');
    const updated={...linkedSale,proceedsRecipient:routing.recipient,
      proceedsSettlement:factory?routing.method:undefined,proceedsFee:undefined,feeOffset:undefined};
    if(factory&&routing.method==='가공료 차감 후 송금'){
      updated.proceedsFee=after.id;
      const received=before?compute(records).calc[before.id].received:0;
      const gross=BigInt(after.quantity)*BigInt(after.rate)+BigInt(after.factoryCommission||0);
      const outstanding=gross-BigInt(received);
      const available=BigInt(linkedSale.proceedsAmount||0);
      const offset=outstanding<available?outstanding:available;
      if(offset>0n) updated.feeOffset=Number(offset);
    }
    ctx.updates.push({before:linkedSale,after:updated});
  });
  on('related','contractSale',ctx=>{
    const {input,before,records,after}=ctx;
    const entry=fields=>ctx.inserts.push({...clean('contractCashEntry',{contractSale:after.id,...fields}),type:'contractCashEntry',id:randomUUID()});
    if(ctx.cashCorrection){
      // A correction cancels the original movement and records the corrected one.
      const {original,reason}=ctx.cashCorrection, movement=input.cashMovement;
      entry({date:original.date,movement:movement.kind==='deposit'?'입금 정정':'송금 정정',amount:original.amount,
        method:original.method,corrects:original.id,reason});
      entry({date:movement.date,movement:original.movement,amount:movement.amount,method:movement.method,reason});
      return;
    }
    // Totals typed on the sale are kept as individual deposit/remittance movements.
    const existing=records.filter(row=>row.type==='contractCashEntry'&&row.contractSale===after.id);
    for(const [amount,date,method,addLabel,reduceLabel] of [
      ['proceedsAmount','proceedsDate','proceedsMethod','공장 입금','입금 정정'],
      ['remittanceAmount','remittanceDate',null,'의뢰인 송금','송금 정정']
    ]){
      const oldAmount=before?.[amount]||0, newAmount=after[amount]||0;
      const metadataChanged=oldAmount&&oldAmount===newAmount&&(before[date]!==after[date]||method&&before[method]!==after[method]);
      if(oldAmount===newAmount&&!metadataChanged) continue;
      const related=existing.filter(row=>[addLabel,reduceLabel].includes(row.movement));
      const add=(quantity,day,movement,entryMethod)=>entry({date:day,movement,amount:quantity,method:entryMethod});
      if(oldAmount&&!related.length) add(oldAmount,before[date],addLabel,method?before[method]:undefined);
      if(metadataChanged){
        if(related.filter(row=>row.movement===addLabel).length>1)
          fail('여러 건으로 나눈 거래의 일자·방법을 누계 화면에서 변경할 수 없습니다.');
        add(oldAmount,before[date],reduceLabel,method?before[method]:undefined);
        add(newAmount,after[date],addLabel,method?after[method]:undefined);
      }else add(Math.abs(newAmount-oldAmount),after[date]||before?.[date]||after.date,
        newAmount>oldAmount?addLabel:reduceLabel,method?(after[method]||before?.[method]):undefined);
    }
  });
  on('related','receipt',ctx=>{
    const {input,before,records,after}=ctx;
    if(!input.freightDeduction) return;
    const {id:freightId,revision,amount,reclassify}=input.freightDeduction;
    const load=records.find(row=>row.type==='load'&&row.id===freightId);
    if(!load||load.revision!==revision||!validMoney(amount)||!amount||after.method==='화물비 상계')
      fail('공제할 화물비와 금액을 확인하세요.');
    if(load.freightPaid==='지급'){
      // Freight already recorded as paid in cash is turned back into an offset against this deposit.
      const expected=compute(records).calc[load.id].freightCashPaid;
      if(reclassify!==true||!before||before.sale!==after.sale||before.date!==after.date||
        before.amount!==after.amount+amount||load.freightPaidDate!==after.date||amount!==expected)
        fail('지급 완료된 운임은 같은 날 기존 입금·지급을 대조한 경우에만 상계로 정정할 수 있습니다.');
      const corrected={...load,freightPaid:'미지급'};
      delete corrected.freightPaidDate;delete corrected.freightPaidMethod;
      ctx.updates.push({before:load,after:corrected});
    }
    const receiptGroup=after.receiptGroup||randomUUID();
    after.receiptGroup=receiptGroup;
    ctx.inserts.push({...clean('receipt',{sale:after.sale,date:after.date,time:after.time,method:'화물비 상계',
      freightLoad:load.id,amount,receiptGroup,memo:'입금 전 공제한 화물비'}),id:randomUUID(),type:'receipt'});
  });

  // ── verify: checks that need the recalculated ledger ──
  on('verify','kelp',({input,before,after,calculated})=>{
    if(before&&feeRequirement(before)==='지급 필요'&&before.feePaid==='지급'&&
      feeRequirement(after)==='지급 불필요'&&input.confirmPaidFeeChange!==true)
      fail('이미 지급한 위판수수료입니다. 손익과 현금흐름 변경을 확인한 뒤 저장하세요.');
    const invoiceInputs=['invoiceStatus','invoiceDate','invoiceIssuer','invoiceAmount','invoiceDifferenceReason','rate','weights','priceMode','pricePrecision'];
    if(after.invoiceStatus==='발행'&&after.invoiceAmount!==calculated.gross&&!after.invoiceDifferenceReason&&
      (!before||invoiceInputs.some(k=>JSON.stringify(before[k])!==JSON.stringify(after[k]))))
      fail('위판금액과 계산서 발행금액이 다릅니다. 발행금액 차이 사유를 입력하세요.');
  });

  return {
    guard,checkRemoval,
    prepare:ctx=>run('prepare',ctx),
    validate:ctx=>run('validate',ctx),
    related:ctx=>{ctx.updates=[];ctx.inserts=[];ctx.memberRows||=[];run('related',ctx);},
    verify:ctx=>run('verify',ctx)
  };
}
