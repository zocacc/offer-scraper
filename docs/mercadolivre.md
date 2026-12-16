# Conector Mercado Livre — API Oficial na VPS (OAuth 2.0 + PKCE)

O Radar opera na VPS via Docker (`compose.vps.yml`) consumindo a API oficial do Mercado Livre (`https://api.mercadolibre.com`) com autenticação OAuth 2.0 + PKCE (`S256`) e callback HTTPS dedicado em `https://enzocapellari.is-a.dev/oauth/mercadolivre/callback`.

## Topologia na VPS (Opção A)

- `pega-oferta`: painel Next.js + coletor interno de 15 min (`127.0.0.1:3000` no host + rede Docker `edge` apenas para o callback OAuth via Caddy).
- `pega-oferta-whatsapp`: serviço Baileys em rede interna isolada (`pega_internal`), persistindo sessão e instâncias em `dados/whatsapp/`.
- Acesso ao painel pelo computador do operador:
  ```sh
  ssh -N -L 3000:127.0.0.1:3000 <usuario>@enzocapellari.is-a.dev
  ```
  Em seguida abra `http://localhost:3000/radar`.

## Autenticação e Gate de Viabilidade

1. Cadastre sua aplicação em `https://developers.mercadolivre.com.br/devcenter` informando exatamente a Redirect URI:
   `https://enzocapellari.is-a.dev/oauth/mercadolivre/callback`
2. No cartão **Mercado Livre — API Oficial** em `/radar`, salve o **App ID** e a **Secret Key** (cifrada em repouso com `dados/ml-oauth-key`, fora do banco SQLite).
3. Clique em **Autorizar conta no Mercado Livre** e conclua o consentimento no seu navegador normal.
4. O callback troca o `code` com PKCE `S256`, cifra os tokens e executa automaticamente o **Gate Real da API**:
   - `GET /users/me`
   - `GET /products/search?site_id=MLB&status=active&q=basquete`
   - `GET /products/{id}` (seguindo `children_ids` quando o item pai não possui `buy_box_winner`) para verificar anúncio, vendedor, variação, condição `new`, estoque e preço anunciado em BRL.

Se a aplicação estiver em revisão no DevCenter ou retornar `403`, o diagnóstico aparece no painel e a coleta fica bloqueada (sem fallback silencioso para navegador e sem dados fictícios).

## Coleta, base de preço e links oficiais

- **Base de preço**: acompanha o **preço anunciado pela API** (sem frete/cupons; não rotula Pix/à vista sem confirmação).
- **Identidade**: cada oferta é rastreada por `(loja, item_id, ml_seller:<seller_id>, variação, condição)`. Troca de vendedor no catálogo inicia nova identidade, novo histórico de 30 dias e exige novo link associado.
- **Links de afiliado**: não há API pública de geração de links nem montagem manual por parâmetros `matt_word`/`matt_tool`. Gere o link oficial na Central de Afiliados (`/sec/...`, `/social/...` ou `meli.la/...`) e associe-o ao produto no cartão do Mercado Livre em `/radar`.
