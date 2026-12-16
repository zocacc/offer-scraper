import test from 'node:test';
import assert from 'node:assert/strict';
import { limitarNavegacao } from '../src/navigation.mjs';
function request(url,frameMissing=false,closing=false){
 const result={continued:0,aborted:0};
 const frame={page:()=>({mainFrame:()=>frame})};
 return {result,route:{request:()=>({url:()=>url,isNavigationRequest:()=>true,frame:()=>{if(frameMissing)throw new Error('Frame not created');return frame;}}),continue:async()=>{if(closing)throw new Error('Closed');result.continued++;},abort:async()=>{result.aborted++;}}};
}
test('popup sem frame é permitido somente para domínio esperado',async()=>{
 const ml=request('https://www.mercadolivre.com.br/afiliados/linkbuilder',true);await limitarNavegacao(ml.route,true);assert.equal(ml.result.continued,1);
 const evil=request('https://example.com/',true);await limitarNavegacao(evil.route,true);assert.equal(evil.result.aborted,1);
});
test('SSO é permitido apenas durante login humano e compras são bloqueadas',async()=>{
 const google=request('https://accounts.google.com/');await limitarNavegacao(google.route,false);assert.equal(google.result.aborted,1);
 const login=request('https://accounts.google.com/');await limitarNavegacao(login.route,true);assert.equal(login.result.continued,1);
 const buy=request('https://www.mercadolivre.com.br/checkout/');await limitarNavegacao(buy.route,true);assert.equal(buy.result.aborted,1);
});
test('fechar contexto durante navegação não produz rejeição não tratada',async()=>{
 const closed=request('https://www.mercadolivre.com.br/',false,true);await assert.doesNotReject(limitarNavegacao(closed.route));assert.equal(closed.result.aborted,1);
});
