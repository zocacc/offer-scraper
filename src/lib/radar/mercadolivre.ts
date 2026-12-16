import { segredoInterno } from "../segredo-interno";
import { getDb, type Marca } from "../db";
import { lerTagMercadoLivre } from "../afiliado";
import { itemSchema, type Item, type Nicho } from "./model";
import { estadoOAuthPublicoML } from "./ml-oauth";
import { coletarMLApi, consultarMLApi, validarLinkImportadoML } from "./ml-api";

export interface EstadoML {
  modo?: "api" | "browser";
  estado: string;
  detalhe: string;
  coletaLiberada?: boolean;
  etiqueta?: string | null;
  loginAte?: string | null;
  progresso?: { encontrados: number; observados: number; descartados: number; erros: string[] } | null;
}

export function modoBrowserExplicito(): boolean {
  return process.env.MERCADOLIVRE_MODO === "browser";
}

export async function mlRequest<T>(rota: string, body?: unknown, timeout = 30000): Promise<T> {
  const base = process.env.MERCADOLIVRE_BROWSER_URL || "http://127.0.0.1:4330";
  let res: Response;
  try {
    res = await fetch(`${base.replace(/\/$/, "")}${rota}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", "x-pega-segredo": segredoInterno() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new Error("Serviço de navegador indisponível ou ocupado; confira o container Mercado Livre");
  }
  const d = await res.json();
  if (!res.ok) throw new Error(d.erro || "Falha no navegador Mercado Livre");
  return d as T;
}

export async function estadoML(): Promise<EstadoML> {
  if (modoBrowserExplicito()) {
    try {
      return { modo: "browser", ...(await mlRequest<EstadoML>("/status", undefined, 3000)) };
    } catch {
      return { modo: "browser", estado: "offline", detalhe: "Inicie o container do Mercado Livre para conectar sua conta" };
    }
  }
  const oauth = estadoOAuthPublicoML();
  return {
    modo: "api",
    estado: oauth.conectado ? "conectado" : oauth.estado,
    detalhe: oauth.detalhe,
    coletaLiberada: oauth.coletaLiberada,
  };
}

export function tagML() {
  const marca = getDb().prepare("SELECT * FROM marcas ORDER BY criado_em LIMIT 1").get() as unknown as Marca | undefined;
  const t = lerTagMercadoLivre(marca?.mercadolivre_tag);
  if (!t.completa) throw new Error("Configure primeiro a identificação de afiliado do Mercado Livre");
  return { word: t.word, tool: t.tool };
}

export async function coletarML(nicho: Nicho, conhecidos: Item[]) {
  if (modoBrowserExplicito()) {
    const result = await mlRequest<{
      itens: unknown[];
      encontrados: number;
      observados: number;
      descartados: number;
      erros: string[];
    }>("/coletar", { nicho, conhecidos }, 660000);
    return { ...result, itens: result.itens.map((i) => itemSchema.parse(i)) };
  }
  return coletarMLApi(nicho, conhecidos);
}

export async function consultarML(item: Item) {
  if (modoBrowserExplicito()) {
    return itemSchema.parse(await mlRequest("/produto", { item }));
  }
  return consultarMLApi(item);
}

export async function prepararLinkML(item: Item) {
  if (modoBrowserExplicito()) {
    const r = await mlRequest<{
      url: string;
      produto: string;
      urlProduto: string;
      word: string;
      tool: string;
      geradoEm: string;
    }>("/link/preparar", { item, tag: tagML() }, 60000);
    return { ...item, urlAfiliado: r.url };
  }
  // Na API oficial não existe geração automática de links de afiliado: links oficiais são importados pelo operador.
  return item;
}

export async function validarLinkML(item: Item) {
  if (modoBrowserExplicito()) {
    return (await mlRequest<{ valido: boolean }>("/link/validar", { item, tag: tagML() })).valido;
  }
  return validarLinkImportadoML(item);
}
