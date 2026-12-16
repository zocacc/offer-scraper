import { z } from 'zod';

export const lojas = ['amazon', 'mercadolivre', 'shopee', 'aliexpress'] as const;
export const itemSchema = z.object({
  id: z.string().min(1), vendedor: z.string().min(1), variacao: z.string().min(1),
  condicao: z.literal('novo'), titulo: z.string().min(1).max(300), categoria: z.string(),
  precoCentavos: z.number().int().positive(), moeda: z.literal('BRL'), estoque: z.boolean(),
  url: z.string().url(), urlAfiliado: z.union([z.string().url(), z.literal('')]).default(''),
  observadoEm: z.string().datetime(),
});
export type Item = z.infer<typeof itemSchema>;
export interface Nicho { id: string; nome: string; incluir: string[]; excluir: string[]; categorias: Partial<Record<typeof lojas[number], string[]>> }
export interface Grupo { jid: string; nome: string; instancia: string; nichoId: string }
export const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function relevante(n: Nicho, item: Item, loja: typeof lojas[number]) {
  const texto = normalizar(item.titulo);
  const contem = (termo: string) => (` ${texto.replace(/[^a-z0-9]+/g, ' ')} `).includes(` ${normalizar(termo).replace(/[^a-z0-9]+/g, ' ').trim()} `);
  return !n.excluir.some(contem) && (n.incluir.some(contem) || (n.categorias[loja] || []).includes(item.categoria));
}
export function identidade(loja: string, item: Item) {
  return JSON.stringify([loja, item.id, item.vendedor, item.variacao, item.condicao]);
}
export function avaliar(amostras: { preco: number; em: string }[], preco: number, agora = Date.now()) {
  const anteriores = amostras.filter(a => Date.parse(a.em) < agora && Date.parse(a.em) >= agora - 30 * 86400000);
  // Um voto por dia: fontes mais frequentes não distorcem a referência.
  const dias = new Map<string, number[]>();
  for (const a of anteriores) { const d = a.em.slice(0, 10); dias.set(d, [...(dias.get(d) || []), a.preco]); }
  const mediana = (xs: number[]) => { const s = [...xs].sort((a,b) => a-b); const m = Math.floor(s.length/2); return s.length % 2 ? s[m] : (s[m-1]+s[m])/2; };
  const valores = [...dias.values()].map(mediana);
  const referencia = valores.length ? mediana(valores) : 0;
  const suficiente = dias.size >= 3 && anteriores.some(a => agora - Date.parse(a.em) >= 7 * 86400000);
  const queda = referencia ? 100 * (referencia - preco) / referencia : 0;
  return { suficiente, referencia, dias: dias.size, queda, candidata: suficiente && queda >= 15 };
}
