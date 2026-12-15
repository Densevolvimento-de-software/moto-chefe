// Preenchimento do sinal de uma demanda nos testes de tela: NovaDemandaForm e MarcarSinalButton mostram os mesmos campos. Valor do sinal,
// uma forma de pagamento em PIX com o mesmo valor e o cadastro do cliente.
import { act } from 'react'
import { clicar, digitar } from '@/test/eventos-dom'
import { esperar } from '@/test/dialogo-em-tela'

export const NOME_DO_CLIENTE = 'Cliente sintético'

export const campoPorPlaceholder = (placeholder: string) =>
  document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!

const achar = <T extends Element>(seletor: string, confere: (el: T) => boolean) => [...document.querySelectorAll<T>(seletor)].find(confere)!

// O Select do base-ui abre e fecha com animação: dá um tempo ao React depois de cada clique.
const aguardar = () => act(async () => { await esperar(30) })

export async function preencherSinal() {
  // O CurrencyInput guarda os dígitos como centavos: '10000' é R$ 100,00. O valor do sinal acha-se pelo rótulo; o da linha de
  // pagamento, pela linha do seletor da forma (antes de escolher, o botão ainda diz "Forma de pagamento").
  const rotuloDoSinal = achar<HTMLLabelElement>('label', l => /^Valor do sinal/.test(l.textContent ?? ''))
  await digitar(rotuloDoSinal.parentElement!.querySelector<HTMLInputElement>('input[placeholder="0,00"]')!, '10000')
  const formaDePagamento = achar<HTMLButtonElement>('button', b => /Forma de pagamento/.test(b.textContent ?? ''))
  const valorDaLinha = formaDePagamento.parentElement!.querySelector<HTMLInputElement>('input[placeholder="0,00"]')!
  await clicar(formaDePagamento)
  await aguardar()
  await clicar(achar('[role="option"]', o => (o.textContent ?? '').trim() === 'PIX'))
  await aguardar()
  await digitar(valorDaLinha, '10000')
  await digitar(campoPorPlaceholder('CPF ou CNPJ'), '52998224725')
  await digitar(campoPorPlaceholder('(00) 00000-0000'), '35999990631')
  await digitar(campoPorPlaceholder('Nome completo do cliente'), NOME_DO_CLIENTE)
}
