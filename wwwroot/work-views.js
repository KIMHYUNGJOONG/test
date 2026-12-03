// 근무일지 화면: 월간 근무표, 근무 기간별·근로자별 급여, 급여근로자 근무표와 통계.
// Moved from app.js unchanged; app.js state is read through S() (current state) and R() (records by id).
import {schema} from './schema.js';
import {calendarPayroll,consecutiveWorkPeriods,calendarPayrollReview,calendarWorkerKey,workCalendarCopyCandidates,
  salariedAttendanceStatistics,workShiftSlots,payrollSelectionVersion} from './calculations.js';
import {createPayrollViews,workMonthRange} from './payroll-views.js';
import {$,esc,fmt,won,sum,empty,table,action} from './ui-common.js';

export function createWorkViews({getState:S,getRecords:R,list,notify,api,refresh,render,printDocument,companyName,periodOptions}){
let workCalendarMonth, workCalendarDate;
let payrollRange;
// Worker "brush" for the monthly table: a worker id, ERASE, or '' (off: use each cell's own select and checkbox).
const ERASE='__erase';
let workBrush='';
const openPayWorkers=new Set();
// 지급 처리 target: one work day ('day') or a from–to range ('range', follows the 집계 range until edited there).
let payTarget='range', payDay='', payApplyRange;
const {workPayStatus,workPayDates,workPayPeriods,workPayReport,workShiftTimeLabel,workPeriodPayDocument,workerPayDocument}=
  createPayrollViews({getRecords:()=>S().records});
function printWorkPay(byWorker=false){
  const month=workCalendarMonth??S().today.slice(0,7);
  const range=byWorker?payrollRange:workMonthRange(month);
  if(!range?.from||!range.to||range.from>range.to){
    notify('시작일과 종료일을 올바르게 선택하세요.');
    return;
  }
  const html=byWorker?workerPayDocument(range,companyName()):workPeriodPayDocument(range,companyName());
  if(!html){notify('선택한 기간에 출력할 근무 또는 급여 내역이 없습니다.');return;}
  const period=range.from===range.to?range.from:range.from+' ~ '+range.to;
  printDocument(html,byWorker?'근로자별 급여 '+period:'근무 기간별 급여 '+month);
}
function updateWorkPay(){
  const report=$('work-pay-report');
  if(!report) return;
  report.innerHTML=workPayReport(payrollRange,undefined,openPayWorkers);
  syncWorkPayRangeButtons();
  updatePayApplySummary();
  const month=workCalendarMonth??S().today.slice(0,7);
  const range=workMonthRange(month);
  $('work-pay-periods').innerHTML=workPayPeriods(range);
  const rows=calendarPayroll(S().records,range.from,range.to);
  for(const cell of document.querySelectorAll('[data-work-pay-date]')){
    cell.innerHTML=workPayStatus(rows.filter(row=>row.date===cell.dataset.workPayDate));
  }
  const brush=$('work-brush');
  if(brush) brush.outerHTML=workBrushBar();
}
function workCalendarNames(){
  return list('workCalendarWorker').sort((a,b)=>a.name.localeCompare(b.name,'ko',{numeric:true}));
}
// Each listed worker gets one of 8 colours (by list order) so the month reads at a glance.
function workerColor(entry){
  if(!entry) return '';
  const index=workCalendarNames().findIndex(worker=>worker.id===entry.workerId);
  return index<0?'worker-color-x':'worker-color-'+index%8;
}
// 집계 기간 chips: 전체 · 이번 달 · 지난 달 · 최근 3개월 · 올해 (as on the other lists), then the two halves of the
// month shown in the 월간 근무표. 전체 runs from the first to the last recorded work day.
function workPayQuickRanges(){
  const days=list('workCalendarEntry').map(row=>row.date).filter(Boolean).sort();
  const today=S().today;
  const periods=periodOptions().map(([label,from,to])=>label==='전체'?[label,days[0]||today,days.at(-1)||today]:[label,from,to]);
  const {from,to}=workMonthRange(workCalendarMonth??today.slice(0,7));
  if(!from) return periods;
  const month=Number(from.slice(5,7))+'월 ';
  return [...periods,[month+'1~15일',from,from.slice(0,8)+'15',true],[month+'16일~말일',from.slice(0,8)+'16',to,true]];
}
function workPayQuickButtons(){
  return workPayQuickRanges().map(([label,from,to,half])=>(half&&label.endsWith('1~15일')?'<span class="period-sep" aria-hidden="true"></span>':'')+
    '<button type="button" class="period-chip'+(half?' is-half':'')+'" data-action="set-work-pay-range" data-value="'+
    from+'|'+to+'" aria-pressed="'+(payrollRange?.from===from&&payrollRange?.to===to)+'">'+label+'</button>').join('');
}
function syncWorkPayRangeButtons(){
  for(const button of document.querySelectorAll('[data-action="set-work-pay-range"]')){
    button.setAttribute('aria-pressed',String(button.dataset.value===payrollRange?.from+'|'+payrollRange?.to));
  }
}
function workBrushBar(){
  const month=workCalendarMonth??S().today.slice(0,7), {from,to}=workMonthRange(month);
  const counts=new Map();
  for(const row of list('workCalendarEntry')){
    if(row.date<from||row.date>to||row.attendance==='미체크'||!row.workerId) continue;
    counts.set(row.workerId,(counts.get(row.workerId)||0)+1);
  }
  const workers=workCalendarNames();
  const chip=(value,label,extra,cls)=>'<button type="button" class="work-brush-chip '+cls+'" data-action="set-work-brush" data-value="'+esc(value)+
    '" aria-pressed="'+(workBrush===value)+'">'+label+extra+'</button>';
  const hint=!workBrush?'근로자를 고른 뒤 표의 칸을 클릭하거나 끌어서 한 번에 채우세요. 같은 근로자 칸을 다시 클릭하면 체크가 풀립니다.':
    workBrush===ERASE?'지우개: 클릭하거나 끌어서 지나간 칸을 비웁니다.':
    esc(R().get(workBrush)?.name||'')+' 선택됨 · 칸을 클릭하거나 끌면 이름이 들어가고 근무로 체크됩니다.';
  return '<div class="work-brush" id="work-brush" role="toolbar" aria-label="근로자 빠른 입력"><span class="work-brush-title">빠른 입력</span>'+
    (workers.length?workers.map((worker,index)=>chip(worker.id,'<span class="work-brush-dot" aria-hidden="true"></span>'+esc(worker.name),
      '<small>'+fmt(counts.get(worker.id)||0)+'칸</small>','worker-color-'+index%8)).join(''):'<span class="subtle">근로자 목록 관리에서 근로자를 먼저 등록하세요.</span>')+
    chip(ERASE,'지우개','','work-brush-erase')+
    (workBrush?'<button type="button" class="secondary work-brush-off" data-action="set-work-brush" data-value="">입력 끝내기</button>':'')+
    '<p class="work-brush-hint" role="status">'+hint+'</p></div>';
}
function workCalendarNameOptions(workers,entry){
  // The id suffix is only needed to tell apart workers who share a name.
  const choices=workers.map(row=>[row.id,row.name+(workers.filter(other=>other.name===row.name).length>1?' · '+row.id.slice(0,8):'')]);
  const selected=entry?.workerId||entry?.name;
  if(selected&&!choices.some(([id])=>id===selected)) choices.push([selected,entry.name+' · 기존 기록']);
  return '<option value="">선택</option>'+choices.map(([id,label])=>
    '<option value="'+esc(id)+'"'+(id===selected?' selected':'')+'>'+esc(label)+'</option>').join('');
}
function displayWorkCalendarSlot(slot,row){
  const select=slot.querySelector('[data-calendar-name]'), check=slot.querySelector('[data-calendar-check]');
  select.innerHTML=workCalendarNameOptions(workCalendarNames(),row);
  slot.dataset.recordId=row?.id||'';
  check.checked=Boolean(row&&row.attendance!=='미체크');
  check.disabled=!row;
  slot.className='work-calendar-slot '+workerColor(row);
}
function syncWorkCalendarSuggestions(){
  const entries=list('workCalendarEntry');
  for(const button of document.querySelectorAll('[data-action="copy-work-calendar-day"]')){
    button.hidden=!workCalendarCopyCandidates(entries,button.dataset.value).length;
  }
}
function blankWorkCalendar(month){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return empty('조회할 월을 선택하세요.');
  const first=new Date(month+'-01T00:00:00Z');
  const weekdays=['일','월','화','수','목','금','토'];
  const saved=list('workCalendarEntry');
  const names=workCalendarNames();
  const entries=new Map(saved.map(row=>[[row.date,row.shift,row.position].join('|'),row]));
  const times=new Map(list('workCalendarTime').map(row=>[[row.date,row.kind].join('|'),row]));
  const range=workMonthRange(month), payRows=calendarPayroll(S().records,range.from,range.to);
  const activeDate=workCalendarDate?.startsWith(month)?workCalendarDate:S().today.startsWith(month)?S().today:range.from;
  const rows=[];
  for(const day=new Date(first);day.getUTCMonth()===first.getUTCMonth();day.setUTCDate(day.getUTCDate()+1)){
    const weekday=day.getUTCDay(), weekend=weekday===0||weekday===6;
    const date=day.toISOString().slice(0,10);
    const cells=workShiftSlots.flatMap((slot,index)=>[1,2,3].map(position=>{
      const key=[date,index+1,position].join('|'), entry=entries.get(key);
      const label=date+' '+slot.label+' 근로자 '+position;
      return '<td class="daily-shift-cell" data-shift-label="'+esc(position===1?slot.label+' '+workShiftTimeLabel(slot):'')+'"><div class="work-calendar-slot '+
        workerColor(entry)+'" data-calendar-slot="'+key+'" data-record-id="'+esc(entry?.id)+'">'+
        '<select class="work-calendar-name" data-calendar-name aria-label="'+esc(label+' 이름')+'">'+
        workCalendarNameOptions(names,entry)+'</select>'+
        '<input type="checkbox" data-calendar-check aria-label="'+esc(label+' 근무 체크')+'"'+
        (entry?(entry.attendance==='미체크'?'':' checked'):' disabled')+'></div></td>';
    })).join('');
    const timeCells=['시작','종료'].map(kind=>{
      const key=date+'|'+kind, entry=times.get(key);
      return '<td class="daily-time-cell" data-shift-label="'+kind+' 시간"><input class="work-calendar-time" type="time" value="'+esc(entry?.time)+
        '" data-work-cell="'+key+'" data-record-id="'+esc(entry?.id)+'" aria-label="'+esc(date+' '+kind+' 시간')+'"></td>';
    }).join('');
    rows.push('<tr data-work-date="'+date+'"'+(date===activeDate?' class="work-selected-day"':'')+'><th scope="row"'+(weekend?' class="work-calendar-weekend"':'')+'>'+
      day.getUTCDate()+'일 <span>('+weekdays[weekday]+')</span></th>'+cells+
      timeCells+'<td class="work-calendar-note"><button type="button" class="secondary" data-action="copy-work-calendar-day" data-value="'+date+'"'+
      (workCalendarCopyCandidates(saved,date).length?'':' hidden')+'>전날 배치 복사</button></td>'+
      '<td data-work-pay-date="'+date+'">'+workPayStatus(payRows.filter(row=>row.date===date))+'</td></tr>');
  }
  return '<div class="mobile-work-navigation">'+action('move-work-date','-1','전날')+
    '<label class="field mobile-work-date">근무일 선택<input id="mobile-work-date" type="date" min="'+range.from+'" max="'+range.to+'" value="'+activeDate+'"></label>'+action('move-work-date','1','다음 날')+'</div>'+
    '<div class="table-wrap blank-work-calendar'+(workBrush?' work-brush-active':'')+'" tabindex="0"><table aria-label="월간 근무표">'+
    '<colgroup span="1"></colgroup><colgroup span="6"></colgroup><colgroup span="6"></colgroup><colgroup span="4"></colgroup>'+
    '<thead><tr><th rowspan="3" scope="col">근무일</th><th colspan="6" scope="colgroup">주간</th>'+
    '<th colspan="6" scope="colgroup">야간</th><th rowspan="3" scope="col">시작 시간</th><th rowspan="3" scope="col">종료 시간</th><th rowspan="3" scope="col" class="work-calendar-note">비고</th>'+
    '<th rowspan="3" scope="col">급여 지급</th></tr><tr>'+
    workShiftSlots.map(slot=>'<th colspan="3" scope="col">'+esc(slot.label)+' <small>'+
      esc(workShiftTimeLabel(slot))+'</small></th>').join('')+
    '</tr><tr>'+workShiftSlots.map(()=>[1,2,3].map(n=>'<th scope="col">근로자 '+n+'</th>').join('')).join('')+
    '</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
}
function workCalendarPanel(){
  const month=workCalendarMonth??S().today.slice(0,7);
  payrollRange??=workMonthRange(month);
  const review=calendarPayrollReview(S().records,'0000-01-01','9999-12-31');
  const reviewPanel=review.length?'<section class="panel"><h2>급여 확인 필요</h2>'+
    table(['근무일','근로자','확인 사항','관리'],review.map(row=>[
      esc(row.date),esc(row.name),row.legacy&&row.workers.size?'이름 기록과 고유번호 기록 확인':'적용 일급 확인',
      (row.legacy&&row.workers.size?action('link-legacy-work',row.date,'연결 검토'):'')+
      [...row.rates].filter(([,rates])=>rates.size>1||row.legacy&&row.workers.size&&
        new Set([...row.rates.values()].flatMap(values=>[...values])).size>1).map(([key])=>{
        const seed=S().records.find(record=>['workCalendarEntry','workCalendarPayment'].includes(record.type)&&
          record.date===row.date&&record.attendance!=='미체크'&&calendarWorkerKey(record)===key);
        return seed?action('correct-work-rate',seed.id,seed.workerId?'번호 기록 일급 정정':'이름 기록 일급 정정'):'';
      }).join('')
    ]),true)+'</section>':'';
  return reviewPanel+'<section class="panel"><div class="section-head"><h2>월간 근무표</h2>'+
    '<div class="actions"><label class="field">조회 월<input type="month" id="blank-work-month" value="'+esc(month)+'"></label>'+
    action('manage-items','workCalendarWorker','근로자 목록 관리')+action('link-legacy-work','','기존 근무 연결')+
    action('open-clear-work-names','','이름 일괄 지우기')+'</div></div>'+
    '<p class="inline-note">빠른 입력에서 근로자를 고르고 칸을 클릭하거나 끌면 이름과 근무 체크가 함께 저장됩니다. '+
    '칸마다 이름을 고르고 체크해도 됩니다. 전날 배치 복사는 빈 칸에 이름만 채웁니다.</p>'+
    workBrushBar()+
    '<div id="blank-work-calendar">'+blankWorkCalendar(month)+'</div></section>'+
    '<section class="panel"><div class="section-head"><h2>근무 기간별 급여</h2>'+
    action('print-work-pay','','월 전체 PDF')+'</div><div id="work-pay-periods">'+workPayPeriods(workMonthRange(month))+'</div></section>'+
    '<section class="panel work-pay-panel"><div class="section-head"><h2>근로자별 급여 집계</h2><div class="actions">'+
    action('print-work-pay','selected','근로자별 급여 PDF')+'</div></div>'+workPayApplyBox()+
    '<h3 class="work-pay-subhead">집계 기간</h3><div class="work-pay-range"><label class="field">시작일<input type="date" id="work-pay-from" value="'+esc(payrollRange.from)+'"></label>'+
    '<span class="work-pay-range-sep" aria-hidden="true">~</span>'+
    '<label class="field">종료일<input type="date" id="work-pay-to" value="'+esc(payrollRange.to)+'"></label>'+
    '<div class="work-pay-range-quick" id="work-pay-range-quick" role="group" aria-label="빠른 기간 선택">'+workPayQuickButtons()+'</div></div>'+
    '<div id="work-pay-report">'+workPayReport(payrollRange,undefined,openPayWorkers)+'</div>'+
    '<p class="inline-note">근로자 이름을 누르면 날짜별 근무와 급여가 펼쳐집니다. 6시간 교대 1칸은 0.5일분, 서로 다른 2칸은 1일분입니다.</p></section>';
}
function payApplyTarget(){
  return payTarget==='day'?{from:payDay,to:payDay}:payApplyRange||payrollRange;
}
function payApplySummary(){
  const {from,to}=payApplyTarget();
  if(!from||!to||from>to) return payTarget==='day'?'지급 처리할 근무일을 선택하세요.':'시작일과 종료일을 확인하세요.';
  const rows=calendarPayroll(S().records,from,to);
  const period=from===to?from:from+' ~ '+to;
  if(!rows.length) return esc(period)+' · 근무 기록이 없습니다.';
  return '<strong>'+esc(period)+'</strong> · 근로자 '+fmt(new Set(rows.map(calendarWorkerKey)).size)+'명 · 급여 '+won(sum(rows,'gross'))+
    ' · 지급 <span class="work-pay-paid">'+won(sum(rows,'paid'))+'</span> · 미지급 <span class="work-pay-unpaid">'+won(sum(rows,'balance'))+'</span>'+
    (rows.some(row=>row.balance===null)?' · 급여 미등록 근무 있음':'');
}
function workPayApplyBox(){
  payApplyRange??={...payrollRange};
  payDay||=S().today>=payrollRange.from&&S().today<=payrollRange.to?S().today:payrollRange.from;
  const day=payTarget==='day';
  return '<div class="work-pay-apply" id="work-pay-apply"><div class="work-pay-apply-head"><h3>지급 처리</h3>'+
    '<div class="work-pay-target" role="radiogroup" aria-label="지급 처리 대상">'+[['day','해당일'],['range','기간']].map(([value,label])=>
      '<label><input type="radio" name="work-pay-target" value="'+value+'"'+(payTarget===value?' checked':'')+'><span>'+label+'</span></label>').join('')+
    '</div></div><div class="work-pay-apply-fields">'+
    '<label class="field" data-pay-target="day"'+(day?'':' hidden')+'>근무일<input type="date" id="work-pay-day" value="'+esc(payDay)+'"></label>'+
    '<label class="field" data-pay-target="range"'+(day?' hidden':'')+'>시작일<input type="date" id="work-pay-apply-from" value="'+esc(payApplyRange.from)+'"></label>'+
    '<span class="work-pay-range-sep" data-pay-target="range" aria-hidden="true"'+(day?' hidden':'')+'>~</span>'+
    '<label class="field" data-pay-target="range"'+(day?' hidden':'')+'>종료일<input type="date" id="work-pay-apply-to" value="'+esc(payApplyRange.to)+'"></label>'+
    '<label class="field">지급 상태<select id="work-pay-status"><option value="">선택</option>'+
    '<option>지급 완료</option><option>미지급</option></select></label>'+
    '<label class="field">일급 지급일<input type="date" id="work-paid-date"></label>'+
    action('mark-work-pay','','적용','primary')+'</div>'+
    '<p class="work-pay-apply-summary" id="work-pay-apply-summary" role="status">'+payApplySummary()+'</p></div>';
}
function setPayTarget(target){
  payTarget=target;
  for(const element of document.querySelectorAll('[data-pay-target]')) element.hidden=element.dataset.payTarget!==target;
  const radio=document.querySelector('[name="work-pay-target"][value="'+target+'"]');
  if(radio) radio.checked=true;
  updatePayApplySummary();
}
function updatePayApplySummary(){
  const output=$('work-pay-apply-summary');
  if(output) output.innerHTML=payApplySummary();
}
// The 지급 처리 range follows the 집계 range whenever that changes.
function syncPayApplyRange(){
  payApplyRange={...payrollRange};
  if($('work-pay-apply-from')){$('work-pay-apply-from').value=payApplyRange.from;$('work-pay-apply-to').value=payApplyRange.to;}
  updatePayApplySummary();
}
// Saves one 근무표 cell. selected: worker id (or a legacy name), '' to clear; attendance: '체크' | '미체크'.
async function saveCalendarSlot(slot,selected,attendance,message){
  const key=slot.dataset.calendarSlot;
  const select=slot.querySelector('[data-calendar-name]'), check=slot.querySelector('[data-calendar-check]');
  const before=R().get(slot.dataset.recordId);
  const worker=R().get(selected), workerId=worker?.id||(selected&&selected===before?.workerId?selected:undefined);
  const name=worker?.name||(selected?before?.name||selected:'');
  const [date,shift,position]=key.split('|');
  if(!name&&!before) return;
  if(before&&name===before.name&&(workerId||null)===(before.workerId||null)&&attendance===(before.attendance||'체크')) return;
  select.disabled=true;check.disabled=true;slot.classList.add('is-saving');
  try{
    const path='records/workCalendarEntry'+(before?'/'+before.id:'');
    const result=await api(path,name?(before?'PUT':'POST'):'DELETE',
      {date,shift:Number(shift),position:Number(position),name,workerId:workerId||null,attendance,revision:before?.revision});
    if(before){
      R().delete(before.id);
      S().records=S().records.filter(row=>row.id!==before.id);
    }
    const saved=name?result:null;
    if(saved){R().set(saved.id,saved);S().records.push(saved);}
    const visible=$('blank-work-calendar')?.querySelector('[data-calendar-slot="'+key+'"]');
    if(visible) displayWorkCalendarSlot(visible,saved);
    if(message) notify(typeof message==='function'?message(name):message,true);
  }catch(error){
    displayWorkCalendarSlot(slot,before);
    notify(error.message);
    throw error;
  }finally{select.disabled=false;slot.classList.remove('is-saving');}
}
document.addEventListener('change',async event=>{
  const field=event.target;
  if(!field.matches('[data-calendar-name],[data-calendar-check]')) return;
  const slot=field.closest('[data-calendar-slot]');
  const select=slot.querySelector('[data-calendar-name]'), check=slot.querySelector('[data-calendar-check]');
  const attendance=field===check&&check.checked?'체크':'미체크';
  try{
    await saveCalendarSlot(slot,select.value,attendance,field===check?(attendance==='체크'?'근무를 체크했습니다.':'근무 체크를 해제했습니다.'):
      name=>name?'근로자를 선택했습니다.':'근로자 칸을 비웠습니다.');
  }catch{return;}
  syncWorkCalendarSuggestions();updateWorkPay();
});
// Brush input: press on a cell and drag across others. The first cell decides what the whole stroke does.
let stroke=null, strokeQueue=Promise.resolve();
function brushTarget(slot){
  const entry=R().get(slot.dataset.recordId);
  if(workBrush===ERASE) return entry?{selected:'',attendance:'미체크'}:null;
  const same=entry&&entry.workerId===workBrush;
  if(stroke.mode==='uncheck') return same&&entry.attendance!=='미체크'?{selected:workBrush,attendance:'미체크'}:null;
  return same&&entry.attendance!=='미체크'?null:{selected:workBrush,attendance:'체크'};
}
function brushSlot(slot){
  if(!stroke||stroke.done.has(slot)) return;
  stroke.done.add(slot);
  const target=brushTarget(slot);
  if(!target) return;
  slot.classList.add('is-saving');
  stroke.count++;
  strokeQueue=strokeQueue.then(()=>saveCalendarSlot(slot,target.selected,target.attendance)).catch(()=>{});
}
function finishStroke(){
  if(!stroke) return;
  const {count,mode}=stroke;
  stroke=null;
  document.querySelector('.blank-work-calendar')?.classList.remove('is-stroking');
  strokeQueue=strokeQueue.then(()=>{
    syncWorkCalendarSuggestions();updateWorkPay();
    if(count) notify(fmt(count)+'칸을 '+(workBrush===ERASE?'비웠습니다.':mode==='uncheck'?'체크 해제했습니다.':'근무로 저장했습니다.'),true);
  });
}
document.addEventListener('pointerdown',event=>{
  if(!workBrush||event.button!==0) return;
  const slot=event.target.closest?.('.work-brush-active .daily-shift-cell')?.querySelector('[data-calendar-slot]');
  if(!slot) return;
  event.preventDefault();
  const entry=R().get(slot.dataset.recordId);
  stroke={mode:workBrush!==ERASE&&entry?.workerId===workBrush&&entry.attendance!=='미체크'?'uncheck':'fill',done:new Set(),count:0,last:slot};
  slot.closest('.blank-work-calendar').classList.add('is-stroking');
  brushSlot(slot);
});
// A fast drag can skip cells, so fill the cells between the previous and current cell along the same row or column.
function slotsBetween(from,to){
  const cellA=from.closest('td'), cellB=to.closest('td'), rowA=cellA.parentElement, rowB=cellB.parentElement;
  const slotsOf=cells=>cells.map(cell=>cell.querySelector('[data-calendar-slot]')).filter(Boolean);
  if(rowA===rowB){
    const cells=[...rowA.cells], a=cells.indexOf(cellA), b=cells.indexOf(cellB);
    return slotsOf(cells.slice(Math.min(a,b),Math.max(a,b)+1));
  }
  if(cellA.cellIndex===cellB.cellIndex){
    const rows=[...rowA.parentElement.rows], a=rows.indexOf(rowA), b=rows.indexOf(rowB);
    return slotsOf(rows.slice(Math.min(a,b),Math.max(a,b)+1).map(row=>row.cells[cellA.cellIndex]));
  }
  return [to];
}
document.addEventListener('pointerover',event=>{
  if(!stroke) return;
  const slot=event.target.closest?.('.work-brush-active .daily-shift-cell')?.querySelector('[data-calendar-slot]');
  if(!slot||slot===stroke.last) return;
  for(const item of slotsBetween(stroke.last,slot)) brushSlot(item);
  stroke.last=slot;
});
document.addEventListener('pointerup',finishStroke);
document.addEventListener('pointercancel',finishStroke);
function setWorkBrush(value){
  workBrush=workBrush===value?'':value;
  $('work-brush').outerHTML=workBrushBar();
  $('blank-work-calendar')?.querySelector('.blank-work-calendar')?.classList.toggle('work-brush-active',Boolean(workBrush));
}
let salariedMonth;
function salariedWorkerLabel(worker,name){
  return '근로자 '+worker+(name?' · '+name:'');
}
function updateSalariedWorkerName(worker,name){
  const label=salariedWorkerLabel(worker,name);
  const remove=$('remove-salaried-name-'+worker);
  if(remove) remove.hidden=!name;
  for(const span of document.querySelectorAll('[data-salaried-worker="'+worker+'"]')){
    span.textContent=label;
    const input=span.previousElementSibling, [date,shift]=input.dataset.salariedAttendance.split('|');
    input.setAttribute('aria-label',date+' '+shift+' '+label);
  }
}
function salariedMonthTemplate(month){
  const {from,to}=workMonthRange(month);
  if(!from) return empty('조회 월을 선택하세요.');
  const weekdays=['일','월','화','수','목','금','토'], rows=[];
  const shifts=schema.salariedAttendance.fields.find(field=>field.key==='shift').options;
  const entries=new Map(list('salariedAttendance').map(row=>[[row.date,row.shift,row.worker].join('|'),row]));
  const names=new Map(list('salariedWorkerName').map(row=>[row.worker,row.name]));
  for(let time=Date.parse(from),end=Date.parse(to);time<=end;time+=86400000){
    const day=new Date(time), date=day.toISOString().slice(0,10);
    const cells=shifts.map(shift=>'<div class="salaried-attendance">'+[1,2].map(worker=>{
      const key=[date,shift,worker].join('|'), entry=entries.get(key);
      const label=salariedWorkerLabel(worker,names.get(worker));
      return '<label><input type="checkbox" data-salaried-attendance="'+esc(key)+'" data-record-id="'+esc(entry?.id)+
        '" aria-label="'+esc(date+' '+shift+' '+label)+'"'+(entry?' checked':'')+'><span data-salaried-worker="'+worker+
        '">'+esc(label)+'</span></label>';
    }).join('')+'</div>');
    rows.push([day.getUTCDate()+'일 ('+weekdays[day.getUTCDay()]+')',...cells]);
  }
  return table(['근무일',...shifts.map(shift=>shift+' 근무')],rows);
}
function salariedWorkPanel(){
  const month=salariedMonth??S().today.slice(0,7);
  const starts=list('salariedWorkerStart');
  const names=list('salariedWorkerName');
  const fields=[1,2].map(worker=>{
    const row=starts.find(entry=>entry.worker===worker), name=names.find(entry=>entry.worker===worker);
    return '<div><label class="field">급여근로자 '+worker+' 이름<input id="salaried-name-'+worker+
      '" type="text" maxlength="100" data-work-cell="salaried-name|'+worker+'" data-record-id="'+esc(name?.id)+
      '" value="'+esc(name?.name)+'"></label>'+
      '<button type="button" class="secondary" id="remove-salaried-name-'+worker+'" data-action="remove-salaried-name" data-value="'+worker+
      '"'+(name?'':' hidden')+'>이름 삭제</button>'+
      '<label class="field">시작일<input type="date" data-work-cell="salaried-start|'+worker+
      '" data-record-id="'+esc(row?.id)+'" value="'+esc(row?.date)+'"></label></div>';
  }).join('');
  return '<section class="panel"><h2>급여근로자 정보</h2><p class="inline-note">이름이나 시작일을 입력하고 칸을 벗어나면 저장됩니다.</p>'+
    '<div class="fields">'+fields+'</div></section>'+
    '<section class="panel"><div class="section-head"><h2>월간 근무표</h2>'+
    '<div class="actions"><label class="field">조회 월<input type="month" id="salaried-work-month" value="'+esc(month)+'"></label>'+
    action('print-salaried-work','','PDF 출력')+'</div></div>'+
    '<p class="inline-note">교대별로 근로자를 체크하면 자동 저장됩니다. 함께 근무하면 같은 칸에서 두 사람을 체크하세요.</p>'+
    '<div id="salaried-work-calendar" class="salaried-two-shifts">'+salariedMonthTemplate(month)+'</div></section>'+
    '<section class="panel"><h2>월간 근무 통계</h2><div id="salaried-attendance-summary">'+
    salariedAttendanceReport(month)+'</div></section>';
}
function salariedReportPeriod(first,last){
  return first?(first===last?first:first+' ~ '+last):'—';
}
function salariedAttendanceReport(month){
  const {from,to}=workMonthRange(month);
  if(!from) return empty('조회 월을 선택하세요.');
  const workers=salariedAttendanceStatistics(S().records,from,to);
  const summary=table(['근로자','등록 시작일','월간 실제 근무 기간','근무 일수','주간','야간'],workers.map(worker=>[
    esc(salariedWorkerLabel(worker.worker,worker.name)),esc(worker.start||'—'),
    esc(salariedReportPeriod(worker.first,worker.last)),fmt(worker.days)+'일',
    fmt(worker.dayShifts)+'회',fmt(worker.nightShifts)+'회'
  ]));
  const periods=workers.flatMap(worker=>worker.periods.map(period=>[
    esc(salariedWorkerLabel(worker.worker,worker.name)),esc(salariedReportPeriod(period.from,period.to)),fmt(period.days)+'일'
  ]));
  return summary+(periods.length?'<h3>연속 근무 기간</h3>'+table(['근로자','연속 근무 기간','근무 일수'],periods):
    '<p class="inline-note">선택한 월에 기록된 근무가 없습니다.</p>')+
    '<p class="inline-note">같은 날 주간과 야간에 모두 근무해도 근무 일수는 1일입니다.</p>';
}
function updateSalariedAttendanceReport(){
  const output=$('salaried-attendance-summary');
  if(output) output.innerHTML=salariedAttendanceReport(salariedMonth??S().today.slice(0,7));
}
document.addEventListener('change',async event=>{
  const field=event.target, key=field.dataset.salariedAttendance;
  if(!key) return;
  const before=R().get(field.dataset.recordId), checked=field.checked;
  if(checked===Boolean(before)) return;
  const [date,shift,worker]=key.split('|');
  field.disabled=true;
  try{
    const path='records/salariedAttendance'+(before?'/'+before.id:'');
    const saved=await api(path,checked?'POST':'DELETE',{date,shift,worker:Number(worker),revision:before?.revision});
    if(checked){
      R().set(saved.id,saved);
      S().records.push(saved);
    }else{
      R().delete(before.id);
      S().records=S().records.filter(row=>row.id!==before.id);
    }
    const visible=$('salaried-work-calendar')?.querySelector('[data-salaried-attendance="'+key+'"]');
    for(const input of new Set([field,visible].filter(Boolean))){
      input.dataset.recordId=checked?saved.id:'';
      input.checked=checked;
    }
    updateSalariedAttendanceReport();
    notify(checked?'교대 근무를 저장했습니다.':'교대 체크를 해제했습니다.',true);
  }catch(error){
    field.checked=Boolean(before);
    notify(error.message);
  }finally{field.disabled=false;}
});
function printSalariedWork(){
  const month=salariedMonth??S().today.slice(0,7);
  if(!workMonthRange(month).from){notify('출력할 월을 선택하세요.');return;}
  printDocument('<article class="load-print-sheet work-pay-print salaried-work-print"><header><p>'+(companyName()?esc(companyName())+' · ':'')+esc(month)+
    '</p><h1>급여근로자 월간 근무 보고서</h1></header>'+salariedAttendanceReport(month)+'</article>',
    '급여근로자 월간 근무 보고서 '+month);
}
$('clear-work-names-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget, submit=form.querySelector('[type="submit"]'), error=$('clear-work-names-error');
  error.textContent='';
  const {from,to}=Object.fromEntries(new FormData(form));
  if(from>to){error.textContent='종료일은 시작일과 같거나 이후여야 합니다.';return;}
  const entries=list('workCalendarEntry').filter(row=>row.date>=from&&row.date<=to);
  if(!entries.length){error.textContent='선택한 기간에 지울 이름이 없습니다.';return;}
  if(!confirm(from+' ~ '+to+' 근무표의 이름 '+fmt(entries.length)+'칸을 지울까요?')) return;
  submit.disabled=true;
  try{
    const result=await api('work-calendar-clear-names','POST',
      {from,to,revisions:entries.map(row=>row.revision).sort((a,b)=>a-b).join(',')});
    await refresh();render();
    $('clear-work-names').close();
    notify(fmt(result.count)+'칸의 이름을 지웠습니다.',true);
  }catch(e){error.textContent=e.message;}
  finally{submit.disabled=false;}
});
document.addEventListener('change',async e=>{
  const field=e.target;
  if(!field.dataset.workCell) return;
  const before=R().get(field.dataset.recordId), value=field.value.trim();
  const [date,slot]=field.dataset.workCell.split('|');
  const start=date==='salaried-start', workerName=date==='salaried-name';
  const type=workerName?'salariedWorkerName':start?'salariedWorkerStart':'workCalendarTime';
  const details=workerName?{worker:Number(slot),name:value}:start?{date:value,worker:Number(slot)}:{date,kind:slot,time:value};
  if(value===(before?.[workerName?'name':start?'date':'time']||'')){field.value=value;return;}
  field.readOnly=true;
  try{
    const path='records/'+type+(before?'/'+before.id:'');
    const saved=await api(path,value?(before?'PUT':'POST'):'DELETE',{...details,revision:before?.revision});
    if(before){
      R().delete(before.id);
      S().records=S().records.filter(row=>row.id!==before.id);
    }
    if(value){R().set(saved.id,saved);S().records.push(saved);}
    field.dataset.recordId=value?saved.id:'';
    field.value=value;
    const visible=$('content').querySelector('[data-work-cell="'+field.dataset.workCell+'"]');
    if(visible&&visible!==field&&visible.value===visible.defaultValue){
      visible.value=visible.defaultValue=value;
      visible.dataset.recordId=field.dataset.recordId;
    }
    field.defaultValue=value;
    field.removeAttribute('aria-invalid');
    if(workerName) updateSalariedWorkerName(slot,value);
    if(workerName||start) updateSalariedAttendanceReport();
    notify(value?'근무표에 저장했습니다.':'해당 칸을 비웠습니다.',true);
  }catch(error){field.setAttribute('aria-invalid','true');notify(error.message);}
  finally{field.readOnly=false;}
});

// Field changes on the work screens (called from app.js's input listener).
function handleInput(target){
    if(target.id==='salaried-work-month'){
      salariedMonth=target.value;
      $('salaried-work-calendar').innerHTML=salariedMonthTemplate(salariedMonth);
      updateSalariedAttendanceReport();
    }
    if(target.id==='blank-work-month'){
      workCalendarMonth=target.value;
      payrollRange=workMonthRange(workCalendarMonth);
      $('work-pay-from').value=payrollRange.from;
      $('work-pay-to').value=payrollRange.to;
      $('blank-work-calendar').innerHTML=blankWorkCalendar(workCalendarMonth);
      $('work-pay-range-quick').innerHTML=workPayQuickButtons();
      if(!(payDay>=payrollRange.from&&payDay<=payrollRange.to)){payDay=payrollRange.from;$('work-pay-day').value=payDay;}
      syncPayApplyRange();
      updateWorkPay();
    }
    if(['work-pay-from','work-pay-to'].includes(target.id)){
      payrollRange={from:$('work-pay-from').value,to:$('work-pay-to').value};
      $('work-pay-range-quick').innerHTML=workPayQuickButtons();
      syncPayApplyRange();
      updateWorkPay();
    }
    if(target.name==='work-pay-target') setPayTarget(target.value);
    if(target.id==='work-pay-day'){payDay=target.value;updatePayApplySummary();}
    if(['work-pay-apply-from','work-pay-apply-to'].includes(target.id)){
      payApplyRange={from:$('work-pay-apply-from').value,to:$('work-pay-apply-to').value};
      updatePayApplySummary();
    }
    if(target.id==='mobile-work-date'){
      const row=document.querySelector('[data-work-date="'+CSS.escape(target.value)+'"]');
      if(row){
        workCalendarDate=target.value;
        document.querySelector('.work-selected-day')?.classList.remove('work-selected-day');
        row.classList.add('work-selected-day');
      }
    }
}

// Buttons on the work screens. Returns true when the action belonged here.
async function handleAction(a,v,b){
  switch(a){
      case 'print-salaried-work': printSalariedWork();break;
      case 'print-work-pay': printWorkPay(v==='selected');break;
      case 'open-clear-work-names':
        $('clear-work-names-form').reset();
        $('clear-work-names-error').textContent='';
        $('clear-work-names').showModal();
        break;
      case 'cancel-clear-work-names': $('clear-work-names').close();break;
      case 'set-work-brush': setWorkBrush(v);break;
      case 'toggle-work-worker': {
        if(openPayWorkers.has(v)) openPayWorkers.delete(v); else openPayWorkers.add(v);
        const open=openPayWorkers.has(v), row=b.closest('tr');
        b.setAttribute('aria-expanded',String(open));
        row.classList.toggle('is-open',open);
        row.nextElementSibling.hidden=!open;
        break;
      }
      case 'set-work-pay-range':
      case 'select-work-pay-period': {
        const [from,to]=v.split('|');
        payrollRange={from,to};
        $('work-pay-from').value=from;
        $('work-pay-to').value=to;
        $('work-paid-date').value='';
        $('work-pay-status').value='';
        syncPayApplyRange();setPayTarget('range');
        updateWorkPay();
        if(a==='select-work-pay-period') $('work-pay-report').closest('section').scrollIntoView({behavior:'smooth',block:'start'});
        break;
      }
      case 'pick-work-pay-day': {
        payDay=v;$('work-pay-day').value=v;setPayTarget('day');
        $('work-pay-apply').scrollIntoView({behavior:'smooth',block:'center'});
        $('work-pay-status').focus({preventScroll:true});
        break;
      }
      case 'mark-work-pay': {
        const {from,to}=payApplyTarget();
        const status=$('work-pay-status').value;
        if(!from||!to||from>to) throw new Error(payTarget==='day'?'지급 처리할 근무일을 선택하세요.':'급여 지급을 기록할 근무일 범위를 확인하세요.');
        if(!status) throw new Error('지급 완료 또는 미지급을 선택하세요.');
        const rows=calendarPayroll(S().records,from,to);
        const unpaid=status==='미지급';
        const paidDate=unpaid?undefined:$('work-paid-date').value||undefined;
        if(!unpaid&&rows.some(row=>row.balance===null)) throw new Error('일 급여가 등록되지 않은 근로자가 있습니다.');
        const amount=sum(rows,unpaid?'paid':'balance');
        const dateChanges=paidDate&&rows.some(row=>row.payment&&row.payment.paidDate!==paidDate);
        if(!amount&&!dateChanges){notify((from===to?'선택한 날짜':'선택한 기간')+'에 변경할 급여 기록이 없습니다.');break;}
        const prompt=unpaid?won(amount)+'의 장부 지급 표시를 미지급으로 바꿀까요?':
          (amount?won(amount)+'을 지급 완료로 기록'+(paidDate?'하고 일급 지급일을 '+paidDate+'로 저장할까요?':'할까요?'):
            '일급 지급일을 '+paidDate+'로 저장할까요?');
        if(!confirm((from===to?from:from+' ~ '+to)+' 근무분 '+prompt)) break;
        b.disabled=true;
        try{
          const result=await api('work-calendar-payment','POST',{from,to,status,paidDate,expectedAmount:String(amount),expectedSelection:payrollSelectionVersion(S().records,from,to)});
          await refresh();updateWorkPay();
          notify(result.count?(unpaid?'미지급으로 변경했습니다.':paidDate?'지급 내역과 지급일을 저장했습니다.':'지급을 기록했습니다.'):'변경할 급여 기록이 없습니다.',true);
        }finally{b.disabled=false;}
        break;
      }
      case 'copy-work-calendar-day': {
        b.disabled=true;
        try{
          const copied=await api('work-calendar-copy','POST',{date:v});
          for(const row of copied){
            S().records.push(row);
            R().set(row.id,row);
            const key=[row.date,row.shift,row.position].join('|');
            const slot=$('blank-work-calendar')?.querySelector('[data-calendar-slot="'+key+'"]');
            if(slot&&!slot.querySelector('[data-calendar-name]').value) displayWorkCalendarSlot(slot,row);
          }
          syncWorkCalendarSuggestions();
          updateWorkPay();
          notify(copied.length?fmt(copied.length)+'칸을 복사했습니다.':'복사할 빈 칸이 없습니다.',true);
        }finally{b.disabled=false;}
        break;
      }
    default: return false;
  }
  return true;
}

return {workCalendarPanel,salariedWorkPanel,handleInput,handleAction};
}