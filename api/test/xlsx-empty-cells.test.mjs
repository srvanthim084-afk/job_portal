/**
 * An empty cell or row is written self-closed (<c r="A3" s="1"/>). The reader took it for an opening tag and swallowed the cell after
 * it: that cell's name / phone / email arrived as its index into the shared strings, and the row was left out as "no name".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { readSpreadsheet } from '../src/xlsx.js';

const sheet = `<?xml version="1.0"?><worksheet><cols><col min="1" max="1"/></cols><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>0</v></c></row>
<row r="2" ht="15"/><row r="3"><c r="A3" s="1"/><c r="B3" t="s"><v>3</v></c><c r="C3" s="1"/><c r="D3" t="s"><v>4</v></c><c r="E3" s="2"/><c r="F3" t="s"><v>5</v></c></row>
</sheetData></worksheet>`;
const sst = `<sst>${['Name','Phone','Email'].map(s=>`<si><t>${s}</t></si>`).join('')}<si><t>Ravi Kumar_x000D_</t></si><si><t>9848012345</t></si><si><t>ravi@x.com</t></si></sst>`;
function zip(files){const locals=[],central=[];let off=0;for(const [n,c] of files){const name=Buffer.from(n),data=Buffer.from(c),crc=zlib.crc32(data);const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt32LE(crc,14);h.writeUInt32LE(data.length,18);h.writeUInt32LE(data.length,22);h.writeUInt16LE(name.length,26);locals.push(h,name,data);const d=Buffer.alloc(46);d.writeUInt32LE(0x02014b50,0);d.writeUInt16LE(20,4);d.writeUInt16LE(20,6);d.writeUInt32LE(crc,16);d.writeUInt32LE(data.length,20);d.writeUInt32LE(data.length,24);d.writeUInt16LE(name.length,28);d.writeUInt32LE(off,42);central.push(d,name);off+=30+name.length+data.length;}const cd=Buffer.concat(central);const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(files.length,8);e.writeUInt16LE(files.length,10);e.writeUInt32LE(cd.length,12);e.writeUInt32LE(off,16);return Buffer.concat([...locals,cd,e]);}
const buf = zip([['xl/sharedStrings.xml',sst],['xl/worksheets/sheet1.xml',sheet]]);

test('the value after an empty cell or an empty row is read as itself, in its own column', () => {
  assert.deepEqual(readSpreadsheet(buf, 't.xlsx').rows.map((r) => r.slice(0, 6)).at(-1), ['', 'Ravi Kumar', '', '9848012345', '', 'ravi@x.com']);
});

test('a line break typed in a cell (_x000D_, also written out as text) is not left in the name', () => {
  const strings = `<sst><si><t>Name</t></si><si><t>Dr. R. S._x000D_\n</t></si><si><t>Asha_x005F_x000D_ Rao</t></si></sst>`;
  const grid = `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row><row r="3"><c r="A3" t="s"><v>2</v></c></row></sheetData></worksheet>`;
  const rows = readSpreadsheet(zip([['xl/sharedStrings.xml', strings], ['xl/worksheets/sheet1.xml', grid]]), 't.xlsx').rows.map((r) => String(r[0]).trim());
  assert.deepEqual(rows.slice(-2), ['Dr. R. S.', 'Asha Rao']);
});
