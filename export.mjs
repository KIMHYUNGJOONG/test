import {deflateRawSync} from 'node:zlib';

const xml = s=>String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
// Text a spreadsheet would run as a formula gets a leading quote; plain numbers such as "-500" stay as they are.
const formulaLike = s=>/^[\s]*[=+@-]|^[\t\r\n]/.test(s)&&!/^-?\d+(?:[.,]\d+)*$/.test(s.trim());
export function csv(rows){
  return '﻿'+rows.map(row=>row.map(value=>{
    let s=String(value??'');
    if(typeof value==='string' && formulaLike(s)) s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let j=0;j<8;j++) i=(i>>>1)^((i&1)?0xedb88320:0);
  return i;
});
function zip(entries){
  let offset=0;
  const files=[], directory=[];
  for(const [path,value] of Object.entries(entries)){
    const name=Buffer.from(path), body=Buffer.from(value), packed=deflateRawSync(body);
    let crc=0xffffffff;
    for(const byte of body) crc=(crc>>>8)^crcTable[(crc^byte)&255];
    crc=(crc^0xffffffff)>>>0;
    const local=Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20,4);
    local.writeUInt16LE(8,8);
    local.writeUInt16LE(33,12);
    local.writeUInt32LE(crc,14);
    local.writeUInt32LE(packed.length,18);
    local.writeUInt32LE(body.length,22);
    local.writeUInt16LE(name.length,26);
    const central=Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20,4);
    local.copy(central,6,4,28);
    central.writeUInt32LE(offset,42);
    offset+=local.length+name.length+packed.length;
    files.push(local,name,packed);
    directory.push(central,name);
  }
  const central=Buffer.concat(directory), end=Buffer.alloc(22), count=Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(count,8);
  end.writeUInt16LE(count,10);
  end.writeUInt32LE(central.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...files,central,end]);
}
export function xlsx(rows){
  const ns='http://schemas.openxmlformats.org';
  const main=ns+'/spreadsheetml/2006/main', office=ns+'/officeDocument/2006/relationships';
  const rel=(target,type)=>'<Relationships xmlns="'+ns+'/package/2006/relationships"><Relationship Id="rId1" Type="'+office+'/'+type+'" Target="'+target+'"/></Relationships>';
  // NaN and Infinity are not valid numeric cells, so they are written as text.
  const cells=rows.map(row=>'<row>'+row.map(v=>typeof v==='number'&&Number.isFinite(v) ? '<c><v>'+v+'</v></c>' : '<c t="inlineStr"><is><t xml:space="preserve">'+xml(v??'')+'</t></is></c>').join('')+'</row>').join('');
  return zip({
    '[Content_Types].xml':'<Types xmlns="'+ns+'/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels':rel('xl/workbook.xml','officeDocument'),
    'xl/workbook.xml':'<workbook xmlns="'+main+'" xmlns:r="'+office+'"><sheets><sheet name="자료" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':rel('worksheets/sheet1.xml','worksheet'),
    'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+main+'"><sheetData>'+cells+'</sheetData></worksheet>'
  });
}
