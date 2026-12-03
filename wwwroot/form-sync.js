// 등록·수정 화면의 입력칸 연동: 판매·상차·임가공·입금·매입·경비 입력값을 서로 맞추고 기본값을 채웁니다.
// Moved from app.js unchanged. app.js variables are read and written through V; app.js helpers arrive as deps.
import {dailyBatches,contractHandoverHiddenFields} from './schema.js';
import {units,commissionPayee} from './calculations.js';
import {$,status,todayInKorea,sum,group,qty,esc,receiptDateDefault,won,ungroup,fmt,action} from './ui-common.js';

export function createFormSync({V,list,contractCalc,contractOrderOf,preview,acceptsProduction,receiptProducer,saleProducerGroup,saleRegistrationGroup,saleProducerOptions,itemOptions,contractOrderLabel,summary,parent}){
function syncActionDates(){
  const fields=$('form').elements;
  const suggest=(key,status,value)=>{
    const target=fields.namedItem(key);
    if(target&&!target.value&&fields.namedItem(status)?.value===value) target.value=todayInKorea();
  };
  if(V.feeOnly) suggest('feeDate','feePaid','지급');
  if(V.invoiceOnly) suggest(V.invoiceOnly+'Date',V.invoiceOnly+'Status','발행');
  if(V.editType==='load'){
    suggest('freightPaidDate','freightPaid','지급');
    suggest('freightInvoiceDate','freightInvoiceStatus','발행');
  }
  if(V.editType==='operatingExpense') suggest('invoiceProcessedDate','invoiceState','처리 완료');
}
function syncContractEditor(changed){
  const fields=$('form').elements;
  if(V.editType==='contractFee'&&['contractOrder','settlementKind','date'].includes(changed)){
    const order=V.records.get(fields.namedItem('contractOrder').value);
    const quantity=fields.namedItem('quantity');
    if(order&&fields.namedItem('settlementKind').value==='의뢰인 인도'&&
      (changed!=='date'||!quantity.value||quantity.dataset.suggested===quantity.value)){
      const date=fields.namedItem('date').value;
      const delivered=sum(list('contractDispatch').filter(row=>row.purpose==='의뢰인 인도'&&row.date<=date&&
        contractCalc(row).contractOrderId===order.id).map(contractCalc),'quantity');
      const settled=sum(list('contractFee').filter(row=>row.id!==V.editRecord?.id&&row.contractOrder===order.id&&row.date<=date&&
        row.settlementKind==='의뢰인 인도'),'quantity');
      const remaining=delivered-settled;
      quantity.value=remaining>0n?group(remaining):'';
      quantity.dataset.suggested=quantity.value;
    }else if(quantity.dataset.suggested===quantity.value){
      quantity.value='';
      delete quantity.dataset.suggested;
    }
  }
  if(V.editType==='contractDispatch'&&(!changed||changed==='contractProduct')){
    const product=V.records.get(fields.namedItem('contractProduct').value);
    const size=product&&(V.editRecord?.contractProduct===product.id?V.editRecord.units:product.units);
    fields.namedItem('units').value=size??'';
    $('field-units').textContent=size===undefined?'임가공 생산번호를 선택하세요.':qty(size);
    const full=$('contract-dispatch-full');
    if(full) full.disabled=!product||contractCalc(product).stock<=0;
  }
  if(V.editType==='contractInvoice'&&(!changed||changed==='contractFee')){
    const fee=V.records.get(fields.namedItem('contractFee').value), recipient=fields.namedItem('recipient');
    if(changed||!recipient.value) recipient.value=fee?contractOrderOf(fee)?.client||'':'';
  }
}
function fillContractDispatchQuantity(){
  const fields=$('form').elements;
  const product=V.records.get(fields.namedItem('contractProduct').value);
  if(!product||contractCalc(product).stock<=0) return;
  const stock=BigInt(contractCalc(product).stock), size=BigInt(product.units||0);
  fields.namedItem('boxes').value=group(size?stock/size:0n);
  fields.namedItem('loose').value=group(size?stock%size:stock);
  preview();
}
function syncContractDispatchPurpose(){
  const kind=$('field-kind'), purpose=$('field-purpose'), timing=$('field-sampleTiming');
  const sample=kind.value==='샘플상차';
  if(sample&&purpose.value!=='샘플') purpose.dataset.general=purpose.value;
  for(const option of purpose.options){
    option.hidden=option.disabled=sample?option.value!=='샘플':option.value==='샘플';
  }
  if(sample) purpose.value='샘플';
  else if(!purpose.value||purpose.value==='샘플') purpose.value=purpose.dataset.general||'의뢰인 인도';
  timing.closest('.field').hidden=!sample;
  timing.disabled=!sample;
  timing.required=sample;
  const product=V.records.get($('field-contractProduct').value);
  if(sample&&product&&!timing.value)
    timing.value=product.status==='생산완료'?'생산완료 후 샘플상차':'생산중 샘플상차';
  const generalTiming=$('field-dispatchTiming');
  generalTiming.closest('.field').hidden=sample;
  generalTiming.disabled=sample;
  generalTiming.required=!sample;
  if(!sample&&product&&!generalTiming.value){
    const beforeCompletion=V.editRecord&&product.completedDate&&V.editRecord.date<=product.completedDate;
    generalTiming.value=product.status==='생산완료'&&!beforeCompletion?'생산완료 후':'생산중';
  }
  const handover=purpose.value==='의뢰인 인도';
  for(const key of contractHandoverHiddenFields){
    const field=$('field-'+key);
    field.closest('.field').hidden=handover;
    field.disabled=handover;
  }
  $('field-destination').required=!handover;
  const method=$('field-method').value;
  const showVehicle=!handover&&['화물','버스'].includes(method);
  $('field-units').closest('.field').classList.toggle('wide',!showVehicle);
  for(const [key,visible] of [['vehicle',showVehicle],
    ['carrier',method==='택배'],['trackingNumber',method==='택배']]){
    const field=$('field-'+key);
    field.closest('.field').hidden=!visible;
    field.disabled=!visible;
  }
}
function syncContractReceiptAmount(){
  const fields=$('form').elements, fee=V.records.get(fields.namedItem('contractFee').value);
  const amount=fields.namedItem('amount'), full=$('payment-amount-mode').value==='full';
  amount.readOnly=full;
  if(full) amount.value=fee?group(contractCalc(fee).balance+(V.editRecord?.contractFee===fee.id?V.editRecord.amount:0)):'';
}
function syncOperatingExpenseItem(){
  const category=$('field-category').value, item=$('field-item');
  item.required=list('operatingExpenseCategory').some(row=>row.name===category&&row.requiresKind==='필수')&&
    (!V.editRecord||V.editRecord.category!==category||Boolean(V.editRecord.item));
  item.placeholder=item.required?'종류를 입력하세요.':'선택 입력';
  const names=new Set(list('operatingExpense').filter(row=>row.category===category&&row.item).map(row=>row.item));
  $('expense-item-names').innerHTML=[...names].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}))
    .map(name=>'<option value="'+esc(name)+'"></option>').join('');
}
function syncOperatingExpenseInvoice(){
  const field=$('field-invoiceProcessedDate'), visible=$('field-invoiceState').value==='처리 완료';
  field.closest('.field').hidden=!visible;
  field.disabled=!visible;
}
function productionBatchField(value,editing){
  const batches=list('batch').filter(row=>row.id===editing?.batch||acceptsProduction(row.id))
    .sort((a,b)=>b.code.localeCompare(a.code,'ko',{numeric:true}));
  const purchases=list('kelp');
  const options=batches.flatMap(row=>{
    const raw=purchases.filter(entry=>entry.batch===row.id);
    const names=[...new Set(raw.map(entry=>entry.producer).filter(Boolean))];
    if(row.id===editing?.batch&&editing.producerName&&!names.includes(editing.producerName)) names.push(editing.producerName);
    const choices=names.length!==1||raw.some(entry=>!entry.producer)||(row.id===editing?.batch&&!editing.producerName)?
      [...names,'']:names;
    const selectedName=editing?.batch===row.id?editing.producerName||'':names.length===1?names[0]:'';
    return choices.map(name=>{
      const items=[...new Set(raw.filter(entry=>!name||entry.producer===name).map(entry=>entry.item).filter(Boolean))];
      const item=items.join(', ')||(row.id===editing?.batch&&editing.producerName===name?editing.product:'')||'품목 미등록';
      const producer=name||(names.length?'혼합 생산 ('+names.join(', ')+')':'생산자 미등록');
      return '<option value="'+esc(row.id)+'" data-producer="'+esc(name)+'"'+
        (row.id===value&&name===selectedName?' selected':'')+'>'+esc([row.code,producer,item].join(' · '))+'</option>';
    });
  });
  return '<select id="field-batch" name="batch" required><option value="">'+
    (options.length?'선택':'생산 등록 가능한 매입관리번호 없음')+'</option>'+options.join('')+'</select>';
}
function syncProductionProduct(){
  const fields=$('form').elements;
  const batch=fields.namedItem('batch'), batchId=batch.value;
  const name=batch.selectedOptions[0]?.dataset.producer||'';
  const raw=list('kelp').filter(r=>r.batch===batchId&&(!name||r.producer===name));
  const items=new Set(raw.filter(r=>r.item).map(r=>r.item));
  fields.namedItem('producerName').value=name;
  const existing=V.editRecord?.batch===batchId?V.editRecord?.product:'';
  const product=[...items].join(', ')||existing||'';
  fields.namedItem('product').value=product;
}
function syncProductionBasis(){
  const fields=$('form').elements;
  const basis=fields.namedItem('completionQuantityBasis');
  const complete=fields.namedItem('status').value==='생산완료';
  basis.closest('.field').hidden=!complete;
  basis.disabled=!complete;
  if(complete&&!basis.value) basis.value=V.editRecord?.status==='생산완료'?basis.options[basis.options.length-1].value:'실물 수량';
  const date=fields.namedItem('completedDate');
  date.closest('.field').hidden=!complete;
  date.disabled=!complete;
  date.required=complete&&basis.value==='실물 수량';
  if(complete&&!date.value&&V.editRecord?.status!=='생산완료') date.value=receiptDateDefault(fields.namedItem('date').value);
}
function saleSourceId(fields){
  if(fields.namedItem('kind').value==='위탁판매') return fields.namedItem('load').value;
  if(fields.namedItem('kind').value==='공장 직판매') return fields.namedItem('production').value||
    (V.editRecord?.kind==='공장 직판매'?V.editRecord.load:'');
  return '';
}
function syncLinkedProducer(source,selectionLabel){
  $('linked-producer').textContent=source?.type==='sale'?receiptProducer(source):
    saleProducerGroup(source)?.label||(source?'미등록':selectionLabel+'를 선택하세요.');
}
function syncSaleFields(changed){
  const fields=$('form').elements;
  const kind=fields.namedItem('kind').value;
  const legacy=kind==='공장 직판매'&&V.editRecord?.kind===kind&&V.editRecord.load;
  const consignment=kind==='위탁판매';
  const producerFilter=$('sale-producer-filter');
  const sourceField=fields.namedItem(consignment?'load':'production');
  if(!changed||changed==='kind'){
    const sources=legacy?[V.records.get(legacy)]:[...sourceField.options].map(option=>V.records.get(option.value)).filter(Boolean);
    const current=saleRegistrationGroup(V.records.get(legacy||sourceField.value))?.key||producerFilter.value;
    producerFilter.innerHTML=saleProducerOptions(sources,current,saleRegistrationGroup);
  }
  for(const option of sourceField.options){
    if(!option.value) continue;
    const visible=Boolean(producerFilter.value&&saleRegistrationGroup(V.records.get(option.value))?.key===producerFilter.value);
    option.hidden=option.disabled=!visible;
  }
  if(sourceField.selectedOptions[0]?.disabled) sourceField.value='';
  $('sale-consignor-field').hidden=!consignment;
  const consignmentLoad=consignment?V.records.get(fields.namedItem('load').value):null;
  $('sale-consignor').textContent=consignmentLoad?.destination||'상차번호를 선택하세요.';
  const hasCommission=consignment&&fields.namedItem('commissionSettlement').value!=='수수료 필요 없음';
  const automatic=$('sale-commission-mode').value==='rate';
  const payeeMode=$('sale-payee-mode').value;
  $('sale-payee-mode-field').hidden=!hasCommission;
  $('sale-commission-mode-field').hidden=!hasCommission;
  fields.namedItem('commissionAmount').readOnly=automatic;
  for(const [key,visible] of [['production',kind==='공장 직판매'&&!legacy],['load',consignment],['commission',hasCommission&&automatic],['commissionAmount',hasCommission],['commissionPayee',hasCommission&&payeeMode==='manual'],['commissionPayeeId',hasCommission&&payeeMode==='list'],['commissionSettlement',consignment],
    ['productionStatusAtSale',kind==='공장 직판매']]){
    const field=fields.namedItem(key);
    field.closest('.field').hidden=!visible;
    field.disabled=!visible;
    field.required=Boolean(visible&&!['commission','commissionAmount','commissionSettlement','commissionPayee','commissionPayeeId'].includes(key));
  }
  fields.namedItem('commissionPayee').required=hasCommission&&payeeMode==='manual';
  fields.namedItem('commissionPayeeId').required=hasCommission&&payeeMode==='list';
  const payee=commissionPayee(consignmentLoad,{commissionPayee:payeeMode==='manual'?fields.namedItem('commissionPayee').value:'',commissionPayeeId:payeeMode==='list'?fields.namedItem('commissionPayeeId').value:''});
  $('sale-payee-preview').textContent='수령처 · '+(payeeMode==='list'?V.records.get(fields.namedItem('commissionPayeeId').value)?.name||'선택하세요':payeeMode==='manual'?fields.namedItem('commissionPayee').value||'입력하세요':payee||'상차 자료에 수령처 없음');
  const timing=fields.namedItem('productionStatusAtSale');
  if(!timing.disabled&&!timing.value){
    const source=V.records.get(saleSourceId(fields));
    const production=source?.type==='load'?V.records.get(source.production):source;
    timing.value=V.editRecord?.kind===kind?'생산완료':production?.status||'';
  }
  syncLinkedProducer(V.records.get(saleSourceId(fields)),consignment?'상차번호':'생산번호');
  syncSaleQuantity();
}
function syncContractProceedsAmount(){
  const amount=$('field-proceedsAmount');
  const full=$('proceeds-amount-mode').value==='full';
  if(full) amount.value=group(contractProceedsExpected());
  amount.readOnly=full;
}
function contractProceedsExpected(){
  const a=contractCalc(V.editRecord);
  return $('field-proceedsBasis')?.value==='위탁수수료 차감 후'?a.net:a.gross;
}
function syncContractFeeSale(changed){
  const fields=$('form').elements;
  const kind=fields.namedItem('settlementKind').value, orderField=fields.namedItem('contractOrder');
  orderField.closest('.field').hidden=!!kind&&kind!=='의뢰인 인도'&&(!V.editRecord||!!V.editRecord.settledSale);
  for(const option of orderField.options){
    const order=V.records.get(option.value);
    option.hidden=option.disabled=kind==='의뢰인 인도'&&!!order&&order.id!==V.editRecord?.contractOrder&&!contractCalc(order).handed;
  }
  if(orderField.selectedOptions[0]?.disabled) orderField.value='';
  const commission=fields.namedItem('factoryCommission');
  $('contract-factory-commission').hidden=commission.disabled=kind!=='위탁판매';
  const field=fields.namedItem('settledSale');
  field.closest('.field').hidden=field.disabled=!kind||kind==='의뢰인 인도';
  field.required=!field.disabled&&(!V.editRecord||!!V.editRecord.settledSale);
  const chosen=V.records.get(field.value);
  if(changed==='settledSale'&&chosen) orderField.value=contractCalc(chosen).contractOrderId;
  for(const option of field.options){
    const row=V.records.get(option.value);
    const saleKind=row?.kind==='공장 직판매'?'공장 직판매':'위탁판매';
    option.hidden=!!option.value&&(!row||saleKind!==kind);
    option.disabled=option.hidden||(!!row&&row.id!==V.editRecord?.settledSale&&(contractCalc(row).settledFeeQuantity||0)>=row.quantity);
  }
  if(field.disabled||field.selectedOptions[0]?.disabled) field.value='';
  const sale=V.records.get(field.value), amounts=sale?contractCalc(sale):null;
  const order=V.records.get(orderField.value), rate=fields.namedItem('rate');
  if(order?.rate!==undefined&&(!V.editRecord||changed==='contractOrder'||changed==='settledSale')&&
    (!rate.value||changed==='contractOrder'||changed==='settledSale'))
    rate.innerHTML=itemOptions(String(order.rate),'contractFeeRate');
  if(sale&&changed==='settledSale'){
    const prior=V.editRecord?.settledSale===sale.id?V.editRecord.quantity:0;
    fields.namedItem('quantity').value=group(sale.quantity-(amounts.settledFeeQuantity||0)+prior);
  }
  const routing=$('contract-fee-routing'), recipient=$('contract-fee-recipient'), method=$('contract-fee-method');
  routing.hidden=!sale;
  if(routing.dataset.sale!==field.value){
    routing.dataset.sale=field.value;
    recipient.value=sale?.proceedsRecipient||'';
    method.value=sale?.proceedsSettlement||'';
  }
  recipient.disabled=!sale||!!sale.proceedsAmount;
  recipient.required=!!sale&&!recipient.disabled;
  const factory=!!sale&&recipient.value==='공장';
  method.closest('.field').hidden=method.disabled=!factory;
  method.required=factory;
  $('contract-fee-sale-info').textContent=sale?(routing.dataset.compact?
    (factory?'공장 입금 '+won(sale.proceedsAmount):''):
    [contractOrderLabel(sale),'판매 '+qty(sale.quantity),amounts.ratePending?'단가 미정':'판매금액 '+won(amounts.gross),
      '공장 입금 '+won(sale.proceedsAmount)].join(' · ')):'';
  $('contract-fee-route-note').textContent=!sale?'':recipient.value==='의뢰인'?'의뢰인이 판매대금을 받으므로 공장은 수수료만 정산합니다.':
    method.value==='가공료 차감 후 송금'?'이미 공장에 들어온 금액에서 미수 가공료를 상계합니다. 입금 전에는 방식만 저장됩니다.':
      method.value?'공장이 받은 판매대금 전액이 송금 대상이며 가공료는 별도로 받습니다.':'';
}
function syncContractProceedsFields(){
  const deduct=$('field-proceedsSettlement').value==='가공료 차감 후 송금';
  const offset=$('field-feeOffset'), fee=$('field-proceedsFee');
  offset.closest('.field').hidden=fee.closest('.field').hidden=!deduct;
  offset.required=fee.required=deduct;
  offset.disabled=fee.disabled=!deduct;
  for(const option of fee.options){
    const row=V.records.get(option.value);
    const kind=V.editRecord.kind==='공장 직판매'?'공장 직판매':'위탁판매';
    option.hidden=option.disabled=!!option.value&&(!row||row.settlementKind!==kind||
      (row.settledSale&&row.settledSale!==V.editRecord.id));
  }
  if(fee.selectedOptions[0]?.disabled) fee.value='';
}
function syncContractSaleFields(changed){
  const fields=$('form').elements;
  const direct=fields.namedItem('kind').value==='공장 직판매';
  const paymentSummary=$('contract-sale-payment-summary');
  if(paymentSummary) paymentSummary.hidden=!direct;
  for(const [key,visible,required] of [
    ['contractProduct',direct,true],['contractDispatch',!direct,true],
    ['productionStatusAtSale',direct,true],['commission',!direct,false],
    ['proceedsRecipient',true,false]
  ]){
    const field=fields.namedItem(key);
    field.closest('.field').hidden=!visible;
    field.disabled=!visible;
    field.required=visible&&required;
  }
  const product=V.records.get(fields.namedItem('contractProduct').value);
  const timing=fields.namedItem('productionStatusAtSale');
  if(direct&&product&&(!timing.value||changed==='contractProduct')) timing.value=product.status;
  syncSaleQuantity();
}
function syncSaleQuantity(changed){
  const fields=$('form').elements;
  const source=V.records.get(V.editType==='contractSale'?fields.namedItem(fields.namedItem('kind').value==='공장 직판매'?
    'contractProduct':'contractDispatch').value:saleSourceId(fields));
  const quantity=fields.namedItem('quantity');
  const packageUnits=fields.namedItem('packageUnits');
  const boxes=$('sale-boxes'), loose=$('sale-loose');
  const override=ungroup(packageUnits.value);
  const size=override?Number(override):source?.units;
  const valid=!override||/^\d+$/.test(override)&&Number.isSafeInteger(size)&&size>0&&size<=1_000_000_000_000;
  const available=Boolean(source&&valid&&Number.isSafeInteger(size)&&size>0);
  packageUnits.disabled=!source;
  packageUnits.placeholder=source?.units?group(source.units):'연결 자료 선택';
  packageUnits.setCustomValidity(valid?'':'박스당 속 수에 1 이상의 정수를 입력하세요.');
  boxes.disabled=loose.disabled=!available;
  const legacy=source?.type==='load'&&fields.namedItem('kind').value==='공장 직판매';
  $('sale-package-size').textContent=available?
    (legacy?'기존 상차 재고 연결 · ':'')+'박스당 '+qty(size)+' 적용 · 입력란을 비우면 연결 자료의 값을 사용합니다.':
    !source?'연결 자료를 선택하면 박스와 속을 환산할 수 있습니다.':
    valid?'박스당 속 수를 입력하면 환산할 수 있습니다.':'박스당 속 수를 확인하세요.';
  if(!available){boxes.value=loose.value='';return;}
  if(changed===boxes||changed===loose){
    const count=ungroup(boxes.value)||'0', extra=ungroup(loose.value)||'0';
    try{
      if(!/^\d+$/.test(count)||!/^\d+$/.test(extra)) throw new Error();
      quantity.value=group(units({units:size,boxes:count,loose:extra}));
    }catch{quantity.value='';}
    return;
  }
  const count=ungroup(quantity.value);
  if(!/^\d+$/.test(count)){boxes.value=loose.value='';return;}
  boxes.value=group(BigInt(count)/BigInt(size));
  loose.value=group(BigInt(count)%BigInt(size));
}
function syncLoadFields(changed){
  const fields=$('form').elements;
  const production=V.records.get(fields.namedItem('production').value);
  fields.namedItem('date').min=production?.date||'';
  for(const key of ['boxes','loose']) fields.namedItem(key).required=false;
  const select=fields.namedItem('purpose');
  const kind=fields.namedItem('kind');
  const sample=kind.value==='샘플상차';
  const generalTiming=fields.namedItem('dispatchTiming');
  generalTiming.closest('.field').hidden=sample;
  generalTiming.disabled=sample;
  const date=fields.namedItem('date').value;
  if(!sample&&production&&(!generalTiming.value||['production','date'].includes(changed))){
    const legacy=V.editRecord?.production===production.id&&V.editRecord.date===date&&!V.editRecord.dispatchTiming;
    const early=production.completedDate?
      date<production.completedDate||(legacy&&date===production.completedDate):production.status==='생산중';
    generalTiming.value=early?'생산중':'생산완료 후';
  }
  const timing=fields.namedItem('sampleTiming');
  timing.closest('.field').hidden=!sample;
  timing.disabled=!sample;
  timing.required=sample;
  if(sample&&production&&!timing.value){
    const before=production.completedDate?date<=production.completedDate:production.status==='생산중';
    timing.value=before?'생산중 샘플상차':'생산완료 후 샘플상차';
  }
  for(const option of select.options){
    const purpose=option.value;
    const available=sample?purpose==='샘플':purpose!=='샘플';
    option.disabled=!available;
    option.hidden=!available;
  }
  if(sample) select.value='샘플';
  else if(select.selectedOptions[0]?.disabled) select.value='';
  const method=fields.namedItem('method').value;
  const hasConsignee=sample||select.value==='위탁판매';
  for(const [key,visible] of [['broker',hasConsignee],
    ['vehicle',['화물','버스'].includes(method)],['carrier',method==='택배'],['trackingNumber',method==='택배']]){
    const field=fields.namedItem(key);
    field.disabled=!visible;
    field.closest('.field').hidden=!visible;
  }
  const freight=method==='화물';
  const member=Boolean(V.editRecord?.freightOwner);
  const needed=freight&&!member&&fields.namedItem('freightRequired').value==='지급 필요';
  const paid=needed&&fields.namedItem('freightPaid').value==='지급';
  const invoiced=needed&&fields.namedItem('freightInvoiceStatus').value==='발행';
  const offset=V.state.calc[V.editRecord?.id]?.freightOffset||0;
  const fullyOffset=needed&&offset>0&&Number(ungroup(fields.namedItem('freightCost').value))===offset&&!paid;
  for(const {key} of V.editFields.filter(f=>f.key.startsWith('freight'))){
    const field=fields.namedItem(key);
    const invoiceDetail=key.startsWith('freightInvoice')&&key!=='freightInvoiceStatus';
    const paidDetail=['freightPaidDate','freightPaidMethod'].includes(key);
    const visible=key==='freightWeightClass'?freight:key==='freightRequired'?freight&&!member:invoiceDetail?invoiced:paidDetail?paid:needed;
    field.disabled=!visible;
    field.closest('.field').hidden=!visible;
    field.required=visible&&(key==='freightRequired'||paidDetail||invoiceDetail||key==='freightCost'&&paid);
    if(key==='freightPaid'){
      field.hidden=fullyOffset;
      const result=$('load-freight-offset-status');
      result.hidden=!fullyOffset;
      result.textContent=fullyOffset?'화물비 상계 완료 · '+won(offset)+' · 잔액 0원':'';
    }
  }
  const destinationLabel={위탁판매:'위탁처',샘플:'위탁처',
    '공장 직판매':'직판매 전달처','일반 이동':'이동 목적지'};
  const destination=$('field-destination');
  destination.labels[0].textContent=destinationLabel[select.value]||'상차처';
  destination.closest('.field').classList.toggle('wide',!hasConsignee);
  const size=production&&(V.editRecord?.production===production.id?V.editRecord.units:production.units);
  fields.namedItem('units').value=size??'';
  $('field-units').textContent=size==null?'생산번호를 선택하세요.':qty(size);
  if(member) for(const key of ['date','time','kind','method','purpose','destination','broker','vehicle','freightWeightClass'])
    fields.namedItem(key).disabled=true;
  if(V.editRecord&&list('load').some(r=>r.freightOwner===V.editRecord.id))
    for(const key of ['kind','method','purpose']) fields.namedItem(key).disabled=true;
}
const paymentAccountFields=['accountHolder','bank','accountNumber'];
function syncPaymentPurchase(){
  const purchase=V.records.get($('form').elements.namedItem('purchase').value);
  const summary=$('payment-purchase-summary');
  if(summary){
    const amounts=purchase?.type==='kelp'?V.state.calc[purchase.id]:null;
    summary.hidden=!amounts;
    if(amounts){
      const decimal=purchase.priceMode==='소수';
      summary.innerHTML=[
        ['원초 생산자',purchase.producer||'미등록'],
        ['중매인',purchase.broker?.trim()||'미등록'],
        ['총중량',fmt(amounts.weight)+' kg'],
        ['위판금액 적용 망수',fmt(amounts.priceNets)+'망 ('+(decimal?purchase.pricePrecision||'원래 망수 사용':'정수')+')']
      ].map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('');
    }else summary.replaceChildren();
  }
  syncSavedPaymentAccount(purchase);
}
function previousSupplierPayment(purchase, payments, purchases){
  const nameKey={kelp:'broker',green:'supplier'}[purchase?.type];
  if(!nameKey) return;
  const name=purchase[nameKey]?.trim();
  if(!name) return;
  let latest;
  for(const payment of payments){
    const source=purchases.get(payment.purchase);
    if(source?.type!==purchase.type||source[nameKey]?.trim()!==name||payment.method!=='계좌이체'||
      !paymentAccountFields.every(key=>payment[key]?.trim())) continue;
    if(!latest||payment.date>=latest.date) latest=payment;
  }
  return latest;
}
function syncSavedPaymentAccount(purchase){
  const panel=$('saved-payment-account');
  if(!panel) return;
  const fields=$('form').elements;
  if(panel.dataset.applied){
    for(const key of paymentAccountFields) fields.namedItem(key).value='';
    delete panel.dataset.applied;
  }
  const previous=previousSupplierPayment(purchase,list('purchasePayment'),V.records);
  panel.replaceChildren();
  panel.hidden=!previous;
  if(previous){
    panel.innerHTML='<div>'+action('apply-payment-account',previous.id,'이전 계좌 정보 불러오기 · '+previous.date)+'</div>';
  }
}
function syncReceiptDate(){
  const date=$('field-date');
  const sale=V.records.get($('field-sale').value);
  const suggested=receiptDateDefault(sale?.date);
  if(!V.editRecord&&(!date.value||date.value===date.dataset.suggested)) date.value=suggested;
  date.dataset.suggested=suggested;
  date.min=sale?.date||'';
}
function syncReceiptDeduction(resetAmount=false){
  const panel=$('receipt-deduction'), checkbox=$('receipt-deduct'), choice=$('receipt-deduct-load'), amount=$('receipt-deduct-amount');
  if(!panel) return;
  const sale=V.records.get($('field-sale').value), method=$('field-method').value, date=$('field-date').value;
  const batchId=sale&&parent(sale)?.id;
  const loadList=list('load'), owners=new Set(loadList.filter(r=>parent(r)?.id===batchId).map(r=>V.state.calc[r.id]?.freightSourceId));
  const available=loadList.filter(r=>batchId&&(parent(r)?.id===batchId||owners.has(r.id))&&r.date<=date&&
    (V.state.calc[r.id]?.freightBalance>0&&r.freightPaid!=='지급'||
      V.editRecord?.method!=='화물비 상계'&&V.editRecord?.sale===sale?.id&&V.editRecord?.date===date&&r.freightPaidDate===date&&V.state.calc[r.id]?.freightCashPaid>0));
  panel.hidden=method==='화물비 상계'||!available.length;
  if(panel.hidden) checkbox.checked=false;
  $('receipt-deduct-fields').hidden=!checkbox.checked;
  choice.required=amount.required=checkbox.checked;
  choice.disabled=amount.disabled=!checkbox.checked;
  const previous=choice.value;
  choice.innerHTML='<option value="">선택</option>'+available.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.code+' · '+won(r.freightPaid==='지급'?V.state.calc[r.id].freightCashPaid:V.state.calc[r.id].freightBalance))+'</option>').join('');
  choice.value=available.some(r=>r.id===previous)?previous:available.length===1?available[0].id:'';
  const load=V.records.get(choice.value);
  if(resetAmount&&load) amount.value=group(load.freightPaid==='지급'?V.state.calc[load.id].freightCashPaid:V.state.calc[load.id].freightBalance);
  $('form').querySelector('label[for="field-amount"]').textContent=checkbox.checked?'실제 통장 입금액':'입금금액';
  const cash=Number(ungroup($('field-amount').value)||0), deducted=Number(ungroup(amount.value)||0);
  $('receipt-deduct-note').textContent=(load?.freightPaid==='지급'?'기존 운임 지급을 상계로 정정합니다. ':'')+
    '통장 입금 '+won(cash)+' + 화물비 공제 '+won(deducted)+' = 정산 '+won(cash+deducted);
}
function syncReceiptFreight(preferred){
  const offset=$('field-method').value==='화물비 상계';
  const select=$('field-freightLoad');
  select.closest('.field').hidden=!offset;
  select.disabled=!offset;
  select.required=offset;
  for(const key of ['payer','payerDiffers']){
    const field=$('field-'+key);
    field.closest('.field').hidden=offset;
    field.disabled=offset;
  }
  const sale=V.records.get($('field-sale').value);
  const batchId=sale&&parent(sale)?.id;
  const previous=preferred??select.value;
  const linkedOwners=new Set(list('load').filter(r=>parent(r)?.id===batchId).map(r=>V.state.calc[r.id]?.freightSourceId).filter(Boolean));
  const choices=offset&&batchId?list('load').filter(r=>(parent(r)?.id===batchId||linkedOwners.has(r.id))&&
    (V.state.calc[r.id]?.freightBalance>0||r.id===V.editRecord?.freightLoad)):[];
  select.innerHTML='<option value="">'+(offset&&!choices.length?'상계 가능한 미지급 화물비 없음':'선택')+'</option>'+choices.map(r=>{
    const available=V.state.calc[r.id].freightBalance+(r.id===V.editRecord?.freightLoad?V.editRecord.amount:0);
    return '<option value="'+esc(r.id)+'">'+esc(r.code+' · 미지급 '+won(available))+'</option>';
  }).join('');
  select.value=choices.some(r=>r.id===previous)?previous:choices.length===1?choices[0].id:'';
  syncReceiptDeduction();
  $('payment-amount-mode').options[1].textContent=offset?'가능한 금액 전액 상계':'전액 입금';
}
function syncPaymentAmount(){
  const fields=$('form').elements;
  const key=V.editType==='receipt'?'sale':'purchase';
  const source=fields.namedItem(key).value;
  const amount=fields.namedItem('amount');
  const full=$('payment-amount-mode').value==='full';
  amount.readOnly=full;
  if(full){
    const balance=V.state.calc[source]?.balance;
    let available=balance===undefined?undefined:balance+(V.editRecord?.[key]===source?V.editRecord.amount:0);
    if(V.editType==='receipt'&&fields.namedItem('method').value==='화물비 상계'){
      const freight=fields.namedItem('freightLoad').value;
      const due=V.state.calc[freight]?.freightBalance;
      available=available===undefined||due===undefined?undefined:
        Math.min(available,due+(V.editRecord?.freightLoad===freight?V.editRecord.amount:0));
    }
    if(V.editType==='receipt'&&$('receipt-deduct')?.checked&&available!==undefined)
      available=Math.max(0,available-Number(ungroup($('receipt-deduct-amount').value)||0));
    amount.value=available===undefined?'':group(available);
  }
}
function syncFeeRequirement(){
  const fields=$('form').elements;
  const needed=fields.namedItem('feeRequired').value==='지급 필요';
  for(const field of V.editFields.filter(f=>f.key!=='feeRequired')){
    const control=fields.namedItem(field.key);
    control.disabled=!needed;
    control.closest('.field').hidden=!needed;
  }
}
const newBatchOption='__new__';
function syncPurchaseDate(preferred){
  const date=$('form').elements.namedItem('date').value;
  const select=$('field-batch'), choices=dailyBatches(V.state.records,date);
  const previous=preferred??select.value;
  const canCreate=Boolean(date&&!V.editRecord);
  const selected=choices.some(r=>r.id===previous)?previous:
    canCreate&&(previous===newBatchOption||!choices.length)?newBatchOption:
    choices.length===1?choices[0].id:'';
  select.innerHTML='<option value="">'+(choices.length?'관리번호 선택':date?'저장 시 자동 생성':'매입일을 선택하세요.')+'</option>'+
    choices.map(r=>'<option value="'+esc(r.id)+'">'+esc(r.code)+'</option>').join('')+
    (canCreate?'<option value="'+newBatchOption+'">새 매입관리번호 생성</option>':'');
  select.value=selected;
  select.required=choices.length>0;
}
function syncPricePrecision(){
  const fields=$('form').elements;
  const precision=fields.namedItem('pricePrecision');
  const decimal=fields.namedItem('priceMode').value==='소수';
  precision.closest('.field').hidden=!decimal;
  if(decimal&&!precision.value) precision.value='원래 망수 사용';
}
return {syncActionDates,syncContractEditor,fillContractDispatchQuantity,syncContractDispatchPurpose,syncContractReceiptAmount,syncOperatingExpenseItem,syncOperatingExpenseInvoice,productionBatchField,syncProductionProduct,syncProductionBasis,saleSourceId,syncLinkedProducer,syncSaleFields,syncContractProceedsAmount,contractProceedsExpected,syncContractFeeSale,syncContractProceedsFields,syncContractSaleFields,syncSaleQuantity,syncLoadFields,paymentAccountFields,syncPaymentPurchase,syncReceiptDate,syncReceiptDeduction,syncReceiptFreight,syncPaymentAmount,syncFeeRequirement,newBatchOption,syncPurchaseDate,syncPricePrecision,vars:{}};
}
