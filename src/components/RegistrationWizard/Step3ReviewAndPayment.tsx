import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  FileText,
  Lock,
  ArrowLeft,
  ExternalLink,
  QrCode,
  CreditCard,
  AlertCircle,
  CheckCircle2,
  Copy,
  Check,
  Sparkles,
  Printer,
  Shield,
  HelpCircle,
  RefreshCw,
  Mail,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { storageService } from '../../services/storage';
import { generateKitQrDataUrl } from '../../lib/kitQr';
import { Step1Data } from './Step1AthleteData';
import { Step2Data } from './Step2CategoryAndShirt';
import { EventSettings, Registration, Category, PaymentMethod } from '../../types';
import { calculatePricing, formatCentsToBRL, getActiveBatchLabel, getActiveBasePriceCents } from '../../lib/pricing';
import { formatDateBR, formatDateTimeBR, formatCPF } from '../../lib/masks';

interface Step3ReviewAndPaymentProps {
  step1: Step1Data;
  step2: Step2Data;
  settings: EventSettings;
  onBack: () => void;
  onSubmit: (params: {
    termsAccepted: boolean;
    privacyAccepted: boolean;
    paymentMethod: PaymentMethod;
  }) => Promise<{
    registration: Registration;
    accessCode: string;
  }>;
  onOpenTerms: () => void;
  onOpenPrivacy: () => void;
  onFinish: () => void;
}

/** Garante redirecionamento apenas para URLs HTTPS oficiais do checkout Asaas. */
function getSafeAsaasCheckoutUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:' && (host === 'asaas.com' || host.endsWith('.asaas.com'))) {
      return parsed.toString();
    }
  } catch {}
  return null;
}

export const Step3ReviewAndPayment: React.FC<Step3ReviewAndPaymentProps> = ({
  step1,
  step2,
  settings,
  onBack,
  onSubmit,
  onOpenTerms,
  onOpenPrivacy,
  onFinish,
}) => {
  // Mantém Step 2 como fonte única da forma de pagamento selecionada
  const paymentMethod: PaymentMethod = step2.paymentMethod || 'PIX';

  // Termos obrigatórios
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRedirectingToAsaas, setIsRedirectingToAsaas] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Estado do sucesso
  const [successResult, setSuccessResult] = useState<{
    registration: Registration;
    accessCode: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedPix, setCopiedPix] = useState(false);
  const [isCheckingPix, setIsCheckingPix] = useState(false);
  const [pixCheckMessage, setPixCheckMessage] = useState<string | null>(null);
  const [kitQrDataUrl, setKitQrDataUrl] = useState<string | null>(null);
  const stepRootRef = React.useRef<HTMLElement | null>(null);
  const redirectTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const scrollStepToTop = useCallback(() => {
    let el: HTMLElement | null = stepRootRef.current?.parentElement || null;
    while (el) {
      el.scrollTop = 0;
      el.scrollTo?.({ top: 0, behavior: 'instant' as ScrollBehavior });
      el = el.parentElement;
    }
  }, []);

  React.useLayoutEffect(() => {
    scrollStepToTop();
    const rafId = requestAnimationFrame(() => {
      scrollStepToTop();
    });
    return () => cancelAnimationFrame(rafId);
  }, [ Boolean(successResult), successResult?.registration?.status, scrollStepToTop ]);

  useEffect(() => {
    if (error) {
      scrollStepToTop();
    }
  }, [error, scrollStepToTop]);

  useEffect(() => {
    if (successResult && successResult.registration.status === 'CONFIRMED') {
      generateKitQrDataUrl(successResult.registration.protocol, successResult.accessCode)
        .then(setKitQrDataUrl)
        .catch(() => setKitQrDataUrl(null));
    }
  }, [successResult]);

  const checkPixPaymentNow = useCallback(async (manual = false) => {
    if (!successResult || successResult.registration.status === 'CONFIRMED') return;
    if (manual) {
      setIsCheckingPix(true);
      setPixCheckMessage(null);
    }
    try {
      const lookup = await storageService.lookupRegistration(
        successResult.registration.protocol,
        successResult.accessCode
      );
      if (lookup?.registration?.status === 'CONFIRMED') {
        setSuccessResult((prev) =>
          prev
            ? {
                ...prev,
                registration: {
                  ...prev.registration,
                  status: 'CONFIRMED',
                  financialStatus: lookup.registration.financialStatus || 'CONFIRMED',
                  paidAt: lookup.registration.paidAt || new Date().toISOString(),
                },
              }
            : prev
        );
        setPixCheckMessage(null);
        try {
          confetti({
            particleCount: 120,
            spread: 80,
            origin: { y: 0.6 },
            colors: ['#F25807', '#0491D2', '#10B981', '#FFB703'],
          });
        } catch {}
      } else if (manual) {
        setPixCheckMessage('Ainda aguardando compensação bancária do Pix. Assim que o banco aprovar, a tela atualizará automaticamente.');
      }
    } catch {
      if (manual) {
        setPixCheckMessage('Verificando com o gateway Asaas... Aguarde alguns segundos.');
      }
    } finally {
      if (manual) {
        setIsCheckingPix(false);
      }
    }
  }, [successResult]);

  // Monitoramento automático em tempo real do pagamento a cada 3 segundos
  useEffect(() => {
    if (!successResult || successResult.registration.status === 'CONFIRMED' || isRedirectingToAsaas) return;
    const interval = setInterval(() => {
      checkPixPaymentNow(false);
    }, 3000);
    return () => clearInterval(interval);
  }, [successResult, isRedirectingToAsaas, checkPixPaymentNow]);

  // Calcular Categoria Oficial
  const computedCategory: Category =
    step2.originType === 'PCD'
      ? step2.gender === 'MASCULINO'
        ? 'PCD_MASCULINO'
        : 'PCD_FEMININO'
      : step2.originType === 'CASA' || step2.originType === 'LOCAL'
      ? step2.gender === 'MASCULINO'
        ? 'CASA_MASCULINO'
        : 'CASA_FEMININO'
      : step2.gender === 'MASCULINO'
      ? 'VISITANTE_MASCULINO'
      : 'VISITANTE_FEMININO';

  const categoryName =
    ({
      CASA_MASCULINO: 'Local Masculino (5 km)',
      CASA_FEMININO: 'Local Feminino (5 km)',
      LOCAL_MASCULINO: 'Local Masculino (5 km)',
      LOCAL_FEMININO: 'Local Feminino (5 km)',
      VISITANTE_MASCULINO: 'Visitante Masculino (5 km)',
      VISITANTE_FEMININO: 'Visitante Feminino (5 km)',
      PCD_MASCULINO: 'PCD Masculino (5 km)',
      PCD_FEMININO: 'PCD Feminino (5 km)',
    } as Record<string, string>)[computedCategory] || 'Visitante Masculino (5 km)';

  const isPcd = step2.originType === 'PCD' || Boolean(step2.isPcd) || computedCategory.startsWith('PCD_');

  const pricing = calculatePricing(paymentMethod, {
    basePriceCents: getActiveBasePriceCents(settings),
    pixFixedFeeCents: settings.asaasPixFixedFeeCents,
    creditFixedFeeCents: settings.asaasCreditFixedFeeCents,
    creditPercentFee: settings.asaasCreditPercentFee,
  }, { isPcd, batchName: getActiveBatchLabel(settings) });

  // Submissão do formulário (Pix ou redirecionamento direto ao Checkout Seguro Asaas para Cartão)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!termsAccepted || !privacyAccepted) {
      setError('É obrigatório aceitar o regulamento oficial e a política de privacidade para concluir.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await onSubmit({
        termsAccepted,
        privacyAccepted,
        paymentMethod,
      });

      const checkoutUrl =
        paymentMethod === 'CREDIT_CARD'
          ? getSafeAsaasCheckoutUrl(res.registration.asaasInvoiceUrl)
          : null;

      if (paymentMethod === 'CREDIT_CARD' && res.registration.status !== 'CONFIRMED' && checkoutUrl) {
        setIsRedirectingToAsaas(true);
        setSuccessResult(res);
        if (redirectTimerRef.current) {
          clearTimeout(redirectTimerRef.current);
        }
        redirectTimerRef.current = setTimeout(() => {
          setIsRedirectingToAsaas(false);
        }, 5000);
        // Redirecionamento na mesma aba evita bloqueio de pop-up em navegadores móveis
        window.location.assign(checkoutUrl);
        return;
      }

      setSuccessResult(res);

      // Disparar confetes apenas se já estiver confirmado
      if (res.registration.status === 'CONFIRMED') {
        try {
          confetti({
            particleCount: 120,
            spread: 80,
            origin: { y: 0.6 },
            colors: ['#F25807', '#0491D2', '#10B981', '#FFB703'],
          });
        } catch (cErr) {
          console.warn('Confetti error:', cErr);
        }
      }
    } catch (err: any) {
      setError(
        err.message || 'Erro ao iniciar pagamento. Verifique seus dados ou tente novamente em instantes.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // ============================================================================
  // TELA DE REDIRECIONAMENTO / CONFIRMAÇÃO / PIX
  // ============================================================================
  if (successResult) {
    const reg = successResult.registration;
    const isConfirmed = reg.status === 'CONFIRMED';
    const isCardReservation = !isConfirmed && reg.paymentMethod === 'CREDIT_CARD';
    const safeInvoiceUrl = getSafeAsaasCheckoutUrl(reg.asaasInvoiceUrl);

    return (
      <div
        ref={(el) => {
          stepRootRef.current = el;
        }}
        className="space-y-6 text-center py-2 animate-fadeIn"
      >
        {/* Ícone e Header de Confirmação */}
        <div
          className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto shadow-md ring-8 ${
            isConfirmed
              ? 'bg-emerald-100 text-emerald-600 ring-emerald-50'
              : 'bg-orange-100 text-orange-600 ring-orange-50'
          }`}
        >
          {isConfirmed ? (
            <CheckCircle2 size={44} className="stroke-[2.5]" />
          ) : isCardReservation ? (
            <CreditCard size={44} className="stroke-[2.2]" />
          ) : (
            <QrCode size={44} className="stroke-[2.2]" />
          )}
        </div>

        <div>
          <span
            className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-black uppercase tracking-wider border ${
              isConfirmed
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                : 'bg-amber-100 text-amber-900 border-amber-300'
            }`}
          >
            <Check size={14} className="stroke-[3]" />
            {isConfirmed
              ? 'Pagamento Confirmado • Inscrição Homologada'
              : isCardReservation && isRedirectingToAsaas
              ? 'Pré-Reserva Criada • Abrindo Checkout Asaas'
              : isCardReservation
              ? 'Reserva Registrada • Aguardando Pagamento no Cartão'
              : 'Reserva Registrada • Aguardando Pagamento Pix'}
          </span>
          <h3 className="font-display font-black text-2xl sm:text-3xl text-slate-900 uppercase mt-2">
            {isConfirmed
              ? 'Inscrição Confirmada com Sucesso!'
              : isCardReservation && isRedirectingToAsaas
              ? 'Direcionando ao Checkout Seguro Asaas...'
              : isCardReservation
              ? 'Conclua o Pagamento no Ambiente Seguro!'
              : 'Falta Só Pagar o Pix para Confirmar!'}
          </h3>
          <p className="text-slate-600 text-xs sm:text-sm mt-1.5 max-w-lg mx-auto leading-relaxed">
            Olá, <strong>{step1.fullName}</strong>!{' '}
            {isConfirmed ? (
              <>
                Seu pagamento de <strong>{formatCentsToBRL(reg.totalAmountCents)}</strong> foi{' '}
                <strong className="text-emerald-700">confirmado com sucesso</strong>.
                Sua vaga oficial e a camisa tamanho <strong>{reg.shirtSize}</strong> estão 100% garantidas.
              </>
            ) : isCardReservation && isRedirectingToAsaas ? (
              <>
                Sua vaga e camisa tamanho <strong>{reg.shirtSize}</strong> estão pré-reservadas por{' '}
                <strong>30 minutos</strong>. Estamos abrindo o{' '}
                <strong>checkout oficial criptografado da Asaas</strong> para você finalizar o pagamento no cartão com total segurança.
              </>
            ) : isCardReservation ? (
              <>
                Sua vaga e camisa tamanho <strong>{reg.shirtSize}</strong> estão pré-reservadas por{' '}
                <strong>30 minutos</strong>. Se o checkout não abriu automaticamente, clique no botão abaixo para pagar com seu cartão no{' '}
                <strong>ambiente oficial criptografado da Asaas</strong>.
              </>
            ) : (
              <>
                Sua vaga e camisa tamanho <strong>{reg.shirtSize}</strong> estão reservadas por{' '}
                <strong>30 minutos</strong>. Escaneie o QR Code ou copie o código <strong>Pix Copia e Cola</strong> abaixo no app do seu banco para confirmar sua inscrição automaticamente.
              </>
            )}
          </p>
        </div>

        {/* Card do Protocolo e Código de Acesso */}
        <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-br from-slate-900 via-slate-850 to-slate-900 text-white text-left space-y-4 shadow-xl border border-slate-800">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
            <div>
              <span className="text-[10px] text-slate-400 uppercase tracking-widest font-bold">
                Protocolo Oficial do Atleta
              </span>
              <div className="font-mono font-black text-xl text-orange-400 tracking-wide mt-0.5">
                {reg.protocol}
              </div>
            </div>
            <div className="sm:text-right">
              <span className="text-[10px] text-slate-400 uppercase tracking-widest font-bold">
                Código de Acesso Seguro
              </span>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="font-mono font-black text-lg text-emerald-400 bg-slate-800 px-3 py-1 rounded-lg border border-slate-700">
                  {successResult.accessCode}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(successResult.accessCode);
                    setCopiedCode(true);
                    setTimeout(() => setCopiedCode(false), 2500);
                  }}
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                  title="Copiar código de acesso"
                >
                  {copiedCode ? <Check size={16} className="text-emerald-400" /> : <Copy size={16} />}
                </button>
              </div>
            </div>
          </div>

          {/* Comprovante de Pagamento Confirmado ou Pagamento Pendente */}
          {isConfirmed ? (
            <div className="p-4 rounded-xl bg-slate-800/80 border border-slate-700 space-y-2.5 text-xs text-slate-200">
              <div className="flex justify-between items-center text-slate-400 pb-1.5 border-b border-slate-700/60 font-semibold uppercase text-[11px]">
                <span>Comprovante Oficial de Pagamento</span>
                <span className="text-emerald-400 font-bold flex items-center gap-1">
                  <CheckCircle2 size={13} />
                  Pagamento Quitado
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Forma de Pagamento:</span>
                <span className="font-bold text-white">
                  {reg.paymentMethod === 'PIX'
                    ? 'Pix Oficial (Compensação Instantânea Asaas)'
                    : 'Cartão de Crédito (1x à vista)'}
                </span>
              </div>
              {reg.paymentMethod === 'CREDIT_CARD' && reg.creditCardLastDigits && (
                <div className="flex justify-between">
                  <span className="text-slate-400">Cartão Utilizado:</span>
                  <span className="font-mono font-bold text-white">
                    {(reg.creditCardBrand || 'CARTÃO').toUpperCase()} •••• {reg.creditCardLastDigits}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-400">Valor Total Pago:</span>
                <span className="font-extrabold text-orange-400 text-sm">
                  {formatCentsToBRL(reg.totalAmountCents)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Categoria Oficial:</span>
                <span className="font-bold text-white">{categoryName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Kit Oficial:</span>
                <span className="font-bold text-white">Camisa Laranja Sob Demanda • Tam. {reg.shirtSize}</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-slate-700/60 text-[11px]">
                <span className="text-slate-400">Data e Hora da Quitação:</span>
                <span className="text-slate-300">{formatDateTimeBR(reg.paidAt || new Date().toISOString())}</span>
              </div>
              <div className="mt-2 pt-2 border-t border-slate-700/60 flex items-center gap-2 text-emerald-300 text-[11px] font-semibold">
                <Mail size={14} className="shrink-0 text-emerald-400" />
                <span>
                  Comprovante oficial e credenciais enviados automaticamente para <strong>{step1.email}</strong>.
                </span>
              </div>

              {/* QR Code Oficial para Retirada Rápida do Kit */}
              {kitQrDataUrl && (
                <div className="mt-3 pt-3 border-t border-slate-700/70 flex flex-col sm:flex-row items-center gap-4 bg-slate-900/90 p-3.5 rounded-xl border border-orange-500/40">
                  <div className="bg-white p-2 rounded-xl shrink-0 shadow-md">
                    <img
                      src={kitQrDataUrl}
                      alt="QR Code de Retirada do Kit"
                      className="w-28 h-28 object-contain"
                    />
                  </div>
                  <div className="text-center sm:text-left space-y-1">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-orange-500/20 text-orange-300 border border-orange-500/30">
                      <QrCode size={12} />
                      Voucher QR Code • Retirada do Kit
                    </span>
                    <p className="text-xs font-bold text-white">
                      Apresente este QR Code na Sede da Prefeitura (Rua São Francisco, 275)
                    </p>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      O atendente fará a leitura pela câmera para liberar imediatamente sua camisa{' '}
                      <strong className="text-orange-400">Tamanho {reg.shirtSize}</strong> e o número de peito.
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : reg.paymentMethod === 'CREDIT_CARD' ? (
            /* Fluxo Seguro Cartão de Crédito via Checkout Asaas */
            <div className="p-4 rounded-xl bg-slate-800/80 border border-slate-700 space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-300 border-b border-slate-700/60 pb-2">
                <span className="font-bold uppercase tracking-wider text-orange-400 flex items-center gap-1.5">
                  <CreditCard size={15} />
                  Cartão de Crédito • Ambiente Oficial Asaas
                </span>
                <span className="text-white font-black text-sm">
                  {formatCentsToBRL(reg.totalAmountCents)}
                </span>
              </div>

              {isRedirectingToAsaas ? (
                <div className="flex items-center justify-center gap-2.5 px-3 py-3 rounded-lg bg-sky-950/70 border border-sky-700/50 text-xs text-sky-100 font-semibold">
                  <div className="w-4 h-4 border-2 border-sky-300 border-t-transparent rounded-full animate-spin shrink-0" />
                  <span>Redirecionando automaticamente para o Checkout Seguro Asaas...</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-950/60 border border-emerald-700/50 text-[11px] text-emerald-200">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping shrink-0" />
                  <span>
                    <strong>Sincronização automática ativa:</strong> assim que o pagamento for aprovado na Asaas, você receberá a confirmação oficial por e-mail e esta tela também atualizará automaticamente.
                  </span>
                </div>
              )}

              {safeInvoiceUrl ? (
                <a
                  href={safeInvoiceUrl}
                  target={isRedirectingToAsaas ? undefined : '_blank'}
                  rel={isRedirectingToAsaas ? undefined : 'noopener noreferrer'}
                  className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white font-black text-xs sm:text-sm uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-orange-600/30 transition-all"
                >
                  <Lock size={16} />
                  <span>
                    {isRedirectingToAsaas
                      ? 'Se não abrir em segundos, clique aqui para pagar'
                      : 'Pagar com Cartão no Checkout Seguro Asaas'}
                  </span>
                  <ExternalLink size={15} />
                </a>
              ) : (
                <div className="p-3 rounded-lg bg-amber-950/70 border border-amber-700/60 text-xs text-amber-200 leading-relaxed">
                  Não foi possível gerar o redirecionamento automático agora. Guarde seu Protocolo e Código de Acesso acima e retome o pagamento pela Área do Atleta ou entre em contato com a organização.
                </div>
              )}

              {!isRedirectingToAsaas && (
                <div className="pt-1 space-y-2">
                  <button
                    type="button"
                    onClick={() => checkPixPaymentNow(true)}
                    disabled={isCheckingPix}
                    className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <RefreshCw size={14} className={isCheckingPix ? 'animate-spin' : ''} />
                    <span>
                      {isCheckingPix
                        ? 'Verificando pagamento no banco...'
                        : 'Já Concluí o Pagamento — Verificar Agora'}
                    </span>
                  </button>

                  {pixCheckMessage && (
                    <p className="text-[11px] text-amber-300 text-center font-medium">
                      {pixCheckMessage}
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* Fluxo Pix Instantâneo (se o atleta tiver escolhido Pix) */
            reg.paymentMethod === 'PIX' && (
              <div className="p-4 rounded-xl bg-slate-800/80 border border-slate-700 space-y-4">
                <div className="flex items-center justify-between text-xs text-slate-300 border-b border-slate-700/60 pb-2">
                  <span className="font-bold uppercase tracking-wider text-orange-400 flex items-center gap-1.5">
                    <QrCode size={15} />
                    Pagamento Instantâneo via Pix
                  </span>
                  <span className="text-white font-black text-sm">
                    {formatCentsToBRL(reg.totalAmountCents)}
                  </span>
                </div>

                {/* Indicador de Sincronização em Tempo Real */}
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-950/60 border border-emerald-700/50 text-[11px] text-emerald-200">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping shrink-0" />
                    <span>
                      <strong>Sincronização automática ativa:</strong> assim que você pagar no banco, esta tela confirmará sua inscrição sozinha em segundos.
                    </span>
                  </div>
                </div>

                {reg.asaasPixQrCode && (
                  <div className="flex flex-col items-center justify-center bg-white p-3.5 rounded-xl max-w-[210px] mx-auto shadow-md">
                    <img
                      src={
                        reg.asaasPixQrCode.startsWith('data:image')
                          ? reg.asaasPixQrCode
                          : `data:image/png;base64,${reg.asaasPixQrCode}`
                      }
                      alt="QR Code Pix Asaas"
                      className="w-44 h-44 object-contain"
                    />
                    <span className="text-[10px] font-bold text-slate-600 mt-1 uppercase tracking-wider">
                      Aponte a câmera do app do banco
                    </span>
                  </div>
                )}

                {reg.asaasPixCopyPaste && (
                  <div className="space-y-1.5">
                    <span className="text-[11px] text-slate-300 font-semibold block">
                      Ou copie o código Pix Copia e Cola:
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={reg.asaasPixCopyPaste}
                        className="w-full text-xs font-mono bg-slate-900 p-2.5 rounded-lg border border-slate-700 text-slate-200 truncate"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(reg.asaasPixCopyPaste!);
                          setCopiedPix(true);
                          setTimeout(() => setCopiedPix(false), 2500);
                        }}
                        className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shrink-0 flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedPix ? <Check size={14} /> : <Copy size={14} />}
                        <span>{copiedPix ? 'Copiado!' : 'Copiar Pix'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-1 space-y-2">
                  <button
                    type="button"
                    onClick={() => checkPixPaymentNow(true)}
                    disabled={isCheckingPix}
                    className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <RefreshCw size={14} className={isCheckingPix ? 'animate-spin' : ''} />
                    <span>
                      {isCheckingPix
                        ? 'Verificando pagamento no banco...'
                        : 'Já Paguei o Pix — Confirmar Agora'}
                    </span>
                  </button>

                  {pixCheckMessage && (
                    <p className="text-[11px] text-amber-300 text-center font-medium">
                      {pixCheckMessage}
                    </p>
                  )}

                  {safeInvoiceUrl && (
                    <a
                      href={safeInvoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2 px-4 rounded-lg bg-slate-700/80 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                    >
                      <span>Abrir Fatura Oficial Asaas em Nova Aba</span>
                      <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </div>
            )
          )}

          <div className="flex items-center gap-2.5 text-xs text-amber-200 bg-amber-950/50 p-3 rounded-xl border border-amber-800/50">
            <Shield size={18} className="shrink-0 text-amber-400" />
            <span>
              <strong>Guarde seu Protocolo e Código de Acesso:</strong> Eles serão solicitados para retirar o Kit Oficial na Sede da Prefeitura (Rua São Francisco, 275) e para emitir segunda via do comprovante.
            </span>
          </div>
        </div>

        {/* Botões de Ação */}
        {!isRedirectingToAsaas && (
          <div className="space-y-2.5 pt-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="w-full py-3.5 px-6 rounded-xl font-bold text-sm text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Printer size={16} />
              <span>Imprimir Comprovante de Inscrição</span>
            </button>

            <button
              type="button"
              onClick={onFinish}
              className="w-full py-3.5 px-6 rounded-xl font-extrabold text-sm text-white bg-orange-600 hover:bg-orange-700 shadow-md shadow-orange-600/30 flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <span>Concluir e Voltar ao Início</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // TELA DE REVISÃO FINAL E ACEITE DOS TERMOS
  // ============================================================================
  return (
    <form
      ref={(el) => {
        stepRootRef.current = el;
      }}
      onSubmit={handleSubmit}
      className="space-y-6"
    >
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2.5 animate-shake">
          <AlertCircle size={18} className="text-red-500 shrink-0 mt-0.5" />
          <span className="leading-relaxed font-medium">{error}</span>
        </div>
      )}

      {/* Resumo Rápido do Atleta */}
      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-2.5">
          <div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Atleta Inscrito</span>
            <div className="font-bold text-slate-900 text-sm sm:text-base">{step1.fullName}</div>
          </div>
          <div className="text-right">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">CPF</span>
            <div className="font-mono text-xs font-semibold text-slate-700">{formatCPF(step1.cpf)}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs text-slate-700">
          <div>
            <span className="text-[10px] text-slate-400 block font-medium uppercase">Categoria:</span>
            <span className="font-bold text-orange-600">{categoryName}</span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 block font-medium uppercase">Camisa Oficial:</span>
            <span className="font-bold text-slate-900">Laranja • Tam. {step2.shirtSize}</span>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <span className="text-[10px] text-slate-400 block font-medium uppercase">Contato:</span>
            <span className="font-semibold text-slate-800">{step1.phone}</span>
          </div>
        </div>

        {/* Endereço Residencial do Atleta */}
        <div className="pt-2 border-t border-slate-200/80 text-xs text-slate-700">
          <span className="text-[10px] text-slate-400 block font-medium uppercase">Residência do Atleta:</span>
          <span className="font-semibold text-slate-800">
            {step1.street
              ? `${step1.street}, ${step1.number || 'S/N'}${step1.complement ? ` (${step1.complement})` : ''} - ${step1.neighborhood || ''}, ${step1.city}/${step1.state}${step1.cep ? ` • CEP: ${step1.cep}` : ''}`
              : `${step1.city}/${step1.state}`}
          </span>
        </div>

        {/* Forma de Pagamento Escolhida (Etapa 2) */}
        <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-xs">
          <div>
            <span className="text-[10px] text-slate-400 block font-medium uppercase">Forma de Pagamento:</span>
            <span className="font-bold text-slate-900 inline-flex items-center gap-1.5 mt-0.5">
              {paymentMethod === 'CREDIT_CARD' ? (
                <>
                  <CreditCard size={14} className="text-sky-600 shrink-0" />
                  <span>Cartão de Crédito • Checkout Seguro Asaas (1x)</span>
                </>
              ) : (
                <>
                  <QrCode size={14} className="text-emerald-600 shrink-0" />
                  <span>Pix Instantâneo • QR Code Dinâmico</span>
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={onBack}
            disabled={isSubmitting}
            className="text-[11px] font-bold text-orange-600 hover:text-orange-700 underline shrink-0 cursor-pointer disabled:opacity-50"
          >
            Alterar
          </button>
        </div>

        {/* Informações Específicas de Inclusão PCD e Atleta-Guia */}
        {step2.originType === 'PCD' && (
          <div className="pt-2.5 border-t border-slate-200/80 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
              <span className="font-bold text-purple-700 bg-purple-50 px-2.5 py-0.5 rounded-md border border-purple-200">
                ♿ Categoria PCD ({step2.pcdType === 'FISICA' ? 'Física' : step2.pcdType === 'VISUAL' ? 'Visual' : step2.pcdType === 'AUDITIVA' ? 'Auditiva' : step2.pcdType === 'INTELECTUAL' ? 'Intelectual' : 'Outra'})
              </span>
              <span className="text-slate-600 font-medium">
                CID / Laudo: <strong className="text-slate-800">{step2.pcdCid}</strong>
              </span>
            </div>
            {step2.hasGuide && (
              <div className="p-2.5 rounded-xl bg-purple-50/80 border border-purple-200/70 text-[11px] text-purple-950 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div>
                  <span className="font-bold text-purple-800">Atleta-Guia Oficial:</span>{' '}
                  <span className="font-semibold text-slate-800">{step2.guideName}</span>{' '}
                  <span className="text-slate-500 font-mono">({formatCPF(step2.guideCpf || '')})</span>
                </div>
                <div className="text-purple-700 font-semibold shrink-0">
                  Camisa do Guia: <strong>Tam. {step2.guideShirtSize}</strong> (Isento R$ 0,00)
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* =========================================================================
          SEÇÃO 1: CHECKOUT SEGURO NO CARTÃO DE CRÉDITO VIA ASAAS
          ========================================================================= */}
      {paymentMethod === 'CREDIT_CARD' ? (
        <div className="p-4 sm:p-5 rounded-2xl bg-sky-50/70 border-2 border-sky-200 text-left space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
                <CreditCard size={18} />
              </div>
              <div>
                <span className="font-display font-bold text-slate-900 text-sm block">
                  Checkout Seguro no Cartão de Crédito (Asaas)
                </span>
                <span className="text-[11px] font-semibold text-sky-700">
                  Redirecionamento direto ao ambiente certificado • Padrão PCI-DSS
                </span>
              </div>
            </div>
            <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 px-2.5 py-1 rounded-full border border-emerald-200">
              <ShieldCheck size={12} />
              100% Seguro
            </span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Após marcar os aceites e clicar no botão abaixo, você será{' '}
            <strong>direcionado automaticamente para o Checkout Seguro da Asaas</strong> para digitar os dados do seu cartão (1x à vista). Assim que o pagamento for aprovado, a confirmação oficial e o QR Code do kit chegam no seu e-mail.
          </p>

          <div className="flex items-center gap-2 text-[11px] text-slate-600 bg-white/90 p-2.5 rounded-xl border border-sky-200">
            <Lock size={15} className="text-sky-600 shrink-0" />
            <span>
              Nosso site <strong>não coleta nem armazena</strong> número do cartão ou CVV — todo o pagamento ocorre diretamente no ambiente criptografado da Asaas.
            </span>
          </div>
        </div>
      ) : (
        /* =========================================================================
            SEÇÃO 2: FLUXO PIX INSTANTÂNEO
            ========================================================================= */
        <div className="p-4 rounded-2xl bg-emerald-50/70 border-2 border-emerald-200 text-left space-y-3">
          <div className="flex items-center gap-2">
            <QrCode className="text-emerald-600" size={22} />
            <span className="font-display font-bold text-slate-900 text-sm">
              Pagamento via Pix Instantâneo
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Ao confirmar, será gerado o <strong>QR Code oficial e a chave Pix Copia e Cola</strong> com confirmação automática pelo sistema bancário assim que o pagamento for concluído.
          </p>
        </div>
      )}

      {/* Discriminação de Valores */}
      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
        <div className="flex justify-between text-xs text-slate-600">
          <span>{isPcd ? 'Inscrição PCD / Inclusão (50% Meia-Entrada • Kit Oficial com Camisa):' : 'Inscrição Oficial 5 km (Kit Oficial com Camisa):'}</span>
          <span className="font-semibold text-slate-900">{formatCentsToBRL(pricing.baseAmountCents)}</span>
        </div>
        {step2.hasGuide && (
          <div className="flex justify-between text-xs text-emerald-700 font-medium">
            <span>Atleta-Guia Oficial (Camisa {step2.guideShirtSize || 'M'} Inclusa):</span>
            <span className="font-bold">Gratuito (R$ 0,00)</span>
          </div>
        )}
        <div className="flex justify-between text-xs text-slate-600">
          <span>
            Taxa de Serviço ({paymentMethod === 'PIX' ? 'Pix' : 'Cartão 1x à vista'} - 10%):
          </span>
          <span className="font-semibold text-slate-900">{formatCentsToBRL(pricing.feeCents)}</span>
        </div>
        <div className="flex justify-between text-sm font-black text-slate-900 pt-2 border-t border-slate-200">
          <span>Total da Cobrança:</span>
          <span className="text-xl text-orange-600 font-extrabold">
            {formatCentsToBRL(pricing.totalAmountCents)}
          </span>
        </div>
      </div>

      {/* Termos e Condições Obrigatórios */}
      <div className="space-y-3 pt-1">
        <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer transition-colors">
          <input
            type="checkbox"
            required
            checked={termsAccepted}
            onChange={(e) => setTermsAccepted(e.target.checked)}
            className="mt-1 h-4 w-4 rounded text-orange-600 focus:ring-orange-500 border-slate-300"
          />
          <span className="text-xs text-slate-700 leading-relaxed">
            Li e concordo integralmente com o{' '}
            <button
              type="button"
              onClick={onOpenTerms}
              className="text-orange-600 font-bold underline hover:text-orange-700 inline-flex items-center gap-0.5"
            >
              <span>Regulamento Oficial ({settings.termsVersion})</span>
              <FileText size={12} />
            </button>{' '}
            (
            <a
              href="/Regulamento_Corrida_Lajes_Pintadas_2026.pdf"
              download="Regulamento_Corrida_Lajes_Pintadas_2026.pdf"
              onClick={(e) => e.stopPropagation()}
              className="text-orange-700 font-bold underline hover:text-orange-800"
            >
              Baixar PDF
            </a>
            ), declarando estar em plenas condições de saúde para a prova de 5 km e ciente das regras do evento.
          </span>
        </label>

        <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer transition-colors">
          <input
            type="checkbox"
            required
            checked={privacyAccepted}
            onChange={(e) => setPrivacyAccepted(e.target.checked)}
            className="mt-1 h-4 w-4 rounded text-orange-600 focus:ring-orange-500 border-slate-300"
          />
          <span className="text-xs text-slate-700 leading-relaxed">
            Estou ciente e autorizo o tratamento dos dados cadastrais nos termos da{' '}
            <button
              type="button"
              onClick={onOpenPrivacy}
              className="text-orange-600 font-bold underline hover:text-orange-700 inline-flex items-center gap-0.5"
            >
              <span>Política de Privacidade LGPD ({settings.privacyVersion})</span>
              <ShieldCheck size={12} />
            </button>
            , exclusivamente para fins de cronometragem, seguro esportivo e organização.
          </span>
        </label>
      </div>

      {/* Botões de Ação */}
      <div className="pt-2 flex items-center justify-between gap-3">
        <button
          type="button"
          disabled={isSubmitting}
          onClick={onBack}
          className="py-3.5 px-5 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 border border-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <ArrowLeft size={16} />
          <span>Voltar</span>
        </button>

        <button
          type="submit"
          disabled={isSubmitting || !termsAccepted || !privacyAccepted}
          className="flex-1 py-3.5 px-6 rounded-xl text-sm font-extrabold text-white bg-orange-600 hover:bg-orange-700 shadow-lg shadow-orange-600/30 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 cursor-pointer"
        >
          {isSubmitting ? (
            <>
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              <span>
                {paymentMethod === 'CREDIT_CARD'
                  ? 'Redirecionando para Checkout Asaas...'
                  : 'Gerando Pagamento Pix...'}
              </span>
            </>
          ) : (
            <>
              <Lock size={16} />
              <span>
                {paymentMethod === 'CREDIT_CARD'
                  ? `Ir para Checkout Seguro Asaas (${formatCentsToBRL(pricing.totalAmountCents)})`
                  : `Gerar Pix (${formatCentsToBRL(pricing.totalAmountCents)})`}
              </span>
              {paymentMethod === 'CREDIT_CARD' && <ExternalLink size={15} />}
            </>
          )}
        </button>
      </div>
    </form>
  );
};
