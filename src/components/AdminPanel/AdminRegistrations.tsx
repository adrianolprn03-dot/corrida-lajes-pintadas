import React, { useState, useMemo } from 'react';
import { 
  Search, 
  Filter, 
  Download, 
  FileSpreadsheet, 
  Eye, 
  CheckCircle, 
  Clock, 
  AlertTriangle, 
  X, 
  Key, 
  RefreshCw, 
  Copy, 
  Check, 
  ExternalLink,
  ShieldAlert,
  UserCheck,
  Building2,
  Mail,
  Edit3,
  Save,
  CheckCircle2,
  SlidersHorizontal,
  Trash2,
  Shirt,
  Accessibility,
  HeartHandshake,
  Sparkles,
  User
} from 'lucide-react';
import { Registration, RegistrationStatus, Category, ShirtSize, PaymentMethod, CasaProofType, RegistrationChannel, DocumentVerificationStatus, ShirtInventoryItem, PcdType } from '../../types';
import { exportRegistrationsToCSV, exportRegistrationsToExcel } from '../../lib/exportUtils';
import { formatCPF, formatPhone, formatDateTimeBR, maskPhone } from '../../lib/masks';
import { storageService } from '../../services/storage';
import { extractBibNumber } from '../../lib/kitQr';

function normalizeSearchText(str?: string | null): string {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

interface AdminRegistrationsProps {
  registrations: Registration[];
  shirts?: ShirtInventoryItem[];
  operatorName?: string;
  onRefresh: () => void;
  onUpdateStatus: (id: string, status: RegistrationStatus, notes?: string) => Promise<void>;
  onReconcileAsaas: (id: string) => Promise<void>;
  onReissueCode: (id: string, reason: string) => Promise<string>;
  onOpenPresential?: () => void;
}

export const AdminRegistrations: React.FC<AdminRegistrationsProps> = ({
  registrations,
  shirts = [],
  operatorName = 'Administrador Geral',
  onRefresh,
  onUpdateStatus,
  onReconcileAsaas,
  onReissueCode,
  onOpenPresential,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [channelFilter, setChannelFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [genderFilter, setGenderFilter] = useState<string>('ALL');
  const [verificationFilter, setVerificationFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [paymentFilter, setPaymentFilter] = useState<string>('ALL');
  const [sizeFilter, setSizeFilter] = useState<string>('ALL');
  const [attendantFilter, setAttendantFilter] = useState<string>('ALL');
  
  // Selected registration for details modal
  const [selectedReg, setSelectedReg] = useState<Registration | null>(null);

  // Edit registration state
  const [editingReg, setEditingReg] = useState<Registration | null>(null);
  const [editFormData, setEditFormData] = useState<{
    fullName: string;
    cpf: string;
    birthDate: string;
    email: string;
    phone: string;
    city: string;
    state: string;
    team: string;
    originType: 'CASA' | 'VISITANTE';
    category: Category;
    gender: 'MASCULINO' | 'FEMININO';
    shirtSize: ShirtSize;
    status: RegistrationStatus;
    financialStatus: string;
    casaProofType: CasaProofType | '';
    isPcd: boolean;
    pcdType: PcdType;
    pcdCid: string;
    hasGuide: boolean;
    guideName: string;
    guideCpf: string;
    guidePhone: string;
    guideShirtSize: ShirtSize;
    kitDelivered: boolean;
    kitNotes: string;
    documentVerificationStatus: string;
    documentVerificationNotes: string;
    sendNotificationEmail: boolean;
  }>({
    fullName: '',
    cpf: '',
    birthDate: '',
    email: '',
    phone: '',
    city: '',
    state: 'RN',
    team: '',
    originType: 'CASA',
    category: 'CASA_MASCULINO',
    gender: 'MASCULINO',
    shirtSize: 'M',
    status: 'RESERVED',
    financialStatus: 'PENDING',
    casaProofType: '',
    isPcd: false,
    pcdType: 'VISUAL',
    pcdCid: '',
    hasGuide: false,
    guideName: '',
    guideCpf: '',
    guidePhone: '',
    guideShirtSize: 'M',
    kitDelivered: false,
    kitNotes: '',
    documentVerificationStatus: 'PENDENTE',
    documentVerificationNotes: '',
    sendNotificationEmail: true,
  });
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editModalError, setEditModalError] = useState<string | null>(null);
  
  // Reissue code dialog state
  const [reissueReason, setReissueReason] = useState('');
  const [isReissuing, setIsReissuing] = useState(false);
  const [reissuedCodeResult, setReissuedCodeResult] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [emailSentSuccess, setEmailSentSuccess] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isBatchSending, setIsBatchSending] = useState(false);
  const [batchSendStatus, setBatchSendStatus] = useState<string | null>(null);
  const [sendingSingleEmailId, setSendingSingleEmailId] = useState<string | null>(null);

  // Estatísticas de disparos de e-mail para a Categoria Casa
  const casaStats = useMemo(() => {
    const casaConfirmed = registrations.filter(
      (r) =>
        r.status === 'CONFIRMED' &&
        (r.originType === 'CASA' || r.category?.includes('CASA') || r.category?.includes('LOCAL'))
    );
    const pendingEmail = casaConfirmed.filter(
      (r) => !r.kitNotes?.includes('CONFIRMATION_EMAIL_SENT:true')
    );
    const sentEmail = casaConfirmed.filter(
      (r) => r.kitNotes?.includes('CONFIRMATION_EMAIL_SENT:true')
    );
    return {
      total: casaConfirmed.length,
      pending: pendingEmail.length,
      sent: sentEmail.length,
    };
  }, [registrations]);

  // Distinct attendants list for filter
  const attendantOptions = useMemo(() => {
    const set = new Set<string>();
    registrations.forEach((r) => {
      const name = r.attendantName || r.documentCheckedBy;
      if (name) set.add(name);
    });
    return Array.from(set);
  }, [registrations]);

  // Filtered registrations
  const filteredRegistrations = useMemo(() => {
    const rawSearch = searchTerm.trim();
    const normSearch = normalizeSearchText(rawSearch);
    const searchDigits = rawSearch.replace(/\D/g, '');
    const searchWords = normSearch.split(/\s+/).filter(Boolean);

    return registrations.filter((reg) => {
      // 1. Filtro de Busca Textual (Nome, CPF, Protocolo, Email, Cidade, Equipe, Número de Peito)
      if (normSearch) {
        const normName = normalizeSearchText(reg.athlete?.fullName);
        const rawCpf = (reg.athlete?.cpf || '').replace(/\D/g, '');
        const normProtocol = normalizeSearchText(reg.protocol);
        const normEmail = normalizeSearchText(reg.athlete?.email);
        const normCity = normalizeSearchText(reg.athlete?.city);
        const normTeam = normalizeSearchText(reg.athlete?.team);
        const bibNumber = extractBibNumber(reg.kitNotes);
        const normBib = bibNumber ? normalizeSearchText(bibNumber) : '';

        // Match por nome: todas as palavras pesquisadas devem constar no nome do atleta
        // Ex: "leandro araujo" acha "Leandro Araújo de Assunção" mesmo sem acento
        const matchesName = searchWords.length > 0 && searchWords.every((word) => normName.includes(word));

        // Match por CPF: apenas quando o operador digitar 2 ou mais números
        // Evita que busca textual ("Adriano", "Silva") gere falso-positivo
        const matchesCpf = searchDigits.length >= 2 && rawCpf.includes(searchDigits);

        const matchesProtocol = normProtocol.includes(normSearch);
        const matchesEmail = normEmail.includes(normSearch);
        const matchesCity = normCity.includes(normSearch);
        const matchesTeam = normTeam.includes(normSearch);
        const matchesBib = normBib ? normBib.includes(normSearch) : false;

        const matchesSearch =
          matchesName ||
          matchesCpf ||
          matchesProtocol ||
          matchesEmail ||
          matchesCity ||
          matchesTeam ||
          matchesBib;

        if (!matchesSearch) return false;
      }

      const matchesChannel =
        channelFilter === 'ALL' ||
        (channelFilter === 'PRESENCIAL_PREFEITURA'
          ? reg.channel === 'PRESENCIAL_PREFEITURA'
          : reg.channel !== 'PRESENCIAL_PREFEITURA');

      const matchesCategory = categoryFilter === 'ALL' || reg.category === categoryFilter;

      const matchesGender =
        genderFilter === 'ALL' ||
        (genderFilter === 'MASCULINO'
          ? ['CASA_MASCULINO', 'LOCAL_MASCULINO', 'VISITANTE_MASCULINO', 'PCD_MASCULINO'].includes(reg.category) || reg.gender === 'MASCULINO'
          : ['CASA_FEMININO', 'LOCAL_FEMININO', 'VISITANTE_FEMININO', 'PCD_FEMININO'].includes(reg.category) || reg.gender === 'FEMININO');

      const matchesVerification =
        verificationFilter === 'ALL' ||
        reg.documentVerificationStatus === verificationFilter ||
        (verificationFilter === 'PENDENTE' && !reg.documentVerificationStatus && reg.originType === 'CASA');

      const matchesStatus = statusFilter === 'ALL' || reg.status === statusFilter;
      const matchesPayment = paymentFilter === 'ALL' || reg.paymentMethod === paymentFilter;
      const matchesSize = sizeFilter === 'ALL' || reg.shirtSize === sizeFilter;

      const matchesAttendant =
        attendantFilter === 'ALL' ||
        reg.attendantName === attendantFilter ||
        reg.documentCheckedBy === attendantFilter;

      return (
        matchesChannel &&
        matchesCategory &&
        matchesGender &&
        matchesVerification &&
        matchesStatus &&
        matchesPayment &&
        matchesSize &&
        matchesAttendant
      );
    });
  }, [
    registrations,
    searchTerm,
    channelFilter,
    categoryFilter,
    genderFilter,
    verificationFilter,
    statusFilter,
    paymentFilter,
    sizeFilter,
    attendantFilter,
  ]);

  const handleExportCSV = () => {
    exportRegistrationsToCSV(filteredRegistrations, 'Inscricoes_Corrida_LajesPintadas_2026');
  };

  const handleExportExcel = () => {
    exportRegistrationsToExcel(filteredRegistrations, 'Inscricoes_Corrida_LajesPintadas_2026');
  };

  const handleReconcile = async (regId: string) => {
    try {
      setIsReconciling(true);
      await onReconcileAsaas(regId);
      setActionMessage({ type: 'success', text: 'Inscrição reconciliada e confirmada com sucesso!' });
      // Update modal view
      if (selectedReg && selectedReg.id === regId) {
        setSelectedReg({ ...selectedReg, status: 'CONFIRMED', financialStatus: 'CONFIRMED' });
      }
    } catch (e: any) {
      setActionMessage({ type: 'error', text: e.message || 'Erro ao reconciliar.' });
    } finally {
      setIsReconciling(false);
    }
  };

  const handleReissueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReg) return;
    try {
      setIsReissuing(true);
      const newCode = await onReissueCode(selectedReg.id, reissueReason || 'Reemissão solicitada pelo atleta');
      setReissuedCodeResult(newCode);
      setReissueReason('');
      setActionMessage({ type: 'success', text: `Novo código gerado com sucesso! O código anterior foi invalidado.` });
    } catch (e: any) {
      setActionMessage({ type: 'error', text: e.message || 'Falha ao reemitir código.' });
    } finally {
      setIsReissuing(false);
    }
  };

  const copyReissuedCode = () => {
    if (reissuedCodeResult) {
      navigator.clipboard.writeText(reissuedCodeResult);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 2500);
    }
  };

  const handleBatchResendCasa = async (forceAll: boolean = false) => {
    const targetCount = forceAll ? casaStats.total : casaStats.pending;
    if (targetCount === 0 && !forceAll) {
      alert('Todos os atletas confirmados da Categoria Casa já tiveram seus comprovantes por e-mail disparados!');
      return;
    }

    const confirmMsg = forceAll
      ? `Deseja reenviar o e-mail oficial com comprovante para TODOS os ${casaStats.total} atletas confirmados da Categoria Casa (inclusive os que já receberam)?`
      : `Deseja enviar o e-mail oficial com comprovante para os ${casaStats.pending} atletas confirmados da Categoria Casa que estão com envio pendente?`;

    if (!window.confirm(confirmMsg)) return;

    setIsBatchSending(true);
    setBatchSendStatus('Disparando e-mails oficiais para a Categoria Casa...');
    setActionMessage(null);

    try {
      const res = await fetch('/api/admin-registrations', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'batch-resend-casa', forceAll }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao processar disparo em lote.');
      }

      setActionMessage({
        type: 'success',
        text: `✓ Disparo em lote finalizado: ${data.sentCount} e-mail(s) enviado(s) com sucesso! (${data.skippedCount || 0} já enviados/ignorados, ${data.failedCount || 0} falhas)`,
      });
      onRefresh();
    } catch (e: any) {
      setActionMessage({
        type: 'error',
        text: e.message || 'Erro ao disparar e-mails em lote.',
      });
    } finally {
      setIsBatchSending(false);
      setBatchSendStatus(null);
    }
  };

  const handleQuickResendEmail = async (reg: Registration, customEmail?: string) => {
    const targetEmail = (customEmail || reg.athlete?.email || '').trim();
    if (!targetEmail || !targetEmail.includes('@')) {
      alert('Este atleta não possui um endereço de e-mail válido cadastrado. Use o botão "Editar" para cadastrar o e-mail correto.');
      return;
    }

    if (reg.status === 'IN_REVIEW') {
      alert('Esta inscrição está Em Auditoria (IN_REVIEW). Altere a situação para CONFIRMED ou CANCELLED em "Editar" antes de enviar um comunicado por e-mail.');
      return;
    }

    const isCancelledStatus = ['CANCELLED', 'REFUNDED', 'EXPIRED'].includes(reg.status);
    const confirmPrompt = isCancelledStatus
      ? `Deseja enviar o e-mail oficial de CANCELAMENTO DE VAGA para ${reg.athlete?.fullName} (${targetEmail})?`
      : reg.status === 'RESERVED'
        ? `Deseja enviar o e-mail de PRÉ-RESERVA com protocolo e código de acesso para ${reg.athlete?.fullName} (${targetEmail})?`
        : `Deseja enviar o e-mail de confirmação oficial com protocolo e código de acesso para ${reg.athlete?.fullName} (${targetEmail})?`;

    if (!window.confirm(confirmPrompt)) {
      return;
    }

    setSendingSingleEmailId(reg.id);
    setActionMessage(null);

    try {
      const res = await fetch('/api/admin-registrations', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'resend-email',
          id: reg.id,
          protocol: reg.protocol,
          athleteEmail: targetEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao disparar e-mail.');
      }

      setActionMessage({
        type: 'success',
        text: data.message ? `✓ ${data.message}` : `✓ E-mail oficial enviado com sucesso para ${targetEmail}!`,
      });
      setEmailSentSuccess(true);
      setTimeout(() => setEmailSentSuccess(false), 4000);
      onRefresh();
    } catch (e: any) {
      setActionMessage({
        type: 'error',
        text: e.message || 'Erro ao conectar ao servidor de e-mail.',
      });
    } finally {
      setSendingSingleEmailId(null);
    }
  };

  const handleSendEmailCode = async () => {
    if (!selectedReg || !selectedReg.athlete?.email) return;
    let code = reissuedCodeResult;
    if (!code && selectedReg.kitNotes) {
      const m = selectedReg.kitNotes.match(/ACCESS_CODE:([A-Za-z0-9]+)/);
      if (m) code = m[1];
    }
    setIsSendingEmail(true);
    try {
      const res = await fetch('/api/admin-registrations', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'resend-email',
          id: selectedReg.id,
          protocol: selectedReg.protocol,
          accessCode: code,
          athleteEmail: selectedReg.athlete.email,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setEmailSentSuccess(true);
        setTimeout(() => setEmailSentSuccess(false), 4000);
        onRefresh();
      } else {
        alert(data.error || 'Falha ao enviar e-mail.');
      }
    } catch (e: any) {
      alert(e.message || 'Erro ao conectar ao servidor de e-mail.');
    } finally {
      setIsSendingEmail(false);
    }
  };

  const updateEditFormCategory = (
    newGender: 'MASCULINO' | 'FEMININO',
    newOrigin: 'CASA' | 'VISITANTE',
    newIsPcd: boolean
  ): Category => {
    if (newIsPcd) {
      return newGender === 'FEMININO' ? 'PCD_FEMININO' : 'PCD_MASCULINO';
    }
    if (newOrigin === 'CASA') {
      return newGender === 'FEMININO' ? 'CASA_FEMININO' : 'CASA_MASCULINO';
    }
    return newGender === 'FEMININO' ? 'VISITANTE_FEMININO' : 'VISITANTE_MASCULINO';
  };

  const handleStartEdit = (reg: Registration) => {
    setEditingReg(reg);
    setEditModalError(null);

    let regPcdMeta: any = null;
    if (reg.kitNotes && typeof reg.kitNotes === 'string') {
      const matchPcd = reg.kitNotes.match(/PCD_META:(\{.*?\})/);
      if (matchPcd) {
        try { regPcdMeta = JSON.parse(matchPcd[1]); } catch {}
      }
    }
    const isPcd = Boolean(
      reg.isPcd || 
      regPcdMeta?.isPcd || 
      (typeof reg.category === 'string' && reg.category.includes('PCD')) ||
      reg.originType === 'PCD'
    );

    const isLocal = reg.originType === 'CASA' || reg.category?.startsWith('LOCAL') || reg.category?.startsWith('CASA');
    const gender: 'MASCULINO' | 'FEMININO' = 
      (reg.gender || (reg.category?.includes('FEMININO') ? 'FEMININO' : 'MASCULINO')).toUpperCase() === 'FEMININO' 
        ? 'FEMININO' 
        : 'MASCULINO';

    let cleanBirthDate = '';
    if (reg.athlete?.birthDate) {
      cleanBirthDate = reg.athlete.birthDate.split('T')[0];
    }

    const originType = isLocal ? 'CASA' : 'VISITANTE';
    const calculatedCategory = updateEditFormCategory(gender, originType, isPcd);

    setEditFormData({
      fullName: reg.athlete?.fullName || '',
      cpf: reg.athlete?.cpf || '',
      birthDate: cleanBirthDate,
      email: reg.athlete?.email || '',
      phone: reg.athlete?.phone || '',
      city: reg.athlete?.city || 'Lajes Pintadas',
      state: reg.athlete?.state || 'RN',
      team: reg.athlete?.team || '',
      originType,
      category: calculatedCategory,
      gender,
      shirtSize: reg.shirtSize || 'M',
      status: reg.status,
      financialStatus: reg.financialStatus,
      casaProofType: reg.casaProofType || '',
      isPcd,
      pcdType: (reg.pcdType || regPcdMeta?.pcdType || 'VISUAL') as PcdType,
      pcdCid: reg.pcdCid || regPcdMeta?.pcdCid || '',
      hasGuide: Boolean(reg.hasGuide ?? regPcdMeta?.hasGuide),
      guideName: reg.guideName || regPcdMeta?.guideName || '',
      guideCpf: reg.guideCpf || regPcdMeta?.guideCpf || '',
      guidePhone: reg.guidePhone || regPcdMeta?.guidePhone || '',
      guideShirtSize: (reg.guideShirtSize || regPcdMeta?.guideShirtSize || 'M') as ShirtSize,
      kitDelivered: Boolean(reg.kitDelivered),
      kitNotes: reg.kitNotes || '',
      documentVerificationStatus: reg.documentVerificationStatus || 'PENDENTE',
      documentVerificationNotes: reg.documentVerificationNotes || '',
      sendNotificationEmail: true,
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingReg) return;

    try {
      setIsSavingEdit(true);
      setEditModalError(null);

      const isLocalCategory = editFormData.originType === 'CASA';
      const targetGender = editFormData.gender;
      const finalCategory = updateEditFormCategory(targetGender, editFormData.originType, editFormData.isPcd);

      const updates = {
        athlete: {
          fullName: editFormData.fullName.trim(),
          cpf: editFormData.cpf.replace(/\D/g, ''),
          birthDate: editFormData.birthDate,
          email: editFormData.email.trim().toLowerCase(),
          phone: editFormData.phone.trim(),
          city: editFormData.city.trim(),
          state: editFormData.state.trim().toUpperCase(),
          team: editFormData.team.trim() || undefined,
        },
        registration: {
          category: finalCategory,
          gender: targetGender,
          shirtSize: editFormData.shirtSize,
          status: editFormData.status,
          financialStatus: editFormData.financialStatus,
          originType: isLocalCategory ? 'CASA' : 'VISITANTE',
          casaProofType: isLocalCategory ? (editFormData.casaProofType || undefined) : undefined,
          isPcd: editFormData.isPcd,
          pcdType: editFormData.isPcd ? editFormData.pcdType : undefined,
          pcdCid: editFormData.isPcd ? editFormData.pcdCid.trim() : undefined,
          hasGuide: editFormData.isPcd ? editFormData.hasGuide : false,
          guideName: (editFormData.isPcd && editFormData.hasGuide) ? editFormData.guideName.trim() : undefined,
          guideCpf: (editFormData.isPcd && editFormData.hasGuide) ? editFormData.guideCpf.replace(/\D/g, '') : undefined,
          guidePhone: (editFormData.isPcd && editFormData.hasGuide) ? editFormData.guidePhone.trim() : undefined,
          guideShirtSize: (editFormData.isPcd && editFormData.hasGuide) ? editFormData.guideShirtSize : undefined,
          kitDelivered: editFormData.kitDelivered,
          kitNotes: editFormData.kitNotes,
        },
        sendNotificationEmail: editFormData.sendNotificationEmail,
        operator: operatorName,
      };

      const updateResult = await storageService.updateRegistration(editingReg.id, updates);

      setActionMessage({
        type: 'success',
        text: updateResult?.message || `Inscrição ${editingReg.protocol} (${editFormData.fullName}) atualizada com sucesso no banco de dados!`,
      });
      setEditingReg(null);
      if (selectedReg && selectedReg.id === editingReg.id) {
        setSelectedReg(null);
      }
      onRefresh();
    } catch (err: any) {
      setEditModalError(err.message || 'Falha ao salvar alterações da inscrição.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleQuickManualConfirm = async (reg: Registration) => {
    if (!window.confirm(`Deseja aprovar e confirmar manualmente a inscrição ${reg.protocol} (${reg.athlete?.fullName})? O estoque será atualizado para confirmado e o atleta será notificado por e-mail.`)) {
      return;
    }

    try {
      await storageService.manualConfirmRegistration(
        reg.id,
        operatorName,
        'Confirmação manual direta no painel admin',
        true
      );
      setActionMessage({
        type: 'success',
        text: `Inscrição ${reg.protocol} confirmada com sucesso!`,
      });
      onRefresh();
    } catch (err: any) {
      setActionMessage({
        type: 'error',
        text: err.message || 'Falha ao confirmar inscrição.',
      });
    }
  };

  const categoryLabels: Record<Category, string> = {
    LOCAL_MASCULINO: 'Local Masc.',
    LOCAL_FEMININO: 'Local Fem.',
    CASA_MASCULINO: 'Local Masc.',
    CASA_FEMININO: 'Local Fem.',
    VISITANTE_MASCULINO: 'Visit. Masc.',
    VISITANTE_FEMININO: 'Visit. Fem.',
    PCD_MASCULINO: '♿ PCD Masc.',
    PCD_FEMININO: '♿ PCD Fem.',
  };

  const handleOpenDetails = (reg: Registration) => {
    let enriched = { ...reg };
    if (enriched.kitNotes && typeof enriched.kitNotes === 'string') {
      const matchPcd = enriched.kitNotes.match(/PCD_META:(\{.*?\})/);
      if (matchPcd) {
        try {
          const pcdMeta = JSON.parse(matchPcd[1]);
          enriched = {
            ...enriched,
            isPcd: pcdMeta.isPcd,
            pcdType: pcdMeta.pcdType,
            pcdCid: pcdMeta.pcdCid,
            hasGuide: pcdMeta.hasGuide,
            guideName: pcdMeta.guideName,
            guideCpf: pcdMeta.guideCpf,
            guidePhone: pcdMeta.guidePhone,
            guideShirtSize: pcdMeta.guideShirtSize,
          };
          if (pcdMeta.isPcd && !enriched.category.startsWith('PCD_')) {
            enriched.category = enriched.gender === 'FEMININO' ? 'PCD_FEMININO' : 'PCD_MASCULINO';
          }
        } catch {}
      }
    }
    setSelectedReg(enriched);
    setActionMessage(null);
    setReissuedCodeResult(null);
  };

  const casaProofLabels: Record<CasaProofType, string> = {
    NATURAL: 'Natural de Lajes Pintadas',
    RESIDENTE: 'Morador Atual de Lajes Pintadas',
    NATURAL_E_RESIDENTE: 'Natural e Morador Atual de Lajes Pintadas',
  };

  return (
    <div className="space-y-6">
      {/* Banner de Gestão e Disparo de E-mails da Categoria Casa */}
      <div className="bg-gradient-to-r from-amber-500/10 via-orange-500/10 to-transparent border border-amber-200/80 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-xs">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-sm shadow-amber-500/30">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-black text-slate-900 tracking-tight">
                Disparo de E-mails Oficiais • Categoria Casa (Moradores de Lajes Pintadas)
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                {casaStats.total} Confirmados
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              {casaStats.pending > 0 ? (
                <span>
                  Existem <strong className="text-amber-800 font-bold">{casaStats.pending} atletas da Casa confirmados</strong> que ainda não receberam ou não registraram o e-mail oficial com comprovante e código de acesso.
                </span>
              ) : (
                <span>
                  ✓ Todos os <strong className="text-emerald-700 font-bold">{casaStats.total} atletas confirmados da Casa</strong> já possuem registro de comprovante oficial enviado por e-mail!
                </span>
              )}
            </p>
            {batchSendStatus && (
              <p className="text-xs font-bold text-orange-600 animate-pulse mt-1">
                {batchSendStatus}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0 w-full md:w-auto justify-end">
          {casaStats.pending > 0 && (
            <button
              type="button"
              onClick={() => handleBatchResendCasa(false)}
              disabled={isBatchSending}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm shadow-amber-500/20 disabled:opacity-50 cursor-pointer"
            >
              <Mail className={`w-3.5 h-3.5 ${isBatchSending ? 'animate-bounce' : ''}`} />
              <span>{isBatchSending ? 'Enviando...' : `Disparar para os ${casaStats.pending} Pendentes`}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleBatchResendCasa(true)}
            disabled={isBatchSending || casaStats.total === 0}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shadow-2xs"
            title="Reenvia o e-mail de confirmação para todos os atletas da Casa confirmados"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBatchSending ? 'animate-spin' : ''}`} />
            <span>Reenviar a Todos da Casa ({casaStats.total})</span>
          </button>
        </div>
      </div>

      {/* Top Controls: Search, Filters & Exports */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
          {/* Search bar */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por protocolo, nome do atleta, CPF ou e-mail..."
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs md:text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-500 font-medium"
            />
            {searchTerm && (
              <button 
                onClick={() => setSearchTerm('')} 
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Export & Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {onOpenPresential && (
              <button
                onClick={onOpenPresential}
                className="flex items-center gap-2 px-3.5 py-2.5 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded-xl shadow-sm shadow-orange-600/20 transition"
                title="Cadastrar atleta presencialmente na sede da Prefeitura de Lajes Pintadas"
              >
                <Building2 className="w-4 h-4" />
                <span>Nova Inscrição Presencial</span>
              </button>
            )}

            <button
              onClick={async () => {
                try {
                  setIsReconciling(true);
                  setActionMessage(null);
                  const res = await storageService.reconcileAllAsaasPayments();
                  setActionMessage({ type: 'success', text: `✓ ${res.message}` });
                  onRefresh();
                } catch (err: any) {
                  setActionMessage({ type: 'error', text: err.message || 'Falha ao sincronizar com Asaas.' });
                } finally {
                  setIsReconciling(false);
                }
              }}
              disabled={isReconciling}
              className="flex items-center gap-2 px-3.5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-sm transition cursor-pointer"
              title="Cruza todas as cobranças pagas no Asaas com o banco de dados para recuperar/confirmar eventuais pagamentos tardios"
            >
              <RefreshCw className={`w-4 h-4 ${isReconciling ? 'animate-spin' : ''}`} />
              <span>{isReconciling ? 'Auditando Asaas...' : 'Sincronizar Asaas'}</span>
            </button>

            <button
              onClick={handleExportExcel}
              className="flex items-center gap-2 px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition cursor-pointer"
              title="Exportar planilha Excel completa com Sexo, Tamanho da Camisa, Categoria e abas de resumo por camisa e aptos"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Exportar Excel (.xlsx)</span>
            </button>
            <button
              onClick={handleExportCSV}
              className="flex items-center gap-2 px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl border border-slate-200 transition"
              title="Exportar CSV UTF-8 com proteção de injeção"
            >
              <Download className="w-4 h-4" />
              <span>CSV</span>
            </button>
            <button
              onClick={onRefresh}
              className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl border border-slate-200 transition"
              title="Atualizar lista de inscrições"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filters Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Canal</label>
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="ALL">Todos os Canais</option>
              <option value="ONLINE">Online</option>
              <option value="PRESENCIAL_PREFEITURA">Presencial — Prefeitura</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Categoria</label>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="ALL">Todas Categorias</option>
              <option value="CASA_MASCULINO">Casa Masc.</option>
              <option value="CASA_FEMININO">Casa Fem.</option>
              <option value="VISITANTE_MASCULINO">Visit. Masc.</option>
              <option value="VISITANTE_FEMININO">Visit. Fem.</option>
              <option value="PCD_MASCULINO">♿ PCD Masc.</option>
              <option value="PCD_FEMININO">♿ PCD Fem.</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Sexo / Gênero</label>
            <select
              value={genderFilter}
              onChange={(e) => setGenderFilter(e.target.value)}
              className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="ALL">Todos</option>
              <option value="MASCULINO">Masculino</option>
              <option value="FEMININO">Feminino</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Conferência Vínculo</label>
            <select
              value={verificationFilter}
              onChange={(e) => setVerificationFilter(e.target.value)}
              className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="ALL">Todos os Status</option>
              <option value="APROVADO">Aprovada</option>
              <option value="PENDENTE">Pendente</option>
              <option value="PENDENTE_COMPLEMENTACAO">Pend. Complem.</option>
              <option value="REJEITADO">Rejeitada</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Situação Inscrição</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="ALL">Todos</option>
              <option value="CONFIRMED">Confirmada (Paga)</option>
              <option value="RESERVED">Reservada (Pendente)</option>
              <option value="IN_REVIEW">Em Auditoria</option>
              <option value="CANCELLED">Cancelada</option>
              <option value="REFUNDED">Reembolsada</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Pagamento</label>
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="ALL">Todos</option>
              <option value="PIX">Pix Oficial</option>
              <option value="CREDIT_CARD">Cartão 1x</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Camisa</label>
            <select
              value={sizeFilter}
              onChange={(e) => setSizeFilter(e.target.value)}
              className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="ALL">Todas</option>
              <option value="PP">PP</option>
              <option value="P">P</option>
              <option value="M">M</option>
              <option value="G">G</option>
              <option value="GG">GG</option>
              <option value="XG">XG</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Servidor Responsável</label>
            <select
              value={attendantFilter}
              onChange={(e) => setAttendantFilter(e.target.value)}
              className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="ALL">Todos</option>
              {attendantOptions.map((att) => (
                <option key={att} value={att}>{att}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Registrations Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
              Mostrando {filteredRegistrations.length} de {registrations.length} inscrições
            </span>
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 shadow-2xs">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
              Ações Fixadas à Direita
            </span>
          </div>
          <div className="text-[11px] text-slate-500 font-medium">
            Role a tabela lateralmente se necessário • Clique em <strong className="text-amber-700">"Editar"</strong> para alterar dados ou <strong>"Detalhes"</strong> para histórico
          </div>
        </div>

        <div className="overflow-x-auto scrollbar-thin scrollbar-thumb-slate-300 hover:scrollbar-thumb-slate-400">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-100/80 text-slate-600 font-bold uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="py-3 px-3.5">Protocolo</th>
                <th className="py-3 px-3.5">Atleta</th>
                <th className="py-3 px-3.5">Sexo</th>
                <th className="py-3 px-3.5">Canal</th>
                <th className="py-3 px-3.5">Categoria / Vínculo</th>
                <th className="py-3 px-3 text-center">Camisa</th>
                <th className="py-3 px-3.5">Pagamento</th>
                <th className="py-3 px-3 text-center">Situação</th>
                <th className="py-3 px-3 text-center">Kit</th>
                <th className="py-3 px-4 text-center sticky right-0 bg-slate-100/95 backdrop-blur-xs z-20 shadow-[-8px_0_12px_rgba(0,0,0,0.06)] border-l border-slate-200/90 min-w-[220px]">
                  Ações
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRegistrations.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    Nenhuma inscrição encontrada para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                filteredRegistrations.map((reg) => {
                  const isConfirmed = reg.status === 'CONFIRMED';
                  const isReserved = reg.status === 'RESERVED';
                  const isCancelledLike = ['CANCELLED', 'REFUNDED', 'EXPIRED'].includes(reg.status);
                  const isCasa = reg.originType === 'CASA';
                  const isPresential = reg.channel === 'PRESENCIAL_PREFEITURA';
                  const hasEmailSent = isCancelledLike
                    ? reg.kitNotes?.includes('CANCELLATION_EMAIL_SENT:true')
                    : reg.kitNotes?.includes('CONFIRMATION_EMAIL_SENT:true');

                  return (
                    <tr key={reg.id} className="group hover:bg-slate-50/80 transition">
                      <td className="py-3 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {reg.protocol}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{reg.athlete?.fullName}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                          <span>{formatCPF(reg.athlete?.cpf || '')}</span>
                          <span>•</span>
                          <span>{reg.athlete?.city}/{reg.athlete?.state}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-1">
                          {hasEmailSent ? (
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                                isCancelledLike
                                  ? 'text-rose-700 bg-rose-50 border-rose-200'
                                  : 'text-emerald-700 bg-emerald-50 border-emerald-200'
                              }`}
                              title={`E-mail enviado para ${reg.athlete?.email}`}
                            >
                              <Check className="w-2.5 h-2.5" />
                              <span>{isCancelledLike ? 'Cancelamento Enviado' : 'E-mail Enviado'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200" title="Envio de e-mail ainda não registrado">
                              <span>{isCancelledLike ? '⏳ Cancelamento Pendente' : '⏳ E-mail Pendente'}</span>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {reg.gender === 'FEMININO' || reg.category?.includes('FEMININO') ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-pink-50 text-pink-700 border border-pink-200 shadow-2xs">
                            <span>♀</span>
                            <span>Feminino</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 shadow-2xs">
                            <span>♂</span>
                            <span>Masculino</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {isPresential ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                            <Building2 className="w-3 h-3 text-amber-700" />
                            <span>Presencial</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                            <span>Online</span>
                          </span>
                        )}
                        {reg.attendantName && (
                          <div className="text-[9px] text-slate-400 truncate max-w-[90px]" title={reg.attendantName}>
                            Por: {reg.attendantName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          reg.originType === 'PCD' || reg.category.startsWith('PCD_')
                            ? 'bg-purple-100 text-purple-800 border border-purple-200'
                            : isCasa 
                            ? 'bg-orange-100 text-orange-800 border border-orange-200' 
                            : 'bg-blue-100 text-blue-800 border border-blue-200'
                        }`}>
                          {categoryLabels[reg.category] || reg.category}
                        </span>
                        {(reg.hasGuide || (reg.kitNotes && reg.kitNotes.includes('"hasGuide":true'))) && (
                          <div className="text-[10px] font-bold text-orange-600 mt-0.5">
                            🏃 Com Guia ({reg.guideShirtSize || 'M'})
                          </div>
                        )}
                        {isCasa && (
                          <div className="mt-0.5">
                            {reg.documentVerificationStatus === 'APROVADO' ? (
                              <span className="text-[10px] text-emerald-700 font-bold block">✓ Vínculo Aprovado</span>
                            ) : reg.documentVerificationStatus === 'PENDENTE_COMPLEMENTACAO' ? (
                              <span className="text-[10px] text-amber-700 font-bold block">⏳ Pend. Complem.</span>
                            ) : reg.documentVerificationStatus === 'REJEITADO' ? (
                              <span className="text-[10px] text-red-700 font-bold block">✕ Vínculo Rejeitado</span>
                            ) : (
                              <span className="text-[10px] text-slate-400 font-medium block">Pendente Conf.</span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="w-6 h-6 rounded bg-slate-100 text-slate-800 font-black text-[11px] inline-flex items-center justify-center border border-slate-200">
                          {reg.shirtSize}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-bold text-slate-800">
                          {(reg.totalAmountCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {reg.paymentMethod === 'PIX' ? 'Pix (Taxa 10%)' : 'Cartão 1x (Taxa 10%)'}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {isConfirmed && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                            <CheckCircle className="w-3 h-3 text-emerald-600" />
                            Confirmada
                          </span>
                        )}
                        {isReserved && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                            <Clock className="w-3 h-3 text-amber-600" />
                            Reservada
                          </span>
                        )}
                        {reg.status === 'IN_REVIEW' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800">
                            <AlertTriangle className="w-3 h-3 text-purple-600" />
                            Em Auditoria
                          </span>
                        )}
                        {['CANCELLED', 'EXPIRED'].includes(reg.status) && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                            Cancelada
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {reg.kitDelivered ? (
                          <span className="text-emerald-700 font-bold flex items-center gap-1">
                            <Check className="w-3.5 h-3.5" /> Entregue
                          </span>
                        ) : (
                          <span className="text-slate-400 font-medium">Pendente</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap sticky right-0 bg-white/95 group-hover:bg-slate-50/95 backdrop-blur-xs z-10 shadow-[-8px_0_12px_rgba(0,0,0,0.06)] border-l border-slate-200/70 min-w-[220px]">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => handleStartEdit(reg)}
                            className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white rounded-lg font-bold shadow-xs hover:shadow transition flex items-center gap-1.5 text-xs shrink-0 cursor-pointer"
                            title="Editar dados cadastrais, sexo, prova e camisa do atleta"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>

                          <button
                            onClick={() => handleOpenDetails(reg)}
                            className="px-2 py-1.5 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-slate-700 rounded-lg border border-slate-200 font-bold transition flex items-center gap-1 text-xs shrink-0 cursor-pointer"
                            title="Ver detalhes da inscrição"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Detalhes</span>
                          </button>

                          <button
                            onClick={() => handleQuickResendEmail(reg)}
                            disabled={sendingSingleEmailId === reg.id || !reg.athlete?.email}
                            className={`px-2 py-1.5 rounded-lg border font-bold transition flex items-center gap-1 text-xs shrink-0 cursor-pointer disabled:opacity-50 ${
                              hasEmailSent
                                ? 'bg-sky-50 hover:bg-sky-100 text-sky-700 border-sky-200'
                                : 'bg-amber-100 hover:bg-amber-200 text-amber-900 border-amber-300 shadow-2xs'
                            }`}
                            title={
                              hasEmailSent
                                ? `E-mail já enviado. Clique para reenviar para ${reg.athlete?.email}`
                                : `E-mail PENDENTE! Clique para disparar agora para ${reg.athlete?.email}`
                            }
                          >
                            <Mail className={`w-3.5 h-3.5 ${sendingSingleEmailId === reg.id ? 'animate-bounce' : ''}`} />
                            <span className="hidden xl:inline">
                              {sendingSingleEmailId === reg.id ? '...' : 'E-mail'}
                            </span>
                          </button>

                          {reg.status === 'RESERVED' && (
                            <button
                              onClick={() => handleQuickManualConfirm(reg)}
                              className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 active:bg-emerald-200 text-emerald-700 rounded-lg border border-emerald-200 font-bold transition flex items-center gap-1 text-xs shrink-0 cursor-pointer"
                              title="Aprovar e confirmar pagamento manualmente"
                            >
                              <CheckCircle className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Confirmar</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Details & Audit Modal */}
      {selectedReg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-8 animate-in fade-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="bg-slate-50 border-b border-slate-200 text-slate-800 px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div>
                  <span className="text-[11px] font-mono text-orange-600 font-bold block">
                    {selectedReg.protocol}
                  </span>
                  <h3 className="text-base font-bold text-slate-900">
                    {selectedReg.athlete?.fullName}
                  </h3>
                </div>
                <button
                  onClick={() => {
                    const target = selectedReg;
                    setSelectedReg(null);
                    handleStartEdit(target);
                  }}
                  className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-bold transition flex items-center gap-1 shadow-2xs ml-2"
                  title="Editar cadastro, sexo, categoria e camisa deste atleta"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Editar Cadastro</span>
                </button>
              </div>
              <button
                onClick={() => setSelectedReg(null)}
                className="w-8 h-8 rounded-xl bg-slate-200/60 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto">
              {actionMessage && (
                <div className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                  actionMessage.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-800 border border-red-200'
                }`}>
                  {actionMessage.type === 'success' ? <CheckCircle className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                  <span>{actionMessage.text}</span>
                </div>
              )}

              {/* Athlete Info Grid */}
              <div className="bg-slate-50 rounded-xl p-4 border border-slate-200">
                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
                  Dados Cadastrais do Atleta
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-slate-400 block text-[11px]">CPF:</span>
                    <span className="font-semibold text-slate-800">{formatCPF(selectedReg.athlete?.cpf || '')}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Nascimento:</span>
                    <span className="font-semibold text-slate-800">{selectedReg.athlete?.birthDate}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Telefone/WhatsApp:</span>
                    <span className="font-semibold text-slate-800">{formatPhone(selectedReg.athlete?.phone || '')}</span>
                  </div>
                  <div className="col-span-2 sm:col-span-3 bg-slate-100/90 rounded-xl p-3 border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div>
                      <span className="text-slate-500 block text-[11px] font-bold">E-mail para Notificações & Comprovante:</span>
                      <span className="font-bold text-slate-900 text-xs block">{selectedReg.athlete?.email || 'Nenhum e-mail cadastrado'}</span>
                      <div className="mt-1">
                        {['CANCELLED', 'REFUNDED', 'EXPIRED'].includes(selectedReg.status) ? (
                          selectedReg.kitNotes?.includes('CANCELLATION_EMAIL_SENT:true') ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200">
                              <Check className="w-3 h-3 text-rose-600" />
                              <span>E-mail de cancelamento enviado</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                              <span>⏳ E-mail de cancelamento ainda não enviado</span>
                            </span>
                          )
                        ) : selectedReg.kitNotes?.includes('CONFIRMATION_EMAIL_SENT:true') ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                            <Check className="w-3 h-3 text-emerald-600" />
                            <span>E-mail de confirmação enviado</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                            <span>⏳ Envio de e-mail ainda não registrado</span>
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleQuickResendEmail(selectedReg)}
                      disabled={sendingSingleEmailId === selectedReg.id || !selectedReg.athlete?.email}
                      className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <Mail className={`w-3.5 h-3.5 ${sendingSingleEmailId === selectedReg.id ? 'animate-bounce' : ''}`} />
                      <span>{sendingSingleEmailId === selectedReg.id ? 'Enviando...' : 'Reenviar E-mail Agora'}</span>
                    </button>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Cidade / UF:</span>
                    <span className="font-semibold text-slate-800">{selectedReg.athlete?.city}/{selectedReg.athlete?.state}</span>
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <span className="text-slate-400 block text-[11px]">Endereço Completo:</span>
                    <span className="font-semibold text-slate-800">
                      {selectedReg.athlete?.street
                        ? `${selectedReg.athlete.street}, ${selectedReg.athlete.number || 'S/N'}${selectedReg.athlete.complement ? ` (${selectedReg.athlete.complement})` : ''} - ${selectedReg.athlete.neighborhood || ''}, ${selectedReg.athlete.city}/${selectedReg.athlete.state}${selectedReg.athlete.cep ? ` • CEP ${selectedReg.athlete.cep}` : ''}`
                        : `${selectedReg.athlete?.city}/${selectedReg.athlete?.state}`}
                    </span>
                  </div>
                  {selectedReg.athlete?.team && (
                    <div className="col-span-2 sm:col-span-3">
                      <span className="text-slate-400 block text-[11px]">Equipe/Assessoria:</span>
                      <span className="font-semibold text-slate-800">{selectedReg.athlete.team}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Casa Category & Presential Audit Section */}
              <div className="bg-orange-50/60 rounded-xl p-4 border border-orange-200">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-bold text-orange-900 uppercase tracking-wider flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-orange-600" />
                    Canal de Inscrição & Elegibilidade de Categoria
                  </h4>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 border border-slate-200">
                      {selectedReg.channel === 'PRESENCIAL_PREFEITURA' ? 'Presencial — Prefeitura' : 'Online'}
                    </span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-orange-200 text-orange-800">
                      {categoryLabels[selectedReg.category] || selectedReg.category}
                    </span>
                  </div>
                </div>

                {selectedReg.originType === 'PCD' || selectedReg.isPcd || selectedReg.category.startsWith('PCD_') ? (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-purple-50/80 p-3 rounded-lg border border-purple-200">
                      <div>
                        <span className="text-purple-700 block text-[10px] font-bold">Tipo de Deficiência:</span>
                        <strong className="text-purple-950 font-bold">
                          {selectedReg.pcdType || 'Não informado'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-purple-700 block text-[10px] font-bold">CID / Laudo / CIPTEA:</span>
                        <strong className="text-purple-950 font-mono font-bold">
                          {selectedReg.pcdCid || 'Apresentar no kit'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-purple-700 block text-[10px] font-bold">Atleta-Guia Oficial:</span>
                        <strong className="text-purple-950 font-bold">
                          {selectedReg.hasGuide ? 'Sim (Cadastrado)' : 'Não'}
                        </strong>
                      </div>
                    </div>

                    {selectedReg.hasGuide && (
                      <div className="bg-white p-3 rounded-lg border border-purple-200 space-y-1.5 text-xs">
                        <div className="font-bold text-orange-600 uppercase text-[11px] tracking-wide flex items-center justify-between">
                          <span>🏃‍♂️ Dados do Atleta-Guia Oficial (Inscrição Gratuita)</span>
                          <span className="text-[10px] bg-orange-100 text-orange-800 px-2 py-0.5 rounded-full font-bold">
                            Camiseta Laranja Gratuita
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-slate-700">
                          <div>
                            <span className="text-slate-400 block text-[10px]">Nome do Guia:</span>
                            <strong className="text-slate-900">{selectedReg.guideName || '-'}</strong>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px]">CPF do Guia:</span>
                            <strong className="font-mono">{selectedReg.guideCpf ? formatCPF(selectedReg.guideCpf) : '-'}</strong>
                          </div>
                          <div>
                            <span className="text-slate-400 block text-[10px]">Camiseta do Guia:</span>
                            <strong className="text-orange-600 font-black">Tamanho {selectedReg.guideShirtSize || '-'}</strong>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="p-2.5 bg-purple-100/70 rounded-lg text-purple-900 text-[11px]">
                      📋 <strong>Regulamento PCD:</strong> Conferir laudo comprobatório com CID ou CIPTEA na entrega do kit.
                      {selectedReg.hasGuide && ' Entregar 2 camisetas oficiais (Atleta + Guia) e 2 números de peito.'}
                    </div>
                  </div>
                ) : selectedReg.originType === 'CASA' ? (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-white/70 p-3 rounded-lg border border-orange-200/80">
                      <div>
                        <span className="text-slate-400 block text-[10px]">Vínculo Regimental:</span>
                        <strong className="text-orange-950 font-bold">
                          {selectedReg.casaProofType ? casaProofLabels[selectedReg.casaProofType] : 'Casa'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Conferência Documental:</span>
                        <strong className={`font-bold ${
                          selectedReg.documentVerificationStatus === 'APROVADO'
                            ? 'text-emerald-700'
                            : selectedReg.documentVerificationStatus === 'PENDENTE_COMPLEMENTACAO'
                            ? 'text-amber-700'
                            : 'text-slate-700'
                        }`}>
                          {selectedReg.documentVerificationStatus || 'Pendente'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Servidor Responsável:</span>
                        <strong className="text-slate-900 font-bold">
                          {selectedReg.attendantName || selectedReg.documentCheckedBy || 'Atendimento Presencial'}
                        </strong>
                      </div>
                      {selectedReg.documentTypePresented && (
                        <div className="col-span-2">
                          <span className="text-slate-400 block text-[10px]">Documento Apresentado:</span>
                          <span className="text-slate-800 font-medium">{selectedReg.documentTypePresented}</span>
                        </div>
                      )}
                      {selectedReg.documentCheckedAt && (
                        <div>
                          <span className="text-slate-400 block text-[10px]">Data da Conferência:</span>
                          <span className="text-slate-800 font-medium">{formatDateTimeBR(selectedReg.documentCheckedAt)}</span>
                        </div>
                      )}
                    </div>

                    {selectedReg.documentVerificationNotes && (
                      <div className="bg-white/90 p-2.5 rounded-lg border border-orange-200 text-[11px] text-slate-700">
                        <strong className="text-orange-900 block text-[10px] uppercase">Observações Internas da Conferência:</strong>
                        <span>{selectedReg.documentVerificationNotes}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        onClick={() => onUpdateStatus(selectedReg.id, 'IN_REVIEW', 'Colocado em análise para validação de residência')}
                        className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-800 rounded-lg font-bold text-xs transition"
                      >
                        Marcar para Auditoria
                      </button>
                      <button
                        onClick={() => onUpdateStatus(selectedReg.id, 'CONFIRMED', 'Comprovação validada pelo organizador')}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs transition"
                      >
                        Homologar Categoria Casa
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-600 text-xs">
                    Atleta inscrito na categoria <strong>Visitante</strong> via canal <strong>Online</strong>. Não requer comprovação de vínculo com Lajes Pintadas/RN.
                  </p>
                )}
              </div>

              {/* Financial & Online Gateway Section */}
              <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-3">
                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Situação Financeira & Pagamento Online
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-slate-400 block text-[11px]">Valor Base:</span>
                    <span className="font-semibold text-slate-800">
                      {((selectedReg.baseAmountCents || 5000) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Taxa de Serviço:</span>
                    <span className="font-semibold text-slate-800">
                      {(selectedReg.processingFeeCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Total Cobrado:</span>
                    <span className="font-bold text-orange-600">
                      {(selectedReg.totalAmountCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">ID da Cobrança:</span>
                    <span className="font-mono text-slate-700">{selectedReg.asaasPaymentId || 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Status Financeiro:</span>
                    <span className="font-bold text-emerald-700">{selectedReg.financialStatus}</span>
                  </div>
                  {selectedReg.paidAt && (
                    <div>
                      <span className="text-slate-400 block text-[11px]">Data de Confirmação:</span>
                      <span className="font-semibold text-slate-800">{new Date(selectedReg.paidAt).toLocaleString('pt-BR')}</span>
                    </div>
                  )}
                </div>

                <div className="pt-2 flex flex-wrap gap-2">
                  {selectedReg.asaasInvoiceUrl && (
                    <a
                      href={selectedReg.asaasInvoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 rounded-lg text-xs font-bold transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Abrir Fatura Online</span>
                    </a>
                  )}

                  <button
                    onClick={() => handleReconcile(selectedReg.id)}
                    disabled={isReconciling || selectedReg.status === 'CONFIRMED'}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                      selectedReg.status === 'CONFIRMED'
                        ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                    }`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isReconciling ? 'animate-spin' : ''}`} />
                    <span>{selectedReg.status === 'CONFIRMED' ? 'Já Confirmada no Sistema' : 'Simular Confirmação de Pagamento'}</span>
                  </button>
                </div>
              </div>

              {/* Reissue Access Code Section */}
              <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Key className="w-4 h-4 text-orange-600" />
                    Reemissão de Código de Acesso
                  </h4>
                  <span className="text-[11px] text-slate-400">
                    Invalida o código anterior do atleta
                  </span>
                </div>

                {reissuedCodeResult ? (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center space-y-2">
                    <p className="text-xs text-emerald-800 font-semibold">
                      Novo código de acesso exclusivo gerado:
                    </p>
                    <div className="text-2xl font-mono font-black text-emerald-700 tracking-widest">
                      {reissuedCodeResult}
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
                      <button
                        type="button"
                        onClick={copyReissuedCode}
                        className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition"
                      >
                        {codeCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{codeCopied ? 'Código Copiado!' : 'Copiar Código'}</span>
                      </button>

                      {selectedReg.athlete?.email && (
                        <button
                          type="button"
                          onClick={handleSendEmailCode}
                          disabled={isSendingEmail}
                          className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition disabled:opacity-50"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          <span>{isSendingEmail ? 'Enviando...' : emailSentSuccess ? 'E-mail Enviado!' : 'Enviar por E-mail ao Atleta'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleReissueSubmit} className="space-y-2">
                    <input
                      type="text"
                      value={reissueReason}
                      onChange={(e) => setReissueReason(e.target.value)}
                      placeholder="Motivo da reemissão (ex: Atleta perdeu comprovante inicial)..."
                      required
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500 font-medium"
                    />
                    <button
                      type="submit"
                      disabled={isReissuing}
                      className="w-full py-2 bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs rounded-lg transition flex items-center justify-center gap-1.5 shadow-sm"
                    >
                      <Key className="w-3.5 h-3.5" />
                      <span>{isReissuing ? 'Gerando novo código...' : 'Gerar Novo Código de Acesso e Invalidar Anterior'}</span>
                    </button>
                  </form>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-slate-100 px-6 py-3 border-t border-slate-200 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  const target = selectedReg;
                  setSelectedReg(null);
                  handleStartEdit(target);
                }}
                className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Editar Inscrição Completa</span>
              </button>

              <button
                onClick={() => setSelectedReg(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition"
              >
                Fechar Detalhes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Complete Edit Registration Modal (Admin & Atendimento) */}
      {editingReg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="relative w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-8 animate-in fade-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-slate-900 to-slate-800 text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center font-black shadow-md">
                  <Edit3 className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-bold text-amber-300 bg-amber-950/60 px-2 py-0.5 rounded border border-amber-500/40">
                      {editingReg.protocol}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/10 text-slate-200 border border-white/10">
                      Edição e Correção Cadastral
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-white mt-0.5">
                    Editar Inscrição: {editingReg.athlete?.fullName}
                  </h3>
                </div>
              </div>
              <button
                onClick={() => setEditingReg(null)}
                className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSaveEdit}>
              <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
                {editModalError && (
                  <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-red-700 text-xs font-semibold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{editModalError}</span>
                  </div>
                )}

                {/* Section 1: Sexo e Origem/Modalidade da Prova (Destaque Principal de Correção) */}
                <div className="bg-amber-50/60 rounded-2xl p-4 border border-amber-200 space-y-3.5">
                  <div className="flex items-center justify-between pb-2 border-b border-amber-200/70">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-600" />
                      <h4 className="text-xs font-bold text-amber-950 uppercase tracking-wider">
                        1. Sexo & Modalidade da Prova (Sincronização Oficial)
                      </h4>
                    </div>
                    <span className="text-[10px] text-amber-800 font-semibold bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                      Classificação Oficial 5 km
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Seletor de Sexo / Gênero */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1.5">
                        Sexo do Atleta (Masculino / Feminino)
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const newGender = 'MASCULINO';
                            setEditFormData((prev) => ({
                              ...prev,
                              gender: newGender,
                              category: updateEditFormCategory(newGender, prev.originType, prev.isPcd),
                            }));
                          }}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition ${
                            editFormData.gender === 'MASCULINO'
                              ? 'bg-blue-600 border-blue-600 text-white shadow-sm ring-2 ring-blue-500/30'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-blue-50/50'
                          }`}
                        >
                          <span className="text-sm font-black">♂</span>
                          <span>Masculino</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const newGender = 'FEMININO';
                            setEditFormData((prev) => ({
                              ...prev,
                              gender: newGender,
                              category: updateEditFormCategory(newGender, prev.originType, prev.isPcd),
                            }));
                          }}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition ${
                            editFormData.gender === 'FEMININO'
                              ? 'bg-pink-600 border-pink-600 text-white shadow-sm ring-2 ring-pink-500/30'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-pink-50/50'
                          }`}
                        >
                          <span className="text-sm font-black">♀</span>
                          <span>Feminino</span>
                        </button>
                      </div>
                    </div>

                    {/* Seletor de Origem Municipal */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 uppercase mb-1.5">
                        Origem / Vínculo da Inscrição
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const newOrigin = 'CASA';
                            setEditFormData((prev) => ({
                              ...prev,
                              originType: newOrigin,
                              category: updateEditFormCategory(prev.gender, newOrigin, prev.isPcd),
                            }));
                          }}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                            editFormData.originType === 'CASA'
                              ? 'bg-orange-600 border-orange-600 text-white shadow-sm ring-2 ring-orange-500/30'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-orange-50/50'
                          }`}
                        >
                          <Building2 className="w-3.5 h-3.5" />
                          <span>Local</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const newOrigin = 'VISITANTE';
                            setEditFormData((prev) => ({
                              ...prev,
                              originType: newOrigin,
                              category: updateEditFormCategory(prev.gender, newOrigin, prev.isPcd),
                            }));
                          }}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                            editFormData.originType === 'VISITANTE'
                              ? 'bg-sky-600 border-sky-600 text-white shadow-sm ring-2 ring-sky-500/30'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-sky-50/50'
                          }`}
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Visitante</span>
                        </button>
                      </div>
                    </div>

                    {/* Comprovação de Vínculo Local */}
                    {editFormData.originType === 'CASA' && (
                      <div className="sm:col-span-2 pt-1">
                        <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                          Tipo de Comprovação de Vínculo Local (Lajes Pintadas)
                        </label>
                        <select
                          value={editFormData.casaProofType}
                          onChange={(e) => setEditFormData({ ...editFormData, casaProofType: e.target.value as any })}
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                        >
                          <option value="">Não especificado</option>
                          <option value="NATURAL">Natural de Lajes Pintadas/RN (Certidão de Nascimento / RG)</option>
                          <option value="RESIDENTE">Residente / Morador Atual (Comprovante Residência / Título)</option>
                          <option value="NATURAL_E_RESIDENTE">Natural e Residente Atual</option>
                        </select>
                      </div>
                    )}

                    {/* Banner de Categoria Resultante */}
                    <div className="sm:col-span-2 p-3 bg-white border border-amber-300 rounded-xl flex items-center justify-between text-xs shadow-2xs">
                      <div className="flex items-center gap-2 text-slate-800">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>
                          Categoria Homologada: <strong className="text-orange-700 underline decoration-orange-400">{categoryLabels[editFormData.category] || editFormData.category}</strong> ({editFormData.gender === 'FEMININO' ? 'Feminino' : 'Masculino'} • 5 km)
                        </span>
                      </div>
                      <span className="text-[10px] text-emerald-800 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                        ✓ 100% Sincronizado
                      </span>
                    </div>
                  </div>
                </div>

                {/* Section 2: Categoria Especial PCD (Pessoa com Deficiência) & Guia */}
                <div className="p-4 bg-purple-50/70 border border-purple-200 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <Accessibility className="w-5 h-5 text-purple-700 shrink-0" />
                      <div>
                        <span className="text-xs font-bold text-purple-950 block">Atleta PCD (Pessoa com Deficiência)</span>
                        <span className="text-[11px] text-purple-700">Enquadramento especial e suporte opcional a atleta-guia</span>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={editFormData.isPcd}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setEditFormData((prev) => ({
                          ...prev,
                          isPcd: checked,
                          category: updateEditFormCategory(prev.gender, prev.originType, checked),
                        }));
                      }}
                      className="w-5 h-5 text-purple-600 rounded border-purple-300 focus:ring-purple-500 cursor-pointer"
                    />
                  </div>

                  {editFormData.isPcd && (
                    <div className="pt-2 border-t border-purple-200/80 space-y-3 animate-in fade-in duration-150">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] font-bold text-purple-900 uppercase mb-1">Tipo de Deficiência</label>
                          <select
                            value={editFormData.pcdType}
                            onChange={(e) => setEditFormData({ ...editFormData, pcdType: e.target.value as PcdType })}
                            className="w-full px-3 py-2 bg-white border border-purple-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500"
                          >
                            <option value="VISUAL">Visual (Baixa Visão / Cegueira)</option>
                            <option value="FISICA">Física / Motora</option>
                            <option value="AUDITIVA">Auditiva / Surdez</option>
                            <option value="INTELECTUAL">Intelectual / Cognitiva</option>
                            <option value="OUTRA">Outra / Múltipla</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-purple-900 uppercase mb-1">CID / Laudo Médico</label>
                          <input
                            type="text"
                            value={editFormData.pcdCid}
                            onChange={(e) => setEditFormData({ ...editFormData, pcdCid: e.target.value })}
                            placeholder="Ex: CID H54 ou laudo apresentado"
                            className="w-full px-3 py-2 bg-white border border-purple-200 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500"
                          />
                        </div>
                      </div>

                      <div className="pt-2 border-t border-purple-200/60">
                        <div className="flex items-center gap-2 mb-2">
                          <input
                            type="checkbox"
                            id="editHasGuide"
                            checked={editFormData.hasGuide}
                            onChange={(e) => setEditFormData({ ...editFormData, hasGuide: e.target.checked })}
                            className="w-4 h-4 text-purple-600 rounded border-purple-300 focus:ring-purple-500 cursor-pointer"
                          />
                          <label htmlFor="editHasGuide" className="text-xs font-bold text-purple-950 cursor-pointer flex items-center gap-1.5">
                            <HeartHandshake className="w-3.5 h-3.5 text-purple-600" />
                            <span>Atleta necessita de Atleta-Guia Oficial</span>
                          </label>
                        </div>

                        {editFormData.hasGuide && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 p-3 bg-purple-100/60 rounded-xl border border-purple-200">
                            <div className="sm:col-span-2">
                              <label className="block text-[10px] font-bold text-purple-900 uppercase mb-1">Nome Completo do Guia</label>
                              <input
                                type="text"
                                value={editFormData.guideName}
                                onChange={(e) => setEditFormData({ ...editFormData, guideName: e.target.value })}
                                placeholder="Nome do atleta-guia"
                                className="w-full px-2.5 py-1.5 bg-white border border-purple-200 rounded-lg text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-purple-900 uppercase mb-1">CPF do Guia</label>
                              <input
                                type="text"
                                value={formatCPF(editFormData.guideCpf)}
                                onChange={(e) => setEditFormData({ ...editFormData, guideCpf: e.target.value.replace(/\D/g, '') })}
                                placeholder="000.000.000-00"
                                className="w-full px-2.5 py-1.5 bg-white border border-purple-200 rounded-lg text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-purple-900 uppercase mb-1">Camisa do Guia</label>
                              <select
                                value={editFormData.guideShirtSize}
                                onChange={(e) => setEditFormData({ ...editFormData, guideShirtSize: e.target.value as ShirtSize })}
                                className="w-full px-2.5 py-1.5 bg-white border border-purple-200 rounded-lg text-xs font-bold text-purple-900"
                              >
                                {(['PP', 'P', 'M', 'G', 'GG', 'XG'] as ShirtSize[]).map((sz) => (
                                  <option key={sz} value={sz}>Tamanho {sz}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Section 3: Camisa Oficial do Atleta */}
                <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200 space-y-3">
                  <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
                    <Shirt className="w-4 h-4 text-orange-600" />
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      3. Tamanho da Camisa Oficial do Atleta
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                        Selecione o Tamanho Solicitado
                      </label>
                      <select
                        value={editFormData.shirtSize}
                        onChange={(e) => setEditFormData({ ...editFormData, shirtSize: e.target.value as ShirtSize })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-black text-orange-600 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      >
                        {(['PP', 'P', 'M', 'G', 'GG', 'XG'] as ShirtSize[]).map((sz) => {
                          const stockItem = shirts.find((s) => s.size === sz);
                          const avail = stockItem ? stockItem.availableStock : '-';
                          return (
                            <option key={sz} value={sz}>
                              Tamanho {sz} (Estoque Disponível: {avail})
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <div className="text-[11px] text-slate-500 bg-white p-2.5 rounded-xl border border-slate-200">
                      💡 <strong>Ajuste Automático:</strong> Caso o atleta solicite troca de tamanho, a demanda de camisas é recalculada atomicamente no banco de dados.
                    </div>
                  </div>
                </div>

                {/* Section 4: Dados Cadastrais Pessoais */}
                <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200 space-y-3">
                  <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
                    <UserCheck className="w-4 h-4 text-orange-600" />
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      4. Dados Cadastrais do Atleta (Tabela Athletes)
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Nome Completo</label>
                      <input
                        type="text"
                        required
                        value={editFormData.fullName}
                        onChange={(e) => setEditFormData({ ...editFormData, fullName: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">CPF</label>
                      <input
                        type="text"
                        required
                        value={formatCPF(editFormData.cpf)}
                        onChange={(e) => setEditFormData({ ...editFormData, cpf: e.target.value.replace(/\D/g, '') })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Data de Nascimento</label>
                      <input
                        type="date"
                        required
                        value={editFormData.birthDate}
                        onChange={(e) => setEditFormData({ ...editFormData, birthDate: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Telefone / WhatsApp</label>
                      <input
                        type="text"
                        required
                        value={maskPhone(editFormData.phone)}
                        onChange={(e) => setEditFormData({ ...editFormData, phone: maskPhone(e.target.value) })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">E-mail</label>
                      <input
                        type="email"
                        required
                        value={editFormData.email}
                        onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Cidade</label>
                      <input
                        type="text"
                        required
                        value={editFormData.city}
                        onChange={(e) => setEditFormData({ ...editFormData, city: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">UF (Estado)</label>
                      <input
                        type="text"
                        maxLength={2}
                        required
                        value={editFormData.state}
                        onChange={(e) => setEditFormData({ ...editFormData, state: e.target.value.toUpperCase() })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Equipe / Assessoria</label>
                      <input
                        type="text"
                        value={editFormData.team}
                        onChange={(e) => setEditFormData({ ...editFormData, team: e.target.value })}
                        placeholder="Ex: Lajes Runners"
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Section 5: Situação da Inscrição, Pagamento & Kit */}
                <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200 space-y-3">
                  <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
                    <CheckCircle className="w-4 h-4 text-emerald-600" />
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      5. Situação da Inscrição, Pagamento & Kit
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Situação da Inscrição</label>
                      <select
                        value={editFormData.status}
                        onChange={(e) => setEditFormData({ ...editFormData, status: e.target.value as RegistrationStatus })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      >
                        <option value="CONFIRMED">CONFIRMED (Confirmada / Paga)</option>
                        <option value="RESERVED">RESERVED (Pendente de Pagamento)</option>
                        <option value="IN_REVIEW">IN_REVIEW (Em Auditoria)</option>
                        <option value="CANCELLED">CANCELLED (Cancelada / Vaga Devolvida)</option>
                        <option value="REFUNDED">REFUNDED (Reembolsada)</option>
                        <option value="EXPIRED">EXPIRED (Expirada)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Status Financeiro</label>
                      <select
                        value={editFormData.financialStatus}
                        onChange={(e) => setEditFormData({ ...editFormData, financialStatus: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      >
                        <option value="CONFIRMED">CONFIRMED (Compensado)</option>
                        <option value="RECEIVED">RECEIVED (Recebido)</option>
                        <option value="PENDING">PENDING (Aguardando)</option>
                        <option value="FAILED">FAILED (Falhou)</option>
                        <option value="REFUNDED">REFUNDED (Estornado)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Conferência Documento</label>
                      <select
                        value={editFormData.documentVerificationStatus}
                        onChange={(e) => setEditFormData({ ...editFormData, documentVerificationStatus: e.target.value })}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      >
                        <option value="APROVADO">APROVADO</option>
                        <option value="PENDENTE">PENDENTE</option>
                        <option value="PENDENTE_COMPLEMENTACAO">PENDENTE DE COMPLEMENTAÇÃO</option>
                        <option value="REJEITADO">REJEITADO</option>
                      </select>
                    </div>

                    <div className="sm:col-span-3 flex items-center gap-3 p-3 bg-white border border-slate-200 rounded-xl">
                      <input
                        type="checkbox"
                        id="kitDeliveredCheck"
                        checked={editFormData.kitDelivered}
                        onChange={(e) => setEditFormData({ ...editFormData, kitDelivered: e.target.checked })}
                        className="w-4 h-4 text-orange-600 rounded border-slate-300 focus:ring-orange-500 cursor-pointer"
                      />
                      <label htmlFor="kitDeliveredCheck" className="text-xs font-bold text-slate-800 cursor-pointer">
                        Kit Oficial do Atleta já foi entregue (Camisa + Número de Peito + Chip)
                      </label>
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Anotações / Observações Administrativas</label>
                      <input
                        type="text"
                        value={editFormData.kitNotes}
                        onChange={(e) => setEditFormData({ ...editFormData, kitNotes: e.target.value })}
                        placeholder="Ex: Atleta solicitou alteração de sexo/tamanho; solicitação atendida."
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Section 6: Notificação por E-mail coerente com a situação selecionada */}
                {(() => {
                  const isCancelEdit = ['CANCELLED', 'REFUNDED', 'EXPIRED'].includes(editFormData.status);
                  const isInReviewEdit = editFormData.status === 'IN_REVIEW';
                  const isReservedEdit = editFormData.status === 'RESERVED';
                  const boxClasses = isCancelEdit
                    ? 'bg-rose-50 border-rose-200'
                    : isInReviewEdit
                      ? 'bg-amber-50 border-amber-200'
                      : 'bg-sky-50 border-sky-200';
                  const iconClasses = isCancelEdit
                    ? 'text-rose-600'
                    : isInReviewEdit
                      ? 'text-amber-600'
                      : 'text-sky-600';
                  const titleClasses = isCancelEdit
                    ? 'text-rose-950'
                    : isInReviewEdit
                      ? 'text-amber-950'
                      : 'text-sky-950';
                  const subClasses = isCancelEdit
                    ? 'text-rose-800'
                    : isInReviewEdit
                      ? 'text-amber-800'
                      : 'text-sky-700';

                  return (
                    <div className={`p-4 border rounded-2xl flex items-center justify-between gap-3 ${boxClasses}`}>
                      <div className="flex items-center gap-3">
                        <Mail className={`w-5 h-5 shrink-0 ${iconClasses}`} />
                        <div>
                          <div className={`font-bold text-xs ${titleClasses}`}>
                            {isCancelEdit
                              ? 'Enviar e-mail de cancelamento de vaga ao atleta'
                              : isInReviewEdit
                                ? 'Comprovante de confirmação bloqueado enquanto Em Auditoria'
                                : isReservedEdit
                                  ? 'Enviar e-mail atualizado de pré-reserva ao atleta'
                                  : 'Enviar e-mail com os dados corrigidos ao atleta'}
                          </div>
                          <div className={`text-[11px] ${subClasses}`}>
                            {isCancelEdit ? (
                              <>
                                Dispara comunicado oficial informando o cancelamento da inscrição, devolução da vaga e anulação do comprovante anterior para <strong>{editFormData.email || 'o atleta'}</strong>.
                              </>
                            ) : isInReviewEdit ? (
                              <>Nenhum comprovante com QR Code será disparado enquanto a situação estiver como Em Auditoria.</>
                            ) : isReservedEdit ? (
                              <>
                                Dispara e-mail de pré-reserva (aguardando pagamento) atualizado com protocolo e código de acesso para <strong>{editFormData.email || 'o atleta'}</strong>.
                              </>
                            ) : (
                              <>
                                Dispara e-mail de confirmação atualizado com protocolo, código de acesso, sexo, categoria e camisa para <strong>{editFormData.email || 'o atleta'}</strong>.
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={isInReviewEdit ? false : editFormData.sendNotificationEmail}
                        disabled={isInReviewEdit}
                        onChange={(e) => setEditFormData({ ...editFormData, sendNotificationEmail: e.target.checked })}
                        className="w-5 h-5 text-sky-600 rounded border-sky-300 focus:ring-sky-500 cursor-pointer disabled:opacity-40"
                      />
                    </div>
                  );
                })()}
              </div>

              {/* Modal Footer */}
              <div className="bg-slate-100 px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingReg(null)}
                  disabled={isSavingEdit}
                  className="px-4 py-2 border border-slate-300 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-6 py-2.5 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white font-bold text-xs rounded-xl shadow-md transition flex items-center gap-2 disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  <span>{isSavingEdit ? 'Salvando no Banco...' : 'Salvar Alterações'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
