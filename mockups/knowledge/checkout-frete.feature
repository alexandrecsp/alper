# language: pt
# repos: api@3f2a91c web@8b04d11
# inferred: 2026-12-04
# port: in http POST /api/cart/quote | api:src/shipping/quote.ts:18 [quoteShipping]
# port: out http POST /api/cart/quote | web:src/cart/ShippingBox.tsx:31 [ShippingBox]
# port: out http GET /v2/rates @transportadora | api:src/shipping/carrier-table.ts:5 [carrierTable]
Funcionalidade: Frete no checkout
  O cliente vê o valor do frete no resumo do carrinho, antes de pagar.
  O frete depende do CEP, do peso total e do subtotal do pedido.

  @confirmed @confidence:high @id:frete-por-cep
  Regra: O frete é calculado pela tabela da transportadora, a partir do CEP e do peso
    # evidence: api:src/shipping/quote.ts:18 chama a tabela da transportadora
    # evidence: api:src/shipping/carrier-table.ts:5
    # evidence: web:src/cart/ShippingBox.tsx:31 pede o CEP
    # note: PO confirmou em 2026-12-03

    Cenário: CEP válido com um item de 2 kg
      Dado um carrinho com um item de 2 kg
      Quando o cliente informa o CEP 01310-100
      Então o resumo mostra o frete da tabela para a faixa de 0 a 5 kg

    Cenário: CEP inválido
      Dado um carrinho com um item
      Quando o cliente informa o CEP 00000-000
      Então o resumo mostra "CEP não encontrado"
      E o botão "Pagar" fica desabilitado

  @inferred @suspect @confidence:high @id:frete-gratis-sp
  Regra: Frete grátis para SP quando o subtotal passa de R$300
    # evidence: api:src/shipping/free-shipping.ts:12 o limite de 300
    # evidence: api:src/checkout/totals.ts:47 usa o subtotal antes do cupom
    # suspect: o limite usa o subtotal ANTES do desconto do cupom. Um pedido de R$320 com cupom de R$50 paga R$270 e ainda ganha frete grátis.

    Cenário: Pedido de R$350 para SP
      Dado um carrinho com subtotal de R$350
      E o CEP de entrega é de SP
      Quando o resumo é calculado
      Então o frete é R$0,00

    Cenário: Pedido de R$320 com cupom de R$50 para SP
      # evidence: api:src/checkout/totals.ts:47
      Dado um carrinho com subtotal de R$320
      E um cupom de R$50
      E o CEP de entrega é de SP
      Quando o resumo é calculado
      Então o total é R$270,00
      E o frete é R$0,00

  @wrong @confidence:medium @id:prazo-dias-uteis
  Regra: O prazo de entrega conta dias corridos
    # evidence: api:src/shipping/eta.ts:22 soma dias com addDays()
    # note: PO: o prazo deve contar dias úteis. O código soma dias corridos, então o prazo mostrado é curto demais.

    Esquema do Cenário: Prazo mostrado no resumo
      Dado um pedido feito em <dia>
      E a transportadora informa <prazo> dias
      Quando o resumo é calculado
      Então a entrega prevista é <entrega>

      Exemplos:
        | dia           | prazo | entrega       |
        | sexta-feira   | 3     | segunda-feira |
        | segunda-feira | 2     | quarta-feira  |

  @inferred @confidence:low @id:retirada-na-loja
  Regra: Retirada na loja não tem frete
    # evidence: web:src/cart/ShippingBox.tsx:58 opção "Retirar na loja"
    # evidence: api:src/shipping/quote.ts:40

    Cenário: Cliente escolhe retirar na loja
      Dado um carrinho com qualquer subtotal
      Quando o cliente escolhe "Retirar na loja"
      Então o frete é R$0,00
      E o campo de CEP fica oculto
