# language: pt
# repos: api@3f2a91c web@8b04d11
# inferred: 2026-12-04
Funcionalidade: Cupons de desconto
  O cliente digita um código de cupom no carrinho. O desconto aparece no resumo.

  @confirmed @confidence:high @id:um-cupom-por-pedido
  Regra: Um pedido aceita só um cupom
    # evidence: api:src/coupons/apply.ts:30 substitui o cupom anterior
    # evidence: web:src/cart/CouponField.tsx:14

    Cenário: Cliente aplica um segundo cupom
      Dado um carrinho com o cupom BEMVINDO10 aplicado
      Quando o cliente aplica o cupom FRETE20
      Então o resumo mostra só o cupom FRETE20
      E o resumo mostra "O cupom anterior foi substituído"

  @inferred @confidence:high @id:cupom-sobre-subtotal
  Regra: O desconto do cupom vale sobre o subtotal, sem o frete
    # evidence: api:src/coupons/apply.ts:44
    # evidence: api:src/checkout/totals.ts:52 aplica o desconto depois do frete grátis

    Cenário: Cupom de 10% num pedido de R$200 com frete de R$25
      Dado um carrinho com subtotal de R$200
      E o frete é R$25
      Quando o cliente aplica um cupom de 10%
      Então o desconto é R$20
      E o total é R$205

  @inferred @suspect @confidence:medium @id:cupom-expirado
  Regra: Um cupom expirado não é aceito
    # evidence: api:src/coupons/validate.ts:21 compara a data em UTC
    # suspect: a validade compara a data em UTC. Um cupom que vence hoje para de valer às 21h no horário de Brasília.

    Cenário: Cupom vence hoje e o cliente usa às 22h
      Dado o cupom NATAL vence em 2026-12-24
      Quando o cliente aplica o cupom em 2026-12-24 às 22h, horário de Brasília
      Então o resumo mostra "Cupom expirado"

  @proposed @id:cupom-frete-gratis-vip
  Regra: Clientes VIP ganham frete grátis com qualquer cupom, em todo o Brasil
    # fit: breaks checkout-frete/frete-gratis-sp | a regra atual limita o frete grátis a SP e a pedidos acima de R$300
    # evidence: api:src/shipping/free-shipping.ts:12 não tem tratamento para VIP
    # note: proposta da PO em 2026-12-04

    Cenário: Cliente VIP do RJ com cupom
      Dado um cliente VIP
      E um carrinho com subtotal de R$120
      E o CEP de entrega é do RJ
      Quando o cliente aplica o cupom BEMVINDO10
      Então o frete é R$0,00
