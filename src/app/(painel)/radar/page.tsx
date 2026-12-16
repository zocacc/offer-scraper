'use client';
import { useEffect, useState } from 'react';
import { MercadoLivreBrowserCard } from '@/components/mercadolivre-browser';
import type { Candidato } from '@/lib/radar/service';
import type { Nicho, Grupo } from '@/lib/radar/model';
interface Acompanhado {chave:string;nicho:string;item:{titulo:string;precoCentavos:number;vendedor:string;observadoEm:string;url:string};evidencia:{dias:number};motivo:string}
interface Estado {acompanhamento:Acompanhado[];coleta:{estado:string;detalhe:string};nichos:Nicho[];grupos:Grupo[];candidatos:Candidato[];lojas:{loja:string;ativa:boolean;motivo:string}[];produtos:number;envios:{id:string;status:string;detalhe:string;grupo:string}[];eventos:{id:number;em:string;detalhe:string}[];modoTeste:boolean}
export default function Radar() {
 const [dados,setDados]=useState<Estado>(); const [aviso,setAviso]=useState(''); const [busy,setBusy]=useState(false);
 const [selecionado,setSelecionado]=useState<Candidato>(); const [texto,setTexto]=useState(''); const [destinos,setDestinos]=useState<string[]>([]);
 async function carregar(){ const r=await fetch('/api/radar'); const d=await r.json(); if(!r.ok) throw new Error(d.erro); setDados(d); }
 useEffect(()=>{void carregar().catch(e=>setAviso(e.message));const timer=setInterval(()=>void carregar().catch(()=>{}),5000);return()=>clearInterval(timer);},[]);
 async function acao(body:unknown){setBusy(true);setAviso('');try {const r=await fetch('/api/radar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); const d=await r.json(); if(!r.ok)throw new Error(d.erro);setAviso(JSON.stringify(d));await carregar();}catch(e){setAviso(String(e));}finally{setBusy(false);}}
 const input='border rounded p-2 bg-transparent';
 return <main className="p-6 space-y-6 max-w-5xl mx-auto">
 <h1 className="text-3xl font-bold">Radar por nicho</h1>
 <p>Descubra produtos, acompanhe preços e revise cada publicação. Até 5 grupos e 10 publicações por dia.</p>
 <p role="status">{aviso}</p>
 <MercadoLivreBrowserCard/>
 <section className="border rounded p-4 space-y-2"><h2 className="font-bold">Integrações</h2>
 <p>{dados?.modoTeste?'Simulação ativa: nenhuma mensagem será enviada.':'Envios reais habilitados na configuração.'} · {dados?.produtos||0} produtos acompanhados</p>
 {dados?.lojas.map(l=><p key={l.loja}>{l.loja}: {l.ativa?'ativa':'pendente'} — {l.motivo}</p>)}
 <button className={input} disabled={busy||dados?.coleta?.estado==='coletando'} onClick={()=>acao({acao:'coletar'})}>Buscar e atualizar preços</button>
 <p>Coleta: {dados?.coleta?.estado || 'aguardando'}</p>
 <details><summary>Detalhes da coleta</summary><p>{dados?.coleta?.detalhe}</p></details>
 </section>
 <form className="border rounded p-4 flex flex-wrap gap-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const lista=(k:string)=>String(f.get(k)||'').split(',').map(s=>s.trim()).filter(Boolean);let categorias;try{categorias=JSON.parse(String(f.get('categorias')||'{}'));}catch{setAviso('Categorias devem ser um objeto JSON válido');return;}acao({acao:'nicho',id:f.get('id'),nome:f.get('nome'),incluir:lista('incluir'),excluir:lista('excluir'),categorias});}}>
 <h2 className="w-full font-bold">Criar ou atualizar nicho</h2>
 <input className={input} name="id" placeholder="Identificador: basquete" required/><input className={input} name="nome" placeholder="Nome: Basquete" required/>
 <input className={input} name="incluir" placeholder="Incluir: basquete, basketball" required/><input className={input} name="excluir" placeholder="Excluir: futebol, infantil"/>
 <input className={input+' w-full'} name="categorias" placeholder={'Categorias por loja: {"amazon":["categoria-id"]}'} defaultValue="{}"/>
 <button className={input} disabled={busy}>Salvar nicho</button>
 <p className="w-full">{dados?.nichos.map(n=>`${n.id}: ${n.incluir.join(', ')}`).join(' · ')}</p>
 </form>
 <form className="border rounded p-4 flex flex-wrap gap-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);acao({acao:'grupo',...Object.fromEntries(f)});}}>
 <h2 className="w-full font-bold">Vincular grupo próprio</h2>
 <input className={input} name="jid" placeholder="JID do grupo (@g.us)" required/><input className={input} name="nome" placeholder="Nome do grupo" required/>
 <input className={input} name="instancia" placeholder="ID do WhatsApp conectado" required/>
 <select className={input} name="nichoId" required><option value="">Escolha um nicho</option>{dados?.nichos.map(n=><option key={n.id} value={n.id}>{n.nome}</option>)}</select>
 <button className={input} disabled={busy}>Salvar grupo</button>
 <p className="w-full">Consulte JID e instância em Conexões. Cada grupo pertence a um nicho.</p>
 </form>
 <section className="space-y-3"><h2 className="text-xl font-bold">Produtos em acompanhamento</h2>
 {!dados?.acompanhamento?.length&&<p>Nenhum produto observado ainda. Conecte o Mercado Livre e inicie uma coleta.</p>}
 {dados?.acompanhamento?.map(p=><article className="border rounded p-3 space-y-1" key={p.chave+p.nicho}>
 <a className="font-bold underline" href={p.item.url} target="_blank" rel="noreferrer">{p.item.titulo}</a>
 <p>R$ {(p.item.precoCentavos/100).toFixed(2)} · {p.evidencia.dias} dias observados · {p.item.vendedor}</p>
 <p>{p.motivo}</p><p>Última leitura: {p.item.observadoEm}</p>
 </article>)}
 </section>
 <section className="space-y-3"><h2 className="text-xl font-bold">Candidatos para revisão</h2>
 <p>Queda mínima de 15% ante a mediana diária dos 30 dias anteriores. Histórico mínimo de 3 dias observados ao longo de 7 dias.</p>
 {!dados?.candidatos.length&&<p>Nenhum candidato. Os produtos coletados aparecem acima enquanto formam histórico.</p>}
 {dados?.candidatos.map(c=><article className="border rounded p-4" key={c.id}><h3 className="font-bold">{c.item.titulo}</h3><p>{c.loja} · R$ {(c.item.precoCentavos/100).toFixed(2)} · queda {c.evidencia.queda.toFixed(1)}%</p><p>Mediana: R$ {(c.evidencia.referencia/100).toFixed(2)} · {c.evidencia.dias} dias · observado em {c.item.observadoEm}</p><details><summary>Ver observações de preço</summary>{c.amostras?.map(a=><p key={a.em}>{a.em}: R$ {(a.preco/100).toFixed(2)}</p>)}</details><p>{!c.item.urlAfiliado?'Link oficial pendente: gere na Central de Afiliados e associe no cartão do Mercado Livre acima.':'Link de afiliado preparado'}</p><p>Vendedor {c.item.vendedor} · {c.item.variacao}</p><a href={c.item.url} target="_blank" rel="noreferrer">Ver na loja</a> <button className={input} disabled={!c.item.urlAfiliado} onClick={()=>{const basePreco=c.loja==='mercadolivre'&&c.item.vendedor.startsWith('ml_seller:')?'(preço anunciado na API, sem frete/cupons)':'à vista, sem frete';setSelecionado(c);setDestinos([]);setTexto(`${c.item.titulo}\nR$ ${(c.item.precoCentavos/100).toFixed(2)} ${basePreco}\n${c.evidencia.queda.toFixed(1)}% abaixo da mediana observada (${c.evidencia.dias} dias)\nVariação: ${c.item.variacao} | Vendedor: ${c.item.vendedor}\n${c.item.urlAfiliado}\nLink de afiliado. Preço e estoque sujeitos a alteração.`);}}>Revisar publicação</button></article>)}
 </section>
 {selecionado&&<section className="border rounded p-4 space-y-3"><h2 className="font-bold">Aprovação: {selecionado.item.titulo}</h2><textarea className={input+' w-full h-48'} value={texto} onChange={e=>setTexto(e.target.value)}/>
 {dados?.grupos.filter(g=>g.nichoId===selecionado.nicho).map(g=><label className="block" key={g.jid}><input type="checkbox" checked={destinos.includes(g.jid)} onChange={e=>setDestinos(e.target.checked?[...destinos,g.jid]:destinos.filter(d=>d!==g.jid))}/> {g.nome}</label>)}
 <p>Preço, estoque e link serão conferidos novamente antes da publicação. Mudanças bloqueiam o envio.</p>
 <button className={input} disabled={busy||!destinos.length} onClick={()=>acao({acao:'publicar',candidatoId:selecionado.id,destinos,texto})}>{dados?.modoTeste?'Aprovar e simular':'Aprovar e publicar'}</button></section>}
 <section><h2 className="font-bold">Publicações</h2>{dados?.envios.map(e=><p key={e.id}>{e.grupo}: {e.status} — {e.detalhe}</p>)}</section>
 <section><h2 className="font-bold">Últimas coletas</h2>{dados?.eventos.map(e=><p key={e.id}>{e.em}: {e.detalhe}</p>)}</section>
 </main>;
}
