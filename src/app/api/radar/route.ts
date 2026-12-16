import { NextResponse } from 'next/server';
import { z } from 'zod';
import { estado, salvarNicho, salvarGrupo, coletar, publicar } from '@/lib/radar/service';
import { estadoML } from '@/lib/radar/mercadolivre';
import { lojas } from '@/lib/radar/model';
export const dynamic = 'force-dynamic';
const termo = z.string().trim().min(1).max(100);
const schema = z.discriminatedUnion('acao',[
  z.object({acao:z.literal('nicho'),id:termo,nome:termo,incluir:z.array(termo).min(1).max(30),excluir:z.array(termo).max(30),categorias:z.record(z.enum(lojas),z.array(termo).max(30))}),
  z.object({acao:z.literal('grupo'),jid:z.string().regex(/^\d+-?\d*@g\.us$/),nome:termo,instancia:termo,nichoId:termo}),
  z.object({acao:z.literal('coletar')}),
  z.object({acao:z.literal('publicar'),candidatoId:termo,destinos:z.array(termo).min(1).max(5).transform(xs => [...new Set(xs)]),texto:z.string().trim().min(1).max(4000)}),
]);
export async function GET() { const ml=await estadoML();const dados=estado();return NextResponse.json({...dados,mercadolivre:ml,lojas:dados.lojas.map(l=>l.loja==='mercadolivre'?{...l,ativa:ml.estado==='conectado',motivo:ml.detalhe}:l)}); }
export async function POST(req: Request) {
  try {
    const b = schema.parse(await req.json());
    switch(b.acao) {
      case 'nicho': salvarNicho(b); break;
      case 'grupo': salvarGrupo(b); break;
      case 'coletar': {
        void coletar(true).catch(e=>console.error('[radar] Falha na coleta:',e instanceof Error?e.message:'erro'));
        return NextResponse.json({detalhe:'Coleta solicitada. Acompanhe o progresso no painel.'},{status:202});
      }
      case 'publicar': return NextResponse.json({resultados:await publicar(b.candidatoId,b.destinos,b.texto)});
    }
    return NextResponse.json({ok:true});
  } catch(e) { return NextResponse.json({erro:e instanceof Error ? e.message : 'Falha na operação'}, {status:422}); }
}
