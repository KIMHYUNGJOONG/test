import {calendarPayroll,consecutiveWorkPeriods,calendarWorkerKey,calendarPayrollReview,workShiftSlots} from './calculations.js';
import {sum,won,fmt,esc,empty,table,action,metric} from './ui-common.js';

export function workMonthRange(month){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return {from:'',to:''};
  const end=new Date(month+'-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth()+1,0);
  return {from:month+'-01',to:end.toISOString().slice(0,10)};
}
const rangeText=range=>range.from===range.to?range.from:range.from+' ~ '+range.to;
const dayCount=range=>Math.round((Date.parse(range.to)-Date.parse(range.from))/86400000)+1;
const shiftNames=shifts=>[...shifts].sort((a,b)=>a-b).map(n=>workShiftSlots[n-1]?.label||n+'교대').join('·');

// One summary per worker: 근무일 = days with a checked shift, 근무 칸 = checked 6-hour shifts (2 칸 = 1일분).
export function workerPaySummaries(rows){
  const byWorker=new Map();
  for(const row of rows){
    const key=calendarWorkerKey(row);
    if(!byWorker.has(key)) byWorker.set(key,[]);
    byWorker.get(key).push(row);
  }
  const names=[...byWorker.values()].map(items=>items[0].name);
  return [...byWorker].map(([key,items])=>{
    items.sort((a,b)=>a.date.localeCompare(b.date));
    const worked=items.filter(row=>row.shifts.size);
    const rates=[...new Set(items.map(row=>row.rate).filter(rate=>rate!==undefined))];
    const name=items[0].name;
    return {key,name,items,workerId:items[0].workerId,
      label:name+(names.filter(other=>other===name).length>1&&items[0].workerId?' · '+items[0].workerId.slice(0,8):''),
      days:worked.length,shifts:worked.reduce((n,row)=>n+row.shifts.size,0),rates,
      pending:items.some(row=>row.balance===null),gross:sum(items,'gross'),paid:sum(items,'paid'),balance:sum(items,'balance')};
  }).sort((a,b)=>a.name.localeCompare(b.name,'ko',{numeric:true}));
}
const rateText=rates=>rates.length?rates.map(won).join(' / '):'미등록';
const grossText=summary=>summary.pending&&!summary.gross?'미등록':won(summary.gross)+(summary.pending?' *':'');

export function createPayrollViews({getRecords}){
function workPayStatus(rows){
  if(!rows.length) return '—';
  const paid=sum(rows,'paid'), balance=sum(rows,'balance');
  return workPayBadge(rows)+
    (paid?'<span class="work-pay-amount work-pay-paid">지급 '+won(paid)+'</span>':'')+
    (balance?'<span class="work-pay-amount work-pay-unpaid">미지급 '+won(balance)+'</span>':'');
}
function workPayBadge(rows){
  if(rows.some(row=>row.balance===null)) return '<span class="work-pay work-pay-unpaid">급여 미등록</span>';
  const paid=sum(rows,'paid'), balance=sum(rows,'balance');
  return '<span class="work-pay '+(balance?(paid?'work-pay-partial':'work-pay-unpaid'):'work-pay-paid')+'">'+
    (balance?(paid?'일부 지급':'미지급'):(paid?'지급 완료':'지급액 없음'))+'</span>';
}
function workPayDates(rows){
  const paid=rows.filter(row=>row.payment);
  if(!paid.length) return '—';
  const dates=[...new Set(paid.map(row=>row.payment.paidDate).filter(Boolean))].sort();
  if(paid.some(row=>!row.payment.paidDate)) dates.push('미기록');
  return esc(dates.join(' · '));
}
function workPayPeriods(range){
  const periods=consecutiveWorkPeriods(calendarPayroll(getRecords(),range.from,range.to));
  if(!periods.length) return empty('선택한 월에 근무 기간이 없습니다.');
  return table(['근무 기간','근로자','급여 합계','지급액','미지급액','지급 상태','일급 지급일','상세'],periods.map(({from,to,rows})=>[
    esc(rangeText({from,to}))+' <small class="subtle">'+fmt(dayCount({from,to}))+'일</small>',
    fmt(workerPaySummaries(rows).length)+'명',won(sum(rows,'gross')),'<span class="work-pay-paid">'+won(sum(rows,'paid'))+'</span>',
    '<span class="work-pay-unpaid">'+won(sum(rows,'balance'))+'</span>',workPayBadge(rows),workPayDates(rows),
    action('select-work-pay-period',from+'|'+to,'근로자별 보기')
  ]));
}
// 근로자별 급여 집계 on screen: totals, one row per worker, and a day-by-day breakdown that opens under each worker.
function workPayReport(range,rows=calendarPayroll(getRecords(),range.from,range.to),open=new Set()){
  if(!range.from||!range.to||range.from>range.to) return empty('집계할 근무일 범위를 선택하세요.');
  if(!rows.length) return empty('선택한 기간에 급여 내역이 없습니다.');
  const workers=workerPaySummaries(rows), review=calendarPayrollReview(getRecords(),range.from,range.to);
  const tiles='<div class="metrics work-pay-metrics">'+
    metric('근로자',fmt(workers.length)+'명','근무 '+fmt(workers.reduce((n,w)=>n+w.days,0))+'일 · '+fmt(workers.reduce((n,w)=>n+w.shifts,0))+'칸')+
    metric('급여 합계',won(sum(rows,'gross')),rows.some(row=>row.balance===null)?'급여 미등록 건 제외':'')+
    metric('지급액',won(sum(rows,'paid')),'일급 지급일 '+workPayDates(rows))+
    metric('미지급액',won(sum(rows,'balance')),'',sum(rows,'balance')?'loss':true)+'</div>';
  const head=['근로자','근무일','근무 칸','일급','급여 합계','지급액','미지급액','지급 상태','일급 지급일'];
  const body=workers.map(worker=>{
    const expanded=open.has(worker.key);
    return '<tr class="work-worker-row'+(expanded?' is-open':'')+'"><th scope="row"><button type="button" class="work-worker-toggle" data-action="toggle-work-worker" data-value="'+
      esc(worker.key)+'" aria-expanded="'+expanded+'"><span aria-hidden="true">▸</span>'+esc(worker.label)+'</button></th>'+
      '<td class="numeric-cell">'+fmt(worker.days)+'일</td><td class="numeric-cell">'+fmt(worker.shifts)+'칸</td>'+
      '<td class="numeric-cell">'+esc(rateText(worker.rates))+'</td><td class="numeric-cell">'+esc(grossText(worker))+'</td>'+
      '<td class="numeric-cell work-pay-paid">'+won(worker.paid)+'</td><td class="numeric-cell work-pay-unpaid">'+won(worker.balance)+'</td>'+
      '<td>'+workPayBadge(worker.items)+'</td><td>'+workPayDates(worker.items)+'</td></tr>'+
      '<tr class="work-worker-days"'+(expanded?'':' hidden')+'><td colspan="'+head.length+'"><table><thead><tr>'+
      ['근무일','근무 교대','일급','급여','지급액','미지급액','지급일',''].map(h=>'<th scope="col">'+h+'</th>').join('')+'</tr></thead><tbody>'+
      worker.items.map(row=>'<tr><td>'+esc(row.date)+'</td><td>'+esc(shiftNames(row.shifts)||'—')+' <small class="subtle">'+fmt(row.shifts.size)+'칸</small></td>'+
        '<td class="numeric-cell">'+(row.rate===undefined?'미등록':won(row.rate))+'</td><td class="numeric-cell">'+(row.gross===null?'미등록':won(row.gross))+'</td>'+
        '<td class="numeric-cell work-pay-paid">'+won(row.paid)+'</td><td class="numeric-cell work-pay-unpaid">'+won(row.balance??0)+'</td>'+
        '<td>'+esc(row.payment?.paidDate||(row.payment?'미기록':'—'))+'</td><td class="work-day-pick">'+
        action('pick-work-pay-day',row.date,'이 날 지급 처리')+'</td></tr>').join('')+'</tbody></table></td></tr>';
  }).join('');
  const foot='<tfoot><tr><th scope="row">전체 합계</th><td class="numeric-cell">'+fmt(workers.reduce((n,w)=>n+w.days,0))+'일</td>'+
    '<td class="numeric-cell">'+fmt(workers.reduce((n,w)=>n+w.shifts,0))+'칸</td><td></td><td class="numeric-cell">'+won(sum(rows,'gross'))+'</td>'+
    '<td class="numeric-cell work-pay-paid">'+won(sum(rows,'paid'))+'</td><td class="numeric-cell work-pay-unpaid">'+won(sum(rows,'balance'))+'</td>'+
    '<td>'+workPayBadge(rows)+'</td><td>'+workPayDates(rows)+'</td></tr></tfoot>';
  return (review.length?'<p class="alert">급여 확인 필요 · '+review.map(group=>esc(group.date+' '+group.name)).join(' · ')+'</p>':'')+tiles+
    '<div class="table-wrap work-worker-table" tabindex="0"><table><thead><tr>'+
    head.map((h,i)=>'<th scope="col"'+(i>0&&i<7?' class="numeric-cell"':'')+'>'+h+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody>'+foot+'</table></div>';
}
function workShiftTimeLabel(slot){
  return slot.minute===1440?'24:00-06:00(+1일)':slot.start+'–'+(slot.end==='00:00'?'24:00':slot.end);
}
// Who worked which shift on each day (checked entries only), with the recorded start and end times.
function workSchedule(range){
  const byDate=new Map();
  for(const row of getRecords()){
    const attendance=row.type==='workCalendarEntry'&&row.attendance!=='미체크';
    const time=row.type==='workCalendarTime';
    if((!attendance&&!time)||row.date<range.from||row.date>range.to) continue;
    if(!byDate.has(row.date)) byDate.set(row.date,{entries:[],times:{}});
    const day=byDate.get(row.date);
    if(attendance) day.entries.push(row);
    else day.times[row.kind]=row.time;
  }
  return [...byDate].filter(([,day])=>day.entries.length).sort(([a],[b])=>a.localeCompare(b));
}

// ---- PDF: same frame as the 상차 명세서 (title bar, summary strip, tables with a totals row) ----
function payDocument(title,badge,brand,period,tiles,body){
  return '<article class="load-doc pay-doc"><header class="load-doc-head"><h1>'+esc(title)+'<span class="load-doc-badge">'+esc(badge)+'</span></h1>'+
    '<div class="load-doc-brand">'+(brand?'<p>'+esc(brand)+'</p>':'')+'<p>'+esc(period)+'</p></div></header>'+
    '<dl class="load-doc-summary">'+tiles.map(([label,value],index)=>
      '<div'+(index===tiles.length-1?' class="load-doc-total"':'')+'><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>'+
    body+'</article>';
}
function payTiles(rows,first){
  return [first,['급여 합계',won(sum(rows,'gross'))],['지급액',won(sum(rows,'paid'))],['미지급액',won(sum(rows,'balance'))]];
}
const numCell=value=>'<td class="num">'+value+'</td>';
function workerTable(workers,rows,withDates=true){
  return '<table class="load-doc-table"><thead><tr><th scope="col">근로자</th><th scope="col" class="num">근무일</th><th scope="col" class="num">근무 칸</th>'+
    '<th scope="col" class="num">일급</th><th scope="col" class="num">급여</th><th scope="col" class="num">지급액</th><th scope="col" class="num">미지급액</th>'+
    (withDates?'<th scope="col">지급일</th>':'')+'</tr></thead><tbody>'+
    workers.map(worker=>'<tr><td><strong>'+esc(worker.label)+'</strong></td>'+numCell(fmt(worker.days)+'일')+numCell(fmt(worker.shifts)+'칸')+
      numCell(esc(rateText(worker.rates)))+numCell(esc(grossText(worker)))+numCell(won(worker.paid))+
      numCell(worker.balance?'<strong>'+won(worker.balance)+'</strong>':'0원')+(withDates?'<td>'+workPayDates(worker.items)+'</td>':'')+'</tr>').join('')+
    '</tbody><tfoot><tr><th scope="row">합계 · '+fmt(workers.length)+'명</th>'+numCell(fmt(workers.reduce((n,w)=>n+w.days,0))+'일')+
    numCell(fmt(workers.reduce((n,w)=>n+w.shifts,0))+'칸')+'<td></td>'+numCell(won(sum(rows,'gross')))+numCell(won(sum(rows,'paid')))+
    numCell(won(sum(rows,'balance')))+(withDates?'<td></td>':'')+'</tr></tfoot></table>';
}
function pendingNote(rows){
  return rows.some(row=>row.balance===null)?'<p class="pay-doc-note">* 일 급여가 등록되지 않은 근무는 급여 합계에서 빠져 있습니다.</p>':'';
}
// 근무 기간별 급여: each run of consecutive work days with its own worker table, then who worked each shift.
function workPeriodPayDocument(range,brand){
  const rows=calendarPayroll(getRecords(),range.from,range.to);
  const schedule=workSchedule(range);
  if(!rows.length&&!schedule.length) return '';
  const periods=consecutiveWorkPeriods(rows);
  const sections=periods.map(period=>'<section class="pay-doc-period"><div class="pay-doc-period-head"><h2>'+esc(rangeText(period))+
    ' <small>'+fmt(dayCount(period))+'일</small></h2><p>'+workPayBadge(period.rows)+'<span>일급 지급일 '+workPayDates(period.rows)+'</span></p></div>'+
    workerTable(workerPaySummaries(period.rows),period.rows,false)+'</section>').join('');
  const scheduleTable=schedule.length?'<section class="pay-doc-schedule"><h2>일자별 근무 배치</h2><table class="load-doc-table"><thead><tr><th scope="col">근무일</th>'+
    '<th scope="col">기록 시간</th>'+workShiftSlots.map(slot=>'<th scope="col">'+esc(slot.label)+'<small>'+esc(workShiftTimeLabel(slot))+'</small></th>').join('')+
    '</tr></thead><tbody>'+schedule.map(([date,{entries,times}])=>'<tr><td class="code">'+esc(date)+'</td><td class="code">'+
      esc(times.시작||times.종료?(times.시작||'')+' ~ '+(times.종료||''):'—')+'</td>'+workShiftSlots.map((_,index)=>'<td>'+(entries.filter(row=>row.shift===index+1)
      .sort((a,b)=>a.position-b.position).map(row=>esc(row.name)).join(', ')||'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></section>':'';
  return payDocument('근무 기간별 급여','월간',brand,rangeText(range),
    payTiles(rows,['근무 기간',fmt(periods.length)+'개 · '+fmt(workerPaySummaries(rows).length)+'명']),
    sections+pendingNote(rows)+scheduleTable);
}
// 근로자별 급여: summary table, then one block per worker listing each work day.
function workerPayDocument(range,brand){
  const rows=calendarPayroll(getRecords(),range.from,range.to);
  if(!rows.length) return '';
  const workers=workerPaySummaries(rows);
  const blocks=workers.map(worker=>'<section class="pay-doc-worker"><div class="pay-doc-period-head"><h2>'+esc(worker.label)+
    ' <small>'+fmt(worker.days)+'일 · '+fmt(worker.shifts)+'칸</small></h2><p>'+workPayBadge(worker.items)+
    '<span>미지급 <strong>'+won(worker.balance)+'</strong></span></p></div>'+
    '<table class="load-doc-table"><thead><tr><th scope="col">근무일</th><th scope="col">근무 교대</th><th scope="col" class="num">일급</th>'+
    '<th scope="col" class="num">급여</th><th scope="col" class="num">지급액</th><th scope="col">지급일</th></tr></thead><tbody>'+
    worker.items.map(row=>'<tr><td class="code">'+esc(row.date)+'</td><td>'+esc(shiftNames(row.shifts)||'—')+' <small>'+fmt(row.shifts.size)+'칸</small></td>'+
      numCell(row.rate===undefined?'미등록':won(row.rate))+numCell(row.gross===null?'미등록':won(row.gross))+numCell(won(row.paid))+
      '<td class="code">'+esc(row.payment?.paidDate||(row.payment?'미기록':'—'))+'</td></tr>').join('')+
    '</tbody><tfoot><tr><th scope="row" colspan="3">합계</th>'+numCell(esc(grossText(worker)))+numCell(won(worker.paid))+'<td></td></tr></tfoot></table></section>').join('');
  return payDocument('근로자별 급여','집계',brand,rangeText(range)+' · '+fmt(dayCount(range))+'일',
    payTiles(rows,['근로자',fmt(workers.length)+'명 · '+fmt(workers.reduce((n,w)=>n+w.days,0))+'일']),
    '<h2>근로자별 합계</h2>'+workerTable(workers,rows)+pendingNote(rows)+'<h2>근로자별 근무 내역</h2>'+blocks);
}
return {workPayStatus,workPayBadge,workPayDates,workPayPeriods,workPayReport,workShiftTimeLabel,workPeriodPayDocument,workerPayDocument};
}
