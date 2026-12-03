import {esc,qty,fmt,group,won,sum,action,$} from './ui-common.js';
export function createDocumentViews({getRecord,getCalc,companyProfile,companyPrintBrand,parent,receiptProducer,notify}){
function loadPrintSignatures(includeLoadingSignature=false){
  return '<section class="load-print-signatures" aria-label="담당자 확인">'+
    ['상차지 담당자 확인','하차지 담당자 확인'].map((title,index)=>{
      const profile=companyProfile(), contact=profile?.loadingContact;
      const signed=includeLoadingSignature&&index===0;
      // Only a signature registered in 회사등록 is printed.
      const signature=signed&&profile?.attachment?'/api/company-signature':'';
      return (
      '<div class="load-print-signature"><h2>'+title+'</h2>'+
      '<div class="load-print-signature-name"><span>담당자 이름</span><span>'+(signed?esc(contact||''):'')+'</span></div>'+
      '<div class="load-print-signature-mark"><span>서명</span>'+
      (signature?'<img class="load-manager-signature" src="'+signature+'" alt="상차지 담당자 서명">':'')+'</div></div>');
    }).join('')+'</section>';
}
// 상차 명세서 (간략·상세) share one layout: title bar, summary strip, load table with a totals row, signatures.
const distinct=values=>[...new Set(values.map(value=>String(value??'').trim()).filter(Boolean))];
function loadTotals(loads){
  return {count:loads.length,boxes:sum(loads,'boxes'),loose:sum(loads,'loose'),
    quantity:sum(loads.map(row=>({quantity:getCalc(row.id)?.quantity})),'quantity')};
}
function loadDateTime(loads){
  const dates=distinct(loads.map(row=>row.date)).sort(), times=distinct(loads.map(row=>row.time)).sort();
  const time=!times.length?'시각 미입력':times.length===1?times[0]:times[0]+' ~ '+times.at(-1);
  return dates.join(', ')+' · '+time;
}
function loadDocument(kind,loads,body){
  const totals=loadTotals(loads);
  const tiles=[
    ['상차 일시',loadDateTime(loads)],
    ['차량번호',distinct(loads.map(row=>row.vehicle)).join(', ')||'미입력'],
    ['총 박스 수량',fmt(totals.boxes)+'박스'+(totals.loose?' + 낱속 '+qty(totals.loose):'')],
    ['총 속수',qty(totals.quantity)]
  ];
  return '<article class="load-doc load-doc-'+(kind==='간략'?'brief':'detail')+'">'+
    '<header class="load-doc-head"><h1>상차 명세서<span class="load-doc-badge">'+kind+'</span></h1>'+
    '<div class="load-doc-brand">'+companyPrintBrand()+'<p>상차 '+fmt(totals.count)+'건</p></div></header>'+
    '<dl class="load-doc-summary">'+tiles.map(([label,value],index)=>
      '<div'+(index===tiles.length-1?' class="load-doc-total"':'')+'><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>'+
    body+loadPrintSignatures(true)+'</article>';
}
// columns: {label, cell(row) → HTML, num?, total?: 'boxes'|'loose'|'quantity'}; the totals row starts at the first total column.
function loadDocTable(columns,loads){
  const totals=loadTotals(loads), first=columns.findIndex(column=>column.total);
  const totalText={boxes:fmt(totals.boxes)+'박스',loose:qty(totals.loose),quantity:qty(totals.quantity)};
  const cell=(tag,column,html)=>'<'+tag+(column.num?' class="num"':column.code?' class="code"':'')+'>'+html+'</'+tag+'>';
  return '<table class="load-doc-table"><thead><tr>'+columns.map(column=>cell('th',column,column.label).replace('<th','<th scope="col"')).join('')+
    '</tr></thead><tbody>'+loads.map((row,index)=>'<tr>'+columns.map(column=>cell('td',column,column.cell(row,index))).join('')+'</tr>').join('')+
    '</tbody><tfoot><tr><th scope="row" colspan="'+first+'">합계</th>'+
    columns.slice(first).map(column=>cell('td',column,column.total?esc(totalText[column.total]):'')).join('')+'</tr></tfoot></table>';
}
function quantityColumns(loads){
  return [
    {label:'박스당 속수',num:true,cell:row=>esc(qty(row.units))},
    {label:'상차 박스',num:true,total:'boxes',cell:row=>esc(fmt(row.boxes)+'박스')},
    ...(loads.some(row=>Number(row.loose)>0)?[{label:'낱속',num:true,total:'loose',cell:row=>row.loose?esc(qty(row.loose)):'—'}]:[]),
    {label:'속수 합계',num:true,total:'quantity',cell:row=>'<strong>'+esc(qty(getCalc(row.id)?.quantity))+'</strong>'}
  ];
}
function compactLoadPrintContent(loads){
  return loadDocument('간략',loads,loadDocTable([
    {label:'순번',num:true,cell:(row,index)=>String(index+1)},
    {label:'상차 시각',cell:row=>esc(row.date+' '+(row.time||'시각 미입력'))},
    ...quantityColumns(loads)
  ],loads));
}
function detailedLoadPrintContent(loads){
  const manyDates=distinct(loads.map(row=>row.date)).length>1;
  const columns=[
    {label:'상차번호',code:true,cell:row=>esc(row.code)},
    {label:'매입관리번호',code:true,cell:row=>esc(parent(row)?.code||'—')},
    {label:'상차 시각',code:true,cell:row=>esc(row.time||'미입력')+(manyDates?'<small>'+esc(row.date)+'</small>':'')},
    {label:'품목',cell:row=>esc(getRecord(row.production)?.product||'—')},
    {label:'생산자',cell:row=>esc(receiptProducer(row)||'—')},
    {label:'전달처',cell:row=>esc(row.destination||'—')+(row.purpose?'<small>'+esc(row.purpose)+'</small>':'')},
    ...quantityColumns(loads)
  ];
  const owner=loads.find(row=>row.freightCost!==undefined||row.freightRequired==='지급 불필요');
  const info=[
    ['상차 구분',distinct(loads.map(row=>row.kind)).join(', ')],
    ['전달 방법',distinct(loads.map(row=>row.method)).join(', ')],
    ['위탁판매 중개인',distinct(loads.map(row=>row.broker)).join(', ')],
    ['샘플상차 시점',distinct(loads.map(row=>row.sampleTiming)).join(', ')],
    ['택배회사',distinct(loads.map(row=>row.carrier)).join(', ')],
    ['송장번호',distinct(loads.map(row=>row.trackingNumber)).join(', ')],
    ['화물차 중량',distinct(loads.map(row=>row.freightWeightClass||(row.freightWeight?group(row.freightWeight)+' kg':''))).join(', ')],
    ['공동화물 대표 상차',distinct(loads.map(row=>getRecord(row.freightOwner)?.code)).join(', ')],
    ['화물비',!owner?'':owner.freightRequired==='지급 불필요'?'지급 불필요':won(owner.freightCost)]
  ].filter(([,value])=>value);
  const memos=loads.filter(row=>row.memo);
  return loadDocument('상세',loads,loadDocTable(columns,loads)+
    (info.length?'<h2>운송 정보</h2><dl class="load-doc-info">'+info.map(([label,value])=>
      '<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>':'')+
    (memos.length?'<h2>비고</h2><ul class="load-doc-notes">'+memos.map(row=>
      '<li>'+(loads.length>1?'<strong>'+esc(row.code)+'</strong> ':'')+esc(row.memo)+'</li>').join('')+'</ul>':''));
}
function printDocument(content,title,documentId){
  document.getElementById('pdf-actions-dialog')?.remove();
  const panel=document.createElement('dialog');
  panel.id='pdf-actions-dialog';panel.setAttribute('aria-labelledby','pdf-actions-title');
  panel.innerHTML='<div class="dialog-head"><h2 id="pdf-actions-title">'+esc(title)+'</h2></div>'+
    '<div class="dialog-body"><p role="status">PDF 파일을 받거나 인쇄 미리보기를 열 수 있습니다.</p></div>'+
    '<div class="dialog-foot"><button class="secondary" data-close>닫기</button><button class="secondary" data-preview>인쇄 미리보기</button>'+
    '<button class="primary" data-download>PDF 다운로드</button></div>';
  document.body.append(panel);
  panel.addEventListener('close',()=>panel.remove(),{once:true});
  panel.querySelector('[data-close]').onclick=()=>panel.close();
  panel.querySelector('[data-preview]').onclick=()=>{
    const preview=window.open('','_blank');
    if(!preview){panel.querySelector('[role=status]').textContent='인쇄 미리보기를 열 수 없습니다. PDF 다운로드는 그대로 사용할 수 있습니다.';return;}
    preview.opener=null;
    const stylesheet=esc(new URL('/style.css',location.href).href);
    const previewHtml=content.replace(/src="(\/api\/company-signature)"/g,
      (_,path)=>'src="'+esc(new URL(path,location.href).href)+'"');
    preview.document.open();
    preview.document.write('<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
      '<title>'+esc(title)+'</title><link rel="stylesheet" href="'+stylesheet+'"></head><body class="print-preview-page">'+
      '<header class="print-menu"><button id="preview-print" class="primary">인쇄</button></header><div id="load-print">'+previewHtml+'</div></body></html>');
    preview.document.close();
    preview.document.getElementById('preview-print').onclick=()=>preview.print();
  };
  const button=panel.querySelector('[data-download]'), status=panel.querySelector('[role=status]');
  button.onclick=async()=>{
    button.disabled=true;status.textContent='PDF 대기 중';
    const job=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    let running=true;
    const timer=setInterval(async()=>{
      if(!panel.open) return;
      try{
        const response=await fetch('/api/print-status?job='+job,{cache:'no-store'});
        if(response.ok&&(await response.json().catch(()=>({}))).state==='rendering'&&running) status.textContent='PDF 생성 중';
      }catch{}
    },500);
    try{
      const response=await fetch('/api/print.pdf',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(documentId?{documentId,job}:{html:content,title,job})});
      if(!response.ok) throw new Error((await response.json().catch(()=>({}))).error||'PDF를 생성하지 못했습니다 (HTTP '+response.status+').');
      if(!panel.open) return;
      const blob=await response.blob();
      if(!panel.open) return;
      const url=URL.createObjectURL(blob), link=document.createElement('a'), openLink=document.createElement('a');
      openLink.href=url;openLink.target='_blank';openLink.rel='noopener';openLink.textContent='PDF 열기';
      link.href=url;link.download=title.replace(/[\\/:*?"<>|]/g,'-')+'.pdf';link.textContent='파일 저장';
      running=false;status.replaceChildren('PDF 생성 완료 · ',openLink,' · ',link);button.textContent='PDF 다시 생성';
      panel.addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});
    }catch(error){status.textContent=error.message;button.textContent='다시 시도';}
    finally{running=false;clearInterval(timer);button.disabled=false;}
  };
  panel.showModal();
}
function loadPrintActions(row){
  return action('print-load',row.id,'상세 PDF')+action('print-load-compact',row.id,'간략 PDF');
}
return {printDocument,loadPrintActions,detailedLoadPrintContent,compactLoadPrintContent,loadPrintSignatures};
}
