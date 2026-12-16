// Executada dentro da página. Não lê estado de conta, cookies ou scripts de aplicação.
export function lerPagina() {
  const text = selector => document.querySelector(selector)?.textContent?.trim() || '';
  const visible = el => Boolean(el && el.getClientRects().length);
  const box = [...document.querySelectorAll('.ui-pdp-buybox')].find(visible);
  const heading = document.querySelector('h1.ui-pdp-title, h1');
  const price = [...document.querySelectorAll('.ui-pdp-price')].find(visible);
  const money = price?.querySelector('.ui-pdp-price__second-line .andes-money-amount:not(s)');
  const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href') || location.href;
  const input = box?.querySelector('input[name="item_id"]') || document.querySelector('form input[name="item_id"]');
  const variation = box?.querySelector('input[name="variation_id"]') || document.querySelector('form input[name="variation_id"]');
  const seller = box?.querySelector('a.ui-pdp-seller__link, a[href*="/loja/"], a[href*="/perfil/"]');
  const ld = [];
  const walk = obj => {
    if (Array.isArray(obj)) return obj.forEach(walk);
    if (!obj || typeof obj !== 'object') return;
    if (obj['@type'] === 'Product') ld.push(obj);
    if (obj.hasVariant) walk(obj.hasVariant);
    if (obj['@graph']) walk(obj['@graph']);
  };
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { walk(JSON.parse(script.textContent)); } catch { /* markup incompleto não vira preço */ }
  }
  const selected = ld.filter(p => p.sku === input?.value && p.name === heading?.textContent?.trim());
  const product = selected.length === 1 ? selected[0] : null;
  const category = seller?.href?.match(/[?&]category_id=(MLB\d+)/)?.[1] || '';
  return {
    titulo: heading?.textContent?.trim() || '', canonical, itemId: input?.value || '',
    variationId: variation?.value || '', sellerUrl: seller?.href || '', sellerName: seller?.textContent?.trim() || '',
    preco: money ? { fraction: money.querySelector('.andes-money-amount__fraction')?.textContent || '', cents: money.querySelector('.andes-money-amount__cents')?.textContent || '00', currency: money.querySelector('.andes-money-amount__currency-symbol')?.textContent || '' } : null,
    priceContext: price?.textContent?.trim() || '', product, categoria: category,
    buyEnabled: [...(box?.querySelectorAll('button') || [])].some(b => /comprar agora/i.test(b.textContent) && !b.disabled),
    unavailable: /produto indisponível|anúncio pausado|estoque indisponível/i.test(box?.textContent || ''),
    pageTitle: document.title,
    // Somente mensagens de verificação, sem guardar o conteúdo da página.
    challenge: /captcha|challenge|verification|verificação|verifique que|confirme que você|acesso negado/i.test(document.title) || Boolean(document.querySelector('iframe[src*="captcha"], #captcha, [data-testid="captcha"]')),
    login: /\/login|\/registration/.test(location.pathname),
  };
}

export function urlProduto(raw) {
  let u; try { u = new URL(raw); } catch { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && ['www.mercadolivre.com.br', 'produto.mercadolivre.com.br'].includes(u.hostname) && (/\/p\/MLB\d+/.test(u.pathname) || /\/MLB-\d+/.test(u.pathname));
}
export function chaveItem(item) { return JSON.stringify([item.id, item.vendedor, item.variacao, item.condicao]); }
export function normalizarPagina(raw, esperado, agora = new Date().toISOString()) {
  if (raw.challenge) throw new Error('INTERVENCAO: o Mercado Livre solicitou uma verificação');
  if (raw.login) throw new Error('LOGIN: entre novamente na conta do Mercado Livre');
  if (!urlProduto(raw.canonical) || !/^MLB\d+$/.test(raw.itemId) || !raw.product || !raw.sellerName || !raw.sellerUrl) throw new Error('Produto, vendedor ou variação não identificados com segurança');
  const seller = new URL(raw.sellerUrl);
  if (seller.protocol !== 'https:' || !['www.mercadolivre.com.br','perfil.mercadolivre.com.br'].includes(seller.hostname) || !/^\/(loja|perfil)\//.test(seller.pathname)) throw new Error('Vendedor não identificado');
  if (raw.product.itemCondition !== 'https://schema.org/NewCondition') throw new Error('Apenas produtos novos');
  const props = (raw.product.additionalProperty || []).map(p => [p.name, String(p.value)]).filter(p => p[0] && p[1]).sort((a,b) => a[0].localeCompare(b[0]));
  const catalog = raw.product.productID;
  if (!catalog || !/^MLB\d+$/.test(catalog) || !urlProduto(raw.product.url)) throw new Error('Variação específica não confirmada');
  const url = new URL(raw.canonical); url.hash = ''; url.search = '';
  if (!url.pathname.includes(catalog)) throw new Error('Catálogo divergente');
  url.searchParams.set('pdp_filters', `item_id:${raw.itemId}`); url.searchParams.set('wid', raw.itemId);
  const item = {
    id: raw.itemId, vendedor: `${seller.hostname}${seller.pathname.replace(/\/$/,'')}`,
    variacao: JSON.stringify({catalogo:catalog, id:raw.variationId || null, cor:raw.product.color || null, atributos:props}),
    condicao:'novo', titulo:raw.titulo, categoria:raw.categoria,
    precoCentavos:0, moeda:'BRL', estoque:raw.buyEnabled && !raw.unavailable,
    url:url.toString(), urlAfiliado:'', observadoEm:agora,
  };
  if (esperado && chaveItem(item) !== chaveItem(esperado)) throw new Error('Vendedor ou variação mudou; nova observação bloqueada');
  // Não converte falha de extração em observação de preço antigo.
  if (!raw.preco || raw.preco.currency !== 'R$' || !/^\d[\d.]*$/.test(raw.preco.fraction) || !/^\d{2}$/.test(raw.preco.cents)) throw new Error('Preço à vista não identificado');
  if (/exclusiv[oa]|primeira compra|com cupom|cashback|meli\s*(mais|\+)/i.test(raw.priceContext)) throw new Error('Preço condicionado a benefício; observação ignorada');
  item.precoCentavos = Number(raw.preco.fraction.replace(/\./g,''))*100 + Number(raw.preco.cents);
  if (!Number.isSafeInteger(item.precoCentavos) || item.precoCentavos <= 0) throw new Error('Preço inválido');
  return item;
}
