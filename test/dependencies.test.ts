import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,writeFile,readFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import ExcelJS from 'exceljs';
const require=createRequire(import.meta.url);
test('dependencias corrigidas preservam exportacao financeira e leitura de arquivo XLSX',async()=>{
 const workbook=new ExcelJS.Workbook();const sheet=workbook.addWorksheet('Financeiro');
 sheet.columns=[{header:'Aluno',key:'name'},{header:'Valor',key:'amount'}];
 sheet.addRow({name:'Aluno ficticio',amount:120});sheet.getCell('B2').numFmt='R$ #,##0.00';
 const buffer=await workbook.xlsx.writeBuffer();
 const loaded=new ExcelJS.Workbook();await loaded.xlsx.load(buffer);
 assert.equal(loaded.getWorksheet('Financeiro')!.getCell('B2').value,120);
 const archive=await require('unzipper').Open.buffer(Buffer.from(buffer));
 assert.ok(archive.files.some((entry:any)=>entry.path==='xl/workbook.xml'));
});
test('glob e tar corrigidos preservam consumidores existentes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'fdr-dependency-'));
 try{
  await writeFile(join(dir,'fixture.txt'),'somente teste');await mkdir(join(dir,'out'));
  const utils=require('archiver-utils');assert.deepEqual(utils.file.expand({cwd:dir},['*.txt']),['fixture.txt']);
  const tar=require('tar');await tar.c({cwd:dir,file:join(dir,'fixture.tar')},['fixture.txt']);
  await tar.x({cwd:join(dir,'out'),file:join(dir,'fixture.tar')});
  assert.equal(await readFile(join(dir,'out','fixture.txt'),'utf8'),'somente teste');
 }finally{await rm(dir,{recursive:true,force:true});}
});
