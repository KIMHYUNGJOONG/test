import {units} from './calculations.js';
import {timeInKorea,todayInKorea,esc,fmt,qty,won,sum,ungroup,group,editorHeading,action,table,empty,$} from './ui-common.js';

export function createContractBundleViews({beginEdit,getRecord,list,contractTypesForRecord,contractCalc,contractOrderOf,rlabel,contractOrderLabel,packedBoxQuantity,combinedLoadWhole}){
const contractBundleTitles={dispatch:'임가공 묶음 화물상차 등록',sale:'임가공 묶음 판매 등록',receipt:'임가공료 묶음 입금 등록'};
let contractBundleKind;
function contractBundleEditor(kind){
  contractBundleKind=kind;beginEdit();
  const sourceType={dispatch:'contractProduct',sale:'contractDispatch',receipt:'contractFee'}[kind];
  const available=kind==='dispatch'?'stock':kind==='sale'?'availableSale':'balance';
  const sources=list(sourceType).filter(row=>contractTypesForRecord(row,sourceType)&&contractCalc(row)[available]>0);
  const label=(name,caption,html)=>'<label class="field" for="contract-bundle-'+name+'">'+caption+html+'</label>';
  const common=(name,caption,type='text',attrs='')=>label(name,caption,'<input id="contract-bundle-'+name+
    '" name="'+name+'" type="'+type+'" '+attrs+'>');
  const choice=(name,caption,options)=>label(name,caption,'<select name="'+name+'" id="contract-bundle-'+name+'">'+
    options.map(([value,label])=>'<option value="'+esc(value)+'">'+esc(label)+'</option>').join('')+'</select>');
  const clients=[...new Set(sources.map(row=>contractOrderOf(row)?.client).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));
  const shared=kind==='dispatch'?choice('purpose','상차 목적',[['위탁판매','위탁판매'],['의뢰인 인도','의뢰인 인도']])+
    common('destination','위탁처','text',' required')+
    common('broker','위탁판매 중개인')+common('vehicle','차량번호'):
    kind==='sale'?choice('client','판매할 의뢰인',[(clients.length===1?[clients[0],clients[0]]:['','선택']),
      ...(clients.length===1?[]:clients.map(name=>[name,name]))])+common('buyer','실제 구매자')+
      choice('proceedsRecipient','판매대금 입금처',[['','미지정'],['공장','공장'],['의뢰인','의뢰인']])+
      common('rate','공통 속당 단가','text','inputmode="numeric" data-group')+
      common('commission','공통 수수료율 (%)','text','inputmode="decimal" data-group'):
    choice('method','입금방법',['계좌이체','현금','기타'].map(method=>[method,method]))+common('payer','입금자');
  const headers=kind==='dispatch'?['의뢰번호·생산자','생산번호','공장창고 재고','박스당 속 수','일반 박스','일반 낱속','샘플 박스','샘플 낱속']:
    kind==='sale'?['의뢰번호·생산자','상차번호','판매 가능 수량','박스당 속 수','판매 박스','낱속 수량','개별 단가','개별 수수료율']:
    ['의뢰번호·생산자','정산번호','미수금','이번 입금액'];
  const input=(key,row,caption,disabled=false,decimal=false)=>'<input data-group data-contract-line="'+key+'" aria-label="'+
    esc(rlabel(row)+' '+caption)+'" inputmode="'+(decimal?'decimal':'numeric')+'"'+(disabled?' disabled':'')+'>';
  const data=sources.map(row=>{
    const a=contractCalc(row), size=row.units||0;
    const base=['<span data-contract-source="'+esc(row.id)+'">'+esc(contractOrderLabel(row))+'</span>',esc(rlabel(row))];
    if(kind==='receipt') return [...base,won(a.balance),input('amount',row,'이번 입금액')];
    return [...base,packedBoxQuantity(a[available],size)+' · '+qty(a[available]),size?qty(size):'낱속만',
      input('boxes',row,kind==='dispatch'?'일반 박스':'판매 박스',!size),input('loose',row,'낱속 수량'),
      ...(kind==='dispatch'?[input('sampleBoxes',row,'샘플 박스',!size),input('sampleLoose',row,'샘플 낱속')]:
        [input('rate',row,'개별 속당 단가'),input('commission',row,'개별 수수료율',false,true)])];
  });
  $('form').innerHTML=editorHeading(contractBundleTitles[kind])+
    '<div class="dialog-body"><div class="alert" id="form-error" role="alert"></div><div class="fields">'+
    (kind==='sale'?'':'<div class="date-time-fields">')+common('date',kind==='dispatch'?'상차일':kind==='sale'?'판매일':'입금일','date','required value="'+esc(todayInKorea())+'"')+
    (kind==='sale'?'':common('time',kind==='dispatch'?'상차 시각':'입금 시각','time','value="'+esc(timeInKorea())+'"')+'</div>')+
    shared+common('memo','비고')+'</div>'+
    (data.length?'<p class="inline-note">'+(kind==='dispatch'?'같은 차량에 실을 일반 물량과 샘플 수량을 입력하세요.':
      kind==='sale'?'같은 의뢰인의 상차를 골라 판매 수량을 입력하세요. 비워 둔 개별 단가는 공통 단가를 사용합니다.':
      '정산번호별 입금액을 배분하세요. 각 미수금 범위에서 입력할 수 있습니다.')+'</p>'+
      '<div class="actions">'+action('contract-bundle-full','','전체 전량 적용')+'</div>'+table(headers,data):
      empty('묶음 등록할 대상이 없습니다.'))+'<output class="preview" id="preview"></output></div>'+
    '<div class="dialog-foot">'+action('close-editor','','취소')+'<button type="submit" class="primary"'+
    (data.length?'':' disabled')+'>저장</button></div>';
  syncContractBundle();
  $('editor').showModal();
}
function contractBundleRows(){
  return [...$('form').querySelectorAll('[data-contract-source]')].map(mark=>({
    row:getRecord(mark.dataset.contractSource), tr:mark.closest('tr')
  }));
}
function syncContractBundle(){
  const kind=contractBundleKind, fields=$('form').elements, handover=fields.namedItem('purpose')?.value==='의뢰인 인도';
  if(kind==='dispatch'){
    for(const key of ['destination','broker','vehicle']){
      const field=fields.namedItem(key);
      field.disabled=handover;field.closest('.field').hidden=handover;
    }
  }
  for(const {row,tr} of contractBundleRows()){
    if(kind==='sale') tr.hidden=contractOrderOf(row)?.client!==fields.namedItem('client').value;
    if(kind==='dispatch') for(const field of tr.querySelectorAll('[data-contract-line^="sample"]'))
      field.disabled=handover||(field.dataset.contractLine==='sampleBoxes'&&!row.units);
  }
  updateContractBundleTotal();
}
function contractBundleInput(){
  const form=$('form'), kind=contractBundleKind;
  const common=Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,value.trim()||undefined]));
  const lines=[];
  for(const {row,tr} of contractBundleRows()){
    if(tr.hidden) continue;
    const read=key=>{
      const field=tr.querySelector('[data-contract-line="'+key+'"]');
      return !field||field.disabled?'':ungroup(field.value).trim();
    };
    const whole=(key,caption)=>combinedLoadWhole(read(key)||'0',caption);
    const source=row.id;
    if(kind==='receipt'){
      const amount=whole('amount','이번 입금액');
      if(amount) lines.push({source,amount});
      continue;
    }
    const boxes=whole('boxes','박스 수'), loose=whole('loose','낱속 수량');
    if(kind==='dispatch'){
      const sampleBoxes=whole('sampleBoxes','샘플 박스 수'), sampleLoose=whole('sampleLoose','샘플 낱속 수량');
      if(boxes||loose) lines.push({source,kind:'일반상차',boxes,loose});
      if(sampleBoxes||sampleLoose) lines.push({source,kind:'샘플상차',boxes:sampleBoxes,loose:sampleLoose});
    }else if(boxes||loose){
      const rate=read('rate')||ungroup(common.rate), commission=read('commission')||ungroup(common.commission);
      lines.push({source,quantity:units({units:row.units,boxes,loose}),packageUnits:row.units||undefined,
        rate:rate?combinedLoadWhole(rate,'판매단가'):undefined,commission:commission||undefined});
    }
  }
  return {...common,kind,lines,method:kind==='dispatch'?'화물':common.method};
}
function updateContractBundleTotal(){
  try{
    const {kind,lines}=contractBundleInput();
    if(kind==='receipt') $('preview').textContent='정산 '+fmt(lines.length)+'건 · 입금 합계 '+won(sum(lines,'amount'));
    else if(kind==='sale'){
      $('preview').textContent='상차 '+fmt(lines.length)+'건 · 판매 수량 '+qty(sum(lines,'quantity'))+
        ' · 입력된 판매금액 '+won(lines.reduce((total,row)=>total+BigInt(row.quantity)*BigInt(row.rate??0),0n));
    }else{
      const packed=lines.map(row=>({...row,quantity:units({...row,units:getRecord(row.source).units})}));
      $('preview').textContent='총 박스 '+fmt(sum(packed,'boxes'))+'박스 · 상차 수량 '+qty(sum(packed,'quantity'))+
        ' · 샘플 '+qty(sum(packed.filter(row=>row.kind==='샘플상차'),'quantity'));
    }
  }catch(error){$('preview').textContent=error.message;}
}
function fillContractBundle(){
  for(const {row,tr} of contractBundleRows()){
    if(tr.hidden) continue;
    const a=contractCalc(row), kind=contractBundleKind;
    const field=key=>tr.querySelector('[data-contract-line="'+key+'"]');
    if(kind==='receipt'){field('amount').value=group(a.balance);continue;}
    const size=row.units||0;
    const sampleBoxes=Number(ungroup(field('sampleBoxes')?.disabled?'':field('sampleBoxes')?.value)||0);
    const sampleLoose=Number(ungroup(field('sampleLoose')?.disabled?'':field('sampleLoose')?.value)||0);
    const count=Math.max(0,(kind==='dispatch'?a.stock:a.availableSale)-(sampleBoxes*size+sampleLoose));
    field('boxes').value=size?group(Math.floor(count/size)):'';
    field('loose').value=group(size?count%size:count);
  }
  updateContractBundleTotal();
}
return {contractBundleEditor,syncContractBundle,contractBundleInput,updateContractBundleTotal,fillContractBundle};
}
