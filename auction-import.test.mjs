import assert from 'node:assert/strict';
import test from 'node:test';
import {auctionTsvLines} from './auction-tesseract.mjs';
import {combineAuctionScans} from './auction-import.mjs';

function scan(amount='70',total='120'){
  const words=[
    [1,20,20,230,'위판일자 2026. 11. 23'],
    [2,130,85,16,'성'],[2,151,85,16,'명'],
    [2,300,85,18,'종'],[2,323,85,17,'류'],
    [2,450,85,18,'수'],[2,473,85,18,'량'],
    [3,130,136,50,'김병문'],[3,300,136,52,'곱창김'],[3,479,136,22,amount],
    [4,130,183,50,'이우철'],[4,300,183,52,'혼합김'],[4,479,183,22,'50'],
    [5,115,369,17,'합'],[5,144,369,17,'계'],[5,478,369,30,total]
  ];
  const header='level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
  return {lines:auctionTsvLines([header,...words.map(([line,x,y,width,text],index)=>
    [5,1,1,1,line,index+1,x,y,width,20,85,text].join('\t'))].join('\n'))};
}

test('Linux OCR 좌표에서 위판일과 품목별 수량을 읽고 합계행은 제외한다',()=>{
  const result=combineAuctionScans([scan()],new Set(['곱창김','혼합김']));
  assert.equal(result.date,'2026-11-23');
  assert.equal(result.printedTotal,'120');
  assert.deepEqual(result.lines.map(({seller,seaweedKind,quantity})=>[seller,seaweedKind,quantity]),
    [['김병문','곱창김','70'],['이우철','혼합김','50']]);
  assert.deepEqual(result.warnings,[]);
});

test('OCR 수량이 서로 다르면 수량을 비워 두고 표 합계 불일치를 알린다',()=>{
  const result=combineAuctionScans([scan(),scan('10')],new Set(['곱창김','혼합김']));
  assert.equal(result.lines[0].quantity,'');
  assert.match(result.lines[0].note,/수량 후보/);
  assert.ok(result.warnings.some(message=>message.includes('합계')));
});
