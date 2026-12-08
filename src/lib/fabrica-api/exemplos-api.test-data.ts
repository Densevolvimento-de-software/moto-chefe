/**
 * Exemplos SINTÉTICOS (o repo é público) com o formato real da API da fábrica. Só testes importam este
 * arquivo; código de produção nunca. Chassi, nota e peças são inventados.
 */
import type { GarantiaApi, GarantiaResumoApi, PedidoApi, PedidoResumoApi } from './cliente'

export const pedidoResumo34059: PedidoResumoApi = {
  id: 34059, numero: 34059, status: 'Entregue', payment_status: 'PAGO', tipo_entrega: 'correios',
  valor_total: 280.2, codigo_rastreio: 'AE153175094BR', criado_em: '2026-11-11 15:13:39',
}
export const pedidoDetalhe34059: PedidoApi = {
  ...pedidoResumo34059,
  itens: [{ produto_id: 4104, produto_nome: 'PAINEL', quantidade: 1, preco_unitario: 192, status: 'Separado' }],
}

export const pedidoResumo36798: PedidoResumoApi = {
  id: 36798, numero: 36798, status: 'Aguardando Pagamento', payment_status: 'AGUARDANDO PAGAMENTO',
  tipo_entrega: 'retirada', valor_total: 120, codigo_rastreio: null, criado_em: '2026-12-07 13:01:06',
}
export const pedidoDetalhe36798: PedidoApi = {
  ...pedidoResumo36798,
  itens: [{ produto_id: 3619, produto_nome: 'CONTROLADOR', quantidade: 1, preco_unitario: 120, status: null }],
}

export const garantiaResumo47391: GarantiaResumoApi = {
  id: 47391, numero: 47391, status: 'Entregue', tipo_entrega: 'correios',
  criado_em: '2026-11-20 10:00:00', codigo_rastreio: null,
}
export const garantiaDetalhe47391: GarantiaApi = {
  ...garantiaResumo47391,
  itens: [
    { produto_id: 4178, produto_nome: 'PAINEL', quantidade: 1, nota_fiscal: '000001', chassi: 'TESTECHASSI000001', descricao: 'Peça com defeito', status: 'Enviado' },
    { produto_id: 4104, produto_nome: 'PAINEL', quantidade: 1, nota_fiscal: '000002', chassi: 'TESTECHASSI000002', descricao: null, status: null },
  ],
}

export const garantiaResumo50315: GarantiaResumoApi = {
  id: 50315, numero: 50315, status: 'EM SEPARAÇÃO', tipo_entrega: 'correios',
  criado_em: '2026-12-02 15:07:47', codigo_rastreio: null,
}
export const garantiaDetalhe50315: GarantiaApi = {
  ...garantiaResumo50315,
  itens: [{ produto_id: 4104, produto_nome: 'PAINEL', quantidade: 1, nota_fiscal: '000003', chassi: 'TESTECHASSI000003', descricao: null, status: null }],
}
