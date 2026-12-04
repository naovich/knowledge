import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const pdfPages = [
  ['Chapter 1 - Synthetic astronomy', 'First page reference: synthetic astronomy sample.'],
  ['2.1 Synthetic ecology', 'Second page reference: synthetic ecology sample.'],
];
const escapePdf = (text) => text.replace(/[\\()]/g, '\\$&');
export function makePdf(pages=pdfPages) {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids ['+pages.map((_,i)=>(4+i*2)+' 0 R').join(' ')+'] /Count '+pages.length+' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [i,lines] of pages.entries()) {
    const commands='BT /F1 23 Tf 40 730 Td 29 TL '+lines.map(text=>'('+escapePdf(text)+') Tj T*').join(' ')+' ET';
    objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(5+2*i)+' 0 R >>');
    objs.push('<< /Length '+Buffer.byteLength(commands)+' >>\nstream\n'+commands+'\nendstream');
  }
  let pdf='%PDF-1.4\n';
  const offsets=[0];
  for (const [i,obj] of objs.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';
  }
  const xref=Buffer.byteLength(pdf);
  pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n';
  pdf+=offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('');
  pdf+='trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(pdf);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(!process.argv[2])throw new Error('Usage: node tests/fixtures/pdf.mjs /tmp/knowledge-fixture.pdf');
  writeFileSync(process.argv[2],makePdf());
}
