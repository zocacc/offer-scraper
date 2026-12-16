# Coletar o Mercado Livre por navegador dedicado

As APIs de vendedores não oferecem a integração para afiliados necessária para este Radar, conforme a documentação consultada em 16/12/2026. Escolhemos um navegador experimental na VM para pesquisar produtos e usar o gerador oficial com a conta do operador, em vez de pressupor acesso OAuth a anúncios de terceiros ou depender de um provedor pago.

Playwright e Chromium ficam em um container separado do painel. O perfil é persistente e exclusivo, e login vencido ou verificação interrompem a coleta. O operador faz login por uma sessão gráfica temporária. Por escolha explícita do operador, nesta VM o noVNC fica acessível no IP da rede local, porta 6080, com senha aleatória temporária; outras instalações usam loopback/túnel SSH por padrão. O serviço interno de controle fica em loopback e exige o segredo do painel.

A observação não exige link de afiliado. O gerador oficial é usado somente quando há candidato, e a associação do link ao anúncio, vendedor, variação e etiqueta é persistida para validação antes da publicação. Não usamos presença de `matt_word` e `matt_tool` como prova de origem nem prometemos comissão contabilizada.

Referências: [finalidade das APIs](https://developers.mercadolivre.com.br/crie-uma-aplicacao-no-mercado-livre), [sessão persistente do Playwright](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context), [noVNC](https://novnc.com/info.html).
