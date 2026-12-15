// Preenchimento do sinal de uma demanda nos testes de tela: NovaDemandaForm e MarcarSinalButton mostram os mesmos campos. Valor do sinal,
// uma forma de pagamento em PIX com o mesmo valor e o cadastro do cliente; os campos se acham pelo placeholder que a tela lhes dá.
import { act } from 'react'
import { clicar, digitar } from '@/test/eventos-dom'
import { esperar } from '@/test/dialogo-em-tela'

export const NOME_DO_CLIENTE = 'Cliente sintético'

export const campoPorPlaceholder = (placeholder: string) =>
  document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!

// O Select do base-ui abre e fecha com animação: dá um tempo ao React depois de cada clique.
const aguardar = () => act(async () => { await esperar(30) })

export async function preencherSinal() {
  // O CurrencyInput guarda os dígitos como centavos: '10000' é R$ 100,00. O primeiro campo de moeda é o valor do sinal; o da linha de
  // pagamento é o `w-32`.
  await digitar(campoPorPlaceholder('0,00'), '10000')
  await clicar([...document.querySelectorAll('button')].find(b => /Forma de pagamento/.test(b.textContent ?? '')))
  await aguardar()
  await clicar([...document.querySelectorAll('[role="option"]')].find(o => (o.textContent ?? '').trim() === 'PIX'))
  await aguardar()
  await digitar(document.querySelector<HTMLInputElement>('input[placeholder="0,00"].w-32')!, '10000')
  await digitar(campoPorPlaceholder('CPF ou CNPJ'), '52998224725')
  await digitar(campoPorPlaceholder('(00) 00000-0000'), '35999990631')
  await digitar(campoPorPlaceholder('Nome completo do cliente'), NOME_DO_CLIENTE)
}
