import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { avaliar, identidade, relevante, type Item, type Nicho } from '../src/lib/radar/model';
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'radar-test-'));
process.env.PEGA_DADOS_DIR=dir;
const {radarDb} = await import('../src/lib/radar/db');
const {salvarNicho,salvarGrupo,observar,publicar,estado} = await import('../src/lib/radar/service');
const n:Nicho={id:'basquete',nome:'Basquete',incluir:['basquete'],excluir:['infantil'],categorias:{}};
const now = Date.now();
const item:Item={id:'B012345678',vendedor:'Loja A',variacao:'42',condicao:'novo',titulo:'Tênis de basquete',categoria:'calcados',precoCentavos:10000,moeda:'BRL',estoque:true,url:'https://www.amazon.com.br/dp/B012345678',urlAfiliado:'https://www.amazon.com.br/dp/B012345678?tag=teste-20',observadoEm:new Date(now).toISOString()};
const samples=[8,4,1].map(d=>({preco:10000,em:new Date(now-d*86400000).toISOString()}));
test('limite de 15%, histórico suficiente, referência exclui futuro e observação atual',()=>{
 assert.equal(avaliar(samples,8500,now).candidata,true);
 assert.equal(avaliar(samples,8501,now).candidata,false);
 assert.equal(avaliar(samples.slice(1),8000,now).suficiente,false);
 assert.equal(avaliar([...samples,{preco:1,em:new Date(now).toISOString()}],8500,now).referencia,10000);
});
test('frequência intradiária não muda o peso de um dia',()=>{
 const s=[...samples,...Array.from({length:50},()=>({preco:20000,em:samples[0].em}))];
 assert.equal(avaliar(s,8500,now).referencia,10000);
});
test('nicho e identidade respeitam termos, exclusões, vendedor e variação',()=>{
 assert.equal(relevante(n,item,'amazon'),true);
 assert.equal(relevante(n,{...item,titulo:'Tênis basquete infantil'},'amazon'),false);
 assert.notEqual(identidade('amazon',item),identidade('amazon',{...item,variacao:'40'}));
 assert.notEqual(identidade('amazon',item),identidade('amazon',{...item,vendedor:'Loja B'}));
});
test('histórico recorrente produz nova campanha para mesmo produto e evita repetida',()=>{
 salvarNicho(n); salvarGrupo({jid:'123@g.us',nome:'Basquete',instancia:'principal',nichoId:n.id});
 for(const s of samples) observar(n,'amazon',{...item,observadoEm:s.em},Date.parse(s.em));
 const c=observar(n,'amazon',{...item,precoCentavos:8000},now);
 assert.ok(c); assert.equal(estado().produtos,1);
 assert.equal(observar(n,'amazon',{...item,precoCentavos:8000},now),undefined);
 assert.ok(observar(n,'amazon',{...item,precoCentavos:7000,observadoEm:new Date(now+1).toISOString()},now+1));
});
test('preço antigo não entra como observação nova',()=>{
 assert.throws(()=>observar(n,'amazon',{...item,observadoEm:samples[0].em}),/recente/);
});
test('revisão bloqueia mudança de preço, estoque e falha de consulta',async()=>{
 const c=estado().candidatos[0]; let calls=0;
 const enviar=async()=>{calls++;return 'id';};
 await assert.rejects(publicar(c.id,['123@g.us'],c.item.urlAfiliado,{consultar:async()=>[{...c.item,precoCentavos:1}],enviar}),/mudou/);
 await assert.rejects(publicar(c.id,['123@g.us'],c.item.urlAfiliado,{consultar:async()=>[{...c.item,estoque:false}],enviar}),/confirmados/);
 await assert.rejects(publicar(c.id,['123@g.us'],c.item.urlAfiliado,{consultar:async()=>{throw new Error('offline');},enviar}),/offline/);
 assert.equal(calls,0);
});
test('simulação não envia; resultado incerto fica persistido e bloqueia repetição',async()=>{
 const db=radarDb(); db.prepare('UPDATE marcas SET amazon_tag=?').run('teste-20');
 const c=estado().candidatos[0]; let calls=0;
 const deps={consultar:async()=>[c.item],enviar:async()=>{calls++;throw new Error('resposta perdida');}};
 assert.equal((await publicar(c.id,['123@g.us'],c.item.urlAfiliado,deps))[0].status,'simulado');
 assert.equal(calls,0);
 db.prepare("INSERT OR REPLACE INTO configuracoes VALUES ('modo_teste','false')").run();
 assert.equal((await publicar(c.id,['123@g.us'],c.item.urlAfiliado,deps))[0].status,'incerto');
 await assert.rejects(publicar(c.id,['123@g.us'],c.item.urlAfiliado,deps),/já registrada/);
 assert.equal(calls,1);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM radar_envios WHERE status='incerto'").get()?.n,1);
});
test.after(()=>{ fs.rmSync(dir,{recursive:true,force:true}); });

test('credenciais inválidas e grupos de outro nicho não publicam',async()=>{
 const db=radarDb(); const c=estado().candidatos[1]; let calls=0;
 const deps={consultar:async()=>[{...c.item,observadoEm:new Date().toISOString()}],enviar:async()=>{calls++;return 'id';}};
 await assert.rejects(publicar(c.id,['999@g.us'],c.item.urlAfiliado,deps),/grupos do nicho/);
 db.prepare('UPDATE marcas SET amazon_tag=?').run('outra-20');
 await assert.rejects(publicar(c.id,['123@g.us'],c.item.urlAfiliado,deps),/Comissão/);
 assert.equal(calls,0); db.prepare('UPDATE marcas SET amazon_tag=?').run('teste-20');
});
test('limite diário é aplicado antes de enviar',async()=>{
 const db=radarDb(); const c=estado().candidatos[1]; let calls=0;
 for(let i=0;i<10;i++)db.prepare('INSERT INTO radar_envios VALUES (?,?,?,?,?,?,?)').run(`limite-${i}`,`outro-${i}`,'123@g.us','enviado','texto',new Date().toISOString(),'');
 await assert.rejects(publicar(c.id,['123@g.us'],c.item.urlAfiliado,{consultar:async()=>[{...c.item,observadoEm:new Date().toISOString()}],enviar:async()=>{calls++;return 'id';}}),/dez publicações/);
 assert.equal(calls,0);
});

test('aprovações concorrentes reservam um único envio real',async()=>{
 const db=radarDb(); db.prepare("DELETE FROM radar_envios WHERE id LIKE 'limite-%'").run();
 db.prepare("DELETE FROM radar_locks WHERE nome='publicacao'").run();
 const c=estado().candidatos[1]; let calls=0;
 const deps={consultar:async()=>[{...c.item,observadoEm:new Date().toISOString()}],enviar:async()=>{calls++;await new Promise(r=>setTimeout(r,10));return 'id-confirmado';}};
 const resultados=await Promise.allSettled([publicar(c.id,['123@g.us'],c.item.urlAfiliado,deps),publicar(c.id,['123@g.us'],c.item.urlAfiliado,deps)]);
 assert.equal(resultados.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(calls,1);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM radar_envios WHERE candidato=? AND status='enviado'").get(c.id)?.n,1);
});
