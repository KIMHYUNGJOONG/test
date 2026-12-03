import {$,editorHeading,action,esc,fmt} from './ui-common.js';
export function renderStaffRecords(rows,{type,from,to},{table,esc,qty,won,empty,schema}){
  if(from&&to&&from>to) return empty('종료일은 시작일과 같거나 이후여야 합니다.');
  const filtered=rows.filter(row=>(!type||row.type===type)&&(!from||row.date>=from)&&(!to||row.date<=to));
  return filtered.length?table(['등록번호','업무','일자','수량','단가'],filtered.map(row=>[
    esc(row.code),esc(schema[row.type].label),esc(row.date),qty(row.quantity),row.rate===undefined?'—':won(row.rate)
  ]),true):empty('조건에 맞는 내 등록 내역이 없습니다.');
}
export function renderTripDetail(row,loads,{table,esc,qty,won,fmt,sum,action}){
  const lead=loads.find(entry=>!entry.freightOwner&&entry.freightRequired==='지급 필요')||
    loads.find(entry=>!entry.freightOwner)||row;
  return '<p class="inline-note">'+esc(row.date)+' · '+esc(row.vehicle||'차량 미입력')+' · '+esc(row.destination||'하차지 미입력')+'</p>'+
    '<p><strong>'+fmt(loads.length)+'건 · '+fmt(sum(loads,'boxes'))+'박스 + 낱속 '+qty(sum(loads,'loose'))+'</strong></p>'+
    '<p>화물비 기준 상차 '+esc(lead.code)+' · '+(lead.freightRequired==='지급 필요'?won(lead.freightCost):'지급 불필요')+'</p>'+
    table(['상차번호','상차 시각','목적','박스','낱속'],loads.map(entry=>[
      action('view',entry.id,entry.code),esc(entry.time||'미입력'),esc(entry.purpose),fmt(entry.boxes),qty(entry.loose)
    ]),true);
}

export function createFreightReceiptViews({list,getRecord,notify,beginEdit,preview}){
function freightReceiptPair(row){
  if(row?.type!=='receipt') return null;
  if(!row.receiptGroup) return row.method==='화물비 상계'?{cash:null,offset:row}:null;
  const members=list('receipt').filter(item=>item.receiptGroup===row.receiptGroup&&item.sale===row.sale);
  const cash=members.filter(item=>item.method!=='화물비 상계'), offset=members.filter(item=>item.method==='화물비 상계');
  const chosenOffset=row.method==='화물비 상계'?row:offset[0];
  if(!chosenOffset) return null;
  return {cash:row.method!=='화물비 상계'?row:cash.length===1?cash[0]:null,offset:chosenOffset,candidates:offset,cashCandidates:cash};
}
function freightReceiptCorrection(row,pickedCash,pickedOffset){
  const pair=freightReceiptPair(row);
  if(!pair) return notify('입금·상계 연결 내역을 확인하세요.');
  const offset=pair.candidates?.find(item=>item.id===pickedOffset)||pair.offset;
  const cash=pickedCash===undefined?pair.cash:pair.cashCandidates?.find(item=>item.id===pickedCash);
  beginEdit(cash||offset);
  const form=$('form');
  form.dataset.freightCorrection=JSON.stringify({cashId:cash?.id,offsetId:offset.id,cashRevision:cash?.revision,offsetRevision:offset.revision});
  form.innerHTML=editorHeading('입금·화물비 상계 정정')+'<div class="dialog-body"><div class="alert" id="form-error" role="alert"></div>'+
    '<p class="inline-note">'+esc(getRecord(offset.sale)?.code+' · '+getRecord(offset.freightLoad)?.code)+'</p>'+
    ((pair.cashCandidates?.length||0)>1?'<label class="field">함께 정정할 입금<select id="correction-cash-choice"><option value="">상계만 정정</option>'+
      pair.cashCandidates.map(item=>'<option value="'+esc(item.id)+'"'+(cash?.id===item.id?' selected':'')+'>'+esc(item.date+' · '+fmt(item.amount)+'원')+'</option>').join('')+'</select></label>':'')+
    ((pair.candidates?.length||0)>1?'<label class="field">정정할 상계<select id="correction-offset-choice">'+pair.candidates.map(item=>
      '<option value="'+esc(item.id)+'"'+(offset.id===item.id?' selected':'')+'>'+esc(item.date+' · '+fmt(item.amount)+'원')+'</option>').join('')+'</select></label>':'')+
    '<div class="fields"><label class="field">정산일<input type="date" name="date" value="'+esc(cash?.date||offset.date)+'" required></label>'+ 
    (cash?'<label class="field">통장 실제 입금액<input name="cashAmount" inputmode="numeric" data-group required value="'+fmt(cash.amount)+'"></label>':'')+
    '<label class="field">화물비 상계액<input name="offsetAmount" inputmode="numeric" data-group required value="'+fmt(offset.amount)+'"></label></div>'+
    '<p class="inline-note">상계액을 0원으로 정정하면 연결된 상계가 취소되고 화물비 잔액을 다시 계산합니다.</p>'+
    '<output class="preview" id="freight-correction-preview" aria-live="polite"></output></div>'+
    '<div class="dialog-foot">'+action('close-editor','','취소')+'<button class="primary" type="submit">정정 저장</button></div>';
  for(const id of ['correction-cash-choice','correction-offset-choice'])
    $(id)?.addEventListener('change',()=>freightReceiptCorrection(row,$('correction-cash-choice')?.value,$('correction-offset-choice')?.value));
  if(!$('editor').open)$('editor').showModal();preview();
}
return {freightReceiptPair,freightReceiptCorrection};
}

export const displayDateTime=(date,time)=>[date,time].filter(Boolean).join(' · ')||'—';

export function expenseInPeriod(row,{from,to},basis){
  if(basis==='billing'&&!row.billingDate&&row.billingMonth){
    return (!from||row.billingMonth>=from.slice(0,7))&&(!to||row.billingMonth<=to.slice(0,7));
  }
  const date=basis==='billing'?row.billingDate||row.date:row.date;
  return (!from||date>=from)&&(!to||date<=to);
}
