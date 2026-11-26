// ==============================================================================
// EMAIL DISPATCHER: HostGator SMTP & Templates Oficiais (Confirmação / Cancelamento)
// Prefeitura Municipal de Lajes Pintadas / RN - 5ª Corrida de Emancipação 2026
// ==============================================================================

import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import { escapeHtml } from './security.js';

export interface RegistrationEmailData {
  athleteName: string;
  athleteEmail: string;
  athleteCpf: string;
  protocol: string;
  category: string;
  gender: string;
  shirtSize: string;
  accessCode?: string;
  status?: 'CONFIRMED' | 'RESERVED';
  paymentMethod?: string;
  originType?: string;
  pixCopyPaste?: string;
  invoiceUrl?: string;
  // Financeiro & Valores
  totalAmountCents?: number;
  baseAmountCents?: number;
  feeCents?: number;
  paidAmountFormatted?: string;
  // PCD e Atleta-Guia
  isPcd?: boolean;
  pcdType?: string;
  pcdCid?: string;
  hasGuide?: boolean;
  guideName?: string;
  guideCpf?: string;
  guidePhone?: string;
  guideShirtSize?: string;
}

function getTransporter() {
  const host = (process.env.SMTP_HOST || '').trim().replace(/^["']|["']$/g, '').replace(/\.+$/, '');
  const port = parseInt(process.env.SMTP_PORT || '465', 10);
  const user = (process.env.SMTP_USER || '').trim().replace(/^["']|["']$/g, '');
  const pass = (process.env.SMTP_PASS || '').trim().replace(/^["']|["']$/g, '');
  const isSecure = process.env.SMTP_SECURE === 'true' || port === 465;

  if (!host || !user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: isSecure,
    auth: {
      user,
      pass,
    },
    tls: {
      // Verificação estrita por padrão; opt-in explícito apenas se SMTP compartilhado exigir
      rejectUnauthorized: process.env.SMTP_ALLOW_INSECURE_TLS !== 'true',
      minVersion: 'TLSv1.2',
    },
  });
}

export interface CancellationEmailData {
  athleteName: string;
  athleteEmail: string;
  athleteCpf: string;
  protocol: string;
  category: string;
  gender?: string;
  shirtSize?: string;
  originType?: string;
  isPcd?: boolean;
  status: 'CANCELLED' | 'REFUNDED' | 'EXPIRED';
  financialStatus?: string;
  totalAmountCents?: number;
}

function getSmtpConfig() {
  const fromName = process.env.SMTP_FROM_NAME || '5ª Corrida de Emancipação de Lajes Pintadas';
  const fromEmail = (process.env.SMTP_USER || '').trim().replace(/^["']|["']$/g, '');
  return {
    fromName,
    fromEmail,
    sender: `"${fromName}" <${fromEmail}>`,
  };
}

function maskCpfForEmail(cpf?: string): string {
  const digits = (cpf || '').replace(/\D/g, '');
  if (digits.length >= 11) {
    return `${digits.slice(0, 3)}.***.***-${digits.slice(9, 11)}`;
  }
  return '***.***.***-**';
}

function detectPcdRegistration(data: {
  isPcd?: boolean;
  originType?: string;
  category?: string;
  totalAmountCents?: number;
}): boolean {
  return Boolean(
    data.isPcd ||
      data.originType === 'PCD' ||
      data.category?.toUpperCase().includes('PCD') ||
      (typeof data.totalAmountCents === 'number' && data.totalAmountCents > 0 && data.totalAmountCents <= 3000)
  );
}

function formatCategoryLabel(category: string, gender: string | undefined, isPcd: boolean): string {
  if (isPcd) {
    return gender === 'FEMININO'
      ? 'Atleta PCD / Inclusão Feminino (5 km)'
      : 'Atleta PCD / Inclusão Masculino (5 km)';
  }
  if (category === 'PCD_MASCULINO') return 'Atleta PCD / Inclusão Masculino (5 km)';
  if (category === 'PCD_FEMININO') return 'Atleta PCD / Inclusão Feminino (5 km)';
  if (category === 'CASA_MASCULINO' || category === 'LOCAL_MASCULINO') return 'Atleta Local Masculino (5 km)';
  if (category === 'CASA_FEMININO' || category === 'LOCAL_FEMININO') return 'Atleta Local Feminino (5 km)';
  if (category === 'VISITANTE_MASCULINO') return 'Atleta Visitante Geral Masculino (5 km)';
  if (category === 'VISITANTE_FEMININO') return 'Atleta Visitante Geral Feminino (5 km)';
  return category?.replace(/_/g, ' ') || 'Categoria Geral (5 km)';
}

function formatCurrencyBrl(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

async function dispatchEmailWithRetry(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
  logLabel: string;
  attachments?: any[];
}): Promise<boolean> {
  const { fromEmail, sender } = getSmtpConfig();

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const activeTransporter = getTransporter();
      if (!activeTransporter) {
        console.warn(`[Email] Configurações de SMTP do HostGator não encontradas. E-mail (${params.logLabel}) não enviado para:`, params.to);
        return false;
      }

      const mailOptions: any = {
        from: sender,
        replyTo: fromEmail,
        to: params.to.trim().toLowerCase(),
        subject: params.subject,
        text: params.text,
        html: params.html,
        headers: {
          'X-Priority': '1',
          'X-MSMail-Priority': 'High',
          'Importance': 'high',
        },
      };

      if (params.attachments && params.attachments.length > 0) {
        mailOptions.attachments = params.attachments;
      }

      const info = await activeTransporter.sendMail(mailOptions);
      console.log(`[Email] ${params.logLabel} enviada com sucesso para ${params.to} na tentativa ${attempt} (ID: ${info.messageId})`);
      return true;
    } catch (error) {
      console.error(`[Email] Erro na tentativa ${attempt} ao enviar ${params.logLabel} para ${params.to}:`, error);
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 700 * attempt));
      }
    }
  }

  return false;
}

export function isEmailConfigured(): boolean {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  return Boolean(host && user && pass);
}

export async function sendConfirmationEmail(data: RegistrationEmailData): Promise<boolean> {
  // Defesa em profundidade: nunca disparar comprovante de confirmação para inscrição cancelada/estornada/expirada
  const normalizedStatus = String(data.status || 'CONFIRMED').toUpperCase();
  if (normalizedStatus !== 'CONFIRMED' && normalizedStatus !== 'RESERVED') {
    console.warn(`[Email] sendConfirmationEmail bloqueado para status não ativo (${normalizedStatus}) no protocolo ${data.protocol}.`);
    return false;
  }

  if (!isEmailConfigured()) {
    console.warn('[Email] Configurações de SMTP do HostGator não encontradas. E-mail não enviado para:', data.athleteEmail);
    return false;
  }

  // Detecção robusta de Categoria PCD
  const isPcd = detectPcdRegistration(data);
  const categoryName = formatCategoryLabel(data.category, data.gender, isPcd);

  // Valores financeiros
  const totalCents = typeof data.totalAmountCents === 'number' && data.totalAmountCents > 0
    ? data.totalAmountCents
    : (isPcd ? 2750 : 5500);

  const baseCents = typeof data.baseAmountCents === 'number' && data.baseAmountCents > 0
    ? data.baseAmountCents
    : (isPcd ? 2500 : 5000);

  const feeCents = typeof data.feeCents === 'number' && data.feeCents >= 0
    ? data.feeCents
    : (isPcd ? 250 : 500);

  const totalFormatted = data.paidAmountFormatted || formatCurrencyBrl(totalCents);
  const baseFormatted = formatCurrencyBrl(baseCents);
  const feeFormatted = formatCurrencyBrl(feeCents);

  const paymentMethodLabel = 
    data.paymentMethod === 'PIX' ? 'Pix Oficial (Compensação Imediata Asaas)' :
    data.paymentMethod === 'CREDIT_CARD' ? 'Cartão de Crédito à Vista (1x)' :
    data.paymentMethod === 'ISENTO' ? 'Isenção Oficial / Cortesia' :
    data.paymentMethod ? data.paymentMethod.replace(/_/g, ' ') : 'Pix / Cartão de Crédito';

  const safeAthleteName = escapeHtml(data.athleteName || 'Atleta');
  const safeProtocol = escapeHtml(data.protocol);
  const safeAccessCode = escapeHtml(data.accessCode || '');
  const safeShirtSize = escapeHtml(data.shirtSize || 'M');
  const safeCategoryName = escapeHtml(categoryName);
  const safePayMethodLabel = escapeHtml(paymentMethodLabel);
  const safePixCopyPaste = data.pixCopyPaste ? escapeHtml(data.pixCopyPaste) : '';
  const safeInvoiceUrl =
    data.invoiceUrl && /^https:\/\//i.test(data.invoiceUrl.trim())
      ? escapeHtml(data.invoiceUrl.trim())
      : '';
  const safePcdType = escapeHtml(data.pcdType || 'Pessoa com Deficiência (Conforme Laudo/CIPTEA)');
  const safePcdCid = escapeHtml(data.pcdCid || 'Apresentar laudo na retirada do kit');
  const safeGuideName = data.guideName ? escapeHtml(data.guideName) : '';
  const safeGuidePhone = data.guidePhone ? escapeHtml(data.guidePhone) : '';
  const safeGuideShirtSize = escapeHtml(data.guideShirtSize || 'Tamanho Cadastrado');
  const safeGuideCpf = data.guideCpf
    ? escapeHtml(
        data.guideCpf.replace(/\D/g, '').length === 11
          ? `${data.guideCpf.replace(/\D/g, '').slice(0, 3)}.***.***-${data.guideCpf.replace(/\D/g, '').slice(9)}`
          : data.guideCpf
      )
    : '';

  const isReserved = data.status === 'RESERVED';
  const bannerBg = isReserved ? '#fffbeb' : '#f0fdf4';
  const bannerBorder = isReserved ? '#fef3c7' : '#bbf7d0';
  const tagBg = isReserved ? '#d97706' : '#16a34a';
  const tagText = isReserved ? '⏳ Pré-Reserva Realizada (Aguardando Pagamento)' : '✓ Inscrição Confirmada com Sucesso';
  const bannerMsg = isReserved 
    ? `Olá, ${safeAthleteName}! Sua vaga na prova está pré-reservada por 30 minutos. Conclua o pagamento para garantir sua participação definitiva.`
    : `Olá, ${safeAthleteName}! Sua vaga na prova está 100% garantida.`;

  const subject = isReserved
    ? `Pré-Reserva de Inscrição: ${data.athleteName} - 5ª Corrida de Emancipação (${data.protocol})`
    : `Comprovante de Inscrição: ${data.athleteName} - 5ª Corrida de Emancipação (${data.protocol})`;

  const safeTitle = escapeHtml(subject);

  let qrBuffer: Buffer | null = null;
  if (!isReserved) {
    try {
      qrBuffer = await QRCode.toBuffer(`LP5-KIT:${data.protocol}:${data.accessCode || ''}`, {
        type: 'png',
        width: 240,
        margin: 1,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
    } catch (qrErr) {
      console.warn('[Email] Falha ao gerar buffer do QR Code:', qrErr);
    }
  }

  const maskedCpf = maskCpfForEmail(data.athleteCpf);

  const html = `
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #f1f5f9; padding: 24px 12px;">
    <tr>
      <td align="center">
        <!-- Contêiner Central -->
        <table role="presentation" width="100%" max-width="600" cellspacing="0" cellpadding="0" border="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.3);">
          
          <!-- Cabeçalho Institucional -->
          <tr>
            <td style="background: linear-gradient(135deg, #ea580c 0%, #c2410c 100%); padding: 32px 24px; text-align: center; color: #ffffff;">
              <p style="margin: 0 0 6px 0; font-size: 11px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; color: #ffedd5;">
                Prefeitura Municipal de Lajes Pintadas / RN
              </p>
              <h1 style="margin: 0 0 8px 0; font-size: 22px; font-weight: 900; letter-spacing: 0.5px; text-transform: uppercase; color: #ffffff; line-height: 1.2;">
                5ª Corrida de Emancipação Política
              </h1>
              <p style="margin: 0; font-size: 13px; color: #ffedd5; font-weight: 600;">
                Edição Oficial 2026 • 5 km de Tradição e Superação
              </p>
            </td>
          </tr>

          <!-- Faixa de Status -->
          <tr>
            <td style="background-color: ${bannerBg}; border-bottom: 2px solid ${bannerBorder}; padding: 16px 24px; text-align: center;">
              <span style="display: inline-block; background-color: ${tagBg}; color: #ffffff; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.5px; padding: 6px 16px; border-radius: 9999px;">
                ${tagText}
              </span>
              <p style="margin: 10px 0 0 0; font-size: 13px; color: #0f172a; font-weight: 700;">
                ${bannerMsg}
              </p>
            </td>
          </tr>

          <!-- Corpo do Comprovante -->
          <tr>
            <td style="padding: 24px 24px;">
              
              <!-- Destaque: Protocolo Oficial e Código de Acesso Lado a Lado -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom: 20px;">
                <tr>
                  <td style="width: 50%; padding-right: 6px; vertical-align: top;">
                    <div style="background-color: #f8fafc; border: 2px dashed #cbd5e1; border-radius: 14px; padding: 14px 10px; text-align: center;">
                      <span style="font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.2px; color: #64748b; display: block; margin-bottom: 6px;">
                        Número de Protocolo
                      </span>
                      <span style="font-family: monospace, Courier New, monospace; font-size: 18px; font-weight: 900; color: #ea580c; letter-spacing: 1.5px; display: inline-block;">
                        ${safeProtocol}
                      </span>
                    </div>
                  </td>
                  <td style="width: 50%; padding-left: 6px; vertical-align: top;">
                    <div style="background-color: #0f172a; border: 2px solid #334155; border-radius: 14px; padding: 14px 10px; text-align: center; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.15);">
                      <span style="font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.2px; color: #38bdf8; display: block; margin-bottom: 6px;">
                        🔑 Código de Acesso
                      </span>
                      <span style="font-family: monospace, Courier New, monospace; font-size: 20px; font-weight: 900; color: #ffffff; letter-spacing: 3px; display: inline-block;">
                        ${safeAccessCode || 'Consulte o Admin'}
                      </span>
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Caixa Informativa de Segurança (LGPD) -->
              <div style="background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 14px 16px; margin-bottom: 20px; font-size: 12px; color: #1e40af; line-height: 1.5;">
                🔒 <strong>Importante — Guarde este e-mail:</strong> O seu <strong>Número de Protocolo</strong> e o seu <strong>Código de Acesso</strong> acima são as suas credenciais exclusivas para consultar a inscrição, verificar o status e emitir a 2ª via do comprovante no <strong>Portal do Atleta</strong> sem expor seus dados públicos na internet (em total conformidade com a LGPD).
              </div>

              ${!isReserved && qrBuffer ? `
              <!-- QR Code Oficial para Retirada Rápida do Kit -->
              <div style="background-color: #fff7ed; border: 2px solid #fdba74; border-radius: 16px; padding: 20px; margin-bottom: 24px; text-align: center;">
                <span style="display: inline-block; background-color: #ea580c; color: #ffffff; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.2px; padding: 4px 12px; border-radius: 9999px; margin-bottom: 8px;">
                  🎫 Voucher Oficial • Check-in de Entrega do Kit
                </span>
                <p style="margin: 0 0 12px 0; font-size: 12px; color: #7c2d12; font-weight: 600;">
                  Apresente este QR Code na tela do celular (ou impresso) na <strong>Sede da Prefeitura (Rua São Francisco, 275, Centro)</strong>, das <strong>08h às 13h</strong> (ou em 22/12 na Maré Mansa em Santa Cruz/RN) para retirada rápida da sua camisa <strong>Tamanho ${safeShirtSize}</strong>:
                </p>
                <div style="display: inline-block; background-color: #ffffff; padding: 12px; border-radius: 14px; border: 1px solid #fed7aa; box-shadow: 0 4px 10px rgba(0,0,0,0.06);">
                  <img
                    src="cid:voucher-qrcode"
                    width="180"
                    height="180"
                    alt="QR Code de Retirada do Kit - ${safeProtocol}"
                    style="display: block; margin: 0 auto; border: 0;"
                  />
                  <span style="display: block; margin-top: 8px; font-family: monospace, Courier New, monospace; font-size: 12px; font-weight: 900; color: #0f172a; letter-spacing: 1px;">
                    ${safeProtocol} • TAM. ${safeShirtSize}
                  </span>
                </div>
              </div>
              ` : ''}

              <!-- Informações de Pagamento Pix (se houver Copia e Cola) -->
              ${safePixCopyPaste ? `
              <div style="background-color: #f0fdf4; border: 2px dashed #86efac; border-radius: 14px; padding: 18px; margin-bottom: 24px; text-align: center;">
                <span style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: #166534; display: block; margin-bottom: 8px;">
                  Pague com Pix (Copia e Cola)
                </span>
                <p style="margin: 0 0 10px 0; font-size: 12px; color: #14532d;">
                  Copie o código Pix abaixo e cole no aplicativo do seu banco para efetivar o pagamento:
                </p>
                <div style="background-color: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; font-family: monospace, Courier New, monospace; font-size: 11px; color: #334155; word-break: break-all; margin-bottom: 12px;">
                  ${safePixCopyPaste}
                </div>
                ${safeInvoiceUrl ? `
                <a href="${safeInvoiceUrl}" target="_blank" rel="noopener noreferrer" style="display: inline-block; background-color: #16a34a; color: #ffffff; text-decoration: none; font-size: 12px; font-weight: 800; padding: 10px 20px; border-radius: 8px;">
                  Visualizar QR Code Pix no Asaas
                </a>
                ` : ''}
              </div>
              ` : ''}

              <!-- Tabela de Dados do Atleta & Pagamento -->
              <h3 style="margin: 0 0 12px 0; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: #0f172a; border-left: 4px solid #ea580c; padding-left: 10px;">
                Dados da Inscrição & Pagamento
              </h3>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="8" border="0" style="border-collapse: collapse; margin-bottom: 24px;">
                <tr style="background-color: #f8fafc;">
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569; width: 38%;">Atleta:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 800; color: #0f172a;">${safeAthleteName}</td>
                </tr>
                <tr>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">CPF Mascarado:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 600; color: #0f172a;">${maskedCpf}</td>
                </tr>
                <tr style="background-color: #f8fafc;">
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">Modalidade / Categoria:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 800; color: #ea580c;">
                    ${isPcd ? `♿ ${safeCategoryName}` : safeCategoryName}
                  </td>
                </tr>
                <tr>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">Tamanho da Camiseta:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 800; color: #0f172a;">
                    ${safeShirtSize} (Poliamida UV FPU 50+ Oficial 68 Anos)
                  </td>
                </tr>
                <tr style="background-color: #f8fafc;">
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">
                    ${isReserved ? 'Valor Total a Pagar:' : 'Valor Pago / Quitado:'}
                  </td>
                  <td style="border: 1px solid #e2e8f0; font-size: 13px; font-weight: 900; color: #16a34a;">
                    ${totalFormatted}
                    <span style="font-size: 11px; font-weight: 600; color: #64748b; margin-left: 4px;">
                      (${baseFormatted} base + ${feeFormatted} taxa de serviço 10%)
                    </span>
                    ${isPcd ? `
                    <div style="font-size: 11px; font-weight: 700; color: #9333ea; margin-top: 3px;">
                      ♿ Benefício PCD Aplicado: 50% Meia-Inscrição Oficial
                    </div>
                    ` : ''}
                  </td>
                </tr>
                <tr>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">Forma de Pagamento:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #334155;">
                    ${safePayMethodLabel}
                  </td>
                </tr>
                <tr style="background-color: #f0fdf4;">
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #166534;">Código de Acesso (PIN):</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 14px; font-weight: 900; font-family: monospace, Courier New, monospace; color: #0284c7; letter-spacing: 2px;">
                    ${safeAccessCode || 'Disponível com a Organização'}
                  </td>
                </tr>
              </table>

              <!-- Informações PCD / Inclusão e Atleta-Guia se aplicável -->
              ${isPcd ? `
              <div style="background-color: #faf5ff; border: 2px solid #d8b4fe; border-radius: 14px; padding: 18px; margin-bottom: 24px;">
                <h4 style="margin: 0 0 10px 0; font-size: 13px; font-weight: 800; text-transform: uppercase; color: #6b21a8; letter-spacing: 0.5px;">
                  ♿ Categoria Oficial PCD / Inclusão (50% Meia-Inscrição)
                </h4>
                <p style="margin: 0 0 12px 0; font-size: 12px; color: #581c87; line-height: 1.5;">
                  Sua inscrição foi confirmada com sucesso na <strong>Divisão Especial PCD / Inclusão</strong> com o benefício oficial de meia-inscrição (50% de desconto no valor base).
                </p>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="6" border="0" style="font-size: 12px; background-color: #ffffff; border-radius: 10px; border: 1px solid #e9d5ff; margin-bottom: 14px;">
                  <tr>
                    <td style="color: #6b21a8; font-weight: 700; width: 40%; border-bottom: 1px solid #f3e8ff;">Tipo de Deficiência:</td>
                    <td style="color: #3b0764; font-weight: 800; border-bottom: 1px solid #f3e8ff;">${safePcdType}</td>
                  </tr>
                  <tr>
                    <td style="color: #6b21a8; font-weight: 700; border-bottom: 1px solid #f3e8ff;">CID / Documento / CIPTEA:</td>
                    <td style="color: #3b0764; font-weight: 800; font-family: monospace; border-bottom: 1px solid #f3e8ff;">${safePcdCid}</td>
                  </tr>
                  <tr>
                    <td style="color: #6b21a8; font-weight: 700; border-bottom: 1px solid #f3e8ff;">Valor Pago (Meia-Inscrição):</td>
                    <td style="color: #166534; font-weight: 900; font-size: 13px; border-bottom: 1px solid #f3e8ff;">
                      ${totalFormatted} <span style="font-size: 11px; font-weight: 600; color: #6b21a8;">(${baseFormatted} base + ${feeFormatted} taxa 10%)</span>
                    </td>
                  </tr>
                  <tr>
                    <td style="color: #6b21a8; font-weight: 700;">Atleta-Guia de Apoio:</td>
                    <td style="color: #3b0764; font-weight: 800;">
                      ${data.hasGuide && safeGuideName ? `Sim — ${safeGuideName} (Camisa: ${escapeHtml(data.guideShirtSize || 'Grade Conforme Cadastro')}, 100% Gratuito)` : 'Não solicitado / Participação Individual'}
                    </td>
                  </tr>
                </table>

                ${data.hasGuide && safeGuideName ? `
                <div style="background-color: #ffffff; border: 1.5px dashed #c084fc; border-radius: 12px; padding: 14px; margin-bottom: 12px;">
                  <span style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: #ea580c; display: block; margin-bottom: 8px;">
                    🏃‍♂️ Atleta-Guia Oficial Cadastrado (100% Gratuito)
                  </span>
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="4" border="0" style="font-size: 11px; color: #334155;">
                    <tr>
                      <td style="font-weight: 700; width: 35%;">Nome do Guia:</td>
                      <td style="font-weight: 800; color: #0f172a;">${safeGuideName}</td>
                    </tr>
                    ${safeGuideCpf ? `
                    <tr>
                      <td style="font-weight: 700;">CPF do Guia:</td>
                      <td style="font-weight: 600;">${safeGuideCpf}</td>
                    </tr>
                    ` : ''}
                    ${safeGuidePhone ? `
                    <tr>
                      <td style="font-weight: 700;">Telefone:</td>
                      <td style="font-weight: 600;">${safeGuidePhone}</td>
                    </tr>
                    ` : ''}
                    <tr>
                      <td style="font-weight: 700;">Camiseta do Guia:</td>
                      <td style="font-weight: 800; color: #ea580c;">${safeGuideShirtSize} (Camiseta Oficial Laranja de Apoio - R$ 0,00)</td>
                    </tr>
                  </table>
                </div>
                ` : ''}

                <div style="margin-top: 12px; font-size: 11px; color: #7e22ce; line-height: 1.5; border-top: 1px solid #f3e8ff; padding-top: 8px;">
                  📋 <strong>Regulamento Oficial PCD:</strong> É obrigatória a apresentação do laudo médico comprobatório original (com indicação do CID emitido nos últimos 12 meses) ou carteira de identificação oficial PCD/CIPTEA no ato da retirada do kit do atleta.
                </div>
              </div>
              ` : `
              <!-- Resumo Financeiro Oficial Categoria Geral -->
              <div style="background-color: #f0fdf4; border: 1.5px solid #bbf7d0; border-radius: 14px; padding: 14px 18px; margin-bottom: 24px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td style="font-size: 12px; color: #166534; font-weight: 700;">
                      💰 <strong>Valor da Inscrição Processado:</strong>
                    </td>
                    <td align="right" style="font-size: 14px; font-weight: 900; color: #15803d;">
                      ${totalFormatted}
                    </td>
                  </tr>
                  <tr>
                    <td colspan="2" style="font-size: 11px; color: #166534; padding-top: 4px;">
                      Valor base de ${baseFormatted} acrescido de 10% (${feeFormatted}) de taxa de serviço do gateway Asaas. Quitação bancária confirmada.
                    </td>
                  </tr>
                </table>
              </div>
              `}

              <!-- Informações Importantes do Evento -->
              <div style="background-color: #fff7ed; border: 1px solid #ffedd5; border-radius: 14px; padding: 18px; margin-bottom: 24px;">
                <h4 style="margin: 0 0 8px 0; font-size: 12px; font-weight: 800; text-transform: uppercase; color: #9a3412;">
                  📅 Cronograma & Retirada de Kit
                </h4>
                <ul style="margin: 0; padding-left: 18px; font-size: 12px; line-height: 1.6; color: #7c2d12;">
                  <li><strong>Data da Prova:</strong> Sábado, 26 de Dezembro de 2026.</li>
                  <li><strong>Horário da Largada:</strong> 17h00 (Concentração a partir das 16h00).</li>
                  <li><strong>Local da Concentração & Largada:</strong> Rua João Francisco Borges, Centro, Lajes Pintadas / RN.</li>
                  <li><strong>Retirada dos Kits Oficiais:</strong>
                    <br />• <strong>Sede da Prefeitura Municipal:</strong> Rua São Francisco, nº 275, Centro, Lajes Pintadas/RN — Horário: das <strong>08h às 13h</strong> (dias 21, 22 e 23 de dezembro).
                    <br />• <strong>Santa Cruz/RN:</strong> Loja Maré Mansa (dia 22 de dezembro).
                    <br />• <strong>Dia da Prova (26/12):</strong> No local da prova (Feira Livre Coberta) antes da largada oficial.
                    <br /><em>Apresentar documento oficial com foto e este comprovante com QR Code.</em>
                  </li>
                </ul>
              </div>

              <!-- Botão de Ação -->
              <div style="text-align: center; margin: 28px 0 10px 0;">
                <a href="https://corridadeemancipacao.lajespintadas.rn.gov.br/#/atleta" target="_blank" style="display: inline-block; background-color: #ea580c; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; padding: 14px 28px; border-radius: 12px; box-shadow: 0 4px 12px rgba(234, 88, 12, 0.35);">
                  Acessar Área do Atleta & Comprovante
                </a>
              </div>
            </td>
          </tr>

          <!-- Rodapé Institucional -->
          <tr>
            <td style="background-color: #0f172a; padding: 24px; text-align: center; color: #94a3b8; font-size: 11px; line-height: 1.6;">
              <p style="margin: 0 0 6px 0; color: #ffffff; font-weight: 700; text-transform: uppercase; letter-spacing: 1px;">
                Prefeitura Municipal de Lajes Pintadas / RN
              </p>
              <p style="margin: 0 0 6px 0;">
                Secretaria Municipal de Esportes e Lazer
              </p>
              <p style="margin: 0 0 10px 0; color: #cbd5e1;">
                Dúvidas ou suporte com a prova: WhatsApp: <a href="https://wa.me/5584981858194" style="color: #22c55e; font-weight: 700; text-decoration: underline;">(84) 98185-8194 (Sidcley)</a> &bull; E-mail: <a href="mailto:esportes@lajespintadas.rn.gov.br" style="color: #f97316; font-weight: 700; text-decoration: underline;">esportes@lajespintadas.rn.gov.br</a>
              </p>
              <p style="margin: 0; color: #64748b; font-size: 10px;">
                Este é um e-mail automático emitido oficialmente pelo sistema de inscrições.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;

  const text = [
    `5ª CORRIDA DE EMANCIPAÇÃO POLÍTICA DE LAJES PINTADAS/RN`,
    `${tagText}`,
    ``,
    `Olá, ${data.athleteName}!`,
    `${bannerMsg}`,
    ``,
    `DADOS DA SUA INSCRIÇÃO:`,
    `- Protocolo Oficial: ${data.protocol}`,
    `- Código de Acesso (PIN): ${data.accessCode || 'Consulte a Organização'}`,
    `- Atleta: ${data.athleteName} (CPF: ${maskedCpf})`,
    `- Categoria: ${categoryName}`,
    `- Tamanho da Camisa: ${data.shirtSize}`,
    `- Valor Total: ${totalFormatted} (${paymentMethodLabel})`,
    ``,
    `CRONOGRAMA E RETIRADA DO KIT:`,
    `- Data da Prova: 26/12/2026 às 17h00`,
    `- Local da Largada: Rua João Francisco Borges, Centro, Lajes Pintadas/RN`,
    `- Retirada dos Kits: Sede da Prefeitura (Rua São Francisco, nº 275, Centro), das 08h às 13h (dias 21, 22 e 23/12). Em 22/12 também na Maré Mansa (Santa Cruz/RN) e no dia da prova 26/12 no local da prova. Apresentar documento oficial com foto e este comprovante com QR Code.`,
    ``,
    `DÚVIDAS OU SUPORTE:`,
    `- WhatsApp do Organizador: (84) 98185-8194 (Sidcley)`,
    `- E-mail Oficial: esportes@lajespintadas.rn.gov.br`,
    ``,
    `Consulte sua inscrição em: https://corridadeemancipacao.lajespintadas.rn.gov.br`,
  ].join('\n');

  const attachments = qrBuffer
    ? [
        {
          filename: `voucher-${data.protocol}.png`,
          content: qrBuffer,
          cid: 'voucher-qrcode',
        },
      ]
    : undefined;

  return dispatchEmailWithRetry({
    to: data.athleteEmail,
    subject,
    text,
    html,
    logLabel: isReserved ? 'Pré-Reserva' : 'Confirmação',
    attachments,
  });
}

function formatCancellationFinancialLabel(status: 'CANCELLED' | 'REFUNDED' | 'EXPIRED', financialStatus?: string): string {
  const fin = String(financialStatus || '').toUpperCase();
  if (status === 'REFUNDED' || fin === 'REFUNDED') {
    return 'Estornado / Reembolsado';
  }
  if (status === 'EXPIRED') {
    return 'Expirado (Pagamento não compensado no prazo)';
  }
  if (fin === 'CONFIRMED' || fin === 'RECEIVED') {
    return 'Compensado (caso aplicável, tratar estorno com a organização)';
  }
  if (fin === 'PENDING' || fin === 'FAILED') {
    return 'Não Efetivado / Encerrado';
  }
  return escapeHtml(fin || 'Cancelado pela Organização');
}

export function buildCancellationEmailPayload(data: CancellationEmailData): {
  subject: string;
  html: string;
  text: string;
} {
  const normalizedStatus: 'CANCELLED' | 'REFUNDED' | 'EXPIRED' =
    data.status === 'REFUNDED' || data.status === 'EXPIRED' ? data.status : 'CANCELLED';
  const isRefunded = normalizedStatus === 'REFUNDED' || String(data.financialStatus || '').toUpperCase() === 'REFUNDED';
  const isExpired = normalizedStatus === 'EXPIRED';

  const isPcd = detectPcdRegistration(data);
  const categoryName = formatCategoryLabel(data.category, data.gender, isPcd);
  const maskedCpf = maskCpfForEmail(data.athleteCpf);
  const rawAthleteName = data.athleteName || 'Atleta';
  const rawProtocol = data.protocol;
  const shirtSizeLabel = data.shirtSize || 'N/A';

  const safeAthleteName = escapeHtml(rawAthleteName);
  const safeProtocol = escapeHtml(rawProtocol);
  const safeCategoryName = escapeHtml(categoryName);
  const safeShirtSize = escapeHtml(shirtSizeLabel);
  const safeFinancialLabel = formatCancellationFinancialLabel(normalizedStatus, data.financialStatus);

  const bannerBg = isExpired ? '#fffbeb' : '#fef2f2';
  const bannerBorder = isExpired ? '#fde68a' : '#fecaca';
  const tagBg = isExpired ? '#b45309' : '#dc2626';
  const tagText = isRefunded
    ? '✕ Inscrição Cancelada e Estornada'
    : isExpired
      ? '✕ Pré-Reserva Expirada • Vaga Liberada'
      : '✕ Inscrição Cancelada • Vaga Liberada';

  const statusHumanLabel = isRefunded
    ? 'Cancelada e Reembolsada (Vaga Devolvida)'
    : isExpired
      ? 'Expirada (Vaga Liberada)'
      : 'Cancelada pela Organização (Vaga Devolvida)';

  const rawBannerMsg = isRefunded
    ? `Olá, ${rawAthleteName}! Informamos que a sua inscrição foi cancelada com registro de estorno e a vaga foi devolvida.`
    : isExpired
      ? `Olá, ${rawAthleteName}! Sua pré-reserva expirou por falta de pagamento dentro do prazo e a vaga foi liberada.`
      : `Olá, ${rawAthleteName}! Informamos oficialmente que a sua inscrição foi cancelada e a respectiva vaga foi liberada.`;

  const safeBannerMsg = escapeHtml(rawBannerMsg);

  const subject = isRefunded
    ? `Cancelamento e Estorno de Inscrição: ${rawAthleteName} - 5ª Corrida de Emancipação (${rawProtocol})`
    : isExpired
      ? `Pré-Reserva Expirada / Vaga Liberada: ${rawAthleteName} - 5ª Corrida de Emancipação (${rawProtocol})`
      : `Cancelamento de Inscrição / Vaga Liberada: ${rawAthleteName} - 5ª Corrida de Emancipação (${rawProtocol})`;

  const safeTitle = escapeHtml(subject);
  const amountText = typeof data.totalAmountCents === 'number' && data.totalAmountCents > 0
    ? formatCurrencyBrl(data.totalAmountCents)
    : null;

  const html = `
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #f1f5f9; padding: 24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" max-width="600" cellspacing="0" cellpadding="0" border="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 25px rgba(15,23,42,0.12);">

          <!-- Cabeçalho Institucional -->
          <tr>
            <td style="background: linear-gradient(135deg, #334155 0%, #0f172a 100%); padding: 32px 24px; text-align: center; color: #ffffff;">
              <p style="margin: 0 0 6px 0; font-size: 11px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; color: #cbd5e1;">
                Prefeitura Municipal de Lajes Pintadas / RN
              </p>
              <h1 style="margin: 0 0 8px 0; font-size: 22px; font-weight: 900; letter-spacing: 0.5px; text-transform: uppercase; color: #ffffff; line-height: 1.2;">
                5ª Corrida de Emancipação Política
              </h1>
              <p style="margin: 0; font-size: 13px; color: #e2e8f0; font-weight: 600;">
                Comunicado Oficial de Cancelamento de Inscrição
              </p>
            </td>
          </tr>

          <!-- Faixa de Status -->
          <tr>
            <td style="background-color: ${bannerBg}; border-bottom: 2px solid ${bannerBorder}; padding: 18px 24px; text-align: center;">
              <span style="display: inline-block; background-color: ${tagBg}; color: #ffffff; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1.5px; padding: 6px 16px; border-radius: 9999px;">
                ${tagText}
              </span>
              <p style="margin: 10px 0 0 0; font-size: 13px; color: #0f172a; font-weight: 700; line-height: 1.5;">
                ${safeBannerMsg}
              </p>
            </td>
          </tr>

          <!-- Corpo -->
          <tr>
            <td style="padding: 24px 24px;">
              <div style="background-color: #f8fafc; border: 2px dashed #cbd5e1; border-radius: 14px; padding: 14px 16px; text-align: center; margin-bottom: 18px;">
                <span style="font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.2px; color: #64748b; display: block; margin-bottom: 4px;">
                  Protocolo Cancelado
                </span>
                <span style="font-family: monospace, Courier New, monospace; font-size: 19px; font-weight: 900; color: #dc2626; letter-spacing: 1.5px; text-decoration: line-through;">
                  ${safeProtocol}
                </span>
              </div>

              <div style="background-color: #fff1f2; border: 1px solid #fecdd3; border-radius: 12px; padding: 14px 16px; margin-bottom: 20px; font-size: 12px; color: #881337; line-height: 1.55;">
                <strong>Atenção — Comprovante Anulado:</strong> Eventual comprovante, código de acesso ou QR Code emitido anteriormente para o protocolo <strong>${safeProtocol}</strong> foi invalidado. Esta inscrição não habilita retirada de kit nem participação na prova.
              </div>

              <h3 style="margin: 0 0 12px 0; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: #0f172a; border-left: 4px solid #dc2626; padding-left: 10px;">
                Resumo da Inscrição Cancelada
              </h3>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="8" border="0" style="border-collapse: collapse; margin-bottom: 24px;">
                <tr style="background-color: #f8fafc;">
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569; width: 38%;">Atleta:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 800; color: #0f172a;">${safeAthleteName}</td>
                </tr>
                <tr>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">CPF Mascarado:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 600; color: #0f172a;">${maskedCpf}</td>
                </tr>
                <tr style="background-color: #f8fafc;">
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">Modalidade / Categoria:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #334155;">${safeCategoryName}</td>
                </tr>
                <tr>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">Camisa Vinculada:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 600; color: #334155;">${safeShirtSize} (Reservada anteriormente — devolvida ao estoque)</td>
                </tr>
                <tr style="background-color: #fef2f2;">
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #991b1b;">Situação Atual:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 900; color: #dc2626;">${escapeHtml(statusHumanLabel)}</td>
                </tr>
                <tr>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">Situação Financeira:</td>
                  <td style="border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #334155;">
                    ${safeFinancialLabel}${amountText ? ` (${escapeHtml(amountText)})` : ''}
                  </td>
                </tr>
              </table>

              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px; margin-bottom: 22px; font-size: 12px; color: #334155; line-height: 1.6;">
                Se você não reconhece este cancelamento, precisa de informações sobre estorno ou deseja realizar uma nova inscrição (sujeita à disponibilidade de vagas), entre em contato com a coordenação da prova pelos canais oficiais abaixo.
              </div>

              <div style="text-align: center; margin: 22px 0 8px 0;">
                <a href="https://corridadeemancipacao.lajespintadas.rn.gov.br" target="_blank" style="display: inline-block; background-color: #ea580c; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; padding: 14px 28px; border-radius: 12px;">
                  Acessar Portal Oficial da Corrida
                </a>
              </div>
            </td>
          </tr>

          <!-- Rodapé Institucional -->
          <tr>
            <td style="background-color: #0f172a; padding: 24px; text-align: center; color: #94a3b8; font-size: 11px; line-height: 1.6;">
              <p style="margin: 0 0 6px 0; color: #ffffff; font-weight: 700; text-transform: uppercase; letter-spacing: 1px;">
                Prefeitura Municipal de Lajes Pintadas / RN
              </p>
              <p style="margin: 0 0 6px 0;">
                Secretaria Municipal de Esportes e Lazer
              </p>
              <p style="margin: 0 0 10px 0; color: #cbd5e1;">
                Suporte e estornos: WhatsApp <a href="https://wa.me/5584981858194" style="color: #22c55e; font-weight: 700; text-decoration: underline;">(84) 98185-8194 (Sidcley)</a> &bull; E-mail: <a href="mailto:esportes@lajespintadas.rn.gov.br" style="color: #f97316; font-weight: 700; text-decoration: underline;">esportes@lajespintadas.rn.gov.br</a>
              </p>
              <p style="margin: 0; color: #64748b; font-size: 10px;">
                Este é um comunicado automático emitido oficialmente pelo sistema de inscrições.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;

  const plainFinancial = isRefunded
    ? 'Estornado / Reembolsado'
    : isExpired
      ? 'Expirado'
      : String(data.financialStatus || 'Cancelado pela Organização');

  const text = [
    `5ª CORRIDA DE EMANCIPAÇÃO POLÍTICA DE LAJES PINTADAS/RN`,
    `${tagText}`,
    ``,
    `${rawBannerMsg}`,
    ``,
    `IMPORTANTE: Eventual comprovante, código de acesso ou QR Code emitido anteriormente para o protocolo ${rawProtocol} foi cancelado e não possui mais validade para retirada de kit ou participação na prova.`,
    ``,
    `RESUMO DA INSCRIÇÃO CANCELADA:`,
    `- Protocolo: ${rawProtocol}`,
    `- Atleta: ${rawAthleteName} (CPF: ${maskedCpf})`,
    `- Categoria: ${categoryName}`,
    `- Camisa Vinculada: ${shirtSizeLabel} (vaga/item devolvido ao estoque)`,
    `- Situação Atual: ${statusHumanLabel}`,
    `- Situação Financeira: ${plainFinancial}${amountText ? ` (${amountText})` : ''}`,
    ``,
    `DÚVIDAS OU SUPORTE:`,
    `- WhatsApp da Organização: (84) 98185-8194 (Sidcley)`,
    `- E-mail Oficial: esportes@lajespintadas.rn.gov.br`,
    `- Portal Oficial: https://corridadeemancipacao.lajespintadas.rn.gov.br`,
  ].join('\n');

  return { subject, html, text };
}

export async function sendCancellationEmail(data: CancellationEmailData): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.warn('[Email] Configurações de SMTP do HostGator não encontradas. E-mail de cancelamento não enviado para:', data.athleteEmail);
    return false;
  }

  const { subject, html, text } = buildCancellationEmailPayload(data);
  return dispatchEmailWithRetry({
    to: data.athleteEmail,
    subject,
    text,
    html,
    logLabel: 'Notificação de cancelamento',
  });
}

export type DispatchedEmailKind =
  | 'CONFIRMATION'
  | 'RESERVATION'
  | 'CANCELLATION'
  | 'SKIPPED_IN_REVIEW'
  | 'NONE';

export function isCancellationStatus(status?: string | null): status is 'CANCELLED' | 'REFUNDED' | 'EXPIRED' {
  const s = String(status || '').toUpperCase();
  return s === 'CANCELLED' || s === 'REFUNDED' || s === 'EXPIRED';
}

export function updateNotesEmailFlag(
  rawNotes: string | null | undefined,
  flag: 'CONFIRMATION' | 'CANCELLATION',
  accessCode?: string
): string {
  let clean = (typeof rawNotes === 'string' ? rawNotes : '')
    .replace(/\|?CONFIRMATION_EMAIL_SENT:true/g, '')
    .replace(/\|?CANCELLATION_EMAIL_SENT:true/g, '')
    .replace(/\|?EMAIL_SENDING:\d+/g, '');
  if (flag === 'CONFIRMATION' && accessCode) {
    clean = clean.replace(/\|?ACCESS_CODE:[A-Za-z0-9]+/gi, '');
    clean = clean ? `${clean}|ACCESS_CODE:${accessCode}` : `ACCESS_CODE:${accessCode}`;
  }
  const tag = flag === 'CANCELLATION' ? 'CANCELLATION_EMAIL_SENT:true' : 'CONFIRMATION_EMAIL_SENT:true';
  return clean ? `${clean}|${tag}` : tag;
}

export async function dispatchRegistrationEmailByStatus(
  params: {
    status?: string;
    financialStatus?: string;
    athleteName: string;
    athleteEmail: string;
    athleteCpf: string;
    protocol: string;
    accessCode?: string;
    category: string;
    originType?: string;
    gender?: string;
    shirtSize?: string;
    totalAmountCents?: number;
    baseAmountCents?: number;
    feeCents?: number;
    paymentMethod?: string;
    isPcd?: boolean;
    pcdType?: string;
    pcdCid?: string;
    hasGuide?: boolean;
    guideName?: string;
    guideCpf?: string;
    guidePhone?: string;
    guideShirtSize?: string;
  },
  senders?: {
    sendConfirmFn?: (data: RegistrationEmailData) => Promise<boolean>;
    sendCancelFn?: (data: CancellationEmailData) => Promise<boolean>;
  }
): Promise<{ sent: boolean; emailType: DispatchedEmailKind }> {
  const normalizedStatus = String(params.status || 'CONFIRMED').toUpperCase();
  const sendConfirm = senders?.sendConfirmFn || sendConfirmationEmail;
  const sendCancel = senders?.sendCancelFn || sendCancellationEmail;

  if (isCancellationStatus(normalizedStatus)) {
    const sent = await sendCancel({
      athleteName: params.athleteName || 'Atleta',
      athleteEmail: params.athleteEmail.trim().toLowerCase(),
      athleteCpf: params.athleteCpf || '',
      protocol: params.protocol.trim().toUpperCase(),
      category: params.category || 'GERAL',
      originType: params.originType,
      gender: params.gender || 'MASCULINO',
      shirtSize: params.shirtSize || 'M',
      status: normalizedStatus,
      financialStatus: params.financialStatus,
      totalAmountCents: typeof params.totalAmountCents === 'number' ? params.totalAmountCents : undefined,
      isPcd: Boolean(params.isPcd),
    });
    return { sent, emailType: 'CANCELLATION' };
  }

  if (normalizedStatus === 'IN_REVIEW') {
    return { sent: false, emailType: 'SKIPPED_IN_REVIEW' };
  }

  const targetStatus = normalizedStatus === 'RESERVED' ? 'RESERVED' : 'CONFIRMED';
  const sent = await sendConfirm({
    athleteName: params.athleteName || 'Atleta',
    athleteEmail: params.athleteEmail.trim().toLowerCase(),
    athleteCpf: params.athleteCpf || '',
    protocol: params.protocol.trim().toUpperCase(),
    accessCode: (params.accessCode || 'CONSULTE NO PAINEL').trim().toUpperCase(),
    category: params.category || 'GERAL',
    originType: params.originType,
    gender: params.gender || 'MASCULINO',
    shirtSize: params.shirtSize || 'M',
    status: targetStatus,
    totalAmountCents: typeof params.totalAmountCents === 'number' ? params.totalAmountCents : undefined,
    baseAmountCents: typeof params.baseAmountCents === 'number' ? params.baseAmountCents : undefined,
    feeCents: typeof params.feeCents === 'number' ? params.feeCents : undefined,
    paymentMethod: params.paymentMethod,
    isPcd: Boolean(params.isPcd),
    pcdType: params.pcdType,
    pcdCid: params.pcdCid,
    hasGuide: Boolean(params.hasGuide),
    guideName: params.guideName,
    guideCpf: params.guideCpf,
    guidePhone: params.guidePhone,
    guideShirtSize: params.guideShirtSize,
  });

  return {
    sent,
    emailType: targetStatus === 'RESERVED' ? 'RESERVATION' : 'CONFIRMATION',
  };
}
