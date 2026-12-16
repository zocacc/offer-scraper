import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MercadoLivreBrowser } from '../../src/browser.mjs';
import { lerPagina, normalizarPagina } from '../../src/extract.mjs';
const fixture=await fs.readFile(new URL('../fixtures/produto.html',import.meta.url),'utf8');
const tag={word:'fixture-teste',tool:'12345678'};
const generator=`<html><head><meta charset="utf-8"></head><body><textarea aria-label="Insira 1 ou mais URLs separados por 1 linha"></textarea><button role="combobox" aria-label="Selecione sua etiqueta">${tag.word}</button><button onclick="document.querySelector('#result').hidden=false">Gerar</button><div id="result" hidden><label><input type="radio" name="tipo" onchange="document.querySelector('#output').value='https://www.mercadolivre.com.br/social/fixture-teste?matt_word=fixture-teste&matt_tool=12345678&ref=fixture'">Link completo</label><input id="output" aria-label="Copie o link e comece a compartilhá-lo" value="https://meli.la/fixture"></div></body></html>`;
test('navegador lê preço visível, reconfirma identidade e guarda link gerado',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ml-browser-test-'));const w=new MercadoLivreBrowser(dir);
 try{
  await w.init();await w.launch();await w.context.unroute('**/*');
  await w.context.route('**/*',route=>route.fulfill({status:200,contentType:'text/html',body:route.request().url().includes('/afiliados/linkbuilder')?generator:fixture}));
  await w.verifyAccount(tag);assert.equal(w.estado,'conectado');
  const i=await w.readProduct('https://www.mercadolivre.com.br/bola/p/MLB27010982');assert.equal(i.precoCentavos,7290);
  assert.equal((await w.readProduct(i.url,i)).id,i.id);
  const r=await w.prepareLink(i,tag);assert.ok(r.url.includes('ref=fixture'));assert.equal(w.validateLink({...i,urlAfiliado:r.url},tag),true);
  assert.equal(w.validateLink({...i,urlAfiliado:'https://www.mercadolivre.com.br/p/MLB27010982?matt_word=fixture-teste&matt_tool=12345678'},tag),false);
  const reused=await w.prepareLink(i,tag);assert.equal(reused.geradoEm,r.geradoEm);
  const restored=new MercadoLivreBrowser(dir);await restored.init();assert.equal(restored.validateLink({...i,urlAfiliado:r.url},tag),true);
  await w.page.setContent(fixture.replace('72</span>','71</span>'));assert.equal(normalizarPagina(await w.page.evaluate(lerPagina)).precoCentavos,7190);
 } finally{await w.shutdown();await fs.rm(dir,{recursive:true,force:true});}
});
test('credencial/etiqueta divergente e bloqueio não conectam',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ml-browser-test-'));const w=new MercadoLivreBrowser(dir);
 try{
  await w.init();await w.launch();await w.context.unroute('**/*');await w.context.route('**/*',route=>route.fulfill({status:200,contentType:'text/html',body:generator}));
  await assert.rejects(w.verifyAccount({...tag,word:'outra'}),/etiqueta/);
  await w.context.unroute('**/*');await w.context.route('**/*',route=>route.fulfill({status:403,body:'Access denied'}));
  await assert.rejects(w.enqueue(()=>w.verifyAccount(tag)),/INTERVENCAO/);assert.equal(w.estado,'precisa_intervencao');
 }finally{await w.shutdown();await fs.rm(dir,{recursive:true,force:true});}
});
test('login assistido oferece noVNC com senha e volta ao modo sem interface',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ml-desktop-test-'));const w=new MercadoLivreBrowser(dir);
 const launch=w.launch.bind(w);
 w.launch=async(headless=true)=>{await launch(headless);await w.context.unroute('**/*');await w.context.route('**/*',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:generator}));};
 try{
  await w.init();const login=await w.startLogin();assert.equal(w.mode,'assistido');assert.equal(login.senha.length,8);
  const r=await fetch('http://127.0.0.1:6080/vnc.html');assert.equal(r.status,200);
  const state=await w.finishLogin(tag);assert.equal(state.estado,'conectado');assert.equal(w.mode,'headless');assert.equal(w.expires,null);assert.equal(w.children.length,0);
 }finally{await w.shutdown();await fs.rm(dir,{recursive:true,force:true});}
});
