# Separar histórico de preço e candidatos

A deduplicação de mensagens do projeto original bloqueia a formação de histórico recorrente. Guardamos observações por loja, produto, vendedor, variação e condição, independentemente de gerar candidato, usando a mediana dos preços diários dos 30 dias anteriores para evitar que frequência de coleta altere o peso de um dia. O histórico precisa cobrir pelo menos sete dias e três dias observados; a queda mínima é de 15%.
