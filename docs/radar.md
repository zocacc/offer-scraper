# Radar por nicho

Fork: https://github.com/zocacc/offer-scraper. Base original preservada como upstream; licença MIT mantida.

## Rodar

Use Node 22.5 ou posterior. Execute `npm ci`, `npm ci --prefix servicos/whatsapp` e `npm run tudo`. Para produção: `npm run producao`, sob supervisor como systemd ou pm2, com proxy HTTPS diante da porta 3000 local. Configure `NEXT_PUBLIC_APP_URL` e os hosts permitidos no `.env`. Crie sua conta no instalador, conecte seu WhatsApp e configure as contas de afiliado. As etapas antigas de fontes não habilitam o Radar.

Abra `/radar`. Cadastre um nicho (ex.: basquete, basketball; excluir futebol), e vincule até cinco grupos usando JID e ID da instância exibidos em Conexões. Categorias são identificadores específicos de cada adaptador. Um grupo só tem um nicho. Salvar o mesmo identificador atualiza a configuração.

O modo teste começa ativo. Para habilitar envios reais, altere `modo_teste` pela configuração existente (API autenticada `/api/config`). Esse estado é exibido no Radar. Há limite de dez publicações reais por dia de Brasília e intervalo global de 45 segundos. Ao selecionar vários grupos, grupos ainda não publicados podem ser enviados em uma nova aprovação após o intervalo. Uma publicação aceita pelo WhatsApp não significa entrega aos participantes.

## Adaptadores de lojas: pendência de integração

O Mercado Livre tem um [conector experimental por navegador dedicado](mercadolivre.md), que exige login assistido na VM. Amazon, Shopee e AliExpress continuam desativadas e usam o contrato HTTP de adaptadores autorizados. Obtenha conta de afiliado e acesso aos dados, confirme regras de armazenamento/histórico e valide atribuição de comissão antes de ativar cada loja. Se as regras de um programa não permitirem histórico próprio de 30 dias, esse programa fica pendente até rever o desenho.

Para as demais lojas, configure por loja (AMAZON, SHOPEE, ALIEXPRESS):

```dotenv
RADAR_AMAZON_URL=https://seu-adaptador-autorizado.example/catalogo
RADAR_AMAZON_TOKEN=segredo-do-adaptador
RADAR_AMAZON_VALIDADO=sim
```

O operador só deve declarar VALIDADO após testar fonte, credenciais e comissão. É uma declaração operacional, não uma certificação automática. O adaptador recebe GET com `termos`, `categorias` separados por vírgula e, para acompanhamento ou conferência final, `produto`. Deve pesquisar o catálogo autorizado e responder observações novas, sem retornar cache antigo como preço atual. O endpoint deve usar HTTPS público e não redirecionar. O token fica no servidor.

```json
{"itens":[{"id":"B012345678","vendedor":"Loja A","variacao":"42 preto","condicao":"novo","titulo":"Tênis de basquete","categoria":"calcados","precoCentavos":30000,"moeda":"BRL","estoque":true,"url":"https://www.amazon.com.br/dp/B012345678","urlAfiliado":"https://www.amazon.com.br/dp/B012345678?tag=sua-tag-20","observadoEm":"2026-12-01T12:00:00.000Z"}]}
```

Preço à vista sem frete, cupom, cashback ou parcelamento. Retorne cada combinação de vendedor e variação separadamente. Limite: mil itens e 2 MB por resposta, timeout de 15 segundos. A primeira versão não pagina catálogos: adapte a descoberta a um conjunto relevante e limitado por nicho. A descoberta roda a cada 15 minutos e consulta também produtos já conhecidos que não voltaram na busca. Falhas ficam no histórico de coleta do painel. Sem credenciais, não há coleta real nem ofertas fabricadas.

## Revisão e falhas

Após formar histórico, candidatos mostram mediana e quantidade de dias observados. O operador escolhe texto e grupos. Antes de publicar, uma consulta deve confirmar o mesmo vendedor, variação, preço e URL. No Mercado Livre, o link precisa ter origem registrada no gerador oficial. Nas demais lojas, confira também o link de afiliado com observação de até cinco minutos. Candidato com mais de 24 horas expira. Mudanças ou indisponibilidade bloqueiam o envio. Os links precisam passar também pela validação de tag do fork original; isso não prova contabilização financeira da comissão.

Tentativas reais são reservadas em transação SQLite e têm unicidade por candidato/grupo. Uma resposta perdida deixa status `incerto`, inclusive após reinício. Não há botão para reenviar ou desbloquear resultado incerto: confira a mensagem no grupo e mantenha o registro para evitar duplicidade. Simulações não consomem a publicação real. Não existe envio automático. Caminhos antigos de disparo ficam bloqueados, e o serviço WhatsApp exige a chamada de revisão além de seu token interno.

## Operação e verificação

Banco em `dados/` (ou `PEGA_DADOS_DIR`), sessão WhatsApp em `servicos/whatsapp/.sessao-*` e configuração de instâncias nessa mesma pasta: faça backup de todos, com os processos parados para obter cópia consistente. Proteja as cópias por conterem sessão e credenciais. Restaure primeiro em ambiente isolado e verifique acesso, histórico e conexão antes de reabrir a operação. Não execute o mesmo número em duas instalações.

`npm test` verifica histórico, relevância, campanhas do mesmo produto, revalidação, simulação e resultado incerto com banco temporário. `npm run typecheck`, `npm run typecheck --prefix servicos/whatsapp` e `npm run build` verificam os aplicativos. Não há evidência de coleta nas lojas ou envio real até configurar os acessos e realizar um teste no seu grupo controlado.
