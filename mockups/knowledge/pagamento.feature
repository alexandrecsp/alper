# language: pt
# repos: api@3f2a91c web@8b04d11 payments@c71e0aa
# inferred: 2026-12-04
# port: out http POST /charges | api:src/checkout/totals.ts:80 [checkoutTotals]
# port: in http POST /charges | payments:src/card/authorize.ts:63 [authorize]
# port: out http POST /score @antifraude | payments:src/antifraud/client.ts:12 [antifraudClient]
# port: out event pedido.aprovado | payments:src/card/authorize.ts:63 [authorize]
Funcionalidade: Pagamento e aprovação do pedido
  O cliente paga com cartão ou Pix. O pedido só vai para a separação depois da aprovação.

  Contexto:
    Dado um carrinho com subtotal de R$150

  @confirmed @confidence:high @id:pix-expira
  Regra: O código Pix expira em 30 minutos
    # evidence: payments:src/pix/charge.ts:19 expiresIn 1800
    # evidence: web:src/checkout/PixQrCode.tsx:40 mostra o contador

    Cenário: Cliente paga o Pix dentro do prazo
      Dado o cliente gerou um código Pix
      Quando o pagamento chega em 10 minutos
      Então o pedido fica "Aprovado"

    Cenário: O Pix expira
      Dado o cliente gerou um código Pix
      Quando passam 30 minutos sem pagamento
      Então o pedido fica "Cancelado"
      E os itens voltam ao estoque

  @inferred @confidence:medium @id:cartao-analise-antifraude
  Regra: Um pedido no cartão acima de R$1.000 passa pela análise antifraude
    # evidence: payments:src/card/authorize.ts:63
    # evidence: payments:src/antifraud/client.ts:12
    # evidence: api:src/checkout/totals.ts:80 envia o total com o frete

    Cenário: Pedido de R$1.200 no cartão
      Dado um carrinho com subtotal de R$1.200
      Quando o cliente paga com cartão
      Então o pedido fica "Em análise"

  @inferred @suspect @confidence:low @id:estoque-reservado
  Regra: O estoque é reservado quando o pagamento é aprovado
    # evidence: api:src/orders/on-approved.ts:8
    # evidence: api:src/stock/reserve.ts:15
    # suspect: o Pix reserva o estoque ao gerar o código, mas o cartão reserva só na aprovação. Dois clientes podem comprar o último item ao mesmo tempo no cartão.

    Cenário: Último item comprado no cartão por dois clientes
      Dado o estoque do item é 1
      Quando dois clientes pagam com cartão ao mesmo tempo
      Então os dois pedidos ficam "Aprovado"
