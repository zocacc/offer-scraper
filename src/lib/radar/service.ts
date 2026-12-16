import crypto from 'node:crypto';
import { getConfigOperacao, type Marca } from '../db';
import { detectarLoja, linkComTagDoUsuario, linkDeLojaOficial } from '../afiliado';
import { credenciaisShopee } from '../shopee-api';
import { cabecalhosWhatsapp } from '../segredo-interno';
import { consultar, statusLojas } from './conector';
import { coletarML, estadoML, modoBrowserExplicito, prepararLinkML, validarLinkML } from './mercadolivre';
import { radarDb, transacao, lock } from './db';
import { avaliar, identidade, relevante, type Item, type Nicho, type Grupo, lojas } from './model';

export interface Candidato { id: string; nicho: string; produto: string; loja: typeof lojas[number]; item: Item; evidencia: ReturnType<typeof avaliar>; amostras: {preco:number;em:string}[] }
const id = () => crypto.randomUUID();
function listar<T>(tabela: string): T[] { return radarDb().prepare(`SELECT dados FROM ${tabela}`).all().map(r => JSON.parse(String(r.dados)) as T); }
export function produtosAcompanhados() {
  const db=radarDb();
  return db.prepare('SELECT p.chave,p.loja,p.dados,v.nicho FROM radar_produtos p JOIN radar_vinculos v ON v.produto=p.chave').all().map(row=>{
    const item=JSON.parse(String(row.dados)) as Item;
    const amostras=db.prepare('SELECT preco,em FROM radar_precos WHERE produto=? AND em>=? ORDER BY em').all(String(row.chave),new Date(Date.now()-30*86400000).toISOString()) as unknown as {preco:number;em:string}[];
    const evidencia=avaliar(amostras,item.precoCentavos);
    const motivo=Date.now()-Date.parse(item.observadoEm)>30*60000?'Leitura antiga; aguarde uma nova consulta':!item.estoque?'Sem disponibilidade confirmada':!evidencia.suficiente?'Formando histórico: mínimo de três dias observados ao longo de sete dias':evidencia.queda<15?'Queda menor que 15%':'Queda identificada; confira os candidatos para revisão';
    return {chave:String(row.chave),nicho:String(row.nicho),loja:String(row.loja),item,evidencia,motivo};
  });
}
export function estado() {
  const db = radarDb();
  return { nichos: listar<Nicho>('radar_nichos'), grupos: listar<Grupo>('radar_grupos'), candidatos: listar<Candidato>('radar_candidatos'), lojas: statusLojas(),
    acompanhamento:produtosAcompanhados(),coleta:db.prepare("SELECT estado,detalhe,atualizado_em FROM radar_coleta WHERE id=1").get() || {estado:'aguardando',detalhe:'Nenhuma coleta iniciada'},
    produtos: db.prepare('SELECT COUNT(*) AS total FROM radar_produtos').get()?.total,
    envios: db.prepare('SELECT * FROM radar_envios ORDER BY em DESC LIMIT 100').all(),
    eventos: db.prepare('SELECT * FROM radar_eventos ORDER BY id DESC LIMIT 20').all(), modoTeste: getConfigOperacao().modo_teste };
}
export function salvarNicho(n: Nicho) { radarDb().prepare('INSERT INTO radar_nichos VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET dados=excluded.dados').run(n.id, JSON.stringify(n)); }
export function salvarGrupo(g: Grupo) {
  if (!listar<Nicho>('radar_nichos').some(n => n.id === g.nichoId)) throw new Error('Nicho inexistente');
  const grupos = listar<Grupo>('radar_grupos');
  if (!grupos.some(x => x.jid === g.jid) && grupos.length >= 5) throw new Error('Limite inicial: cinco grupos');
  radarDb().prepare('INSERT INTO radar_grupos VALUES (?, ?) ON CONFLICT(jid) DO UPDATE SET dados=excluded.dados').run(g.jid, JSON.stringify(g));
}
export function observar(n: Nicho, loja: typeof lojas[number], item: Item, agora = Date.now()) {
  const em = Date.parse(item.observadoEm);
  if (em > agora || agora - em > 15*60000) throw new Error('Preço sem observação recente');
  if (!relevante(n, item, loja) || detectarLoja(item.url) !== loja || !linkDeLojaOficial(item.url)) return;
  const db = radarDb(); const chave = identidade(loja, item);
  return transacao(() => {
    db.prepare('INSERT INTO radar_produtos VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET dados=excluded.dados').run(chave, loja, JSON.stringify(item));
    db.prepare('INSERT OR IGNORE INTO radar_vinculos VALUES (?, ?)').run(n.id, chave);
    const amostras = db.prepare('SELECT preco, em FROM radar_precos WHERE produto=?').all(chave) as unknown as {preco:number;em:string}[];
    const evidencia = avaliar(amostras, item.precoCentavos, em);
    db.prepare('INSERT OR IGNORE INTO radar_precos VALUES (?, ?, ?)').run(chave, item.observadoEm, item.precoCentavos);
    if (!item.estoque || !evidencia.candidata) return;
    // Uma nova campanha por dia ou quando o preço cai novamente.
    const anterior = db.prepare('SELECT dados FROM radar_candidatos WHERE nicho=? AND produto=? ORDER BY em DESC LIMIT 1').get(n.id, chave);
    if (anterior) { const c = JSON.parse(String(anterior.dados)) as Candidato; if (em-Date.parse(c.item.observadoEm)<86400000 && item.precoCentavos >= c.item.precoCentavos) return; }
    const c: Candidato = { id:id(), nicho:n.id, produto:chave, loja, item, evidencia, amostras: amostras.filter(a => em-Date.parse(a.em)<=30*86400000) };
    db.prepare('INSERT OR IGNORE INTO radar_candidatos VALUES (?, ?, ?, ?, ?)').run(c.id,n.id,chave,JSON.stringify(c),item.observadoEm);
    return c;
  });
}
export async function coletar(forcar = false) {
  const db=radarDb();const token=id();const agora=Date.now();
  const reservado=transacao(()=>{
    const atual=db.prepare('SELECT * FROM radar_coleta WHERE id=1').get() as {estado:string;lease:number;iniciado:number}|undefined;
    if(atual && atual.estado==='coletando' && atual.lease>agora)return false;
    if(!forcar && atual && agora-atual.iniciado<15*60000)return false;
    db.prepare(`INSERT INTO radar_coleta VALUES (1,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET token=excluded.token,estado=excluded.estado,detalhe=excluded.detalhe,lease=excluded.lease,iniciado=excluded.iniciado,atualizado_em=excluded.atualizado_em`).run(token,'coletando','Consultando fontes',agora+120000,agora,new Date().toISOString());
    return true;
  });
  if(!reservado)return {detalhe:'Coleta em andamento ou aguardando o próximo ciclo'};
  const heartbeat=setInterval(()=>db.prepare('UPDATE radar_coleta SET lease=?,atualizado_em=? WHERE id=1 AND token=?').run(Date.now()+120000,new Date().toISOString(),token),30000);
  let observacoes=0;const erros:string[]=[];const resumos:unknown[]=[];
  try {
    const ml=await estadoML();
    const nichos=listar<Nicho>('radar_nichos');
    const cursorRow=db.prepare("SELECT valor FROM configuracoes WHERE chave='radar_nicho_cursor'").get();
    const cursor=Number(cursorRow?.valor || 0)%Math.max(1,nichos.length);
    const ordenados=[...nichos.slice(cursor),...nichos.slice(0,cursor)];
    for (const n of ordenados) {
      if(Date.now()-agora>10*60000)break;
      db.prepare("INSERT OR REPLACE INTO configuracoes VALUES ('radar_nicho_cursor',?)").run(String((nichos.indexOf(n)+1)%Math.max(1,nichos.length)));
      for(const {loja,ativa} of statusLojas()) {
        if(!ativa)continue;
        try {
          const rows=db.prepare("SELECT p.dados FROM radar_produtos p JOIN radar_vinculos v ON v.produto=p.chave WHERE v.nicho=? AND p.loja=? ORDER BY json_extract(p.dados,'$.observadoEm')").all(n.id,loja);
          const conhecidos=rows.map(r=>JSON.parse(String(r.dados)) as Item);
          let itens:Item[];
          if(loja==='mercadolivre') {
            if(ml.estado!=='conectado') {erros.push(`${n.nome}: Mercado Livre — ${ml.detalhe}`);continue;}
            const r=await coletarML(n,conhecidos.slice(0,30));itens=r.itens;resumos.push({nicho:n.nome,loja,encontrados:r.encontrados,observados:r.observados,descartados:r.descartados});erros.push(...r.erros.map(e=>`${n.nome}: ${e}`));
          } else {
            itens=await consultar(loja,n);const ids=new Set(itens.map(i=>i.id));
            for(const i of conhecidos)if(!ids.has(i.id)){itens.push(...await consultar(loja,n,i));ids.add(i.id);}
          }
          for(const item of itens) {
            try{observar(n,loja,item);observacoes++;}catch(e){erros.push(e instanceof Error?e.message:'Observação inválida');}
          }
          if(loja==='mercadolivre' && modoBrowserExplicito()) {
            const pendentes=listar<Candidato>('radar_candidatos').filter(c=>c.nicho===n.id && c.loja==='mercadolivre' && !c.item.urlAfiliado && Date.now()-Date.parse(c.item.observadoEm)<86400000).slice(0,10);
            for(const c of pendentes) {
              if(Date.now()-agora>10*60000)break;
              try {c.item=await prepararLinkML(c.item);db.prepare('UPDATE radar_candidatos SET dados=? WHERE id=?').run(JSON.stringify(c),c.id);}
              catch(e){erros.push(`${c.item.id}: ${e instanceof Error?e.message:'Link oficial indisponível'}`);}
            }
          }
        } catch(e){erros.push(`${n.nome}: ${e instanceof Error?e.message:'Erro na coleta'}`);}
      }
    }
    const detalhe=JSON.stringify({observacoes,resumos,erros});
    db.prepare('INSERT INTO radar_eventos (em,detalhe) VALUES (?,?)').run(new Date().toISOString(),detalhe);
    db.prepare('UPDATE radar_coleta SET estado=?,detalhe=?,atualizado_em=? WHERE id=1 AND token=?').run(erros.length?'concluida_com_avisos':'concluida',detalhe,new Date().toISOString(),token);
    return {observacoes,resumos,erros};
  } catch(e) {
    db.prepare('UPDATE radar_coleta SET estado=?,detalhe=?,atualizado_em=? WHERE id=1 AND token=?').run('erro','Coleta interrompida; tente novamente',new Date().toISOString(),token);
    throw e;
  } finally{clearInterval(heartbeat);}
}
export function mensagem(c: Candidato) {
  const basePreco = c.loja === 'mercadolivre' && c.item.vendedor.startsWith('ml_seller:')
    ? 'preço anunciado na API, sem frete/cupons'
    : 'à vista, sem frete';
  return `${c.item.titulo}\n\nR$ ${(c.item.precoCentavos/100).toFixed(2)} (${basePreco})\n${c.evidencia.queda.toFixed(1)}% abaixo da mediana observada (${c.evidencia.dias} dias)\nVariação: ${c.item.variacao} | Vendedor: ${c.item.vendedor}\n${c.item.urlAfiliado}\nLink de afiliado. Preço e estoque sujeitos a alteração.`;
}
export async function publicar(candidatoId: string, destinos: string[], texto: string, deps = { consultar, enviar: enviarWhatsapp }) {
  const db = radarDb();
  const c = listar<Candidato>('radar_candidatos').find(c => c.id === candidatoId);
  if (!c) throw new Error('Candidato inexistente');
  if (Date.now()-Date.parse(c.item.observadoEm)>86400000) throw new Error('Candidato expirado; colete novamente');
  const n = listar<Nicho>('radar_nichos').find(n => n.id === c.nicho);
  if (!n || !relevante(n,c.item,c.loja)) throw new Error('Oferta não corresponde ao nicho atual');
  const grupos = destinos.map(jid => listar<Grupo>('radar_grupos').find(g => g.jid===jid && g.nichoId===n.id));
  if (!grupos.length || grupos.some(g => !g)) throw new Error('Selecione grupos do nicho');
  if (!texto.includes(c.item.urlAfiliado) || texto.length>4000) throw new Error('Mensagem deve incluir o link de afiliado e ter até 4000 caracteres');
  if (!c.item.urlAfiliado) throw new Error('Link oficial ainda não preparado');
  const atual = (await deps.consultar(c.loja,n,c.item)).find(i => identidade(c.loja,i)===c.produto);
  if (!atual || !atual.estoque || Date.now()-Date.parse(atual.observadoEm)>5*60000 || Date.parse(atual.observadoEm)>Date.now()) throw new Error('Preço e estoque não confirmados recentemente');
  if (atual.precoCentavos!==c.item.precoCentavos || (c.loja!=='mercadolivre' && atual.urlAfiliado!==c.item.urlAfiliado) || atual.url!==c.item.url) throw new Error('Preço ou link mudou; colete e revise novamente');
  const marca = db.prepare('SELECT * FROM marcas ORDER BY criado_em LIMIT 1').get() as unknown as Marca | undefined;
  if (c.loja==='mercadolivre') {
    if(!await validarLinkML(c.item)) throw new Error('Link sem origem confirmada no gerador oficial; prepare novamente');
  } else if (!linkDeLojaOficial(atual.urlAfiliado) || !linkComTagDoUsuario(atual.urlAfiliado,marca,{shopeeApiAtiva:Boolean(credenciaisShopee()),urlOriginal:atual.url})) throw new Error('Comissão não verificada: confira suas credenciais');
  const resultados = [];
  for (const grupo of grupos as Grupo[]) {
    const tentativa = id(); const simulado = getConfigOperacao().modo_teste;
    transacao(() => {
      // Falhas após início de envio nunca são repetidas automaticamente, inclusive após reinício.
      if (db.prepare('SELECT 1 FROM radar_envios WHERE candidato=? AND grupo=? AND status != \'simulado\'').get(c.id,grupo.jid)) throw new Error('Publicação já registrada para este grupo; confira o histórico');
      const dia = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());
      const rows = db.prepare("SELECT em FROM radar_envios WHERE status != 'simulado'").all();
      if (!simulado && rows.filter(r => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date(String(r.em)))===dia).length>=10) throw new Error('Limite de dez publicações por dia');
      if (!simulado && !lock('publicacao',45000)) throw new Error('Aguarde 45 segundos entre publicações');
      db.prepare('INSERT INTO radar_envios VALUES (?, ?, ?, ?, ?, ?, ?)').run(tentativa,c.id,grupo.jid,simulado?'simulado':'incerto',texto,new Date().toISOString(),'Aprovação humana; envio iniciado');
    });
    if (simulado) { resultados.push({grupo:grupo.nome,status:'simulado'}); continue; }
    try {
      const resultado = await deps.enviar(grupo,texto);
      db.prepare('UPDATE radar_envios SET status=?, detalhe=? WHERE id=?').run('enviado',resultado,tentativa);
      resultados.push({grupo:grupo.nome,status:'enviado'});
    } catch {
      db.prepare('UPDATE radar_envios SET detalhe=? WHERE id=?').run('Resultado incerto. Confira a mensagem no grupo antes de qualquer nova ação.',tentativa);
      resultados.push({grupo:grupo.nome,status:'incerto'});
    }
  }
  return resultados;
}
async function enviarWhatsapp(g: Grupo, texto: string) {
  const base = process.env.WHATSAPP_URL || 'http://127.0.0.1:4320';
  const r = await fetch(`${base.replace(/\/$/,'')}/enviar`, { method:'POST',headers:{'Content-Type':'application/json','x-radar-publicacao':'revisada',...cabecalhosWhatsapp()},body:JSON.stringify({destino:g.jid,instancia:g.instancia,texto}),signal:AbortSignal.timeout(20000) });
  const d = await r.json(); if (!r.ok || !d.ok || !d.id) throw new Error('Resultado não confirmado');
  return `Aceito pelo WhatsApp: ${d.id}. Entrega aos participantes não confirmada.`;
}
