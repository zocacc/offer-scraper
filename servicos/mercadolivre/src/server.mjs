import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { MercadoLivreBrowser } from './browser.mjs';

const secret=fs.readFileSync(process.env.ML_SECRET_FILE || '/run/pega-segredo','utf8').trim();
if(!secret) throw new Error('Segredo interno ausente');
const worker=new MercadoLivreBrowser(process.env.ML_DATA_DIR || '/data');
await worker.init();
const tag=z.object({word:z.string().regex(/^[A-Za-z0-9._-]{2,60}$/),tool:z.string().regex(/^\d{3,20}$/)});
const item=z.object({id:z.string().regex(/^MLB\d+$/),vendedor:z.string().min(1).max(300),variacao:z.string().min(1).max(3000),condicao:z.literal('novo'),titulo:z.string().min(1).max(300),categoria:z.string(),precoCentavos:z.number().int().positive(),moeda:z.literal('BRL'),estoque:z.boolean(),url:z.string().url(),urlAfiliado:z.string().default(''),observadoEm:z.string().datetime()});
const niche=z.object({id:z.string().min(1).max(100),nome:z.string().min(1).max(100),incluir:z.array(z.string().min(1).max(100)).min(1).max(30),excluir:z.array(z.string().min(1).max(100)).max(30),categorias:z.record(z.string(),z.array(z.string().max(100))).default({})});
function reply(res,status,data){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
const server=http.createServer(async(req,res)=>{
  const token=typeof req.headers['x-pega-segredo']==='string'?req.headers['x-pega-segredo']:'';
  const digest=s=>crypto.createHash('sha256').update(s).digest();
  if(!crypto.timingSafeEqual(digest(token),digest(secret)))return reply(res,401,{erro:'Não autorizado'});
  const route=new URL(req.url,'http://localhost').pathname;
  if(req.method==='GET' && route==='/status')return reply(res,200,worker.status());
  if(req.method!=='POST')return reply(res,404,{erro:'Recurso inexistente'});
  try{
    let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>1000000)throw new Error('Requisição muito grande');}
    const body=JSON.parse(raw || '{}'); let result;
    switch(route){
      case '/login/iniciar': result=await worker.enqueue(()=>worker.startLogin(),true);break;
      case '/login/concluir': {const t=tag.parse(body.tag);result=await worker.enqueue(()=>worker.finishLogin(t),true);break;}
      case '/login/cancelar':result=await worker.enqueue(()=>worker.cancelLogin(),true);break;
      case '/validar':{const t=tag.parse(body.tag);result=await worker.enqueue(()=>worker.verifyAccount(t),true);break;}
      case '/coletar':{const b=z.object({nicho:niche,conhecidos:z.array(item).max(30)}).parse(body);result=await worker.enqueue(()=>worker.collect(b.nicho,b.conhecidos));break;}
      case '/produto':{const b=z.object({item}).parse(body);result=await worker.enqueue(async()=>{worker.ensureReady();await worker.launch();return worker.readProduct(b.item.url,b.item);},true);break;}
      case '/link/preparar':{const b=z.object({item,tag}).parse(body);result=await worker.enqueue(()=>worker.prepareLink(b.item,b.tag),true);break;}
      case '/link/validar':{const b=z.object({item,tag}).parse(body);result={valido:worker.validateLink(b.item,b.tag)};break;}
      default:return reply(res,404,{erro:'Recurso inexistente'});
    }
    return reply(res,200,result);
  }catch(e){
    const msg=e instanceof z.ZodError?'Dados inválidos':String(e.message || 'Falha no navegador');
    // Não transmite o stack/call log do Playwright nem páginas autenticadas.
    const safe=/timeout|locator\.|browserType|Target page|page\./i.test(msg)?'Página não respondeu como esperado; verifique a sessão e o layout do Mercado Livre':msg.slice(0,300);
    if(worker.estado==='precisa_validar' && /LOGIN:|INTERVENCAO:/.test(msg)){worker.estado='precisa_intervencao';worker.detalhe=safe;}
    return reply(res,422,{erro:safe});
  }
});
server.listen(Number(process.env.PORT || 4330),'0.0.0.0',()=>console.log('Coletor Mercado Livre iniciado na porta 4330'));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{server.close();await worker.shutdown();process.exit(0);});
