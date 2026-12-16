import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Item, Nicho } from '../src/lib/radar/model';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ml-radar-test-'));process.env.PEGA_DADOS_DIR=dir;process.env.MERCADOLIVRE_MODO='browser';
const {radarDb}=await import('../src/lib/radar/db');
const {salvarNicho,salvarGrupo,observar,coletar,estado,publicar}=await import('../src/lib/radar/service');
const {segredoInterno}=await import('../src/lib/segredo-interno');
const {consultar}=await import('../src/lib/radar/conector');
const secret=segredoInterno();
const n:Nicho={id:'basquete',nome:'Basquete',incluir:['basquete'],excluir:[],categorias:{}};
const url='https://www.mercadolivre.com.br/bola/p/MLB27010982?wid=MLB4149385404';
let item:Item={id:'MLB4149385404',vendedor:'www.mercadolivre.com.br/loja/teste',variacao:'laranja:7',condicao:'novo',titulo:'Bola basquete',categoria:'MLB9910',precoCentavos:8000,moeda:'BRL',estoque:true,url,urlAfiliado:'',observadoEm:new Date().toISOString()};
const official='https://www.mercadolivre.com.br/social/fixture-teste?matt_word=fixture-teste&matt_tool=12345678&ref=fixture';
let generated=false;let recebida:Item|undefined;let coletando=false;
const server=http.createServer(async(req,res)=>{
 assert.equal(req.headers['x-pega-segredo'],secret);
 let raw='';for await(const chunk of req)raw+=chunk;
 const body=raw?JSON.parse(raw):{};
 res.setHeader('Content-Type','application/json');
 let data;
 switch(req.url){
  case '/status': data={estado:'conectado',detalhe:'fixture'};break;
  case '/coletar': coletando=true;await new Promise(r=>setTimeout(r,30));data={itens:[item],encontrados:2,observados:1,descartados:1,erros:[]};break;
  case '/link/preparar': generated=true;data={url:official,produto:item.id,urlProduto:url,word:'fixture-teste',tool:'12345678',geradoEm:new Date().toISOString()};break;
  case '/produto':recebida=body.item;data=item;break;
  case '/link/validar':data={valido:generated&&body.item.urlAfiliado===official};break;
  default:res.statusCode=404;data={erro:'fixture sem rota'};
 }
 res.end(JSON.stringify(data));
});
await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
process.env.MERCADOLIVRE_BROWSER_URL=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
test('coleta persistida, acompanhamento e candidato com link oficial sem feed genérico',async()=>{
 salvarNicho(n);salvarGrupo({jid:'123@g.us',nome:'Teste',instancia:'principal',nichoId:n.id});
 const db=radarDb();db.prepare('UPDATE marcas SET mercadolivre_tag=?').run('fixture-teste:12345678');
 const now=Date.now();
 for(const day of [8,4,1]){const em=new Date(now-day*86400000).toISOString();observar(n,'mercadolivre',{...item,precoCentavos:10000,observadoEm:em},Date.parse(em));}
 await coletar(true);
 const e=estado();assert.equal(e.produtos,1);assert.equal(e.acompanhamento.length,1);assert.equal(e.candidatos.length,1);assert.equal(e.candidatos[0].item.urlAfiliado,official);assert.equal(e.acompanhamento[0].item.precoCentavos,8000);
 assert.equal(e.coleta.estado,'concluida');
});
test('consulta final recebe identidade completa; link oficial é mantido sem regeneração',async()=>{
 const c=estado().candidatos[0];item={...item,observadoEm:new Date().toISOString()};let sends=0;
 const r=await publicar(c.id,['123@g.us'],official,{consultar,enviar:async()=>{sends++;return 'nunca';}});
 assert.equal(r[0].status,'simulado');assert.equal(sends,0);assert.equal(recebida?.variacao,'laranja:7');
});
test('link fabricado com a mesma tag não ganha comprovação de origem',async()=>{
 const db=radarDb();const c=estado().candidatos[0];c.item.urlAfiliado='https://www.mercadolivre.com.br/p/MLB27010982?matt_word=fixture-teste&matt_tool=12345678';
 db.prepare('UPDATE radar_candidatos SET dados=? WHERE id=?').run(JSON.stringify(c),c.id);
 await assert.rejects(publicar(c.id,['123@g.us'],c.item.urlAfiliado,{consultar,enviar:async()=>{throw new Error('não enviar');}}),/origem confirmada/);
});
test('coletas manuais concorrentes iniciam um único trabalho',async()=>{
 coletando=false;const resultados=await Promise.all([coletar(true),coletar(true)]);
 assert.equal(coletando,true);assert.equal(resultados.filter(r=>'detalhe' in r).length,1);
});
test.after(async()=>{await new Promise<void>(r=>server.close(()=>r()));fs.rmSync(dir,{recursive:true,force:true});});
