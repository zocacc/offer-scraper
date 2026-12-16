import { z } from 'zod';
import { fetchSeguro } from '../rede-segura';
import { itemSchema, lojas, type Nicho, type Item } from './model';
import { consultarML, modoBrowserExplicito } from './mercadolivre';
import { estadoOAuthPublicoML } from './ml-oauth';
export function statusLojas() {
  return lojas.map(loja => {
    if (loja === 'mercadolivre') {
      if (modoBrowserExplicito()) {
        return { loja, ativa: process.env.MERCADOLIVRE_BROWSER_ENABLED !== 'false', motivo: 'Navegador experimental; conecte a conta e acompanhe o estado abaixo.' };
      }
      const oauth = estadoOAuthPublicoML();
      return { loja, ativa: oauth.coletaLiberada, motivo: oauth.detalhe };
    }
    return { loja, ativa: process.env[`RADAR_${loja.toUpperCase()}_VALIDADO`] === 'sim' && Boolean(process.env[`RADAR_${loja.toUpperCase()}_URL`]), motivo: 'Requer fonte autorizada, credenciais e comissão verificadas pelo operador.' };
  });
}
// Contrato para adaptadores autorizados. Não presume que um endpoint público é uma API oficial.
export async function consultar(loja: typeof lojas[number], nicho: Nicho, produto?: string | Item) {
  if (loja === 'mercadolivre') {
    if (!produto || typeof produto === 'string') throw new Error('Mercado Livre exige referência completa do anúncio, vendedor e variação');
    return [await consultarML(produto)];
  }
  if (!statusLojas().find(l => l.loja === loja)?.ativa) throw new Error(`${loja}: integração pendente de validação`);
  const prefixo = `RADAR_${loja.toUpperCase()}`;
  const url = new URL(process.env[`${prefixo}_URL`]!);
  if (url.protocol !== 'https:') throw new Error('O adaptador precisa de HTTPS');
  url.searchParams.set('termos', nicho.incluir.join(','));
  url.searchParams.set('categorias', (nicho.categorias[loja] || []).join(','));
  if (produto) url.searchParams.set('produto', typeof produto === 'string' ? produto : produto.id);
  const token = process.env[`${prefixo}_TOKEN`];
  const res = await fetchSeguro(url.toString(), { redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`${loja}: adaptador respondeu ${res.status}`);
  const reader = res.body?.getReader(); if (!reader) throw new Error('Resposta vazia');
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) { const {done,value} = await reader.read(); if (done) break; size += value.length; if (size > 2000000) { await reader.cancel(); throw new Error('Feed excedeu 2 MB'); } chunks.push(value); }
  return z.object({ itens: z.array(itemSchema).max(1000) }).parse(JSON.parse(Buffer.concat(chunks).toString())).itens;
}
