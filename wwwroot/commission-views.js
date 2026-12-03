import {qty,fmt,won,sum,ungroup,esc,action,table,editorHeading,$,todayInKorea} from './ui-common.js';
export function createCommissionViews({commissionGroupSales,commissionPayee,commissionPayeeKey,payeeLabel,receiptProducer,receiptPackaging,statusGroupButtons,notify,getState,getRecord,beginEdit}){
function commissionSaleKinds(sales){
  const samples=sales.filter(row=>{
    const load=getRecord(row.load);
    return load?.kind==='샘플상차'||load?.purpose==='샘플';
  }).length;
  const normal=sales.length-samples;
  if(sales.length===1) return samples?'샘플판매':'일반판매';
  return [normal&&'일반판매 '+fmt(normal)+'건',samples&&'샘플판매 '+fmt(samples)+'건'].filter(Boolean).join(' · ');
}
function commissionWorkUnits(sales){
  const sizes=new Set(sales.map(row=>{
    const load=getRecord(row.load);
    return getRecord(load?.production)?.units??load?.units;
  }));
  return [...sizes].sort((a,b)=>(a??0)-(b??0)).map(size=>size===undefined?'미등록':size?qty(size):'낱속만').join(' / ');
}
function commissionSaleQuantity(sales){
  const overridden=[...new Set(sales.filter(row=>row.packageUnits!==undefined&&row.packageUnits!==getRecord(row.load)?.units)
    .map(row=>row.packageUnits))];
  return qty(sum(sales,'quantity'))+' ('+receiptPackaging(sales)+')'+
    (overridden.length?' · 판매 규격 '+overridden.map(size=>size?qty(size)+'/박스':'낱속만').join(' / '):'');
}
function commissionGroupsPanel(sales,renderIndividual){
  const groups=['load','batch'].map(scope=>{
    const entries=new Map();
    for(const sale of sales){
      if(!(getState().calc[sale.id]?.commissionBalance>0)) continue;
      const id=scope==='load'?sale.load:getState().calc[sale.id].batchId;
      if(!id) continue;
      const payee=commissionPayeeKey(getRecord(sale.load),sale);
      const key=JSON.stringify([id,payee]);
      if(!entries.has(key)) entries.set(key,{id,payee,scope,selected:[]});
      entries.get(key).selected.push(sale.id);
    }
    return {key:scope,label:scope==='load'?'상차별':'매입관리번호별',entries:[...entries.values()]};
  });
  groups.push({key:'individual',label:'판매 건별',entries:sales});
  return '<p class="inline-note">같은 수수료 수령처의 미지급 판매를 묶습니다. 지급 등록에서 잔액과 배분 대상을 확인하세요.</p>'+
    statusGroupButtons('commission-scope',groups,(entries,key)=>key==='individual'?renderIndividual(entries):table(['관리번호','수수료 수령처','생산자','판매 구분','박스당 작업 속수','판매 속수·박스','판매금액','미지급 판매','미지급 합계','관리'],entries.map(entry=>{
      const sales=commissionGroupSales(getState().records,getState().calc,entry.scope,entry.id,entry.payee).filter(row=>entry.selected.includes(row.id));
      return [esc(getRecord(entry.id)?.code||'—'),esc(payeeLabel(entry.payee)||'미등록'),
        esc([...new Set(sales.map(receiptProducer))].join(' / ')),commissionSaleKinds(sales),commissionWorkUnits(sales),commissionSaleQuantity(sales),won(sum(sales.map(row=>getState().calc[row.id]),'gross')),fmt(sales.length)+'건',
        won(sum(sales.map(row=>getState().calc[row.id]),'commissionBalance')),
        action('commission-group',JSON.stringify(entry),'묶음 지급 등록','primary')];
    }),['관리번호','수수료 수령처','생산자','판매 구분','박스당 작업 속수','판매 속수·박스','판매금액','미지급 합계','관리']),'묶음 정산 기준');
}
function commissionGroupEditor(value, correction){
  const {scope,id,payee,selected}=JSON.parse(value);
  const state=getState();
  const choices=commissionGroupSales(state.records,state.calc,scope,id,payee);
  const corrections=correction?.rows||[];
  const currentPaid=new Map(corrections.map(row=>[row.sale,row.amount]));
  const choiceIds=new Set(choices.map(row=>row.id));
  const sales=correction?state.records.filter(row=>currentPaid.has(row.id)||choiceIds.has(row.id)).sort((a,b)=>a.date.localeCompare(b.date)||a.code.localeCompare(b.code,'ko',{numeric:true})):choices;
  if(!sales.length){notify('묶음에 남은 수수료가 없습니다.');return;}
  beginEdit();
  const form=$('form'), selectedIds=new Set(selected);
  const due=row=>state.calc[row.id].commissionBalance+(currentPaid.get(row.id)||0);
  const renderRows=rows=>'<div class="commission-allocation-table">'+table(['판매번호','생산자','판매 구분','박스당 작업 속수','판매 속수·박스','판매금액','미지급액','이번 지급액'],rows.map(row=>[
    esc(row.code),esc(receiptProducer(row)),commissionSaleKinds([row]),commissionWorkUnits([row]),commissionSaleQuantity([row]),
    won(state.calc[row.id].gross),won(due(row)),
    '<input data-allocation="'+row.id+'" aria-label="'+esc(row.code)+' 배분액" inputmode="numeric" value="'+
      esc(fmt(currentPaid.get(row.id)||0))+'">'
  ]))+'</div>';
  form.innerHTML=editorHeading(correction?'수수료 묶음 지급 정정':'위탁판매 수수료 묶음 지급')+
    '<div class="dialog-body"><div class="alert" id="form-error" role="alert"></div>'+
    '<p class="inline-note">'+esc((scope==='load'?'상차별':'매입관리번호별')+' · '+getRecord(id)?.code+' · '+(payeeLabel(payee)||'수령처 미등록'))+'</p>'+
    '<div class="fields"><label class="field">지급일<input type="date" name="date" value="'+esc(corrections[0]?.date||todayInKorea())+'" required></label>'+
    '<label class="field">지급방법<select name="method">'+['계좌이체','현금','기타'].map(method=>'<option'+(corrections[0]?.method===method?' selected':'')+'>'+method+'</option>').join('')+'</select></label>'+
    '<label class="field">지급금액<input name="amount" inputmode="numeric" data-group required></label>'+
    '<label class="field">비고<input name="memo" maxlength="1000" value="'+esc(corrections[0]?.memo||'')+'"></label>'+
    (correction?'':'<label class="field">정산 범위<select id="commission-range"><option value="selected">조회 결과만 지급</option><option value="all">그룹 전체 지급</option></select></label>')+
    '<label class="field">배분 방법<select id="commission-allocation-mode"><option value="auto">판매일 순 자동 배분</option><option value="manual"'+(correction?' selected':'')+'>판매별 직접 배분</option></select></label></div>'+
    '<div id="commission-allocation-rows"></div></div>'+
    '<div class="dialog-foot"><output class="preview" id="commission-group-preview" aria-live="polite"></output>'+(correction?action('cancel-commission-group',correction.id,'묶음 지급 취소','danger'):'')+action('close-editor','','닫기')+'<button class="primary" type="submit">저장</button></div>';
  const input=form.elements.namedItem('amount'), mode=$('commission-allocation-mode');
  let rows,total;
  const read=field=>{const value=ungroup(field.value);return /^[0-9]+$/.test(value)?BigInt(value):null;};
  const update=()=>{
    const value=read(input), manual=mode.value==='manual';
    const fields=[...form.querySelectorAll('[data-allocation]')];
    let remaining=value??0n, allocated=0n;
    const amounts=[];
    fields.forEach((field,index)=>{
      const balance=BigInt(due(rows[index]));
      if(!manual) field.value=fmt(remaining<balance?remaining:balance);
      field.readOnly=!manual;
      const applied=read(field);
      field.setCustomValidity(applied===null||applied>balance?'판매 미지급액 범위의 정수를 입력하세요.':'');
      allocated+=applied??0n;remaining-=applied??0n;
      amounts.push([rows[index].id,Number(applied??0n)]);
    });
    input.setCustomValidity(value===null||value<=0n||value>total||value>1000000000000n?'묶음 미지급 합계 이내로 입력하세요.':
      allocated!==value?'판매별 배분액 합계와 지급금액을 맞추세요.':'');
    form.dataset.commissionGroup=JSON.stringify({scope,id,payee,expected:rows.map(row=>[row.id,due(row)]),
      ...(correction?{correction:{id:correction.id,expected:corrections.map(row=>[row.id,row.revision]).sort()},selected:rows.map(row=>row.id)}:
        $('commission-range').value==='selected'?{selected:rows.map(row=>row.id)}:{}),...(manual?{allocations:amounts}:{})});
    $('commission-group-preview').textContent=(correction?'기존 지급 '+won(sum(corrections,'amount'))+' · ':'')+'배분 합계 '+won(allocated)+' · 지급 후 잔액 '+won(total-allocated);
  };
  const render=()=>{
    rows=correction||$('commission-range').value==='all'?sales:sales.filter(row=>selectedIds.has(row.id));
    total=rows.reduce((sum,row)=>sum+BigInt(due(row)),0n);
    input.value=fmt(correction?sum(corrections,'amount'):total);
    const outlet=$('commission-allocation-rows');
    outlet.innerHTML=renderRows(rows);
    const headings=[...outlet.querySelectorAll('th')].map(th=>th.textContent);
    outlet.querySelectorAll('tbody tr').forEach(row=>[...row.cells].forEach((cell,index)=>cell.dataset.label=headings[index]));
    update();
  };
  $('commission-range')?.addEventListener('change',render);
  mode.addEventListener('change',update);
  form.addEventListener('input',update,{signal:editorSignal(form)});
  render();
  $('editor').showModal();
}
let listener;
function editorSignal(){
  listener?.abort();
  const controller=new AbortController();
  listener=controller;
  $('editor').addEventListener('close',()=>controller.abort(),{once:true});
  return controller.signal;
}

return {commissionSaleKinds,commissionWorkUnits,commissionSaleQuantity,commissionGroupsPanel,commissionGroupEditor};
}
