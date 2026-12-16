# Coletar o Mercado Livre via API oficial na VPS (OAuth 2.0 + PKCE)

Substitui [0003-mercadolivre-por-navegador.md](./0003-mercadolivre-por-navegador.md) como caminho padrão de produção.

## Contexto e decisão

A coleta experimental por navegador exigia sessão gráfica assistida, sofria com bloqueios e limites de login e não coletou série histórica validada. Adotamos execução 24/7 na VPS (`aarch64`, Docker `node:22-alpine`) integrada à API oficial do Mercado Livre (`https://api.mercadolibre.com`) via OAuth 2.0 Authorization Code com **PKCE (`S256`)** e `state` aleatório de uso único (expiração de 15 minutos).

- **Superfície pública mínima (Opção A)**: o painel (`pega-oferta`) e o serviço WhatsApp (`pega-oferta-whatsapp`) escutam apenas em rede interna / `127.0.0.1:3000` (acessados pelo operador via túnel SSH `ssh -L 3000:127.0.0.1:3000`). O Caddy público de `https://enzocapellari.is-a.dev` encaminha exclusivamente `/oauth/mercadolivre/callback*`, preservando o site estático e `/cnpj-api/*`.
- **Segredos fora do banco**: `client_secret`, `access_token`, `refresh_token` e `code_verifier` são cifrados com AES-256-GCM usando chave derivada de `dados/ml-oauth-key` (`0600`), separada do arquivo SQLite. Renovação de `refresh_token` é rotativa e serializada em mutex para evitar gasto duplo em chamadas concorrentes.
- **Gate de viabilidade real**: a coleta periódica só é liberada após validar com token real `/users/me`, `/products/search?site_id=MLB&status=active&q=basquete` e oferta concreta em `/products/{id}` (anúncio, vendedor, preço em BRL, condição `new`, estoque e variação). Falhas `403` ou ausência de campos bloqueiam a coleta sem fallback silencioso para navegador.
- **Identidade, preço e links oficiais**: produtos de catálogo sem `buy_box_winner` são registrados separadamente em `radar_ml_catalogo` sem gerar observação de preço. A identidade do anúncio usa `ml_seller:<seller_id>` para isolar a série da API e iniciar novo histórico caso o vendedor mude. Links oficiais (`/sec/...`, `/social/...`, `meli.la/...`) são gerados pelo operador na Central de Afiliados e associados explicitamente ao item; URLs montadas manualmente com `matt_word`/`matt_tool` são rejeitadas.
