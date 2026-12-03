// Shared, stateless helpers for the browser screens: DOM lookup, escaping, number and date formatting,
// and the small HTML builders (table, action button, status pill) every view module uses.
export const $=id=>document.getElementById(id);
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const fmt=n=>(n??0).toLocaleString('ko-KR',{maximumFractionDigits:4});
export const ungroup=s=>String(s??'').replaceAll(',','');
export function group(value){
  const raw=ungroup(value);
  if(!/^\d+(?:\.\d*)?$/.test(raw)) return raw;
  const [whole,decimal]=raw.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(decimal===undefined?'':'.'+decimal);
}
export const won=n=>fmt(n)+'원', qty=n=>fmt(n)+'속';
export const todayInKorea=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});
export const timeInKorea=()=>new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Seoul'});
export const receiptDateDefault=sourceDate=>sourceDate&&sourceDate>todayInKorea()?sourceDate:todayInKorea();
export const sum=(rows,k)=>rows.reduce((n,r)=>n+BigInt(r[k]||0),0n);
export function table(headers,rows,mobile=false){
  const title=header=>String(header).replace(/<[^>]*>/g,'').trim();
  const numeric=header=>/금액|금$|잔액|단가|합계|수량|속수|박스|수수료|입금액|송금액|비용|손익|지급액|미지급$|급여|일급|원가|매출|이익/.test(title(header));
  // Dates and times never break across lines, so a column of dates reads straight down.
  const dated=header=>/(일자|일시|날짜|시각|일)\s*[↑↓▲▼]?$/.test(title(header))&&!numeric(header);
  const cellClass=header=>numeric(header)?' class="numeric-cell"':dated(header)?' class="date-cell"':'';
  const main=headers.map((header,index)=>Array.isArray(mobile)?mobile.includes(title(header)):index===0||/관리$|상태$|구매자|생산자|의뢰인|품목$|^금액$|^판매 수량|미수|잔액|총 상차|일자\s*[↑↓]?$|^구분$|판매단가|총 판매 속수|매입금액|정산금액/.test(title(header)));
  const markup='<div class="table-wrap" tabindex="0"><table><thead><tr>'+
    headers.map(h=>'<th scope="col"'+cellClass(h)+'>'+h+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map((cell,index)=>'<td'+cellClass(headers[index])+'>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  if(!mobile||!rows.length) return markup;
  // Phone card: the first column is the card's title, the main columns sit in two columns under it, the rest
  // fold into 상세 항목, and the row's buttons (관리) go to the card's foot.
  const actionColumn=index=>title(headers[index])==='관리';
  const cells=(row,primary)=>row.map((cell,index)=>index>0&&!actionColumn(index)&&main[index]===primary?
    '<div'+(numeric(headers[index])?' class="numeric-cell"':'')+'><dt>'+esc(title(headers[index]))+'</dt><dd>'+cell+'</dd></div>':'').join('');
  const hasDetail=headers.some((header,index)=>index>0&&!actionColumn(index)&&!main[index]);
  return '<div class="responsive-records">'+markup+'<div class="mobile-records">'+rows.map(row=>
    '<article><div class="record-card-head"><small>'+esc(title(headers[0]))+'</small><div>'+row[0]+'</div></div><dl>'+cells(row,true)+'</dl>'+
    (hasDetail?'<details><summary>상세 항목</summary><dl>'+cells(row,false)+'</dl></details>':'')+
    row.map((cell,index)=>actionColumn(index)?'<div class="record-card-foot">'+cell+'</div>':'').join('')+'</article>').join('')+'</div></div>';
}
export const empty=(s='조회 조건에 맞는 자료가 없습니다.')=>'<div class="empty">'+esc(s)+'</div>';
// emphasis: true for the highlighted card, or a tone name (e.g. 'loss') to colour it as well.
export const metric=(name,value,note='',emphasis=false)=>'<div class="metric'+(emphasis?' emphasis'+(typeof emphasis==='string'?' '+emphasis:''):'')+'"><span class="label">'+esc(name)+'</span><strong>'+esc(value)+'</strong><small>'+esc(note)+'</small></div>';
export const action=(act,val,name,kind='secondary')=>'<button type="button" class="'+kind+'" data-action="'+act+'" data-value="'+esc(val)+'">'+esc(name)+'</button>';
export const editorHeading=title=>'<div class="dialog-head"><h2 id="editor-title">'+esc(title)+'</h2>'+action('close-editor','','닫기')+'</div>';
// Four status colours, by meaning: done (green, the default), in progress or waiting (amber),
// money owed or something to check (red), and not applicable or cancelled (grey).
export const status=s=>{
  const label=String(s??'');
  const tone=/반려|미지급|미수(?!취)|미입금|확인 필요/.test(label)?' danger':
    /취소/.test(label)?' cancelled':
    /해당 없음|대상 없음|재고 없음|재고 소진|기록 없음|비활성/.test(label)?' neutral':
    /미완료|미발행|미수취|미처리|미지정|미등록|대기|일부|부분|진행|생산중|단가 미정/.test(label)?' warning':'';
  return '<span class="pill'+tone+'">'+esc(label)+'</span>';
};
export const searchText=(keyword,...values)=>values.join(' ').normalize('NFKC').toLocaleLowerCase('ko')
  .includes(keyword.trim().normalize('NFKC').toLocaleLowerCase('ko'));
