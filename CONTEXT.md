# MOVA

Sistema de gestão das lojas MotoChefe (motos elétricas): estoque, vendas, oficina, financeiro,
fiscal e RH de vários grupos, cada um com lojas de um ou mais CNPJs, no mesmo sistema. Este arquivo é o glossário: um nome por
conceito, como o negócio fala. Decisões de arquitetura ficam em `docs/adr/`.

## Organização

**Rede**:
Cliente do MOVA: a empresa que contrata o sistema, com um ou mais grupos. Todo usuário, menos o
`admin_geral` (da plataforma), tem uma Rede de origem; ver grupo de outra Rede só por autorização de
acesso, que só o `admin_geral` dá (ADR-0019). No código e no banco, o nome antigo continua: Conta
(`contas`, `conta_id`) (ADR-0027).
_Evitar_: Conta (nome antigo, que se confunde com conta bancária e conta a pagar), cliente (é o
comprador), tenant, assinante. "Rede", a operadora de cartão, é outra coisa: em texto, escreva
"operadora Rede".

**Autorização de acesso**:
Permissão que o `admin_geral` dá a um `admin_rede` para ver e operar um grupo de outra Rede, com as
permissões de `admin_socio` (ADR-0019). Vale até ser revogada.
_Evitar_: termo (sozinho), compartilhamento

**Grupo**:
Uma operação, com nome, dentro de uma Rede: as lojas e os CDs, o estoque, a equipe e as listas. Não
tem CNPJ: cada loja tem o seu, e as lojas de um grupo podem ter CNPJs de raízes diferentes
(ADR-0027). Os dados de um grupo não aparecem para outro. Lojas de mais de um CNPJ no mesmo grupo só
com a Liberação gradual ligada (ADR-0026, a construir); sem ela, as lojas do grupo têm um CNPJ só.
_Evitar_: bandeira (no sentido de grupo; "bandeira" do cartão é outra coisa), tenant, CNPJ (no
sentido de grupo)

**CNPJ da loja**:
A empresa no fisco em nome da qual a loja opera (CNPJ, razão social, endereço). É dela o que o fisco
e o banco enxergam: certificado A1, Nota Gateway, regras fiscais, notas recebidas, maquininha e
credencial do banco. Cada loja tem um; lojas do mesmo grupo podem dividir o mesmo; o mesmo CNPJ não
está em dois grupos. O CD não tem (ADR-0027). No banco, a tabela continua `cnpjs_grupo`.
_Evitar_: CNPJ do grupo (o grupo não tem CNPJ), grupo (no sentido de CNPJ), entidade fiscal, empresa
(sozinho)

**CNPJ de entrada**:
O CNPJ, entre os das lojas do grupo, que comprou a moto: o destinatário da nota de entrada. A NF de
saída da moto sai por ele, mesmo vendida em loja de outro CNPJ (#552). A nota de entrada cujo
destinatário não é o CNPJ de uma loja do grupo é recusada (ADR-0026).
_Evitar_: grupo de entrada (nome do modelo em que grupo e CNPJ eram a mesma coisa), CNPJ emissor
(é o resultado da regra, não o dado da moto)

**Loja**:
Ponto de venda de um grupo, com um CNPJ, que pode dividir com outras lojas do grupo (ADR-0027).
Toda moto está em uma loja ou num CD, e todo funcionário de loja pertence a uma. Fica em um grupo
só.

**CD** (centro de distribuição):
Espaço do grupo, sem CNPJ, que só recebe, monta e transfere motos. Ninguém reserva nem vende moto do
CD, em nenhum papel: para vender, a moto vai antes para uma loja. Garantia, OS, caixa, despesa,
demanda e peças ficam nas lojas: o servidor recusa no CD a venda e esses lançamentos, com uma frase
que manda usar uma loja. Qualquer papel pode ter o CD como loja no cadastro. Quem cria é o
`admin_geral`, na tela de Lojas (ADR-0026 e ADR-0030).
_Evitar_: galpão, Galpão Matriz (é loja, e lá qualquer vendedor vende), depósito

**Loja MotoChefe**:
Loja que o `admin_geral` marca para a API de leitura da MotoChefe Brasil (ADR-0021; a construir,
#317 a #326). A marcação é própria da loja e começa desligada; não vem do login do portal da
fábrica, nem de nome, marca ou CNPJ.
A regra do Painel Fábrica é outra: ali, loja MotoChefe é a que tem login do portal da fábrica
(`fabrica_email`).
_Evitar_: loja da fábrica, loja do painel

**Liberação gradual**:
Funcionalidade nova que o `admin_geral` liga primeiro para alguns grupos e depois para todos. Tem
três estados: desligada, ligada para os grupos escolhidos e ligada para todos. É temporária e da
plataforma: quando vale para todos, deixa de existir. Para o grupo sem ela, a funcionalidade não
aparece e o servidor recusa. Não é **opção** do cliente (categoria, quem pode forçar conciliação), que
é permanente e de cada grupo ou Rede.
_Evitar_: flag, feature flag, canary, opção

**Galpão Matriz**:
Loja do grupo Sul de Minas que funciona como estoque central de chegada; qualquer vendedor pode
reservar ou vender moto que está nela.
_Evitar_: galpão (sozinho), que se confunde com o galpão da fábrica

**Galpão da fábrica**:
Depósito da fábrica onde a loja retira peças compradas.

## Integrações

**Chave de acesso da API**:
Chave que o sistema de fora envia para ler a API de leitura (ADR-0021; a construir, #317 a #326).
Só o resumo fica guardado; a chave aparece uma vez, na geração, e pode ser trocada ou revogada
pelo `admin_geral`.
_Evitar_: token (é o da Nota Gateway), API key, senha da API

## Pessoas e papéis

**Papel**:
A função de quem usa o sistema, que define o que ele pode fazer: `admin_geral`, `admin_socio`,
`aux_adm`, vendedor, mecânico ou motorista. Papéis extras só somam permissão.

**Permissão de NF de saída**:
Permissão que o admin responsável do grupo dá a um vendedor, pessoa por pessoa, para emitir e ver a
NF de saída das vendas da loja dele. Ninguém a tem por padrão (ADR-0024).
_Evitar_: autorização (é a Autorização de acesso entre Redes), habilitação

**Administrador geral** (`admin_geral`):
Administrador do sistema: o único que mexe em grupos e certificados e em usuários de qualquer Rede.

**Sócio** (`admin_socio`):
Sócio. Acompanha e aprova, mas não opera a rotina da loja. Gerencia os usuários dos grupos que vê
e os modelos próprios da Rede.
_Evitar_: adm, para se referir a ele

**Auxiliar administrativo** (`aux_adm`):
Quem opera a loja no dia a dia: muda o estado físico das motos e finaliza vendas.
Quando se diz "adm", quase sempre é o aux_adm.

**Lotado**:
Quem tem a loja no cadastro de usuário: lotado na Loja Centro, lotado no CD. O bloqueio por falta de
pagamento pega o lotado na loja atrasada, ainda que ele aja num registro de outra; o lotado no CD ou
numa loja em dia não cai (ADR-0028).

**Motorista**:
Funcionário que entra no sistema só para pegar o holerite.

**Funcionário**:
A pessoa que trabalha no grupo, vista pelo lado do RH (salário, dados pessoais). É a mesma pessoa
do usuário que faz login.

**Cliente**:
Quem compra (pessoa física ou jurídica). O cadastro é único por CPF ou CNPJ e não pertence a um
grupo. Hoje vale para o sistema inteiro; com o ADR-0018 passa a ser único dentro de cada Rede.

**Representante legal**:
A pessoa que assina o contrato de venda em nome de um cliente pessoa jurídica. É da venda, não do
cliente: a mesma empresa pode mandar pessoas diferentes em cada compra.

## Estoque de motos

**Modelo**:
Produto do catálogo (ex.: X12, GIGA), com marca e categoria (autopropelido, ciclomotor,
triciclo, bike, brinquedo, patinete). O catálogo é da plataforma; cada Rede pode acrescentar
modelos que só ela vê.

**Moto**:
Unidade física, identificada pelo chassi, que sempre está em uma loja e entrou por uma nota
de entrada.
_Evitar_: veículo

**Moto somente garantia**:
Moto vendida fora do sistema, cadastrada só para registrar garantia. Nunca é estoque.

**Status**:
Onde a moto está fisicamente: em transporte, na caixa, montada, em garantia ou vendida.

**Em transporte**:
Status da moto já comprada pela nota de entrada que ainda não chegou na loja. Pode ser reservada;
não pode ser montada, vendida nem transferida até alguém marcar a chegada, quando passa a "Na caixa".
_Evitar_: a caminho, em trânsito, faturada

**Na caixa**:
Status da moto que chegou e ainda não foi montada. A tela mostra "Caixa".
_Evitar_: caixa (sozinho), que é o dinheiro da loja; faturada (status legado, sem motos hoje)

**Montagem**:
Desembalar a moto e deixá-la pronta, com mecânico responsável e data.

**Vendida**:
Status final da moto que saiu da loja por uma venda.

**Disponibilidade**:
Situação comercial da moto: disponível, reservada ou aguardando aprovação enquanto está à venda.
Depois da venda, só diz se a NF de saída já saiu: a tela mostra "Ag. NF Saída" até a nota ser
emitida.

**Showroom**:
O conjunto de motos do grupo à venda, com status e disponibilidade.
_Evitar_: estoque, quando a intenção é "o que está à venda"

**Saldo de fim de mês**:
Quantidade comprovada de motos por loja e modelo no fechamento do mês. Conta as motos na caixa e montadas, inclusive as reservadas e as que aguardam aprovação. O saldo é indisponível quando não há evidência suficiente para apurá-lo.

**Transferência**:
Solicitação para mudar uma moto de loja, que a loja de destino aceita ou recusa.

**Entrada de motos**:
Recebimento das motos de uma nota de entrada no estoque da loja (tela "Entrada").

**Data de entrada na loja**:
Data comprovada em que a moto iniciou sua permanência na loja atual. Em uma transferência, é a data em que a loja de destino aceitou a moto.

**RADAR**:
Busca de qualquer moto pelo chassi, inclusive as vendidas.
_Evitar_: Radar Fiscal (é a tela de notas recebidas)

**Remover moto**:
Tirar do MOVA, de vez, uma moto que não devia ter entrado (ex.: importada por engano), junto com
tudo o que depende dela. Não tem volta.
_Evitar_: excluir, apagar, deletar

**Arquivar moto**:
Tirar de todas as telas uma moto que deixou de ser da loja sem ter sido vendida, guardando o
registro e o histórico. Só o RADAR a acha.
_Evitar_: inativar, esconder, remover

**Desarquivar**:
Devolver ao MOVA uma moto arquivada, pelo RADAR.

## Venda

**Reserva**:
Moto separada para um cliente mediante a entrada da reserva, com data prevista para finalizar a
venda. Termina convertida em venda ou cancelada.

**Entrada da reserva**:
O dinheiro que o cliente paga para reservar uma moto, com um valor mínimo. A tela chama de
"Valor da Entrada".
_Evitar_: valor da reserva; "entrada" sozinha, que também é entrada de motos, entrada de caixa e
entrada do financiamento

**Entrada mínima da reserva**:
Menor entrada da reserva aceita: uma porcentagem do preço mínimo PIX do modelo, definida por loja
pelos sócios na Precificação. Abaixo dela a reserva é recusada.

**Venda**:
O registro definitivo da venda de uma moto: cliente, valor, formas de pagamento, origem da venda
e NF de saída. A tela chama o ato de "finalizar" ou "registrar" venda.

**Venda faturada**:
Venda cuja NF de saída foi autorizada em produção e não foi cancelada.
_Evitar_: faturada, para moto (status legado)

**Pedido de venda**:
Registro interno que numera a venda. Não é uma etapa do negócio: toda venda já nasce com o
pedido efetivado. Quando um PIX recebido aponta para um "pedido", é este.
_Evitar_: pedido (sozinho), que se confunde com o pedido da fábrica

**Precificação**:
Tabela de preços de cada modelo em cada loja, com as taxas de cada meio de pagamento da loja. É de
onde sai o preço mínimo. Só o custo do PIX é do grupo.

**Preço mínimo**:
Menor valor pelo qual um modelo pode ser vendido numa loja, conforme a precificação dela. Moto do
Galpão Matriz vendida por outra loja vale o preço do Galpão, onde a venda é gravada.

**Desconto**:
Quanto o valor líquido da venda (depois das taxas do meio de pagamento) ficou abaixo do preço
mínimo.

**Aprovação**:
Venda (ou OS, ou venda de peça) retida até alguém autorizado aprovar ou recusar. Há dois tipos:
valor mínimo e pagamento sensível.
_Evitar_: pedido de aprovação

**Aprovação de valor mínimo**:
Exigida quando a venda fica abaixo do preço mínimo; aprova um sócio ou o admin do grupo.

**Aprovação de pagamento sensível**:
Exigida por certos meios de pagamento (transferência bancária na venda de moto, financiamento
na venda de peça); aprova só quem tem essa permissão.

**Origem da venda**:
Por onde chegou quem comprou, escolhida pelo vendedor ao fechar a venda, num catálogo de cada
grupo. É da venda, não do cliente.
_Evitar_: origem (sozinho), canal

**Demanda**:
Encomenda de um modelo e cor que a loja não tem no estoque. Pode ter sinal pago e termina
atendida quando vira venda.

**Sinal**:
O dinheiro que o cliente adianta numa demanda, com recibo. Na reserva, o equivalente se chama
entrada da reserva.

**Checklist de entrega**:
Lista de conferência da moto que o comprador responde na entrega, item por item (OK, NÃO ou NA), e assina.
Não é a checklist em papel: essa é digitalizada e não guarda as respostas.

**Checklist não assinada**:
Checklist de entrega que o cliente ainda não assinou. Não é pendência: é só falta de assinatura.
_Evitar_: pendência de checklist

**Pendência de checklist**:
Checklist de entrega assinada com ao menos um item marcado NÃO. NA e observação escrita não geram pendência.
Vale a checklist assinada mais recente da venda. Só conta a partir de 12/08/2026.
_Evitar_: checklist pendente, checklist não assinada

**Tratar pendência**:
Registrar o que foi feito sobre uma pendência de checklist, com texto obrigatório, quem e quando. Pode
reabrir, também com texto; o histórico fica inteiro, nada é apagado. Só registra: não avisa ninguém.

**Dossiê de assinatura**:
Página só para tela, com o documento assinado, a foto do cliente, a assinatura lançada, IP,
geolocalização e a trilha de eventos. É o que se leva a uma contestação. Não tem botão de imprimir no sistema.

## Comercial

**Lead**:
Contato no funil de atendimento (Kommo), antes de comprar.

**Canal**:
Por onde o lead entrou no Kommo (anúncio, WhatsApp, perfil). Mede quem chegou; a origem da venda
mede quem comprou.
_Evitar_: origem

**Comunicado**:
Aviso do grupo para os funcionários, filtrado por papel, com controle de leitura. Quem se cadastra
depois da data dele (a de postagem; sem ela, a de criação) não o recebe.

**Novidades da versão**:
Texto para as lojas sobre o que mudou numa versão do MOVA, igual para todas as Redes. Aparece numa
janela para `admin_geral`, `admin_socio`, `admin_rede` e `aux_adm` ao entrar, uma vez por pessoa
em cada navegador. Não é **Comunicado** (recado de um grupo) nem as **notas da release** (escritas
para o Cesar, na GitHub Release).
_Evitar_: changelog, notas da versão

**Calendário**:
Eventos de gestão do grupo (reuniões, datas), diferente da agenda da oficina.

## Oficina

**OS (ordem de serviço)**:
Atendimento de uma moto na oficina, da abertura até a conclusão e o pagamento. Pode ser cancelada
enquanto não tem pagamento.

**Agendamento**:
Horário marcado na agenda da oficina, que vira OS quando o cliente chega.

**Garantia**:
Período de cobertura de uma moto vendida, ativo ou encerrado. A peça trocada na garantia pode
ser solicitada à fábrica.

**Serviço**:
Mão de obra do catálogo de uma Rede, cobrada numa OS. Grupos e lojas da mesma Rede compartilham
o catálogo e o preço de cada serviço. O nome e o valor registrados numa OS preservam seu histórico.

**Peça**:
Item do catálogo de peças e acessórios, com quantidade em estoque e, para a nota fiscal, NCM, CEST (opcional) e
origem. Vêm da última nota de entrada por XML; o NCM e o CEST também se corrigem no cadastro. O preço de venda da peça
existente se ajusta na própria entrada, só por quem tem o lápis (administração); a peça nova leva o preço de quem registra.
O custo vem só da nota de compra: nota de remessa (CFOP de saída terminado em 910 ou 949, como bonificação e garantia) soma
o saldo e não muda o custo.

**Venda de peça**:
Venda de balcão de peças e acessórios, sem nota fiscal.

**Orçamento de peças**:
Folha de preço de peças e acessórios que a loja entrega ao cliente antes da venda, válida por 7 dias.
Não é venda nem reserva de estoque: não baixa saldo nem entra no caixa.
_Evitar_: pedido de venda; simulação (essa é de moto)

**Cupom de revisão**:
Desconto emitido à mão que abate só a mão de obra de uma OS; vence numa data.

**Pedido da fábrica**:
Compra de peças feita pela loja no portal da fábrica.

**Retirada de peças**:
Peças de pedidos da fábrica já separados que a loja busca no galpão da fábrica. As demais a
fábrica envia pelos Correios.

**Histórico de veículos**:
Relação de todas as motos já comercializadas (chassi, modelo, cor, ano), importada para
completar os dados da moto ao abrir uma OS.

## Financeiro

**Caixa**:
O dinheiro da loja: lançamentos de entrada e saída do dia, com aprovação.
_Evitar_: caixa, para o status da moto (use "na caixa")

**Despesa**:
Saída de dinheiro do grupo, com categoria. Pode ou não contar como custo operacional (compra de
moto e retirada de sócio não contam). Despesas e caixa são do grupo, abertos por loja e "Geral"
(despesa sem loja), sem CNPJ, também quando as lojas do grupo têm CNPJs diferentes (ADR-0028).

**Mensalidade**:
Cobrança mensal que o MOVA faz por loja contratada (o CD não paga), paga por PIX ou boleto num
link do Mercado Pago. Sem pagamento, a loja é bloqueada no 6º dia após o vencimento (a adesão em
aberto bloqueia na hora): quem é lotado nela cai na tela da mensalidade, e as outras lojas do grupo
seguem (ADR-0028). O sócio só cai quando há loja bloqueada e nenhuma loja que paga está em dia; no
grupo de uma loja só, cai como o grupo caía antes.
_Evitar_: assinatura (é a assinatura eletrônica de documento), conta a pagar (é despesa do grupo)

**Conta a pagar**:
Compromisso agendado (único, recorrente ou calculado sobre uma base), que gera uma ocorrência por
mês. Não é o pagamento em si.

**Beneficiário**:
Sócio que recebe retirada ou pró-labore.

**Conciliação de cartão**:
Conferir cada transação da operadora de cartão contra a venda, OS ou venda de peça que ela paga.

**PIX recebido**:
PIX ou TED que entrou na conta do grupo (via Open Finance), ligado à venda, OS ou peça que paga.
O valor é o que o banco creditou: no PIX, já sem o custo do PIX.

**Custo do PIX**:
Tarifa que o banco cobra sobre cada PIX recebido, em porcentagem, cadastrada para cada conta do
Open Finance do grupo (ADR-0028; até a conversão do grupo, uma por grupo, na Precificação). O
banco credita o valor do PIX menos essa tarifa. Cada PIX conciliado guarda o
custo da época; mudar a tarifa não muda o que já foi conciliado. TED não tem custo do PIX.
_Evitar_: taxa do PIX (confunde com as taxas de cartão, que vêm do extrato da operadora)
Não confundir com a tarifa do PIX na maquininha: PIX pago na maquininha, com a tarifa vinda do
extrato da operadora (#51, #88).

**Conta de outro CNPJ**:
Conta bancária (não é a **Rede**, cliente do MOVA, que no código se chama Conta) lida pelo Open
Finance cujo titular é um CNPJ fora do grupo, de uma empresa do mesmo dono, liberada conta a conta
para esse grupo (ADR-0023). Sem liberação, o grupo só lê as contas dos CNPJs das suas lojas; conta
de outro CNPJ de loja do mesmo grupo não é este caso (ADR-0026). Com o Open Finance do grupo
(ADR-0028), toda conta que a URL traz é respondida, qualquer que seja o titular, menos a de loja de
outra Rede, que fica travada; o termo sai com a chave do fluxo novo.
_Evitar_: conta de terceiro (o dono é o mesmo), conta compartilhada

## Fiscal

**Nota de entrada**:
NF da fábrica para o grupo, que dá origem à moto no estoque.

**Ficha fiscal**:
Os dados fiscais de cada moto, copiados da nota de entrada. O nome do produto vai literal para a
NF de saída.

**Regra fiscal**:
A tributação padrão das NFs de saída de um CNPJ: natureza da operação, CFOP e códigos e alíquotas de
imposto, para venda dentro e fora do estado. Quem cadastra é o `admin_geral` ou o `admin_socio`. Não se
copia de um CNPJ para outro.
_Evitar_: tributação (sozinha), configuração fiscal

**Tributação da nota**:
Os dados fiscais com que uma NF de saída é emitida. Começa com a regra fiscal do CNPJ emissor e a ficha
fiscal da moto, e quem emite pode mudar para aquela nota, sem alterar nenhuma das duas (ADR-0031). Sem
regra fiscal no CNPJ, e só com a Liberação gradual da tributação da nota ligada, quem administra (`admin_geral`,
`admin_socio`, `aux_adm`) preenche a tributação toda na própria nota; o vendedor não emite. Com a mesma liberação, quem administra também
muda o valor do item e as formas de pagamento só naquela nota; a venda não muda (#1037). A NF de devolução parte dela.
_Evitar_: regra fiscal (é o padrão do CNPJ), ficha fiscal (é da moto)

**NF de saída**:
Nota fiscal que o CNPJ de entrada da moto emite ao vendê-la (sem ele, o CNPJ da loja), pela Nota Gateway.
_Evitar_: nota, nota fiscal (sozinhos), quando houver dúvida entre entrada e saída

**Pronto para emitir**:
O CNPJ emissor tem o que a NF de saída exige, tudo do próprio CNPJ: certificado A1 válido, empresa na Nota Gateway e regra fiscal de saída. Sem uma delas, a prévia não abre e a tela diz o que falta e quem pode resolver.
Com a Liberação gradual da tributação da nota ligada para o grupo do CNPJ (ADR-0031), só o A1 e a empresa na Nota Gateway impedem a nota: sem a regra fiscal, a tributação é preenchida a cada nota, e o vendedor não emite.
_Evitar_: configurado, habilitado (para o CNPJ)

**Cancelamento da NF de saída**:
Anulação de uma NF de saída autorizada junto à SEFAZ, possível só dentro do prazo legal (24h,
na regra geral da SEFAZ). Em produção, a venda continua e volta a aguardar NF de saída.
_Evitar_: cancelar a venda (é outra coisa: desfaz a venda inteira); excluir a nota

**Carta de correção**:
Correção de um dado de uma NF de saída autorizada, registrada na SEFAZ sem alterar a nota (ex.:
chassi ou motor errado). Não corrige valores, impostos, a parte nem datas. Cada carta substitui a
anterior da mesma nota, então repete as correções que ainda valem.
_Evitar_: CC-e na tela (usar o nome por extenso); nota corrigida

**Tentativa descartada**:
Tentativa de emissão de NF de saída que ficou parada em "Enviando" porque o envio não chegou à
Nota Gateway, descartada depois que a consulta confirmou que a nota não existe lá. Nunca valeu na
SEFAZ e libera nova emissão para a venda.
_Evitar_: cancelada (cancelamento é de nota que valeu na SEFAZ)

**Inutilização**:
Pedido à SEFAZ, pela Nota Gateway, que declara sem uso um número ou uma faixa de números de NF de
saída que ficou sem nota; o resultado (autorizada ou negada) chega depois.
_Evitar_: cancelar o número

**Aviso da Nota Gateway**:
Chamada que a Nota Gateway faz ao MOVA quando um pedido muda de situação; só dispara a consulta,
não vale como resultado.
_Evitar_: notificação, callback

**NF de devolução**:
Nota que registra o retorno da moto vendida, referenciando a NF de saída original. Depois do
prazo de cancelamento, é a saída usual; a outra é o cancelamento extemporâneo, pedido à SEFAZ.
_Evitar_: nota de estorno

**Homologação**:
Ambiente de teste da emissão fiscal: a nota não vale e não fatura a venda.

**Origem fiscal**:
Código de procedência da mercadoria na nota (nacional, importada…), que vem da nota de entrada.
_Evitar_: origem (sozinho)

**Certificado A1**:
Certificado digital do CNPJ de uma loja, que autoriza emitir nota e consultar a SEFAZ em nome dele.
A filial pode usar o da matriz (mesma raiz de CNPJ).

**Notas recebidas**:
NF-e emitidas por terceiros contra o CNPJ de uma loja do grupo, lidas da SEFAZ (tela "Notas Recebidas").
_Evitar_: Radar, que é a busca de moto pelo chassi

**Contrato de venda**:
Documento que o cliente assina, digitalmente ou no papel. Sai no nome do CNPJ da loja que vendeu,
mesmo quando a NF sai pelo CNPJ de entrada (ADR-0026). A NF de saída só sai com o contrato
assinado ou com liberação justificada.

## RH

**Folha**:
O que cada funcionário recebe no mês: salário, comissão e premiação, menos adiantamentos.

**Comissão**:
Percentual sobre uma base (vendas próprias, peças da loja etc.), definido por regra. A base aqui é quais vendas; se o valor é o cheio ou o líquido, é a Forma da comissão.
_Evitar_: base (sozinho), que mistura quais vendas com cheio ou líquido

**Forma da comissão**:
Escolha do grupo que define se a comissão do painel do vendedor e da Folha usa o valor cheio ou o líquido da venda. Vale a partir de um mês; grupo sem escolha segue como hoje.

**Base da comissão**:
Valor sobre o qual o percentual incide, cheio ou líquido, conforme a forma do grupo no mês.

**Líquido da comissão**:
O valor cheio menos o que a conciliação do cartão descontou (taxa de cartão e tarifa do PIX da maquininha). Não desconta o custo do PIX. Na Folha, venda ainda não conciliada entra pelo cheio.
_Evitar_: líquido (sozinho); no Desconto, o líquido é o da Precificação, não o da conciliação

**Comissão estimada**:
Comissão mostrada no painel do vendedor com a taxa de cartão da Precificação para a venda ainda não conciliada. Não é o que a Folha paga, e deixa de ser estimada quando a venda concilia.

**Premiação percentual**:
Regra de premiação calculada como percentual sobre uma base, cadastrada junto das comissões.
_Evitar_: premiação (sozinho)

**Premiação OTE**:
Valor fixo que o vendedor ganha ao atingir uma faixa de vendas no mês.
_Evitar_: premiação (sozinho)

**Adiantamento**:
Valor pago antes do fechamento da folha (eventual ou fixo mensal) e descontado dela.

**Holerite**:
Comprovante de pagamento que a contabilidade gera e o funcionário baixa no sistema.

**Ajuste de base**:
Venda real que não foi lançada no sistema e só entra no cálculo da folha.

**Meta da loja**:
Faturamento mensal esperado de uma loja.
_Evitar_: meta (sozinho), que também vale para o vendedor

**Meta individual**:
Faturamento mensal esperado de um vendedor, por grupo. Conta sempre o valor cheio da venda, em todos os grupos; a forma da comissão não muda isso.
_Evitar_: meta (sozinho)
