# Guia de Integração e Configuração de Webhooks do Asaas (API v3)
## 5ª Corrida de Emancipação Política de Lajes Pintadas/RN

---

### 1. Modelo de Cobrança e Regras Financeiras por Lote
- **Valor Base Municipal:** Definido dinamicamente pelo **Lote Vigente** configurado no Painel Administrativo (`Admin -> Configurações -> Lotes de Inscrição`).
- **Categoria PCD / Inclusão:** Meia-inscrição oficial (**50% do valor base** do lote vigente). Atleta-Guia permanece 100% gratuito.
- **Repasse das Tarifas (10%):** O atleta arca com o acréscimo de **10%** sobre o valor base aplicável da sua inscrição como taxa de serviço da plataforma.
- **Formas de Pagamento Permitidas:**
  - **Pix:** `Valor Base do Lote (ou 50% PCD) + 10% de taxa de serviço`.
  - **Cartão de Crédito (1x à vista):** `Valor Base do Lote (ou 50% PCD) + 10% de taxa de serviço`.
  - **Parcelamento:** Estritamente desabilitado (`installmentCount: 1`).

---

### 2. Criação da Cobrança no Asaas
O sistema utiliza a API v3 do Asaas com o domínio oficial `https://corridadeemancipacao.lajespintadas.rn.gov.br`:

```http
POST https://api.asaas.com/v3/checkouts
Authorization: Bearer $ASAAS_API_KEY
Content-Type: application/json

{
  "chargeTypes": ["DETACHED"],
  "billingTypes": ["PIX"], // ou ["CREDIT_CARD"]
  "minutesToExpire": 30,
  "installment": {
    "maxInstallmentCount": 1
  },
  "items": [
    {
      "name": "Inscrição 5ª Corrida de Emancipação Lajes Pintadas (Tam: M)",
      "value": 55.00,
      "quantity": 1
    }
  ],
  "callback": {
    "successUrl": "https://corridadeemancipacao.lajespintadas.rn.gov.br/#/pagamento-sucesso",
    "cancelUrl": "https://corridadeemancipacao.lajespintadas.rn.gov.br/#/pagamento-cancelado",
    "expiredUrl": "https://corridadeemancipacao.lajespintadas.rn.gov.br/#/pagamento-expirado",
    "autoRedirect": true
  }
}
```

> **Atenção:** Os redirecionamentos de callback (`successUrl`) servem exclusivamente para experiência de interface do atleta e **nunca** confirmam a vaga no banco de dados. A confirmação é realizada unicamente pelo Webhook assinado.

---

### 3. Configuração do Webhook no Painel Asaas
1. Acesse o painel do Asaas ([Sandbox](https://sandbox.asaas.com) ou [Produção](https://www.asaas.com)).
2. Navegue até: **Minha Conta > Configurações da Conta > Integrações > Webhooks**.
3. Clique em **"Novo Webhook"** e preencha:
   - **Nome:** Webhook Inscrições - Corrida Lajes Pintadas 2026
   - **URL de Destino:** `https://corridadeemancipacao.lajespintadas.rn.gov.br/api/webhook-asaas`
   - **Versão da API:** `v3`
   - **Token de Autenticação:** Digite uma chave alfanumérica segura e salve-a também na variável de ambiente `ASAAS_WEBHOOK_SECRET`.
   - **Eventos a Selecionar:**
     - `CHECKOUT_PAID` (Checkout avulso quitado)
     - `PAYMENT_RECEIVED` (Pagamento Pix ou Boleto recebido)
     - `PAYMENT_CONFIRMED` (Transação de Cartão de Crédito confirmada)
     - `PAYMENT_OVERDUE` (Prazo expirado)
     - `PAYMENT_REFUNDED` (Estorno concedido)

---

### 4. Validação e Segurança do Webhook
O backend (`api/webhook-asaas.ts`) valida rigorosamente em modo *fail-closed*:
1. **Cabeçalho de Autenticação + Verificação Direta na API Asaas:**
   O Asaas envia o cabeçalho `asaas-access-token` validado em tempo constante contra `process.env.ASAAS_WEBHOOK_SECRET`. Caso o token não esteja configurado ou divirja, o evento só prossegue mediante consulta direta e autenticada na API oficial Asaas v3 (`/payments/{id}`), sobrescrevendo `status`, `value` e `externalReference` com a resposta oficial do gateway; caso contrário, retorna `HTTP 401 Unauthorized`.
2. **Idempotência:**
   Cada evento possui um ID único gravado em `webhook_logs`. Eventos repetidos retornam `HTTP 200` imediatamente sem reprocessar estoque ou registros.
3. **Validação de Valor:**
   O valor oficial confirmado no gateway deve ser maior ou igual ao `total_amount_cents` registrado na reserva.
4. **Atualização Atômica:**
   A transação converte a reserva em confirmação definitiva (`status: CONFIRMED`, `financial_status: CONFIRMED`, `paid_at: NOW()`) e transfere o item de `reserved_count` para `confirmed_count` no estoque de camisas.
