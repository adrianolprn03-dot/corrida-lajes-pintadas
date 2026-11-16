// ==============================================================================
// UTILITÁRIO DE EXPORTAÇÃO CSV E EXCEL COM PROTEÇÃO CONTRA INJEÇÃO DE FÓRMULAS
// ==============================================================================
// Medida de segurança: Previne CSV/Formula Injection (CWE-1236)
// Qualquer campo textual iniciando por '=', '+', '-', '@', '\t', '\r' tem
// uma aspa simples "'" adicionada no início para forçar o Excel a tratar como texto puro.
// ==============================================================================

import * as XLSX from 'xlsx';
import { Registration, ShirtInventoryItem, ShirtSize } from '../types';
import { formatCentsToBRL } from './pricing';
import { formatCPF, formatPhone, formatDateBR, formatDateTimeBR } from './masks';
import { extractBibNumber, calculateAthleteAge } from './kitQr';

export function sanitizeFormulaInjection(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value).trim();

  // Se o valor começar com caracteres que desencadeiam execução de fórmula no Excel
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function extractPcdMetaFromNotes(kitNotes?: string | null): {
  isPcd?: boolean;
  pcdType?: string;
  pcdCid?: string;
  hasGuide?: boolean;
  guideName?: string;
  guideCpf?: string;
  guidePhone?: string;
  guideShirtSize?: ShirtSize;
} | null {
  if (!kitNotes || typeof kitNotes !== 'string') return null;
  const match = kitNotes.match(/PCD_META:(\{.*?\})/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

export function resolveAthleteGenderLabel(r: Registration): 'Masculino' | 'Feminino' {
  const rawGender = (r.gender || '').toUpperCase();
  if (rawGender === 'FEMININO' || r.category?.includes('FEMININO')) {
    return 'Feminino';
  }
  return 'Masculino';
}

export function resolveCategoryLabel(r: Registration, isPcd: boolean): string {
  const genderLabel = resolveAthleteGenderLabel(r);
  if (isPcd || r.originType === 'PCD' || r.category?.startsWith('PCD_')) {
    return `PCD ${genderLabel}`;
  }
  const isLocal =
    r.originType === 'CASA' ||
    r.originType === 'LOCAL' ||
    r.category?.startsWith('CASA') ||
    r.category?.startsWith('LOCAL');
  if (isLocal) {
    return `Local ${genderLabel} (Casa)`;
  }
  return `Visitante ${genderLabel}`;
}

export function resolveStatusLabel(status: string): string {
  switch (status) {
    case 'CONFIRMED':
      return 'Confirmada (Paga)';
    case 'RESERVED':
      return 'Reservada (Aguard. Pagamento)';
    case 'IN_REVIEW':
      return 'Em Auditoria';
    case 'CANCELLED':
      return 'Cancelada';
    case 'EXPIRED':
      return 'Expirada';
    case 'REFUNDED':
      return 'Reembolsada';
    default:
      return status;
  }
}

export function resolveFinancialStatusLabel(fs: string): string {
  switch (fs) {
    case 'CONFIRMED':
    case 'RECEIVED':
      return 'Pago / Quitado';
    case 'PENDING':
      return 'Aguardando Pagamento';
    case 'IN_ANALYSIS':
      return 'Em Análise';
    case 'REFUNDED':
      return 'Reembolsado';
    case 'OVERDUE':
      return 'Vencido';
    case 'FAILED':
      return 'Falhou';
    default:
      return fs || '-';
  }
}

export function resolvePaymentMethodLabel(pm?: string): string {
  if (pm === 'PIX') return 'Pix';
  if (pm === 'CREDIT_CARD') return 'Cartão de Crédito';
  return pm || '-';
}

function autoFitColumns(rows: Record<string, any>[], worksheet: XLSX.WorkSheet): void {
  if (!rows || rows.length === 0) return;
  const keys = Object.keys(rows[0]);
  worksheet['!cols'] = keys.map((key) => {
    let maxLen = key.length;
    for (const row of rows) {
      const cellVal = row[key] !== null && row[key] !== undefined ? String(row[key]) : '';
      if (cellVal.length > maxLen) {
        maxLen = cellVal.length;
      }
    }
    return { wch: Math.min(Math.max(maxLen + 3, 11), 44) };
  });
}

export interface ExportRow {
  'Nº': number;
  Protocolo: string;
  Atleta: string;
  CPF: string;
  Sexo: string;
  'Tamanho da Camisa': string;
  'Data Nasc.': string;
  Idade: string;
  Categoria: string;
  Origem: string;
  'Situação Inscrição': string;
  'Status Financeiro': string;
  Pagamento: string;
  'Valor Total': string;
  WhatsApp: string;
  Email: string;
  Cidade: string;
  UF: string;
  Equipe: string;
  Canal: string;
  'PCD / Inclusão': string;
  'Tipo PCD / CID': string;
  'Atleta-Guia': string;
  'Camisa do Guia': string;
  'Nº de Peito': string;
  'Kit Entregue': string;
  'Data Entrega Kit': string;
  'Entregue Por': string;
  'Vínculo Local': string;
  'Conferência Documental': string;
  'Servidor Atendente': string;
  'Data Inscrição': string;
  'ID Asaas': string;
}

export function prepareRegistrationsForExport(registrations: Registration[]): ExportRow[] {
  return registrations.map((r, index) => {
    const athlete = r.athlete;
    const pcdMeta = extractPcdMetaFromNotes(r.kitNotes);
    const isPcd = Boolean(
      r.isPcd ||
      pcdMeta?.isPcd ||
      r.originType === 'PCD' ||
      r.category?.startsWith('PCD_')
    );
    const hasGuide = Boolean(r.hasGuide ?? pcdMeta?.hasGuide);
    const guideName = r.guideName || pcdMeta?.guideName || '';
    const guideShirt = r.guideShirtSize || pcdMeta?.guideShirtSize || '';
    const pcdType = r.pcdType || pcdMeta?.pcdType || '';
    const pcdCid = r.pcdCid || pcdMeta?.pcdCid || '';

    const age = calculateAthleteAge(athlete?.birthDate);
    const genderLabel = resolveAthleteGenderLabel(r);
    const categoryLabel = resolveCategoryLabel(r, isPcd);
    const isLocal =
      r.originType === 'CASA' ||
      r.originType === 'LOCAL' ||
      r.category?.startsWith('CASA') ||
      r.category?.startsWith('LOCAL');

    const bib = extractBibNumber(r.kitNotes);

    return {
      'Nº': index + 1,
      Protocolo: sanitizeFormulaInjection(r.protocol),
      Atleta: sanitizeFormulaInjection(athlete?.fullName || 'N/A'),
      CPF: sanitizeFormulaInjection(athlete?.cpf ? formatCPF(athlete.cpf) : 'N/A'),
      Sexo: sanitizeFormulaInjection(genderLabel),
      'Tamanho da Camisa': sanitizeFormulaInjection(r.shirtSize || 'M'),
      'Data Nasc.': sanitizeFormulaInjection(formatDateBR(athlete?.birthDate)),
      Idade: sanitizeFormulaInjection(age !== null ? `${age} anos` : '-'),
      Categoria: sanitizeFormulaInjection(categoryLabel),
      Origem: sanitizeFormulaInjection(isPcd ? 'PCD / Inclusão' : isLocal ? 'Local (Casa)' : 'Visitante'),
      'Situação Inscrição': sanitizeFormulaInjection(resolveStatusLabel(r.status)),
      'Status Financeiro': sanitizeFormulaInjection(resolveFinancialStatusLabel(r.financialStatus)),
      Pagamento: sanitizeFormulaInjection(resolvePaymentMethodLabel(r.paymentMethod)),
      'Valor Total': sanitizeFormulaInjection(formatCentsToBRL(r.totalAmountCents)),
      WhatsApp: sanitizeFormulaInjection(athlete?.phone ? formatPhone(athlete.phone) : 'N/A'),
      Email: sanitizeFormulaInjection(athlete?.email || 'N/A'),
      Cidade: sanitizeFormulaInjection(athlete?.city || 'N/A'),
      UF: sanitizeFormulaInjection(athlete?.state || 'N/A'),
      Equipe: sanitizeFormulaInjection(athlete?.team || '-'),
      Canal: sanitizeFormulaInjection(r.channel === 'PRESENCIAL_PREFEITURA' ? 'Presencial — Prefeitura' : 'Online'),
      'PCD / Inclusão': sanitizeFormulaInjection(isPcd ? 'SIM' : 'NÃO'),
      'Tipo PCD / CID': sanitizeFormulaInjection(isPcd ? `${pcdType}${pcdCid ? ` (CID: ${pcdCid})` : ''}` : '-'),
      'Atleta-Guia': sanitizeFormulaInjection(hasGuide && guideName ? guideName : '-'),
      'Camisa do Guia': sanitizeFormulaInjection(hasGuide && guideShirt ? guideShirt : '-'),
      'Nº de Peito': sanitizeFormulaInjection(bib || '-'),
      'Kit Entregue': sanitizeFormulaInjection(r.kitDelivered ? 'SIM' : 'NÃO'),
      'Data Entrega Kit': sanitizeFormulaInjection(r.kitDeliveredAt ? formatDateTimeBR(r.kitDeliveredAt) : '-'),
      'Entregue Por': sanitizeFormulaInjection(r.kitDeliveredBy || '-'),
      'Vínculo Local': sanitizeFormulaInjection(r.casaProofType || '-'),
      'Conferência Documental': sanitizeFormulaInjection(
        r.documentVerificationStatus || (isLocal ? 'APROVADO' : 'N/A')
      ),
      'Servidor Atendente': sanitizeFormulaInjection(r.attendantName || r.documentCheckedBy || '-'),
      'Data Inscrição': sanitizeFormulaInjection(formatDateTimeBR(r.createdAt)),
      'ID Asaas': sanitizeFormulaInjection(r.asaasPaymentId || '-'),
    };
  });
}

// Constrói os dados de resumo de camisas por tamanho e sexo
export function buildShirtSummaryRows(registrations: Registration[]) {
  const sizesOrder: ShirtSize[] = ['PP', 'P', 'M', 'G', 'GG', 'XG'];
  const nowMs = Date.now();

  const rows = sizesOrder.map((sz) => {
    let confMasc = 0;
    let confFem = 0;
    let confGuide = 0;
    let resMasc = 0;
    let resFem = 0;
    let resGuide = 0;
    let localConf = 0;
    let visitorConf = 0;
    let delivered = 0;

    for (const reg of registrations) {
      const pcdMeta = extractPcdMetaFromNotes(reg.kitNotes);
      const hasGuide = Boolean(reg.hasGuide ?? pcdMeta?.hasGuide);
      const guideSize = reg.guideShirtSize || pcdMeta?.guideShirtSize;
      const isFem = resolveAthleteGenderLabel(reg) === 'Feminino';
      const isLocal =
        reg.originType === 'CASA' ||
        reg.originType === 'LOCAL' ||
        reg.category?.startsWith('CASA') ||
        reg.category?.startsWith('LOCAL');

      const isConf = reg.status === 'CONFIRMED';
      const isRes =
        reg.status === 'RESERVED' &&
        (!reg.reservationExpiresAt || new Date(reg.reservationExpiresAt).getTime() > nowMs);

      if (reg.shirtSize === sz) {
        if (isConf) {
          if (isFem) confFem++;
          else confMasc++;
          if (isLocal) localConf++;
          else visitorConf++;
          if (reg.kitDelivered) delivered++;
        } else if (isRes) {
          if (isFem) resFem++;
          else resMasc++;
        }
      }

      if (hasGuide && guideSize === sz) {
        if (isConf) {
          confGuide++;
          if (isLocal) localConf++;
          else visitorConf++;
          if (reg.kitDelivered) delivered++;
        } else if (isRes) {
          resGuide++;
        }
      }
    }

    const totalConfirmed = confMasc + confFem + confGuide;
    const totalReserved = resMasc + resFem + resGuide;

    return {
      'Tamanho da Camisa': sz,
      'Confirmadas Masculino': confMasc,
      'Confirmadas Feminino': confFem,
      'Confirmadas Guias PCD': confGuide,
      'Total Confirmadas (Pagas)': totalConfirmed,
      'Reservadas Masculino': resMasc,
      'Reservadas Feminino': resFem,
      'Total Reservadas (Pix)': totalReserved,
      'Demanda Total (Conf. + Res.)': totalConfirmed + totalReserved,
      'Local (Casa) Confirmadas': localConf,
      'Visitante (Online) Confirmadas': visitorConf,
      'Kits Já Entregues': delivered,
      'Faltam Entregar': Math.max(0, totalConfirmed - delivered),
    };
  });

  // Linha de Total Geral
  const totalRow = {
    'Tamanho da Camisa': 'TOTAL GERAL',
    'Confirmadas Masculino': rows.reduce((a, r) => a + r['Confirmadas Masculino'], 0),
    'Confirmadas Feminino': rows.reduce((a, r) => a + r['Confirmadas Feminino'], 0),
    'Confirmadas Guias PCD': rows.reduce((a, r) => a + r['Confirmadas Guias PCD'], 0),
    'Total Confirmadas (Pagas)': rows.reduce((a, r) => a + r['Total Confirmadas (Pagas)'], 0),
    'Reservadas Masculino': rows.reduce((a, r) => a + r['Reservadas Masculino'], 0),
    'Reservadas Feminino': rows.reduce((a, r) => a + r['Reservadas Feminino'], 0),
    'Total Reservadas (Pix)': rows.reduce((a, r) => a + r['Total Reservadas (Pix)'], 0),
    'Demanda Total (Conf. + Res.)': rows.reduce((a, r) => a + r['Demanda Total (Conf. + Res.)'], 0),
    'Local (Casa) Confirmadas': rows.reduce((a, r) => a + r['Local (Casa) Confirmadas'], 0),
    'Visitante (Online) Confirmadas': rows.reduce((a, r) => a + r['Visitante (Online) Confirmadas'], 0),
    'Kits Já Entregues': rows.reduce((a, r) => a + r['Kits Já Entregues'], 0),
    'Faltam Entregar': rows.reduce((a, r) => a + r['Faltam Entregar'], 0),
  };

  return [...rows, totalRow];
}

// Constrói resumo por Categoria e Sexo
export function buildCategorySummaryRows(registrations: Registration[]) {
  const categories = [
    { key: 'LOCAL_MASC', label: 'Local Masculino (Casa)', gender: 'Masculino' },
    { key: 'LOCAL_FEM', label: 'Local Feminino (Casa)', gender: 'Feminino' },
    { key: 'VISIT_MASC', label: 'Visitante Masculino', gender: 'Masculino' },
    { key: 'VISIT_FEM', label: 'Visitante Feminino', gender: 'Feminino' },
    { key: 'PCD_MASC', label: 'PCD Masculino', gender: 'Masculino' },
    { key: 'PCD_FEM', label: 'PCD Feminino', gender: 'Feminino' },
  ];

  const rows = categories.map((cat) => {
    const matched = registrations.filter((r) => {
      const pcdMeta = extractPcdMetaFromNotes(r.kitNotes);
      const isPcd = Boolean(r.isPcd || pcdMeta?.isPcd || r.originType === 'PCD' || r.category?.startsWith('PCD_'));
      const label = resolveCategoryLabel(r, isPcd);
      return label === cat.label;
    });

    const confirmed = matched.filter((r) => r.status === 'CONFIRMED').length;
    const reserved = matched.filter((r) => r.status === 'RESERVED').length;
    const cancelled = matched.filter((r) => ['CANCELLED', 'EXPIRED', 'REFUNDED'].includes(r.status)).length;

    return {
      'Categoria / Modalidade': cat.label,
      Sexo: cat.gender,
      'Confirmadas (Pagas)': confirmed,
      'Reservadas (Pendentes)': reserved,
      'Canceladas / Expiradas': cancelled,
      'Total de Registros': matched.length,
    };
  });

  rows.push({
    'Categoria / Modalidade': 'TOTAL GERAL',
    Sexo: 'Ambos',
    'Confirmadas (Pagas)': rows.reduce((a, r) => a + r['Confirmadas (Pagas)'], 0),
    'Reservadas (Pendentes)': rows.reduce((a, r) => a + r['Reservadas (Pendentes)'], 0),
    'Canceladas / Expiradas': rows.reduce((a, r) => a + r['Canceladas / Expiradas'], 0),
    'Total de Registros': rows.reduce((a, r) => a + r['Total de Registros'], 0),
  });

  return rows;
}

export function exportToExcel(
  registrations: Registration[],
  fileNamePrefix = 'Inscricoes_Corrida_Lajes_Pintadas'
): void {
  const workbook = XLSX.utils.book_new();

  // ABA 1: Inscrições (Geral)
  const generalRows = prepareRegistrationsForExport(registrations);
  const wsGeneral = XLSX.utils.json_to_sheet(generalRows);
  autoFitColumns(generalRows, wsGeneral);
  XLSX.utils.book_append_sheet(workbook, wsGeneral, 'Inscrições (Geral)');

  // ABA 2: Confirmados (Ordem Alfabética para Cronometragem / Prova)
  const confirmedSorted = [...registrations]
    .filter((r) => r.status === 'CONFIRMED')
    .sort((a, b) => (a.athlete?.fullName || '').localeCompare(b.athlete?.fullName || ''));

  const confirmedRows = confirmedSorted.map((r, idx) => {
    const pcdMeta = extractPcdMetaFromNotes(r.kitNotes);
    const isPcd = Boolean(r.isPcd || pcdMeta?.isPcd || r.originType === 'PCD' || r.category?.startsWith('PCD_'));
    const hasGuide = Boolean(r.hasGuide ?? pcdMeta?.hasGuide);
    const guideShirt = r.guideShirtSize || pcdMeta?.guideShirtSize || '';
    const age = calculateAthleteAge(r.athlete?.birthDate);
    return {
      'Nº': idx + 1,
      Protocolo: sanitizeFormulaInjection(r.protocol),
      'Nome Completo do Atleta': sanitizeFormulaInjection(r.athlete?.fullName || ''),
      CPF: sanitizeFormulaInjection(r.athlete?.cpf ? formatCPF(r.athlete.cpf) : ''),
      Sexo: resolveAthleteGenderLabel(r),
      'Tamanho da Camisa': sanitizeFormulaInjection(r.shirtSize || 'M'),
      'Data Nasc.': sanitizeFormulaInjection(formatDateBR(r.athlete?.birthDate)),
      Idade: age !== null ? `${age} anos` : '-',
      Categoria: resolveCategoryLabel(r, isPcd),
      Cidade: sanitizeFormulaInjection(r.athlete?.city || ''),
      UF: sanitizeFormulaInjection(r.athlete?.state || ''),
      Equipe: sanitizeFormulaInjection(r.athlete?.team || '-'),
      WhatsApp: sanitizeFormulaInjection(r.athlete?.phone ? formatPhone(r.athlete.phone) : ''),
      'Camisa Guia (PCD)': hasGuide ? guideShirt || 'M' : '-',
      'Nº de Peito': sanitizeFormulaInjection(extractBibNumber(r.kitNotes) || '-'),
      'Kit Entregue': r.kitDelivered ? 'SIM' : 'NÃO',
    };
  });

  if (confirmedRows.length > 0) {
    const wsConfirmed = XLSX.utils.json_to_sheet(confirmedRows);
    autoFitColumns(confirmedRows, wsConfirmed);
    XLSX.utils.book_append_sheet(workbook, wsConfirmed, 'Confirmados (Aptos)');
  }

  // ABA 3: Resumo por Camisa e Sexo
  const shirtRows = buildShirtSummaryRows(registrations);
  const wsShirts = XLSX.utils.json_to_sheet(shirtRows);
  autoFitColumns(shirtRows, wsShirts);
  XLSX.utils.book_append_sheet(workbook, wsShirts, 'Camisas por Tamanho e Sexo');

  // ABA 4: Resumo por Categoria e Sexo
  const catRows = buildCategorySummaryRows(registrations);
  const wsCats = XLSX.utils.json_to_sheet(catRows);
  autoFitColumns(catRows, wsCats);
  XLSX.utils.book_append_sheet(workbook, wsCats, 'Resumo por Categoria');

  const dateStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${fileNamePrefix}_${dateStr}.xlsx`);
}

// ==============================================================================
// RELATÓRIO DEDICADO DO MÓDULO DE CAMISAS & KITS (EXCEL MULTI-ABAS)
// ==============================================================================
export function exportShirtsReportToExcel(
  registrations: Registration[],
  _shirts?: ShirtInventoryItem[],
  fileNamePrefix = 'Relatorio_Camisas_Kits_LajesPintadas_2026'
): void {
  const workbook = XLSX.utils.book_new();
  const sizesOrder: ShirtSize[] = ['PP', 'P', 'M', 'G', 'GG', 'XG'];

  // ABA 1: Grade Consolidada por Tamanho e Sexo (Confecção & Entrega)
  const summaryRows = buildShirtSummaryRows(registrations);
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  autoFitColumns(summaryRows, wsSummary);
  XLSX.utils.book_append_sheet(workbook, wsSummary, 'Grade por Tamanho e Sexo');

  // ABA 2: Matriz Categoria x Tamanho (Confirmadas)
  const categoryList = [
    'Local Masculino (Casa)',
    'Local Feminino (Casa)',
    'Visitante Masculino',
    'Visitante Feminino',
    'PCD Masculino',
    'PCD Feminino',
    'Guias de Atletas PCD',
  ];

  const matrixRows = categoryList.map((catLabel) => {
    const rowObj: Record<string, any> = {
      'Categoria / Grupo': catLabel,
      Sexo: catLabel.includes('Feminino') ? 'Feminino' : catLabel.includes('Masculino') ? 'Masculino' : 'Ambos',
    };
    let totalCat = 0;

    for (const sz of sizesOrder) {
      let count = 0;
      for (const r of registrations) {
        if (r.status !== 'CONFIRMED') continue;
        const pcdMeta = extractPcdMetaFromNotes(r.kitNotes);
        const isPcd = Boolean(r.isPcd || pcdMeta?.isPcd || r.originType === 'PCD' || r.category?.startsWith('PCD_'));
        const hasGuide = Boolean(r.hasGuide ?? pcdMeta?.hasGuide);
        const guideSize = r.guideShirtSize || pcdMeta?.guideShirtSize;

        if (catLabel === 'Guias de Atletas PCD') {
          if (hasGuide && guideSize === sz) count++;
        } else {
          const resolvedCat = resolveCategoryLabel(r, isPcd);
          if (resolvedCat === catLabel && r.shirtSize === sz) count++;
        }
      }
      rowObj[`Tam. ${sz}`] = count;
      totalCat += count;
    }
    rowObj['Total Confirmadas'] = totalCat;
    return rowObj;
  });

  // Linha de total da matriz
  const matrixTotal: Record<string, any> = {
    'Categoria / Grupo': 'TOTAL CONSOLIDADO',
    Sexo: '-',
  };
  for (const sz of sizesOrder) {
    matrixTotal[`Tam. ${sz}`] = matrixRows.reduce((a, r) => a + (r[`Tam. ${sz}`] || 0), 0);
  }
  matrixTotal['Total Confirmadas'] = matrixRows.reduce((a, r) => a + (r['Total Confirmadas'] || 0), 0);
  matrixRows.push(matrixTotal);

  const wsMatrix = XLSX.utils.json_to_sheet(matrixRows);
  autoFitColumns(matrixRows, wsMatrix);
  XLSX.utils.book_append_sheet(workbook, wsMatrix, 'Grade Categoria x Tamanho');

  // ABA 3: Relação Nominal por Tamanho de Camisa (Ordenada por Tamanho PP->XG e Nome)
  const nominalItems: Array<{
    sizeOrderIdx: number;
    size: ShirtSize;
    gender: string;
    role: string;
    name: string;
    cpf: string;
    protocol: string;
    category: string;
    origin: string;
    cityState: string;
    phone: string;
    status: string;
    kitDelivered: string;
    deliveredAt: string;
    deliveredBy: string;
  }> = [];

  for (const r of registrations) {
    if (r.status !== 'CONFIRMED' && r.status !== 'RESERVED') continue;
    const pcdMeta = extractPcdMetaFromNotes(r.kitNotes);
    const isPcd = Boolean(r.isPcd || pcdMeta?.isPcd || r.originType === 'PCD' || r.category?.startsWith('PCD_'));
    const hasGuide = Boolean(r.hasGuide ?? pcdMeta?.hasGuide);
    const guideName = r.guideName || pcdMeta?.guideName || 'Guia PCD';
    const guideCpf = r.guideCpf || pcdMeta?.guideCpf || '';
    const guidePhone = r.guidePhone || pcdMeta?.guidePhone || '';
    const guideSize = (r.guideShirtSize || pcdMeta?.guideShirtSize || 'M') as ShirtSize;
    const isLocal =
      r.originType === 'CASA' ||
      r.originType === 'LOCAL' ||
      r.category?.startsWith('CASA') ||
      r.category?.startsWith('LOCAL');

    const sz = (r.shirtSize || 'M') as ShirtSize;
    nominalItems.push({
      sizeOrderIdx: sizesOrder.indexOf(sz),
      size: sz,
      gender: resolveAthleteGenderLabel(r),
      role: 'Atleta Titular',
      name: r.athlete?.fullName || 'N/A',
      cpf: r.athlete?.cpf ? formatCPF(r.athlete.cpf) : 'N/A',
      protocol: r.protocol,
      category: resolveCategoryLabel(r, isPcd),
      origin: isPcd ? 'PCD / Inclusão' : isLocal ? 'Local (Casa)' : 'Visitante',
      cityState: `${r.athlete?.city || ''}/${r.athlete?.state || ''}`,
      phone: r.athlete?.phone ? formatPhone(r.athlete.phone) : '-',
      status: resolveStatusLabel(r.status),
      kitDelivered: r.kitDelivered ? 'ENTREGUE' : 'PENDENTE',
      deliveredAt: r.kitDeliveredAt ? formatDateTimeBR(r.kitDeliveredAt) : '-',
      deliveredBy: r.kitDeliveredBy || '-',
    });

    if (hasGuide) {
      nominalItems.push({
        sizeOrderIdx: sizesOrder.indexOf(guideSize),
        size: guideSize,
        gender: '-',
        role: `Atleta-Guia (Apoio de ${r.athlete?.fullName || 'PCD'})`,
        name: guideName,
        cpf: guideCpf ? formatCPF(guideCpf) : '-',
        protocol: r.protocol,
        category: 'Guia PCD (Cortesia)',
        origin: 'PCD / Inclusão',
        cityState: `${r.athlete?.city || ''}/${r.athlete?.state || ''}`,
        phone: guidePhone ? formatPhone(guidePhone) : '-',
        status: resolveStatusLabel(r.status),
        kitDelivered: r.kitDelivered ? 'ENTREGUE' : 'PENDENTE',
        deliveredAt: r.kitDeliveredAt ? formatDateTimeBR(r.kitDeliveredAt) : '-',
        deliveredBy: r.kitDeliveredBy || '-',
      });
    }
  }

  nominalItems.sort((a, b) => {
    if (a.sizeOrderIdx !== b.sizeOrderIdx) return a.sizeOrderIdx - b.sizeOrderIdx;
    return a.name.localeCompare(b.name);
  });

  const nominalRows = nominalItems.map((item, idx) => ({
    'Nº': idx + 1,
    'Tamanho da Camisa': item.size,
    Sexo: item.gender,
    'Tipo de Camisa': item.role,
    'Nome Completo': sanitizeFormulaInjection(item.name),
    CPF: sanitizeFormulaInjection(item.cpf),
    Protocolo: sanitizeFormulaInjection(item.protocol),
    Categoria: sanitizeFormulaInjection(item.category),
    Origem: sanitizeFormulaInjection(item.origin),
    'Cidade/UF': sanitizeFormulaInjection(item.cityState),
    WhatsApp: sanitizeFormulaInjection(item.phone),
    'Situação Inscrição': item.status,
    'Status do Kit': item.kitDelivered,
    'Data Entrega': item.deliveredAt,
    'Entregue Por': sanitizeFormulaInjection(item.deliveredBy),
  }));

  if (nominalRows.length > 0) {
    const wsNominal = XLSX.utils.json_to_sheet(nominalRows);
    autoFitColumns(nominalRows, wsNominal);
    XLSX.utils.book_append_sheet(workbook, wsNominal, 'Relação Nominal por Tamanho');
  }

  // ABA 4: Folha de Assinatura Presencial (Ordem Alfabética - Inscrições Confirmadas)
  const confirmedRegs = registrations
    .filter((r) => r.status === 'CONFIRMED')
    .sort((a, b) => (a.athlete?.fullName || '').localeCompare(b.athlete?.fullName || ''));

  const checklistRows = confirmedRegs.map((r, idx) => {
    const pcdMeta = extractPcdMetaFromNotes(r.kitNotes);
    const isPcd = Boolean(r.isPcd || pcdMeta?.isPcd || r.originType === 'PCD' || r.category?.startsWith('PCD_'));
    const hasGuide = Boolean(r.hasGuide ?? pcdMeta?.hasGuide);
    const guideShirt = r.guideShirtSize || pcdMeta?.guideShirtSize;
    const age = calculateAthleteAge(r.athlete?.birthDate);

    return {
      'Nº': idx + 1,
      'Nome Completo do Atleta': sanitizeFormulaInjection(r.athlete?.fullName || ''),
      CPF: sanitizeFormulaInjection(formatCPF(r.athlete?.cpf || '')),
      Sexo: resolveAthleteGenderLabel(r),
      'Tamanho Camisa': r.shirtSize || 'M',
      'Camisa Guia (PCD)': hasGuide ? guideShirt || 'M' : '-',
      Idade: age !== null ? `${age} anos${age < 18 ? ' (MENOR)' : ''}` : '-',
      Protocolo: r.protocol,
      Categoria: resolveCategoryLabel(r, isPcd),
      'Nº de Peito': extractBibNumber(r.kitNotes) || '',
      'Situação do Kit': r.kitDelivered ? 'ENTREGUE' : 'PENDENTE',
      'Entregue Em': r.kitDeliveredAt ? formatDateTimeBR(r.kitDeliveredAt) : '',
      Atendente: r.kitDeliveredBy || '',
      'Assinatura do Atleta (Retirada)': '',
    };
  });

  if (checklistRows.length > 0) {
    const wsChecklist = XLSX.utils.json_to_sheet(checklistRows);
    autoFitColumns(checklistRows, wsChecklist);
    XLSX.utils.book_append_sheet(workbook, wsChecklist, 'Checklist Entrega de Kits');
  }

  const dateStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${fileNamePrefix}_${dateStr}.xlsx`);
}

export function exportToCSV(
  registrations: Registration[],
  fileNamePrefix = 'Inscricoes_Corrida_Lajes_Pintadas'
): void {
  const rows = prepareRegistrationsForExport(registrations);
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const csvOutput = XLSX.utils.sheet_to_csv(worksheet, { FS: ';' }); // Formato padrão brasileiro com ponto e vírgula

  // Incluir BOM para UTF-8 para garantir acentuação correta no Excel brasileiro
  const blob = new Blob(['\uFEFF' + csvOutput], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  const dateStr = new Date().toISOString().slice(0, 10);
  link.setAttribute('download', `${fileNamePrefix}_${dateStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export const exportRegistrationsToExcel = exportToExcel;
export const exportRegistrationsToCSV = exportToCSV;
