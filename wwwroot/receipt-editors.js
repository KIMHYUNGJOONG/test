// 묶음 입금 등록·정정 편집기: 판매별 입금 배분, 화물비 공제, 묶음 입금 정정.
// Moved from app.js unchanged. app.js variables are read and written through V; app.js helpers arrive as deps.
import {$,editorHeading,esc,table,won,fmt,action,timeInKorea,empty,receiptDateDefault,ungroup,group,sum} from './ui-common.js';


export function createReceiptEditors({V,list,receiptProducer,preview,combinedLoadWhole,purchaseSaleKinds,matches,receiptLoadDate,receiptPackaging,parent}){
function editReceiptGroup(receipt){
  const members=list('receipt').filter(row=>row.receiptGroup===receipt.receiptGroup);
  V.editType='receiptGroupCorrection';V.editRecord=receipt;
  const form=$('form');
  form.innerHTML=editorHeading('묶음 입금 정정')+'<div class="dialog-body"><div class="alert" id="form-error" role="alert"></div>'+
    '<label class="field">정산일<input name="date" type="date" required value="'+esc(receipt.date)+'"></label>'+
    table(['판매번호','생산자','처리 구분','현재 금액','정정 금액','정정 후 미수금'],members.map(row=>[
      esc(V.records.get(row.sale)?.code||'—'),esc(receiptProducer(V.records.get(row.sale))),esc(row.method+(row.freightLoad?' · '+(V.records.get(row.freightLoad)?.code||''):'')),won(row.amount),
      '<input inputmode="numeric" data-group data-receipt-correction="'+esc(row.id)+'" data-revision="'+row.revision+'" required aria-label="'+esc((V.records.get(row.sale)?.code||'')+' '+row.method+' 정정 금액')+'" value="'+fmt(row.amount)+'">',
      '<output data-receipt-balance="'+esc(row.sale)+'"></output>'
    ]))+'<p class="inline-note">0원을 입력한 행은 정정 시 삭제됩니다.</p></div>'+
    '<div class="dialog-foot"><output class="preview receipt-summary" id="receipt-group-totals" aria-live="polite"></output>'+
    action('close-editor','','취소')+'<button class="primary" type="submit">정정 저장</button></div>';
  preview();
  if(!$('editor').open) $('editor').showModal();
}
function receiptGroupChanges(form){
  return [...form.querySelectorAll('[data-receipt-correction]')].map(el=>{
    return {id:el.dataset.receiptCorrection,revision:Number(el.dataset.revision),amount:combinedLoadWhole(el.value||'0','정정 금액')};
  });
}
function combinedReceiptEditor(groupId){
  V.editType='combinedReceipts'; V.editRecord=null; V.feeOnly=false; V.invoiceOnly='';
  const kind=purchaseSaleKinds.includes(groupId)?groupId:null;
  const sales=list('sale').filter(r=>V.state.calc[r.id]?.balance>0&&
    (kind?r.kind===kind&&matches(r):groupId?r.saleGroup===groupId:matches(r)))
    .sort((a,b)=>a.date.localeCompare(b.date)||a.code.localeCompare(b.code,'ko',{numeric:true}));
  $('form').innerHTML=editorHeading('묶음 입금 등록')+
    '<div class="dialog-body"><div class="alert" id="form-error" role="alert"></div><div class="fields">'+
    '<div class="date-time-fields"><div class="field"><label for="bulk-receipt-date">입금일</label><input type="date" id="bulk-receipt-date" name="date" required></div>'+
    '<div class="field"><label for="bulk-receipt-time">입금 시각 (선택)</label><input type="time" id="bulk-receipt-time" name="time" value="'+esc(timeInKorea())+'"></div></div>'+
    '<div class="field"><label for="bulk-receipt-method">입금방법</label><select id="bulk-receipt-method" name="method">'+
    '<option selected>계좌이체</option><option>현금</option><option>기타</option></select></div>'+
    '<div class="field"><label for="bulk-payer">입금자 이름</label><input id="bulk-payer" name="payer" maxlength="1000"></div>'+
    '<div class="field"><label for="bulk-receipt-note">비고</label><input id="bulk-receipt-note" name="memo" maxlength="1000"></div>'+
    '<div class="field"><label for="bulk-payer-differs">구매자와 다름</label><input type="checkbox" id="bulk-payer-differs" name="payerDiffers" class="receipt-check"></div>'+
    '<div class="field"><label for="bulk-receipt-amount">실제 입금 합계</label><input id="bulk-receipt-amount" inputmode="numeric" data-group></div></div>'+
    '<details><summary>입금 전 화물비 공제</summary><div class="fields"><label class="field">공제 적용 판매<select id="bulk-deduct-sale"></select></label>'+
    '<label class="field">화물 운행<select id="bulk-deduct-load"></select></label><label class="field">공제액<input id="bulk-deduct-amount" inputmode="numeric" data-group></label></div></details>'+ 
    '<p class="inline-note">입금할 판매를 선택하세요. 금액을 입력해 판매일이 빠른 순서로 배분하거나, 건별로 직접 금액을 입력할 수 있습니다.</p>'+
    '<div class="actions">'+action('allocate-receipts','','입금 합계 배분')+action('allocate-receipts','full','선택 잔액 전액 적용')+'</div>'+
    (sales.length?table(['선택','판매번호','생산자','상차일','판매일','판매 박스','속당 판매단가','미수 잔액','이번 입금액'],sales.map(r=>[
      '<input type="checkbox" class="receipt-check" data-receipt-select="'+esc(r.id)+'" aria-label="'+esc(r.code)+' 선택"'+(groupId?' checked':'')+'>',
      esc(r.code),esc(receiptProducer(r)),esc(receiptLoadDate(r)),esc(r.date),receiptPackaging([r]),won(r.rate),won(V.state.calc[r.id].balance),
      '<input inputmode="numeric" data-group data-receipt-amount="'+esc(r.id)+'" aria-label="'+esc(r.code)+' 입금액"><small data-receipt-line-summary="'+esc(r.id)+'"></small>'
    ])):empty('미수 잔액이 남은 판매 건이 없습니다.'))+
    '<div class="preview receipt-bulk-summary" id="bulk-receipt-preview" aria-live="polite"></div></div><div class="dialog-foot">'+
    action('close-editor','','취소')+'<button type="submit" class="primary">묶음 입금 저장</button></div>';
  updateCombinedReceipt();
  $('editor').showModal();
}
function combinedReceiptRows(){
  const selected=new Set([...$('form').querySelectorAll('[data-receipt-select]:checked')].map(el=>el.dataset.receiptSelect));
  return [...$('form').querySelectorAll('[data-receipt-amount]')].filter(el=>selected.has(el.dataset.receiptAmount));
}
function updateCombinedReceipt(){
  const rows=combinedReceiptRows();
  const date=$('bulk-receipt-date');
  const saleSelect=$('bulk-deduct-sale'), loadSelect=$('bulk-deduct-load');
  const saleValue=saleSelect.value, loadValue=loadSelect.value;
  const options=(first,values,label)=>'<option value="">'+first+'</option>'+values.map(row=>'<option value="'+esc(row.id)+'">'+esc(label(row))+'</option>').join('');
  saleSelect.innerHTML=options('공제 없음',rows.map(el=>V.records.get(el.dataset.receiptAmount)),row=>row.code);
  saleSelect.value=saleValue;
  const sale=V.records.get(saleSelect.value), batchId=sale&&parent(sale)?.id, loads=list('load');
  const owners=new Set(loads.filter(row=>parent(row)?.id===batchId).map(row=>V.state.calc[row.id]?.freightSourceId));
  loadSelect.innerHTML=options('운행 선택',sale?loads.filter(row=>(owners.has(row.id)||parent(row)?.id===batchId)&&V.state.calc[row.id]?.freightBalance>0):[],
    row=>row.code+' · '+won(V.state.calc[row.id].freightBalance));
  loadSelect.value=loadValue;
  if(!saleSelect.value||!loadSelect.value) $('bulk-deduct-amount').value='';
  const latest=rows.map(el=>V.records.get(el.dataset.receiptAmount).date).sort().at(-1)||'';
  const suggested=receiptDateDefault(latest);
  if(!date.value||date.value===date.dataset.suggested) date.value=suggested;
  date.dataset.suggested=suggested;
  date.min=latest;
  const remaining=rows.reduce((total,el)=>total+BigInt(V.state.calc[el.dataset.receiptAmount].balance),0n);
  let entered=0n;
  for(const el of rows){
    const value=ungroup(el.value).trim();
    if(/^\d+$/.test(value)) entered+=BigInt(value);
  }
  const freight=bulkFreightDeduction();
  for(const output of $('form').querySelectorAll('[data-receipt-line-summary]')){
    const row=rows.find(el=>el.dataset.receiptAmount===output.dataset.receiptLineSummary);
    const amount=row&&ungroup(row.value).trim(), deduction=row&&freight?.sale===row.dataset.receiptAmount?BigInt(freight.amount):0n;
    output.textContent=row?(deduction?'화물비 공제 '+won(deduction)+' · ':'')+
      '남은 미수금 '+won(BigInt(V.state.calc[row.dataset.receiptAmount].balance)-deduction-(/^[0-9]+$/.test(amount)?BigInt(amount):0n)):'';
  }
  const offset=BigInt(freight?.amount||0);
  $('bulk-receipt-preview').innerHTML='<p>선택 박스 합계 '+receiptPackaging(rows.map(el=>V.records.get(el.dataset.receiptAmount)))+'</p><dl>'+
    [['선택한 미수금',remaining],['실제 통장 입금',entered],['화물비 공제',offset],['정산 합계',entered+offset],['남은 미수금',remaining-entered-offset]]
      .map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+won(value)+'</dd></div>').join('')+'</dl>';
}
function bulkFreightDeduction(){
  const sale=$('bulk-deduct-sale').value, freightLoad=$('bulk-deduct-load').value, raw=ungroup($('bulk-deduct-amount').value);
  return sale&&freightLoad&&/^[0-9]+$/.test(raw)&&Number.isSafeInteger(Number(raw))&&Number(raw)>0?{sale,freightLoad,amount:Number(raw)}:null;
}
function allocateCombinedReceipts(full){
  const rows=combinedReceiptRows();
  if(!rows.length) throw new Error('입금할 판매를 선택하세요.');
  const freight=bulkFreightDeduction();
  const due=rows.reduce((total,el)=>total+BigInt(V.state.calc[el.dataset.receiptAmount].balance),0n)-BigInt(freight?.amount||0);
  let amount=full?due:BigInt(combinedLoadWhole($('bulk-receipt-amount').value,'실제 입금 합계'));
  if(amount<0n||(!freight&&amount===0n)||amount>due) throw new Error('실제 입금 합계는 선택한 판매의 미수 잔액 이내로 입력하세요.');
  if(full) $('bulk-receipt-amount').value=group(due);
  for(const el of rows){
    const balance=BigInt(V.state.calc[el.dataset.receiptAmount].balance)-BigInt(freight?.sale===el.dataset.receiptAmount?freight.amount:0);
    if(balance<0n) throw new Error('공제액이 해당 판매의 미수 잔액을 초과합니다.');
    const applied=amount>balance?balance:amount;
    el.value=applied?group(applied):'';
    amount-=applied;
  }
  updateCombinedReceipt();
}
function combinedReceiptInput(form){
  const value=key=>form.elements.namedItem(key).value.trim();
  const lines=combinedReceiptRows().map(el=>({sale:el.dataset.receiptAmount,
    amount:combinedLoadWhole(el.value.trim()||'0','이번 입금액')})).filter(line=>line.amount>0);
  const freightDeduction=bulkFreightDeduction();
  if($('bulk-deduct-sale').value&&!freightDeduction) throw new Error('화물 운행과 공제액을 확인하세요.');
  if(!lines.length&&!freightDeduction) throw new Error('입금할 판매를 선택하고 입금액을 입력하세요.');
  const total=ungroup($('bulk-receipt-amount').value).trim();
  if(total&&BigInt(combinedLoadWhole(total,'실제 입금 합계'))!==sum(lines,'amount'))
    throw new Error('실제 입금 합계와 건별 입금액 합계가 일치해야 합니다.');
  return {date:value('date'),time:value('time'),method:value('method'),payer:value('payer'),memo:value('memo'),
    payerDiffers:form.elements.namedItem('payerDiffers').checked?'다름':undefined,lines,freightDeduction};
}
return {editReceiptGroup,receiptGroupChanges,combinedReceiptEditor,updateCombinedReceipt,allocateCombinedReceipts,combinedReceiptInput,vars:{}};
}
