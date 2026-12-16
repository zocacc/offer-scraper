import { radarDb, transacao } from "./db";
import {
  ErroMLApi,
  estadoOAuthPublicoML,
  mlApiFetch,
  salvarResultadoGateML,
  type CheckEndpointML,
  type GateValidacaoML,
} from "./ml-oauth";
import { identidade, itemSchema, normalizar, relevante, type Item, type Nicho } from "./model";

interface MLBuyBoxWinner {
  item_id?: string;
  category_id?: string;
  seller_id?: number | string;
  price?: number;
  currency_id?: string;
  available_quantity?: number;
  condition?: string;
  variation_id?: number | string | null;
  permalink?: string;
  sale_terms?: Array<{ id?: string; value_name?: string }>;
}

interface MLAttribute {
  id?: string;
  name?: string;
  value_name?: string | null;
}

interface MLPicker {
  picker_id?: string;
  picker_name?: string;
  products?: Array<{
    product_id?: string;
    picker_label?: string;
    tags?: string[];
  }>;
}

interface MLCatalogProduct {
  id?: string;
  name?: string;
  status?: string;
  domain_id?: string;
  permalink?: string;
  buy_box_winner?: MLBuyBoxWinner | null;
  children_ids?: string[];
  attributes?: MLAttribute[];
  pickers?: MLPicker[];
}

interface MLSearchResponse {
  results?: MLCatalogProduct[];
  paging?: { total?: number; offset?: number; limit?: number };
}

interface MLItemDetail {
  id?: string;
  title?: string;
  seller_id?: number | string;
  category_id?: string;
  price?: number;
  currency_id?: string;
  available_quantity?: number;
  condition?: string;
  status?: string;
  permalink?: string;
  catalog_product_id?: string | null;
}

const HOSTS_LINK_OFICIAL_ML = new Set([
  "mercadolivre.com.br",
  "www.mercadolivre.com.br",
  "mercadolivre.com",
  "www.mercadolivre.com",
  "meli.la",
]);

function registrarCatalogo(prod: MLCatalogProduct) {
  if (!prod.id) return;
  const db = radarDb();
  db.prepare(
    `INSERT INTO radar_ml_catalogo (catalog_id, titulo, status, tem_winner, dados, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(catalog_id) DO UPDATE SET
       titulo = excluded.titulo,
       status = excluded.status,
       tem_winner = excluded.tem_winner,
       dados = excluded.dados,
       atualizado_em = excluded.atualizado_em`
  ).run(
    prod.id,
    (prod.name || prod.id).slice(0, 300),
    prod.status || "unknown",
    prod.buy_box_winner?.item_id ? 1 : 0,
    JSON.stringify({
      id: prod.id,
      name: prod.name,
      status: prod.status,
      domain_id: prod.domain_id,
      children_ids: (prod.children_ids || []).slice(0, 20),
      winner_item_id: prod.buy_box_winner?.item_id || null,
      winner_seller_id: prod.buy_box_winner?.seller_id ?? null,
    }),
    new Date().toISOString()
  );
}

function extrairVariacao(prod: MLCatalogProduct, winner: MLBuyBoxWinner): string {
  const partes: string[] = [];
  if (Array.isArray(prod.pickers)) {
    for (const picker of prod.pickers) {
      const sel = picker.products?.find(
        (p) => p.product_id === prod.id || (Array.isArray(p.tags) && p.tags.includes("selected"))
      );
      if (sel?.picker_label) {
        partes.push(`${picker.picker_id || picker.picker_name || "var"}:${sel.picker_label.trim()}`);
      }
    }
  }
  if (!partes.length && Array.isArray(prod.attributes)) {
    const chavesVariacao = new Set(["COLOR", "MAIN_COLOR", "SIZE", "BALL_SIZE", "SHOE_SIZE", "MODEL", "CAPACITY"]);
    for (const attr of prod.attributes) {
      if (attr.id && chavesVariacao.has(attr.id) && attr.value_name) {
        partes.push(`${attr.id.toLowerCase()}:${attr.value_name.trim()}`);
      }
    }
  }
  if (winner.variation_id !== undefined && winner.variation_id !== null && String(winner.variation_id) !== "") {
    partes.push(`vid:${String(winner.variation_id)}`);
  }
  const base = prod.id ? `cat:${prod.id}` : "unica";
  return partes.length ? `${base}|${partes.join("|")}`.slice(0, 180) : base;
}

function extrairCondicao(prod: MLCatalogProduct, winner: MLBuyBoxWinner, itemExtra?: MLItemDetail | null): string | null {
  if (typeof winner.condition === "string" && winner.condition.trim()) {
    return winner.condition.trim().toLowerCase();
  }
  if (typeof itemExtra?.condition === "string" && itemExtra.condition.trim()) {
    return itemExtra.condition.trim().toLowerCase();
  }
  const attr = prod.attributes?.find((a) => a.id === "ITEM_CONDITION");
  if (attr?.value_name) {
    const norm = normalizar(attr.value_name);
    if (norm === "novo" || norm === "new") return "new";
    return norm;
  }
  return null;
}

function montarUrlCanonicaML(catalogId: string, itemId: string, permalink?: string): string {
  if (permalink) {
    try {
      const u = new URL(permalink);
      if (
        u.protocol === "https:" &&
        (u.hostname === "www.mercadolivre.com.br" || u.hostname === "produto.mercadolivre.com.br") &&
        !u.pathname.startsWith("/social/") &&
        !u.pathname.startsWith("/sec/")
      ) {
        u.searchParams.set("wid", itemId);
        return u.toString();
      }
    } catch {
      /* usa fallback canonico abaixo */
    }
  }
  return `https://www.mercadolivre.com.br/p/${encodeURIComponent(catalogId)}?pdp_filters=item_id:${encodeURIComponent(itemId)}&wid=${encodeURIComponent(itemId)}`;
}

export function extrairCatalogIdDeItem(item: Item): string | null {
  const matchVar = item.variacao.match(/^cat:(MLB\d+)/i);
  if (matchVar) return matchVar[1].toUpperCase();
  try {
    const u = new URL(item.url);
    const matchPath = u.pathname.match(/\/p\/(MLB\d+)/i);
    if (matchPath) return matchPath[1].toUpperCase();
  } catch {
    /* url invalida */
  }
  return null;
}

function buscarLinkImportado(chaveProduto: string): string {
  const row = radarDb()
    .prepare("SELECT url_afiliado FROM radar_links_importados WHERE produto = ?")
    .get(chaveProduto) as { url_afiliado: string } | undefined;
  return row?.url_afiliado || "";
}

async function tentarDetalheItem(itemId: string): Promise<MLItemDetail | null> {
  try {
    const r = await mlApiFetch<MLItemDetail>(`/items/${encodeURIComponent(itemId)}`, {
      permitirStatus: [403, 404],
      tentativas429: 1,
      timeoutMs: 10_000,
    });
    return r.ok ? r.dados : null;
  } catch {
    return null;
  }
}

async function converterProdutoParaItem(
  prod: MLCatalogProduct,
  observadoEm: string,
   enriquecerSeNecessario = true
): Promise<{
  item: Item | null;
  motivoDescarte?: string;
  estoqueExplicito: number | null;
  condicaoBruta: string | null;
}> {
  registrarCatalogo(prod);
  const catalogId = (prod.id || "").trim();
  const winner = prod.buy_box_winner;

  if (!catalogId || prod.status !== "active" || !winner || !winner.item_id) {
    return {
      item: null,
      motivoDescarte: "Produto de catálogo sem oferta comprável (buy_box_winner nulo ou inativo)",
      estoqueExplicito: null,
      condicaoBruta: null,
    };
  }

  const itemId = String(winner.item_id).trim();
  const sellerRaw = winner.seller_id !== undefined && winner.seller_id !== null ? String(winner.seller_id).trim() : "";
  if (!itemId || !sellerRaw) {
    return {
      item: null,
      motivoDescarte: "Anúncio ou vendedor não identificável no retorno da API",
      estoqueExplicito: null,
      condicaoBruta: null,
    };
  }

  let itemExtra: MLItemDetail | null = null;
  if (
    enriquecerSeNecessario &&
    (winner.condition === undefined || winner.available_quantity === undefined || winner.price === undefined)
  ) {
    itemExtra = await tentarDetalheItem(itemId);
  }

  const preco = typeof winner.price === "number" ? winner.price : itemExtra?.price;
  const moeda = (winner.currency_id || itemExtra?.currency_id || "").toUpperCase();
  if (typeof preco !== "number" || !Number.isFinite(preco) || preco <= 0 || moeda !== "BRL") {
    return {
      item: null,
      motivoDescarte: "Preço anunciado ausente, inválido ou em moeda diferente de BRL",
      estoqueExplicito: null,
      condicaoBruta: null,
    };
  }

  const condicao = extrairCondicao(prod, winner, itemExtra);
  if (condicao !== "new") {
    return {
      item: null,
      motivoDescarte: `Condição '${condicao || "desconhecida"}' não confirmada como 'new'`,
      estoqueExplicito: null,
      condicaoBruta: condicao,
    };
  }

  const qtdExplicita =
    typeof winner.available_quantity === "number"
      ? winner.available_quantity
      : typeof itemExtra?.available_quantity === "number"
        ? itemExtra.available_quantity
        : null;

  const statusItemOk = !itemExtra?.status || itemExtra.status === "active";
  const temEstoque = statusItemOk && (qtdExplicita !== null ? qtdExplicita > 0 : Boolean(winner.item_id && prod.status === "active"));

  const titulo = (prod.name || itemExtra?.title || "").trim().slice(0, 300);
  if (!titulo) {
    return {
      item: null,
      motivoDescarte: "Título do produto ausente",
      estoqueExplicito: qtdExplicita,
      condicaoBruta: condicao,
    };
  }

  const variacao = extrairVariacao(prod, winner);
  const vendedor = `ml_seller:${sellerRaw}`;
  const categoria = String(winner.category_id || prod.domain_id || itemExtra?.category_id || "MLB");
  const url = montarUrlCanonicaML(catalogId, itemId, prod.permalink || winner.permalink || itemExtra?.permalink);

  const rascunho: Item = itemSchema.parse({
    id: itemId,
    vendedor,
    variacao,
    condicao: "novo",
    titulo,
    categoria,
    precoCentavos: Math.round(preco * 100),
    moeda: "BRL",
    estoque: temEstoque,
    url,
    urlAfiliado: "",
    observadoEm,
  });

  const chave = identidade("mercadolivre", rascunho);
  const urlAfiliado = buscarLinkImportado(chave);
  return {
    item: urlAfiliado ? { ...rascunho, urlAfiliado } : rascunho,
    estoqueExplicito: qtdExplicita,
    condicaoBruta: condicao,
  };
}

export async function validarGateApiML(termoTeste = "basquete"): Promise<GateValidacaoML> {
  const agora = new Date().toISOString();
  const falha = (status: number, resumo: string): CheckEndpointML => ({ ok: false, status, resumo });
  const sucesso = (status: number, resumo: string): CheckEndpointML => ({ ok: true, status, resumo });

  let usersMe: CheckEndpointML = falha(0, "Não executado");
  let productsSearch: CheckEndpointML = falha(0, "Não executado");
  let productDetail: CheckEndpointML = falha(0, "Não executado");
  let ofertaConcreta: CheckEndpointML = falha(0, "Não executado");
  let usuario: GateValidacaoML["usuario"] = null;
  let camposObservados: GateValidacaoML["camposObservados"] = null;

  try {
    const rMe = await mlApiFetch<{ id?: number | string; nickname?: string; site_id?: string }>("/users/me");
    usuario = {
      id: String(rMe.dados.id || ""),
      nickname: String(rMe.dados.nickname || ""),
      siteId: String(rMe.dados.site_id || "MLB"),
    };
    usersMe = sucesso(
      rMe.status,
      `Conta autenticada: ${usuario.nickname || usuario.id} (site ${usuario.siteId})`
    );
  } catch (e) {
    const status = e instanceof ErroMLApi ? e.status : 500;
    const msg = e instanceof Error ? e.message : "Falha ao consultar /users/me";
    usersMe = falha(status, msg);
    const gate: GateValidacaoML = {
      aprovado: false,
      validadoEm: agora,
      termoTeste,
      resumo: `Gate bloqueado em /users/me: ${msg}`,
      usuario: null,
      checks: { usersMe, productsSearch, productDetail, ofertaConcreta },
      camposObservados: null,
    };
    salvarResultadoGateML(gate);
    return gate;
  }

  let listaBusca: MLCatalogProduct[] = [];
  try {
    const qs = new URLSearchParams({
      site_id: "MLB",
      status: "active",
      q: termoTeste,
      limit: "10",
    });
    const rSearch = await mlApiFetch<MLSearchResponse>(`/products/search?${qs.toString()}`);
    listaBusca = Array.isArray(rSearch.dados.results) ? rSearch.dados.results : [];
    const total = rSearch.dados.paging?.total ?? listaBusca.length;
    if (!listaBusca.length) {
      productsSearch = falha(rSearch.status, `Busca respondeu 200 mas retornou 0 produtos para '${termoTeste}'`);
    } else {
      productsSearch = sucesso(
        rSearch.status,
        `Busca de catálogo ativa: ${listaBusca.length} itens na página (total reportado: ${total})`
      );
    }
  } catch (e) {
    const status = e instanceof ErroMLApi ? e.status : 500;
    const msg = e instanceof Error ? e.message : "Falha em /products/search";
    productsSearch = falha(status, msg);
    const gate: GateValidacaoML = {
      aprovado: false,
      validadoEm: agora,
      termoTeste,
      resumo: `Gate bloqueado na busca de catálogo: ${msg}`,
      usuario,
      checks: { usersMe, productsSearch, productDetail, ofertaConcreta },
      camposObservados: null,
    };
    salvarResultadoGateML(gate);
    return gate;
  }

  if (!productsSearch.ok) {
    const gate: GateValidacaoML = {
      aprovado: false,
      validadoEm: agora,
      termoTeste,
      resumo: productsSearch.resumo,
      usuario,
      checks: { usersMe, productsSearch, productDetail, ofertaConcreta },
      camposObservados: null,
    };
    salvarResultadoGateML(gate);
    return gate;
  }

  const idsParaTestar: string[] = [];
  for (const p of listaBusca.slice(0, 5)) {
    if (p.id && !idsParaTestar.includes(p.id)) idsParaTestar.push(p.id);
  }

  let ultimoMotivoOferta = "Nenhum produto da amostra trouxe buy_box_winner com oferta concreta";
  let testouDetalhe = false;

  for (let idx = 0; idx < idsParaTestar.length && idx < 8; idx++) {
    const prodId = idsParaTestar[idx];
    try {
      const rProd = await mlApiFetch<MLCatalogProduct>(`/products/${encodeURIComponent(prodId)}`);
      testouDetalhe = true;
      const prod = rProd.dados;
      productDetail = sucesso(rProd.status, `Detalhe /products/${prodId} lido com sucesso`);

      if (!prod.buy_box_winner && Array.isArray(prod.children_ids)) {
        for (const childId of prod.children_ids.slice(0, 3)) {
          if (childId && !idsParaTestar.includes(childId) && idsParaTestar.length < 8) {
            idsParaTestar.push(childId);
          }
        }
      }

      const conv = await converterProdutoParaItem(prod, agora, true);
      camposObservados = {
        catalogId: prodId,
        itemId: prod.buy_box_winner?.item_id || null,
        sellerId:
          prod.buy_box_winner?.seller_id !== undefined && prod.buy_box_winner?.seller_id !== null
            ? String(prod.buy_box_winner.seller_id)
            : null,
        precoCentavos: conv.item?.precoCentavos ?? (typeof prod.buy_box_winner?.price === "number" ? Math.round(prod.buy_box_winner.price * 100) : null),
        moeda: prod.buy_box_winner?.currency_id || null,
        condicao: conv.condicaoBruta,
        estoqueExplicito: conv.estoqueExplicito,
        variacao: conv.item?.variacao || null,
      };

      if (conv.item && conv.item.estoque) {
        ofertaConcreta = sucesso(
          200,
          `Oferta concreta validada: anúncio ${conv.item.id}, vendedor ${conv.item.vendedor}, R$ ${(
            conv.item.precoCentavos / 100
          ).toFixed(2)}, variação ${conv.item.variacao}${
            conv.estoqueExplicito !== null
              ? `, estoque explícito (${conv.estoqueExplicito})`
              : ", estoque ativo via buy_box_winner"
          }`
        );
        break;
      }
      if (conv.motivoDescarte) {
        ultimoMotivoOferta = `${prodId}: ${conv.motivoDescarte}`;
      }
    } catch (e) {
      const status = e instanceof ErroMLApi ? e.status : 500;
      const msg = e instanceof Error ? e.message : `Falha em /products/${prodId}`;
      ultimoMotivoOferta = msg;
      if (e instanceof ErroMLApi && (e.codigo === "permissao_negada" || e.codigo === "invalid_grant")) {
        productDetail = falha(status, msg);
        break;
      }
      if (!testouDetalhe) {
        productDetail = falha(status, msg);
      }
    }
  }

  if (!testouDetalhe && !productDetail.ok) {
    productDetail = falha(0, "Nenhum ID de catálogo disponível para leitura de detalhe");
  }
  if (!ofertaConcreta.ok) {
    ofertaConcreta = falha(productDetail.ok ? 422 : productDetail.status, ultimoMotivoOferta);
  }

  const aprovado = usersMe.ok && productsSearch.ok && productDetail.ok && ofertaConcreta.ok;
  const gate: GateValidacaoML = {
    aprovado,
    validadoEm: agora,
    termoTeste,
    resumo: aprovado
      ? `Gate aprovado! API Oficial do Mercado Livre validada (${ofertaConcreta.resumo}). Coleta periódica habilitada.`
      : `Gate pendente/bloqueado: ${ofertaConcreta.resumo}. Coleta e publicação permanecem bloqueadas sem fallback para navegador.`,
    usuario,
    checks: { usersMe, productsSearch, productDetail, ofertaConcreta },
    camposObservados,
  };
  salvarResultadoGateML(gate);
  return gate;
}

export async function consultarMLApi(referencia: Item): Promise<Item> {
  const oauth = estadoOAuthPublicoML();
  if (!oauth.coletaLiberada) {
    throw new Error(`Mercado Livre API não liberada: ${oauth.detalhe}`);
  }
  const agora = new Date().toISOString();
  const catalogId = extrairCatalogIdDeItem(referencia);

  if (catalogId) {
    const rProd = await mlApiFetch<MLCatalogProduct>(`/products/${encodeURIComponent(catalogId)}`);
    const conv = await converterProdutoParaItem(rProd.dados, agora, true);
    if (conv.item && conv.item.id === referencia.id && conv.item.vendedor === referencia.vendedor) {
      return conv.item;
    }
  }

  // Caso o buy_box_winner tenha mudado para outro vendedor/anúncio, tenta conferir o item exato diretamente
  const detalhe = await tentarDetalheItem(referencia.id);
  if (
    detalhe &&
    detalhe.id === referencia.id &&
    `ml_seller:${String(detalhe.seller_id || "")}` === referencia.vendedor &&
    typeof detalhe.price === "number" &&
    detalhe.price > 0 &&
    (detalhe.currency_id || "").toUpperCase() === "BRL" &&
    (detalhe.condition || "").toLowerCase() === "new"
  ) {
    const estoque = detalhe.status === "active" && (typeof detalhe.available_quantity === "number" ? detalhe.available_quantity > 0 : true);
    const atualizado = itemSchema.parse({
      ...referencia,
      precoCentavos: Math.round(detalhe.price * 100),
      estoque,
      observadoEm: agora,
    });
    const urlAfiliado = buscarLinkImportado(identidade("mercadolivre", atualizado));
    return urlAfiliado ? { ...atualizado, urlAfiliado } : atualizado;
  }

  // Retorna item com estoque=false para bloquear publicação com segurança quando o anúncio/vendedor deixou o buy_box
  return {
    ...referencia,
    estoque: false,
    observadoEm: agora,
  };
}

export async function coletarMLApi(nicho: Nicho, conhecidos: Item[]) {
  const oauth = estadoOAuthPublicoML();
  if (!oauth.coletaLiberada) {
    throw new Error(`Gate da API Mercado Livre não aprovado: ${oauth.detalhe}`);
  }

  const itens: Item[] = [];
  const erros: string[] = [];
  const itemIdsVistos = new Set<string>();
  let encontrados = 0;
  let observados = 0;
  let descartados = 0;

  // 1. Reconsulta produtos já acompanhados (limite 30 por nicho)
  for (const antigo of conhecidos.slice(0, 30)) {
    const catalogId = extrairCatalogIdDeItem(antigo);
    if (!catalogId) continue;
    try {
      const agora = new Date().toISOString();
      const rProd = await mlApiFetch<MLCatalogProduct>(`/products/${encodeURIComponent(catalogId)}`);
      encontrados++;
      const conv = await converterProdutoParaItem(rProd.dados, agora, true);
      if (conv.item) {
        itens.push(conv.item);
        itemIdsVistos.add(conv.item.id);
        observados++;
      } else {
        descartados++;
      }
    } catch (e) {
      erros.push(`${antigo.id}: ${e instanceof Error ? e.message : "falha ao atualizar produto"}`);
    }
  }

  // 2. Descoberta de novos produtos por termos do nicho (limite 10 novos por ciclo)
  let novosNoCiclo = 0;
  const catalogosConsultados = new Set<string>();

  for (const termo of nicho.incluir.slice(0, 6)) {
    if (novosNoCiclo >= 10) break;
    try {
      const qs = new URLSearchParams({
        site_id: "MLB",
        status: "active",
        q: termo,
        limit: "20",
        offset: "0",
      });
      const rSearch = await mlApiFetch<MLSearchResponse>(`/products/search?${qs.toString()}`);
      const resultados = Array.isArray(rSearch.dados.results) ? rSearch.dados.results : [];

      for (const resumo of resultados) {
        if (novosNoCiclo >= 10) break;
        const catId = (resumo.id || "").trim();
        if (!catId || catalogosConsultados.has(catId)) continue;
        catalogosConsultados.add(catId);
        encontrados++;

        const tituloPreliminar = (resumo.name || "").trim();
        if (tituloPreliminar) {
          const textoNorm = ` ${normalizar(tituloPreliminar).replace(/[^a-z0-9]+/g, " ")} `;
          const excluido = nicho.excluir.some((ex) =>
            textoNorm.includes(` ${normalizar(ex).replace(/[^a-z0-9]+/g, " ").trim()} `)
          );
          if (excluido) {
            descartados++;
            continue;
          }
        }

        const rDet = await mlApiFetch<MLCatalogProduct>(`/products/${encodeURIComponent(catId)}`);
        const prod = rDet.dados;

        const candidatosCatalogo: MLCatalogProduct[] = [prod];
        if (!prod.buy_box_winner && Array.isArray(prod.children_ids) && prod.children_ids.length > 0) {
          registrarCatalogo(prod);
          for (const childId of prod.children_ids.slice(0, 2)) {
            if (!childId || catalogosConsultados.has(childId)) continue;
            catalogosConsultados.add(childId);
            const rChild = await mlApiFetch<MLCatalogProduct>(`/products/${encodeURIComponent(childId)}`);
            candidatosCatalogo.push(rChild.dados);
          }
        }

        for (const alvo of candidatosCatalogo) {
          if (novosNoCiclo >= 10) break;
          const conv = await converterProdutoParaItem(alvo, new Date().toISOString(), true);
          if (!conv.item) {
            descartados++;
            continue;
          }
          if (itemIdsVistos.has(conv.item.id)) continue;
          if (!relevante(nicho, conv.item, "mercadolivre")) {
            descartados++;
            continue;
          }
          itens.push(conv.item);
          itemIdsVistos.add(conv.item.id);
          observados++;
          novosNoCiclo++;
        }
      }
    } catch (e) {
      erros.push(`busca '${termo}': ${e instanceof Error ? e.message : "falha na busca API"}`);
      if (e instanceof ErroMLApi && (e.codigo === "permissao_negada" || e.codigo === "invalid_grant")) {
        break;
      }
    }
  }

  return { itens, encontrados, observados, descartados, erros };
}

export function validarFormatoLinkPortalML(urlStr: string): string {
  const limpo = urlStr.trim();
  let u: URL;
  try {
    u = new URL(limpo);
  } catch {
    throw new Error("URL de afiliado inválida");
  }
  if (u.protocol !== "https:") {
    throw new Error("Link oficial de afiliado deve usar HTTPS");
  }
  const host = u.hostname.toLowerCase();
  if (!HOSTS_LINK_OFICIAL_ML.has(host)) {
    throw new Error(`Domínio não permitido para link oficial Mercado Livre (${host})`);
  }
  const ehCurtoMeli = host === "meli.la" && u.pathname.length > 1;
  const ehSocialOuSec = /^\/(social|sec)\/[A-Za-z0-9_-]+/i.test(u.pathname);
  if (!ehCurtoMeli && !ehSocialOuSec) {
    throw new Error(
      "Informe um link oficial gerado na Central de Afiliados (/social/..., /sec/... ou meli.la/...). URLs montadas manualmente com matt_word/matt_tool não são aceitas."
    );
  }
  return u.toString();
}

export function importarLinkOficialML(input: {
  chaveProduto: string;
  urlAfiliado: string;
  origemDeclarada: "portal_afiliados_ml";
  vendedorEsperado?: string;
  variacaoEsperada?: string;
}) {
  if (input.origemDeclarada !== "portal_afiliados_ml") {
    throw new Error("Confirme que o link foi gerado oficialmente no portal de afiliados do Mercado Livre");
  }
  const urlValidada = validarFormatoLinkPortalML(input.urlAfiliado);
  const db = radarDb();
  const row = db
    .prepare("SELECT loja, dados FROM radar_produtos WHERE chave = ?")
    .get(input.chaveProduto) as { loja: string; dados: string } | undefined;

  if (!row || row.loja !== "mercadolivre") {
    throw new Error("Produto acompanhado não encontrado para a chave informada");
  }

  const item = JSON.parse(row.dados) as Item;
  if (input.vendedorEsperado && input.vendedorEsperado.trim() !== item.vendedor) {
    throw new Error(`Vendedor incompatível (esperado ${item.vendedor}, recebido ${input.vendedorEsperado})`);
  }
  if (input.variacaoEsperada && input.variacaoEsperada.trim() !== item.variacao) {
    throw new Error(`Variação incompatível (esperada ${item.variacao}, recebida ${input.variacaoEsperada})`);
  }

  const agora = new Date().toISOString();
  transacao(() => {
    db.prepare(
      `INSERT INTO radar_links_importados (produto, item_id, vendedor, variacao, url_afiliado, origem_declarada, importado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(produto) DO UPDATE SET
         url_afiliado = excluded.url_afiliado,
         origem_declarada = excluded.origem_declarada,
         importado_em = excluded.importado_em`
    ).run(input.chaveProduto, item.id, item.vendedor, item.variacao, urlValidada, input.origemDeclarada, agora);

    const itemAtualizado: Item = { ...item, urlAfiliado: urlValidada };
    db.prepare("UPDATE radar_produtos SET dados = ? WHERE chave = ?").run(
      JSON.stringify(itemAtualizado),
      input.chaveProduto
    );

    const candidatos = db
      .prepare("SELECT id, dados FROM radar_candidatos WHERE produto = ?")
      .all(input.chaveProduto) as Array<{ id: string; dados: string }>;
    for (const c of candidatos) {
      const parsed = JSON.parse(c.dados) as { item: Item };
      parsed.item = { ...parsed.item, urlAfiliado: urlValidada };
      db.prepare("UPDATE radar_candidatos SET dados = ? WHERE id = ?").run(JSON.stringify(parsed), c.id);
    }
  });

  return { chaveProduto: input.chaveProduto, itemId: item.id, urlAfiliado: urlValidada };
}

export function validarLinkImportadoML(item: Item): boolean {
  if (!item.urlAfiliado) return false;
  try {
    validarFormatoLinkPortalML(item.urlAfiliado);
  } catch {
    return false;
  }
  const chave = identidade("mercadolivre", item);
  const row = radarDb()
    .prepare("SELECT url_afiliado, vendedor, variacao, origem_declarada FROM radar_links_importados WHERE produto = ?")
    .get(chave) as
    | { url_afiliado: string; vendedor: string; variacao: string; origem_declarada: string }
    | undefined;
  return Boolean(
    row &&
      row.origem_declarada === "portal_afiliados_ml" &&
      row.url_afiliado === item.urlAfiliado &&
      row.vendedor === item.vendedor &&
      row.variacao === item.variacao
  );
}

export function listarPendentesLinkML() {
  const db = radarDb();
  const rows = db
    .prepare("SELECT chave, dados FROM radar_produtos WHERE loja = 'mercadolivre'")
    .all() as Array<{ chave: string; dados: string }>;

  return rows
    .map((r) => ({ chave: r.chave, item: JSON.parse(r.dados) as Item }))
    .filter(({ chave, item }) => !item.urlAfiliado || !buscarLinkImportado(chave))
    .map(({ chave, item }) => ({
      chaveProduto: chave,
      catalogId: extrairCatalogIdDeItem(item),
      itemId: item.id,
      titulo: item.titulo,
      vendedor: item.vendedor,
      variacao: item.variacao,
      precoCentavos: item.precoCentavos,
      urlProduto: item.url,
    }));
}
