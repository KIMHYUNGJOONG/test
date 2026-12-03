import {scaled} from './calculations.js';
import {esc,fmt,empty} from './ui-common.js';

// 위판일계산 화면: 판매인·원초 종류별 위판일을 구간으로 묶어 보여 주고, 하루치 위판표의 구간표를 출력합니다.
const weekdays=['일','월','화','수','목','금','토'];
// "11-28 (금)", with the year in front when it is not the current one.
export function auctionDay(date,today=''){
  const day=weekdays[new Date(date+'T00:00:00Z').getUTCDay()];
  return (date.slice(0,4)===today.slice(0,4)?date.slice(5):date)+' ('+day+')';
}
const quantityText=entry=>fmt(Number(entry.quantity))+entry.quantityUnit;
// A 구간 is the days actually sold, e.g. "11-22, 11-24 (2회)" — not a span of calendar days.
const segmentDates=(segment,format=date=>date.slice(5))=>segment.dates.map(format).join(', ')+' ('+fmt(segment.visits)+'회)';
const gapText=segment=>segment.number===1?'첫 구간':
  (segment.number-1)+'구간 시작일로부터 '+fmt(segment.sinceStart)+'일 만 · 종료일로부터 '+fmt(segment.sinceEnd)+'일 만';

// Cards grouped under their most recent 위판일 (groups arrive newest first); one card per 판매인 + 원초 종류,
// newest 구간 first, each 구간 listing its 위판일 newest first.
export function renderAuctionSegmentCards(groups,today){
  if(!groups.length) return empty('조건에 맞는 위판 기록이 없습니다.');
  const byDate=new Map();
  for(const group of groups){
    if(!byDate.has(group.latest)) byDate.set(group.latest,[]);
    byDate.get(group.latest).push(group);
  }
  return [...byDate].map(([date,dayGroups])=>'<section class="auction-date-group">'+
    '<h3 class="auction-date-head">'+esc(auctionDay(date,today))+'<small>'+fmt(dayGroups.length)+'명·종류</small></h3>'+
    auctionCards(dayGroups,today)+'</section>').join('');
}
function auctionCards(groups,today){
  return '<div class="auction-cards">'+groups.map(group=>'<article class="auction-card">'+
    '<header><strong>'+esc(group.seller)+'</strong><span class="pill">'+esc(group.seaweedKind)+'</span>'+
    '<small>총 '+fmt(group.count)+'회</small></header>'+
    '<ol class="auction-segments">'+[...group.segments].reverse().map(segment=>'<li class="auction-segment">'+
      '<div class="auction-segment-head"><b>'+fmt(segment.number)+'구간</b> · '+fmt(segment.visits)+'회</div>'+
      '<p class="auction-segment-gap'+(segment.number>1?' has-gap':'')+'">'+esc(gapText(segment))+'</p>'+
      '<ul class="auction-days">'+[...segment.entries].reverse().map(entry=>'<li><span>'+esc(auctionDay(entry.date,today))+'</span>'+
        '<span>'+esc(quantityText(entry))+'</span>'+(entry.memo?'<small>'+esc(entry.memo)+'</small>':'')+'</li>').join('')+'</ul>'+
    '</li>').join('')+'</ol></article>').join('')+'</div>';
}

// One line for the entry forms: where this 위판 falls.
export function auctionPlacementText(placement){
  if(!placement) return '위판일, 판매인, 원초 종류를 입력하세요.';
  const {segment,previous,earlierCount}=placement;
  if(!earlierCount) return '이 판매인·원초 종류의 첫 위판입니다. (1구간 1회째)';
  return fmt(segment.number)+'구간 '+fmt(segment.visits)+'회째 (구간 시작일 '+segment.start+')'+
    (previous?' · 이전 '+fmt(previous.number)+'구간 '+segmentDates(previous)+
      ' · 시작일로부터 '+fmt(segment.sinceStart)+'일 만 · 종료일로부터 '+fmt(segment.sinceEnd)+'일 만':'');
}

// Print sheet for one 위판일: every 판매인·원초 종류 on that day's 위판표, counted up to that day.
export function auctionSegmentSheet(groups,date,gapDays,brand){
  const rows=groups.map((group,index)=>{
    const current=group.segments.at(-1), previous=group.segments.at(-2);
    const today=current.entries.filter(entry=>entry.date===date);
    const older=group.segments.slice(0,-2).reverse().map(segment=>fmt(segment.number)+'구간 '+segmentDates(segment)).join(' / ');
    return [index+1,group.seller,group.seaweedKind,today.map(quantityText).join(', '),
      fmt(current.number)+'구간 '+fmt(current.visits)+'회째',segmentDates(current),
      previous?fmt(previous.number)+'구간 '+segmentDates(previous):'—',previous?fmt(current.sinceStart)+'일 만':'—',previous?fmt(current.sinceEnd)+'일 만':'—',older||'—'];
  });
  return '<article class="load-print-sheet auction-print-sheet"><header>'+brand+'<h1>위판 구간표</h1></header>'+
    '<p>위판일 '+esc(auctionDay(date))+' · '+fmt(rows.length)+'명 · 구간 기준 '+fmt(gapDays)+'일 이상 벌어지면 새 구간</p>'+
    '<table><thead><tr><th>번호</th><th>원초 판매인</th><th>원초 종류</th><th>당일 수량</th><th>현재 구간</th><th>현재 구간 판매일</th>'+
    '<th>이전 구간</th><th>이전 구간 시작일로부터</th><th>이전 구간 종료일로부터</th><th>그 전 구간</th></tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map(value=>'<td>'+esc(value)+'</td>').join('')+'</tr>').join('')+'</tbody></table></article>';
}export function parseAuctionJson(source,{kinds,ungroup,auctionUnits}){
  const input=JSON.parse(source.replace(/^\uFEFF/,''));
  if(Array.isArray(input?.records)&&Array.isArray(input?.history))
    throw new Error('전체 장부 백업 파일입니다. 위판 기록 전용 JSON 파일을 선택하세요.');
  const rows=Array.isArray(input)?input:null;
  const date=rows?rows[0]?.위판일자:input?.date;
  if(rows?.some(row=>row?.위판일자!==date))
    throw new Error('한 번에 불러올 수 있는 위판일은 하루입니다.');
  const lines=rows?rows.map(row=>({seller:row?.성명,seaweedKind:row?.품목,quantity:row?.예상가마,quantityUnit:'가마',memo:row?.비고})):input?.lines;
  const parsedDate=new Date(date);
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
    !Number.isFinite(+parsedDate)||parsedDate.toISOString().slice(0,10)!==date)
    throw new Error('위판일(date)은 YYYY-MM-DD 형식으로 입력하세요.');
  if(!Array.isArray(lines)||!lines.length||lines.length>100)
    throw new Error('위판 기록(lines)은 1~100행까지 불러올 수 있습니다.');
  return {date,lines:lines.map((line,index)=>{
    const seller=typeof line?.seller==='string'?line.seller.trim():'';
    const seaweedKind=typeof line?.seaweedKind==='string'?line.seaweedKind.trim():'';
    const quantity=['number','string'].includes(typeof line?.quantity)?ungroup(line.quantity).trim():'';
    const quantityUnit=line?.quantityUnit??'가마';
    const invalid=[];
    if(!seller||seller.length>1000) invalid.push('판매인');
    if(!kinds.has(seaweedKind)) invalid.push('등록된 원초 종류');
    if(!/^\d+(?:\.\d{1,3})?$/.test(quantity)||!Number.isFinite(Number(quantity))||Number(quantity)<=0) invalid.push('수량');
    if(!auctionUnits(quantityUnit).includes(quantityUnit)) invalid.push('단위');
    if(invalid.length) throw new Error((index+1)+'번째 행의 '+invalid.join(', ')+'을 확인하세요.');
    if(line?.memo!=null&&(typeof line.memo!=='string'||line.memo.length>1000)) throw new Error((index+1)+'번째 행의 비고를 확인하세요.');
    return {seller,seaweedKind,quantity,quantityUnit,...(line?.memo?{memo:line.memo}:{})};
  })};
}
export function duplicateAuctionCount(records,date,lines){
  const key=line=>/^\d+(?:\.\d{1,3})?$/.test(String(line.quantity).trim())?
    JSON.stringify([line.seller.trim(),line.seaweedKind,String(scaled(String(line.quantity).trim())),line.quantityUnit]):null;
  const seen=new Set(records.filter(line=>line.date===date).map(key));
  let count=0;
  for(const line of lines){
    const value=key(line);
    if(value===null) continue;
    if(seen.has(value)) count++;
    seen.add(value);
  }
  return count;
}

export function parsePastedAuctionJson(source,options){
  try{return parseAuctionJson(source,options);}
  catch(error){
    if(!(error instanceof SyntaxError)) throw error;
    const lines=source.split(/\r?\n/);
    if(lines.length<2||!lines.some(line=>line.trimStart().startsWith('&#x20;')||line.endsWith('\\')))
      throw error;
    const cleaned=lines.map(line=>line.replace(/^[ \t]*(?:&#x20;[ \t]*)+/i,'')
      .replace(/([\[{},"])[ \t]*\\[ \t]*$/,'$1')).join('\n');
    const rows=JSON.parse(cleaned);
    if(!Array.isArray(rows)||!rows.length||!rows.every(row=>row&&Object.hasOwn(row,'위판일자'))) throw error;
    return parseAuctionJson(cleaned,options);
  }
}
