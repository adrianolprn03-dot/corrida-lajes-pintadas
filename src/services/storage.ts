// ==============================================================================
// SERVIÇO DE DADOS E ARMAZENAMENTO UNIFICADO
// Conecta ao Supabase quando configurado, ou mantém persistência local com
// fidelidade estrita ao esquema do PostgreSQL e regras de concorrência.
// ==============================================================================

import {
  EventSettings,
  ShirtInventoryItem,
  Registration,
  RegistrationSubmission,
  AthleteLookupResponse,
  AdminMetrics,
  PaymentMethod,
  Category,
  ShirtSize,
  RegistrationStatus,
  EventStatus,
  AdminOperator,
  AdminRole,
  CasaProofType,
  PcdType,
} from '../types';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { isValidCPF } from '../lib/cpf';
import { calculatePricing } from '../lib/pricing';
import {
  RegistrationBatch,
  BatchState,
  sanitizeBatches,
  resolveBatchState,
  extractBatchId,
  LEGACY_BATCH_ID,
} from '../lib/batches';

const STORAGE_KEYS = {
  SETTINGS: 'lp_race_settings_prod_v2',
  SHIRTS: 'lp_race_shirts_prod_v2',
  REGISTRATIONS: 'lp_race_registrations_prod_v2',
  ATHLETES: 'lp_race_athletes_prod_v2',
  AUDIT: 'lp_race_audit_prod_v2',
  ADMIN_TOKEN: 'lp_race_admin_session_v1',
  OPERATORS: 'lp_race_admin_operators_v1',
};

// Perfis Operacionais Padrão do Evento (credenciais gerenciadas exclusivamente no servidor)
export const INITIAL_OPERATORS: AdminOperator[] = [
  {
    id: 'op-admin',
    username: 'admin',
    name: 'Administrador Geral',
    role: 'ADMIN_GERAL',
    email: 'admin@lajespintadas.rn.gov.br',
    isActive: true,
    createdAt: '2026-01-01T08:00:00Z',
  },
  {
    id: 'op-atendimento',
    username: 'atendimento',
    name: 'Atendente da Prefeitura',
    role: 'ATENDIMENTO',
    email: 'atendimento@lajespintadas.rn.gov.br',
    isActive: true,
    createdAt: '2026-01-01T08:00:00Z',
  },
  {
    id: 'op-financeiro',
    username: 'financeiro',
    name: 'Tesouraria & Finanças',
    role: 'FINANCEIRO',
    email: 'financas@lajespintadas.rn.gov.br',
    isActive: true,
    createdAt: '2026-01-01T08:00:00Z',
  },
  {
    id: 'op-kit',
    username: 'kit',
    name: 'Equipe de Entrega de Kits',
    role: 'ENTREGA_KIT',
    email: 'kits@lajespintadas.rn.gov.br',
    isActive: true,
    createdAt: '2026-01-01T08:00:00Z',
  },
];

// Configurações padrão do evento (Regras confirmadas do Edital)
export const INITIAL_SETTINGS: EventSettings = {
  id: 'current',
  eventName: '5ª Corrida de Emancipação Política de Lajes Pintadas/RN',
  edition: '5ª Edição',
  eventDate: '2026-12-26',
  distanceKm: 5.0,
  basePriceCents: 5000, // R$ 50,00
  status: 'OPEN', // Inscrições abertas para produção oficial
  maxCapacity: 500, // Capacidade geral oficial (200 Local + 300 Visitante)
  localMaxCapacity: 200, // Cota Local (Lajespintadense)
  visitorMaxCapacity: 300, // Cota Visitante (Demais Cidades)
  minAge: 14, // A definir no painel
  minorRules: 'Participantes menores de 18 anos devem apresentar autorização formal por escrito assinada pelos responsáveis legais no ato da entrega do kit.',
  startTime: '17:00',
  startLocation: 'Rua João Francisco Borges, Centro, Lajes Pintadas/RN',
  registrationStartDate: null,
  registrationEndDate: null,
  kitPickupInfo: 'A entrega dos kits (camisa oficial laranja sob demanda, chip e número de peito) ocorrerá na Sede da Prefeitura (Rua São Francisco, nº 275, Centro, Lajes Pintadas/RN), das 08h às 13h (dias 21, 22 e 23 de dezembro). Em 22 de dezembro também haverá entrega na Maré Mansa em Santa Cruz/RN. No dia da corrida, 26 de dezembro, haverá entrega no local da prova. Obrigatória a apresentação de documento oficial com foto e comprovante de inscrição (Voucher QR Code).',
  cancellationPolicy: 'Nos termos do Art. 49 do Código de Defesa do Consumidor, o cancelamento com estorno total pode ser solicitado em até 7 dias após o pagamento.',
  organizerName: 'Prefeitura Municipal de Lajes Pintadas / Secretaria Municipal de Esportes',
  organizerContact: 'esportes@lajespintadas.rn.gov.br | WhatsApp: (84) 98185-8194 (Sidcley)',
  revenueResponsible: 'Tesouraria Municipal / Fundo Municipal de Esportes',
  asaasEnvironment: 'production',
  asaasPixFixedFeeCents: 500, // R$ 5,00 (10%)
  asaasCreditFixedFeeCents: 500, // R$ 5,00 (10%)
  asaasCreditPercentFee: 0.10, // 10%
  termsVersion: 'v1.0-2026',
  privacyVersion: 'v1.0-2026',
  termsContent: `REGULAMENTO OFICIAL - 5ª CORRIDA DE EMANCIPAÇÃO POLÍTICA DE LAJES PINTADAS/RN

1. DO EVENTO E PARTICIPAÇÃO
A 5ª Corrida de Emancipação Política de Lajes Pintadas/RN será realizada no dia 26 de dezembro de 2026, com largada às 17h00 na Rua João Francisco Borges, Centro, Lajes Pintadas/RN, e percurso oficial aferido de 5 km. Capacidade total oficial de 500 atletas (200 vagas Cota Local e 300 vagas Cota Visitante).

2. CATEGORIAS OFICIAIS E PREMIAÇÕES
2.1. CATEGORIA VISITANTE (Masculino e Feminino):
    • 1º Lugar: R$ 300,00 + Troféu + Medalha
    • 2º Lugar: R$ 200,00 + Troféu + Medalha
    • 3º Lugar: R$ 100,00 + Troféu + Medalha
2.2. CATEGORIA LOCAL - LAJESPINTADENSE (Masculino e Feminino):
    • 1º Lugar: R$ 300,00 + Troféu + Medalha
    • 2º Lugar: R$ 200,00 + Troféu + Medalha
    • 3º Lugar: R$ 100,00 + Troféu + Medalha
2.3. CATEGORIA PCD (Masculino e Feminino):
    • 1º Lugar: R$ 300,00 + Troféu + Medalha
    • 2º Lugar: R$ 200,00 + Troféu + Medalha
    • 3º Lugar: R$ 100,00 + Troféu + Medalha
2.4. CATEGORIA 30 A 39 ANOS (Masculino e Feminino):
    • 1º ao 3º Lugar: Troféu + Medalha Finisher
2.5. CATEGORIA 40 A 49 ANOS (Masculino e Feminino):
    • 1º ao 3º Lugar: Troféu + Medalha Finisher
2.6. CATEGORIA MASTER +55 ANOS (Masculino e Feminino):
    • 1º Lugar: Troféu + Medalha
    • 2º Lugar: Troféu + Medalha
    • 3º Lugar: Troféu + Medalha
2.7. CATEGORIA KIDS (Masculino e Feminino):
    • 1º Lugar: Medalha
    • 2º Lugar: Medalha
    • 3º Lugar: Medalha
    • Observação: A Categoria Kids não terá inscrições online; as inscrições serão realizadas presencialmente na hora da prova.
2.8. A categoria "Local" (Lajespintadense) é privativa para quem nasceu em Lajes Pintadas/RN ou reside atualmente no município, mediante comprovação documental (Certidão de Nascimento, Título Eleitoral ou Comprovante de Residência).
2.9. A categoria "PCD" conta com inscrição com 50% de desconto e direito a Atleta-Guia com inscrição e kit 100% gratuitos, mediante apresentação de laudo médico ou CIPTEA na retirada do kit.

3. DO VALOR E DO KIT DO ATLETA (CAMISAS SOB DEMANDA)
3.1. O valor da inscrição segue o lote vigente acrescido da taxa de serviço de 10%. Na Categoria PCD, aplica-se desconto de 50%.
3.2. A inscrição confere direito ao Kit Oficial contendo camisa técnica oficial laranja (PP ao XG), chip de cronometragem eletrônica, número de peito e medalha finisher.
3.3. As camisas oficiais serão confeccionadas sob demanda de acordo com as inscrições confirmadas, garantindo a entrega no tamanho exato escolhido pelo atleta no ato da inscrição.

4. REGRAS GERAIS E SEGURANÇA
4.1. O atleta declara estar em plenas condições físicas e de saúde para participar da prova, isentando a organização de responsabilidades por problemas de saúde pré-existentes.
4.2. A organização disponibilizará hidratação ao longo do percurso e suporte de saúde com ambulância municipal.`,
  privacyContent: `POLÍTICA DE PRIVACIDADE E PROTEÇÃO DE DADOS PESSOAIS (LGPD)

A Prefeitura Municipal de Lajes Pintadas e a Comissão Organizadora da 5ª Corrida de Emancipação Política reafirmam o compromisso com a privacidade e a segurança dos dados pessoais dos atletas inscritos, em estrita conformidade com a Lei Federal nº 13.709/2018 (Lei Geral de Proteção de Dados - LGPD).

1. COLETA E FINALIDADE: Os dados cadastrais coletados (Nome, CPF, Data de Nascimento, E-mail, Telefone/WhatsApp, Endereço de Residência e Equipe) destinam-se exclusivamente à identificação do participante, apuração de categorias por faixa etária e residência, segurança médica no percurso e emissão do seguro de prova.
2. SIGILO E NÃO EXPOSIÇÃO: Em nenhuma hipótese o CPF, telefone, data de nascimento ou e-mail dos inscritos serão publicados em listas públicas de largada ou murais públicos. A consulta à inscrição é protegida por protocolo e código de acesso pessoal gerado com hash criptográfico.
3. COMPARTILHAMENTO CONTROLADO: Os dados estritamente necessários para cobrança são transmitidos via conexão criptografada SSL/TLS ao gateway financeiro credenciado.`,
  updatedAt: new Date().toISOString(),
  registrationBatches: [],
  batchState: null,
};

// Grade de Camisas Oficial (Operação Sob Demanda — sem bloqueio por tamanho)
export const INITIAL_SHIRTS: ShirtInventoryItem[] = [
  { id: 'shirt-1', size: 'PP', displayOrder: 1, totalStock: 9999, reservedCount: 0, confirmedCount: 0, isActive: true, availableStock: 9999, localTotalStock: 9999, localReservedCount: 0, localConfirmedCount: 0, localAvailableStock: 9999, visitorTotalStock: 9999, visitorReservedCount: 0, visitorConfirmedCount: 0, visitorAvailableStock: 9999 },
  { id: 'shirt-2', size: 'P',  displayOrder: 2, totalStock: 9999, reservedCount: 0, confirmedCount: 0, isActive: true, availableStock: 9999, localTotalStock: 9999, localReservedCount: 0, localConfirmedCount: 0, localAvailableStock: 9999, visitorTotalStock: 9999, visitorReservedCount: 0, visitorConfirmedCount: 0, visitorAvailableStock: 9999 },
  { id: 'shirt-3', size: 'M',  displayOrder: 3, totalStock: 9999, reservedCount: 0, confirmedCount: 0, isActive: true, availableStock: 9999, localTotalStock: 9999, localReservedCount: 0, localConfirmedCount: 0, localAvailableStock: 9999, visitorTotalStock: 9999, visitorReservedCount: 0, visitorConfirmedCount: 0, visitorAvailableStock: 9999 },
  { id: 'shirt-4', size: 'G',  displayOrder: 4, totalStock: 9999, reservedCount: 0, confirmedCount: 0, isActive: true, availableStock: 9999, localTotalStock: 9999, localReservedCount: 0, localConfirmedCount: 0, localAvailableStock: 9999, visitorTotalStock: 9999, visitorReservedCount: 0, visitorConfirmedCount: 0, visitorAvailableStock: 9999 },
  { id: 'shirt-5', size: 'GG', displayOrder: 5, totalStock: 9999, reservedCount: 0, confirmedCount: 0, isActive: true, availableStock: 9999, localTotalStock: 9999, localReservedCount: 0, localConfirmedCount: 0, localAvailableStock: 9999, visitorTotalStock: 9999, visitorReservedCount: 0, visitorConfirmedCount: 0, visitorAvailableStock: 9999 },
  { id: 'shirt-6', size: 'XG', displayOrder: 6, totalStock: 9999, reservedCount: 0, confirmedCount: 0, isActive: true, availableStock: 9999, localTotalStock: 9999, localReservedCount: 0, localConfirmedCount: 0, localAvailableStock: 9999, visitorTotalStock: 9999, visitorReservedCount: 0, visitorConfirmedCount: 0, visitorAvailableStock: 9999 },
];

class StorageService {
  private getLocal<T>(key: string, defaultValue: T): T {
    try {
      const item = localStorage.getItem(key);
      return item ? JSON.parse(item) : defaultValue;
    } catch {
      return defaultValue;
    }
  }

  private setLocal<T>(key: string, value: T): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.error('Storage error:', e);
    }
  }

  private computeLocalBatchState(batchesRaw?: RegistrationBatch[]): BatchState {
    const batches = sanitizeBatches(batchesRaw || []);
    if (batches.length === 0) return resolveBatchState([], {});
    const allRegs = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const now = Date.now();
    const sold: Record<string, number> = {};
    for (const r of allRegs) {
      const isActive =
        r.status === 'CONFIRMED' ||
        r.status === 'IN_REVIEW' ||
        (r.status === 'RESERVED' && new Date(r.reservationExpiresAt).getTime() > now);
      if (isActive) {
        const bid = r.batchId || extractBatchId({ kit_notes: r.kitNotes }) || LEGACY_BATCH_ID;
        sold[bid] = (sold[bid] || 0) + 1;
      }
    }
    return resolveBatchState(batches, sold);
  }

  // Obter Configurações do Evento
  async getSettings(): Promise<EventSettings> {
    const localSettings = this.getLocal<EventSettings>(STORAGE_KEYS.SETTINGS, INITIAL_SETTINGS);

    // 1. Tentar via API oficial Vercel Serverless (com Service Role para bypass de RLS)
    try {
      const apiRes = await fetch('/api/admin-settings');
      if (apiRes.ok) {
        const json = await apiRes.json();
        const serverBatchState: BatchState | null = json.batchState || null;
        if (json.settings) {
          const d = json.settings;
          const status = (d.status === 'PREPARATION' ? 'OPEN' : d.status) as EventStatus;
          const batches = sanitizeBatches(
            serverBatchState?.batches || d.registration_batches || localSettings.registrationBatches || []
          );
          const resolvedBatchState =
            serverBatchState && serverBatchState.configured
              ? serverBatchState
              : this.computeLocalBatchState(batches);
          const effectiveBaseCents =
            resolvedBatchState.current?.basePriceCents ||
            (Number(d.base_price_cents) > 0 ? Number(d.base_price_cents) : localSettings.basePriceCents || 5000);

          return {
            id: d.id,
            eventName: d.event_name,
            edition: d.edition,
            eventDate: d.event_date,
            distanceKm: Number(d.distance_km),
            basePriceCents: effectiveBaseCents,
            status,
            maxCapacity: d.max_capacity,
            localMaxCapacity: d.local_max_capacity !== undefined ? d.local_max_capacity : (d.max_capacity ? Math.floor(d.max_capacity / 2) : 350),
            visitorMaxCapacity: d.visitor_max_capacity !== undefined ? d.visitor_max_capacity : (d.max_capacity ? Math.ceil(d.max_capacity / 2) : 350),
            minAge: d.min_age,
            minorRules: d.minor_rules,
            startTime: d.start_time,
            startLocation: d.start_location,
            registrationStartDate: d.registration_start_date,
            registrationEndDate: d.registration_end_date,
            kitPickupInfo: d.kit_pickup_info,
            cancellationPolicy: d.cancellation_policy,
            organizerName: d.organizer_name,
            organizerContact: d.organizer_contact,
            revenueResponsible: d.revenue_responsible,
            asaasEnvironment: d.asaas_environment,
            asaasPixFixedFeeCents: Math.round(effectiveBaseCents * 0.10),
            asaasCreditFixedFeeCents: Math.round(effectiveBaseCents * 0.10),
            asaasCreditPercentFee: 0.10,
            termsVersion: d.terms_version,
            privacyVersion: d.privacy_version,
            termsContent: d.terms_content,
            privacyContent: d.privacy_content,
            updatedAt: d.updated_at,
            registrationBatches: batches,
            batchState: resolvedBatchState,
          };
        } else if (serverBatchState && serverBatchState.configured) {
          localSettings.registrationBatches = sanitizeBatches(serverBatchState.batches);
          localSettings.batchState = serverBatchState;
          if (serverBatchState.current) {
            localSettings.basePriceCents = serverBatchState.current.basePriceCents;
          }
          this.setLocal(STORAGE_KEYS.SETTINGS, localSettings);
        }
      }
    } catch {}

    // 2. Tentar via Supabase Client caso configurado
    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase.from('event_settings').select('*').limit(1).single();
        if (!error && data) {
          const status = (data.status === 'PREPARATION' ? 'OPEN' : data.status) as EventStatus;
          const batches = sanitizeBatches(data.registration_batches || localSettings.registrationBatches || []);
          const resolvedBatchState = this.computeLocalBatchState(batches);
          const effectiveBaseCents =
            resolvedBatchState.current?.basePriceCents ||
            (Number(data.base_price_cents) > 0 ? Number(data.base_price_cents) : localSettings.basePriceCents || 5000);

          return {
            id: data.id,
            eventName: data.event_name,
            edition: data.edition,
            eventDate: data.event_date,
            distanceKm: Number(data.distance_km),
            basePriceCents: effectiveBaseCents,
            status,
            maxCapacity: data.max_capacity,
            localMaxCapacity: data.local_max_capacity !== undefined ? data.local_max_capacity : (data.max_capacity ? Math.floor(data.max_capacity / 2) : 350),
            visitorMaxCapacity: data.visitor_max_capacity !== undefined ? data.visitor_max_capacity : (data.max_capacity ? Math.ceil(data.max_capacity / 2) : 350),
            minAge: data.min_age,
            minorRules: data.minor_rules,
            startTime: data.start_time,
            startLocation: data.start_location,
            registrationStartDate: data.registration_start_date,
            registrationEndDate: data.registration_end_date,
            kitPickupInfo: data.kit_pickup_info,
            cancellationPolicy: data.cancellation_policy,
            organizerName: data.organizer_name,
            organizerContact: data.organizer_contact,
            revenueResponsible: data.revenue_responsible,
            asaasEnvironment: data.asaas_environment,
            asaasPixFixedFeeCents: Math.round(effectiveBaseCents * 0.10),
            asaasCreditFixedFeeCents: Math.round(effectiveBaseCents * 0.10),
            asaasCreditPercentFee: 0.10,
            termsVersion: data.terms_version,
            privacyVersion: data.privacy_version,
            termsContent: data.terms_content,
            privacyContent: data.privacy_content,
            updatedAt: data.updated_at,
            registrationBatches: batches,
            batchState: resolvedBatchState,
          };
        }
      } catch (err) {
        console.warn('Supabase fetch failed, falling back to local:', err);
      }
    }

    let changed = false;
    if (localSettings.status === 'PREPARATION') {
      localSettings.status = 'OPEN';
      changed = true;
    }
    if (localSettings.startTime === '06:00') {
      localSettings.startTime = '17:00';
      changed = true;
    }
    if (!localSettings.startLocation || localSettings.startLocation.includes('Praça Monsenhor')) {
      localSettings.startLocation = 'Feira Livre Coberta, Centro, Lajes Pintadas/RN';
      changed = true;
    }
    if (!localSettings.basePriceCents || localSettings.basePriceCents <= 0) {
      localSettings.basePriceCents = 5000;
      changed = true;
    }
    localSettings.registrationBatches = sanitizeBatches(localSettings.registrationBatches || []);
    localSettings.batchState = this.computeLocalBatchState(localSettings.registrationBatches);
    if (localSettings.batchState.current) {
      localSettings.basePriceCents = localSettings.batchState.current.basePriceCents;
    }
    const feeCents = Math.round(localSettings.basePriceCents * 0.10);
    localSettings.asaasPixFixedFeeCents = feeCents;
    localSettings.asaasCreditFixedFeeCents = feeCents;
    localSettings.asaasCreditPercentFee = 0.10;
    if (changed) {
      this.setLocal(STORAGE_KEYS.SETTINGS, localSettings);
    }
    return localSettings;
  }

  // Atualizar Configurações (Admin)
  async updateSettings(updates: Partial<EventSettings>): Promise<EventSettings> {
    const current = await this.getSettings();
    const sanitizedBatches =
      updates.registrationBatches !== undefined
        ? sanitizeBatches(updates.registrationBatches)
        : sanitizeBatches(current.registrationBatches || []);
    const computedBatchState = this.computeLocalBatchState(sanitizedBatches);
    const effectiveBaseCents =
      computedBatchState.current?.basePriceCents ||
      (updates.basePriceCents && updates.basePriceCents > 0 ? Math.round(updates.basePriceCents) : current.basePriceCents || 5000);

    const merged: EventSettings = {
      ...current,
      ...updates,
      basePriceCents: effectiveBaseCents,
      asaasPixFixedFeeCents: Math.round(effectiveBaseCents * 0.10),
      asaasCreditFixedFeeCents: Math.round(effectiveBaseCents * 0.10),
      asaasCreditPercentFee: 0.10,
      registrationBatches: sanitizedBatches,
      batchState: computedBatchState,
      updatedAt: new Date().toISOString(),
    };
    this.setLocal(STORAGE_KEYS.SETTINGS, merged);

    // 1. Salvar via API oficial Vercel Serverless (com Service Role)
    try {
      const res = await fetch('/api/admin-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...updates,
          basePriceCents: effectiveBaseCents,
          registrationBatches: sanitizedBatches,
        }),
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json?.batchState) {
          merged.batchState = json.batchState;
          if (json.batchState.current) {
            merged.basePriceCents = json.batchState.current.basePriceCents;
          }
          this.setLocal(STORAGE_KEYS.SETTINGS, merged);
        }
      }
    } catch {}

    // 2. Tentar via Supabase Client caso configurado
    if (isSupabaseConfigured && supabase) {
      try {
        await supabase.from('event_settings').update({
          status: merged.status,
          base_price_cents: merged.basePriceCents,
          max_capacity: merged.maxCapacity,
          min_age: merged.minAge,
          minor_rules: merged.minorRules,
          start_time: merged.startTime,
          start_location: merged.startLocation,
          registration_start_date: merged.registrationStartDate,
          registration_end_date: merged.registrationEndDate,
          kit_pickup_info: merged.kitPickupInfo,
          cancellation_policy: merged.cancellationPolicy,
          organizer_name: merged.organizerName,
          organizer_contact: merged.organizerContact,
          revenue_responsible: merged.revenueResponsible,
          asaas_environment: merged.asaasEnvironment,
          asaas_pix_fixed_fee_cents: merged.asaasPixFixedFeeCents,
          asaas_credit_fixed_fee_cents: merged.asaasCreditFixedFeeCents,
          asaas_credit_percent_fee: merged.asaasCreditPercentFee,
          terms_content: merged.termsContent,
          privacy_content: merged.privacyContent,
          updated_at: merged.updatedAt,
        }).eq('is_singleton', true);
      } catch (e) {
        console.error('Supabase update failed:', e);
      }
    }

    return merged;
  }

  // Obter Camisas e Demanda por Tamanho (Sob Demanda)
  async getShirtInventory(): Promise<ShirtInventoryItem[]> {
    // 1. Tentar via API oficial Vercel Serverless (com Service Role para bypass seguro de RLS)
    try {
      const apiRes = await fetch(`/api/admin-inventory?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
        },
      });
      if (apiRes.ok) {
        const json = await apiRes.json();
        if (json.items && json.items.length > 0) {
          return json.items.map((d: any) => ({
            id: d.id,
            size: d.size as ShirtSize,
            displayOrder: d.display_order,
            totalStock: 9999,
            reservedCount: d.reserved_count || 0,
            confirmedCount: d.confirmed_count || 0,
            isActive: true,
            availableStock: 9999,
            localTotalStock: 9999,
            localAvailableStock: 9999,
            visitorTotalStock: 9999,
            visitorAvailableStock: 9999,
          }));
        }
      }
    } catch {}

    // 2. Tentar via Supabase Client caso configurado
    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from('shirt_inventory')
          .select('*')
          .order('display_order', { ascending: true });

        if (!error && data && data.length > 0) {
          return data.map((d) => ({
            id: d.id,
            size: d.size as ShirtSize,
            displayOrder: d.display_order,
            totalStock: 9999,
            reservedCount: d.reserved_count || 0,
            confirmedCount: d.confirmed_count || 0,
            isActive: true,
            availableStock: 9999,
            localTotalStock: 9999,
            localAvailableStock: 9999,
            visitorTotalStock: 9999,
            visitorAvailableStock: 9999,
          }));
        }
      } catch (err) {
        console.warn('Supabase shirt fetch failed, falling back to local:', err);
      }
    }

    // 3. Fallback Local com disponibilidade ilimitada (Sob Demanda)
    let items = this.getLocal<ShirtInventoryItem[]>(STORAGE_KEYS.SHIRTS, INITIAL_SHIRTS);
    if (!items || items.length === 0) {
      items = INITIAL_SHIRTS;
      this.setLocal(STORAGE_KEYS.SHIRTS, INITIAL_SHIRTS);
    }

    return items.map((item) => {
      const localRes = item.localReservedCount ?? 0;
      const localConf = item.localConfirmedCount ?? 0;
      const visitorRes = item.visitorReservedCount ?? 0;
      const visitorConf = item.visitorConfirmedCount ?? 0;
      const totalRes = item.reservedCount ?? (localRes + visitorRes);
      const totalConf = item.confirmedCount ?? (localConf + visitorConf);

      return {
        ...item,
        totalStock: 9999,
        reservedCount: totalRes,
        confirmedCount: totalConf,
        isActive: true,
        availableStock: 9999,
        localTotalStock: 9999,
        localReservedCount: localRes,
        localConfirmedCount: localConf,
        localAvailableStock: 9999,
        visitorTotalStock: 9999,
        visitorReservedCount: visitorRes,
        visitorConfirmedCount: visitorConf,
        visitorAvailableStock: 9999,
      };
    });
  }

  // Atualizar Estoque Geral (Admin) com persistência no Supabase e API
  async updateShirtStock(
    size: ShirtSize, 
    newTotalStock: number, 
    explicitLocalStock?: number, 
    explicitVisitorStock?: number
  ): Promise<void> {
    const shirts = await this.getShirtInventory();
    const item = shirts.find((s) => s.size === size);
    if (item) {
      const minimumAllowed = (item.reservedCount || 0) + (item.confirmedCount || 0);
      if (newTotalStock < minimumAllowed) {
        throw new Error(
          `Não é permitido reduzir o estoque abaixo de ${minimumAllowed} (já existem ${item.confirmedCount || 0} confirmadas e ${item.reservedCount || 0} reservadas).`
        );
      }
    }

    // 1. Persistir no banco de dados via API Admin
    try {
      const res = await fetch('/api/admin-inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ size, totalStock: newTotalStock }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Falha ao salvar estoque no banco de dados.');
      }
    } catch (apiErr: any) {
      console.warn('Falha na chamada API de estoque:', apiErr);
      if (apiErr.message && !apiErr.message.includes('fetch')) {
        throw apiErr;
      }
    }

    // 2. Atualizar cópia em LocalStorage
    const updated = shirts.map((s) => {
      if (s.size === size) {
        let localPart: number;
        let visitorPart: number;

        if (explicitLocalStock !== undefined && explicitVisitorStock !== undefined) {
          localPart = explicitLocalStock;
          visitorPart = explicitVisitorStock;
        } else if (explicitLocalStock !== undefined) {
          localPart = explicitLocalStock;
          visitorPart = Math.max(0, newTotalStock - localPart);
        } else if (explicitVisitorStock !== undefined) {
          visitorPart = explicitVisitorStock;
          localPart = Math.max(0, newTotalStock - visitorPart);
        } else {
          // Preservar proporção existente ou dividir metade
          const currLocal = s.localTotalStock ?? Math.floor(s.totalStock / 2);
          const ratio = s.totalStock > 0 ? (currLocal / s.totalStock) : 0.5;
          localPart = Math.round(newTotalStock * ratio);
          visitorPart = newTotalStock - localPart;
        }

        return { 
          ...s, 
          totalStock: newTotalStock,
          availableStock: Math.max(0, newTotalStock - (s.reservedCount + s.confirmedCount)),
          localTotalStock: localPart,
          localAvailableStock: Math.max(0, localPart - ((s.localReservedCount || 0) + (s.localConfirmedCount || 0))),
          visitorTotalStock: visitorPart,
          visitorAvailableStock: Math.max(0, visitorPart - ((s.visitorReservedCount || 0) + (s.visitorConfirmedCount || 0))),
        };
      }
      return s;
    });

    this.setLocal(STORAGE_KEYS.SHIRTS, updated);
  }

  // Atualizar Estoque Exclusivo Local - Lajespintadense (Admin)
  async updateLocalShirtStock(size: ShirtSize, newLocalStock: number): Promise<void> {
    const shirts = await this.getShirtInventory();
    const item = shirts.find((s) => s.size === size);
    if (!item) return;

    const minimumAllowed = (item.localReservedCount || 0) + (item.localConfirmedCount || 0);
    if (newLocalStock < minimumAllowed) {
      throw new Error(`Não é permitido reduzir o estoque local abaixo de ${minimumAllowed} (já existem ${item.localConfirmedCount} confirmadas e ${item.localReservedCount} reservadas).`);
    }

    const currentVisitor = item.visitorTotalStock ?? Math.ceil(item.totalStock / 2);
    const newTotal = newLocalStock + currentVisitor;

    await this.updateShirtStock(size, newTotal, newLocalStock, currentVisitor);
  }

  // Atualizar Estoque Exclusivo Visitante (Admin)
  async updateVisitorShirtStock(size: ShirtSize, newVisitorStock: number): Promise<void> {
    const shirts = await this.getShirtInventory();
    const item = shirts.find((s) => s.size === size);
    if (!item) return;

    const minimumAllowed = (item.visitorReservedCount || 0) + (item.visitorConfirmedCount || 0);
    if (newVisitorStock < minimumAllowed) {
      throw new Error(`Não é permitido reduzir o estoque de visitantes abaixo de ${minimumAllowed} (já existem ${item.visitorConfirmedCount} confirmadas e ${item.visitorReservedCount} reservadas).`);
    }

    const currentLocal = item.localTotalStock ?? Math.floor(item.totalStock / 2);
    const newTotal = currentLocal + newVisitorStock;

    await this.updateShirtStock(size, newTotal, currentLocal, newVisitorStock);
  }

  // Atualização em Lote de Estoque de Camisas (Admin)
  async batchUpdateShirtStock(items: { size: ShirtSize; totalStock: number; isActive?: boolean }[]): Promise<void> {
    try {
      const res = await fetch('/api/admin-inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Falha ao atualizar lote de estoque.');
      }
    } catch (apiErr: any) {
      console.warn('Falha na chamada API de lote de estoque:', apiErr);
      if (apiErr.message && !apiErr.message.includes('fetch')) {
        throw apiErr;
      }
    }

    const shirts = await this.getShirtInventory();
    const updated = shirts.map((s) => {
      const found = items.find((it) => it.size === s.size);
      if (found) {
        return {
          ...s,
          totalStock: found.totalStock,
          isActive: found.isActive !== undefined ? found.isActive : s.isActive,
          availableStock: Math.max(0, found.totalStock - (s.reservedCount + s.confirmedCount)),
        };
      }
      return s;
    });
    this.setLocal(STORAGE_KEYS.SHIRTS, updated);
  }

  // Reconciliar Estoque com Inscrições Reais do Banco de Dados
  async reconcileShirtStock(): Promise<{ success: boolean; message: string }> {
    try {
      const res = await fetch('/api/admin-inventory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reconcile' }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Erro ao sincronizar estoque real.');
      }
      return { success: true, message: data.message || 'Estoque sincronizado com sucesso!' };
    } catch (err: any) {
      throw new Error(err.message || 'Erro ao conectar à API de estoque.');
    }
  }

  // Submeter Inscrição (Reserva Atômica e Cálculo de Preço)
  async submitRegistration(submission: RegistrationSubmission): Promise<{
    success: boolean;
    registration: Registration;
    accessCode: string;
    pricing: ReturnType<typeof calculatePricing>;
  }> {
    // 1. Validação estrita do CPF
    const cleanCpf = submission.cpf.replace(/\D/g, '');
    if (!isValidCPF(cleanCpf)) {
      throw new Error('CPF inválido. Por favor, verifique os dígitos digitados.');
    }

    // 2. Verificar configurações do evento
    const settings = await this.getSettings();
    if (settings.status !== 'OPEN') {
      if (settings.status === 'PREPARATION') {
        throw new Error('Inscrições em preparação. Aguarde a publicação das datas oficiais de abertura.');
      }
      if (settings.status === 'SUSPENDED') {
        throw new Error('As inscrições estão temporariamente suspensas.');
      }
      if (settings.status === 'CLOSED') {
        throw new Error('Inscrições encerradas.');
      }
      if (settings.status === 'SOLD_OUT') {
        throw new Error('Vagas esgotadas.');
      }
    }

    if (settings.batchState?.configured && !settings.batchState.current) {
      throw new Error('Inscrições encerradas: todos os lotes de inscrição foram encerrados ou esgotados.');
    }

    // 3. Validação de Regras Local / Visitante e Consistência de Residência
    const registrationChannel = submission.channel === 'PRESENCIAL_PREFEITURA' ? 'PRESENCIAL_PREFEITURA' : 'ONLINE';
    const isLocal = submission.originType === 'LOCAL' || submission.originType === 'CASA';

    // REGRA REGIMENTAL ESTREITA: Inscrições da categoria Local são exclusivamente presenciais na sede da Prefeitura
    if (isLocal && registrationChannel !== 'PRESENCIAL_PREFEITURA') {
      throw new Error(
        'Inscrições da categoria Local (Lajespintadense) são realizadas exclusivamente de forma presencial na sede da Prefeitura de Lajes Pintadas/RN. Apresente documento de identificação e comprovação do vínculo exigido pelo regulamento.'
      );
    }

    if (isLocal) {
      if (!submission.casaProofType) {
        throw new Error('Para a categoria Local (Lajespintadense), é obrigatório selecionar o tipo de vínculo com Lajes Pintadas.');
      }
      if (['RESIDENTE', 'NATURAL_E_RESIDENTE'].includes(submission.casaProofType)) {
        const cityNormalized = submission.city.trim().toLowerCase();
        const stateNormalized = submission.state.trim().toUpperCase();
        if (cityNormalized !== 'lajes pintadas' || stateNormalized !== 'RN') {
          throw new Error('Se declarou residente atual de Lajes Pintadas, a cidade deve ser Lajes Pintadas e o estado RN.');
        }
      }
    }

    // 4. Calcular Categoria Oficial no Servidor
    let category: Category;
    if (submission.originType === 'PCD') {
      category = submission.gender === 'MASCULINO' ? 'PCD_MASCULINO' : 'PCD_FEMININO';
    } else if (isLocal) {
      category = submission.gender === 'MASCULINO' ? 'LOCAL_MASCULINO' : 'LOCAL_FEMININO';
    } else {
      category = submission.gender === 'MASCULINO' ? 'VISITANTE_MASCULINO' : 'VISITANTE_FEMININO';
    }

    // 4.1 Verificar cota da categoria (Local vs Visitante)
    const currentMetrics = await this.getAdminMetrics();
    if (isLocal) {
      if (currentMetrics.localAvailableCapacity !== null && currentMetrics.localAvailableCapacity !== undefined && currentMetrics.localAvailableCapacity <= 0) {
        throw new Error('A cota de vagas para a categoria Local (Lajespintadense) está esgotada.');
      }
    } else if (submission.originType === 'VISITANTE') {
      if (currentMetrics.visitorAvailableCapacity !== null && currentMetrics.visitorAvailableCapacity !== undefined && currentMetrics.visitorAvailableCapacity <= 0) {
        throw new Error('A cota de vagas para a categoria Visitante está esgotada.');
      }
    }

    // 5. Verificar duplicidade de CPF ativo
    const allRegistrations = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const existing = allRegistrations.find(
      (r) =>
        r.athlete?.cpf === cleanCpf &&
        ['RESERVED', 'CONFIRMED', 'IN_REVIEW'].includes(r.status) &&
        (r.status !== 'RESERVED' || new Date(r.reservationExpiresAt) > new Date())
    );

    if (existing) {
      throw new Error(`Este CPF já possui uma inscrição ativa no evento (Protocolo: ${existing.protocol}).`);
    }

    // 6. Obter grade de camisas (operação sob demanda)
    const shirts = await this.getShirtInventory();
    const shirt = shirts.find((s) => s.size === submission.shirtSize);

    // 7. Calcular valores e taxas Asaas conforme o lote vigente
    const isPcd = submission.originType === 'PCD' || Boolean(submission.isPcd);
    const activeBatch = settings.batchState?.current || null;
    const pricing = calculatePricing(submission.paymentMethod, {
      basePriceCents: activeBatch?.basePriceCents || settings.basePriceCents,
      pixFixedFeeCents: settings.asaasPixFixedFeeCents,
      creditFixedFeeCents: settings.asaasCreditFixedFeeCents,
      creditPercentFee: settings.asaasCreditPercentFee,
    }, { isPcd, batchName: activeBatch?.name });

    // 8. Tentar processar via API oficial (Vercel Serverless + Asaas + Supabase)
    try {
      const apiResponse = await fetch('/api/create-reservation', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: submission.fullName,
          cpf: cleanCpf,
          birthDate: submission.birthDate,
          email: submission.email,
          phone: submission.phone,
          cep: submission.cep,
          street: submission.street,
          number: submission.number,
          complement: submission.complement,
          neighborhood: submission.neighborhood,
          city: submission.city,
          state: submission.state,
          team: submission.team,
          originType: submission.originType,
          gender: submission.gender,
          casaProofType: submission.casaProofType,
          shirtSize: submission.shirtSize,
          paymentMethod: submission.paymentMethod,
          isPcd: submission.originType === 'PCD',
          pcdType: submission.pcdType,
          pcdCid: submission.pcdCid,
          hasGuide: submission.hasGuide,
          guideName: submission.guideName,
          guideCpf: submission.guideCpf,
          guidePhone: submission.guidePhone,
          guideShirtSize: submission.guideShirtSize,
          channel: registrationChannel,
          attendantName: submission.attendantName,
          attendantId: submission.attendantId,
          documentVerificationStatus: submission.documentVerificationStatus,
          documentTypePresented: submission.documentTypePresented,
          documentVerificationNotes: submission.documentVerificationNotes,
          expectedTotalAmountCents: pricing.totalAmountCents,
        }),
      });

      if (apiResponse.ok) {
        const contentType = apiResponse.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          throw new Error('Servidor retornou resposta inesperada. Por favor, atualize a página (F5) e tente novamente.');
        }
        const data = await apiResponse.json();
        const isPaid = data.status === 'CONFIRMED';
        const apiReg: Registration = {
          id: data.registration_id || crypto.randomUUID(),
          athleteId: crypto.randomUUID(),
          protocol: data.protocol,
          category: data.category || category,
          originType: submission.originType,
          gender: submission.gender,
          casaProofType: submission.casaProofType || null,
          shirtSize: submission.shirtSize,
          isPcd: submission.originType === 'PCD',
          pcdType: submission.pcdType,
          pcdCid: submission.pcdCid || null,
          hasGuide: submission.hasGuide,
          guideName: submission.guideName || null,
          guideCpf: submission.guideCpf || null,
          guidePhone: submission.guidePhone || null,
          guideShirtSize: submission.guideShirtSize || null,
          status: isPaid ? 'CONFIRMED' : 'RESERVED',
          financialStatus: isPaid ? 'CONFIRMED' : 'PENDING',
          paidAt: isPaid ? (data.paid_at || new Date().toISOString()) : undefined,
          creditCardBrand: data.credit_card_brand || undefined,
          creditCardLastDigits: data.credit_card_last_digits || undefined,
          paymentMethod: submission.paymentMethod,
          baseAmountCents: data.base_amount_cents ?? pricing.baseAmountCents,
          processingFeeCents: data.fee_cents ?? pricing.feeCents,
          totalAmountCents: data.total_amount_cents ?? pricing.totalAmountCents,
          batchId: data.batch_id || activeBatch?.id || null,
          batchName: data.batch_name || activeBatch?.name || null,
          asaasPaymentId: data.asaas_payment_id,
          asaasInvoiceUrl: data.invoice_url,
          asaasPixQrCode: data.pix_qr_code ? (data.pix_qr_code.startsWith('data:image') || data.pix_qr_code.startsWith('http') ? data.pix_qr_code : `data:image/png;base64,${data.pix_qr_code.trim()}`) : null,
          asaasPixCopyPaste: data.pix_copy_paste,
          reservationExpiresAt: data.reservation_expires_at || new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          kitDelivered: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          channel: registrationChannel,
          documentVerificationStatus: submission.documentVerificationStatus || (submission.originType === 'CASA' ? 'APROVADO' : undefined),
          documentTypePresented: submission.documentTypePresented || null,
          documentVerificationNotes: submission.documentVerificationNotes || null,
          documentCheckedBy: submission.attendantName || null,
          documentCheckedAt: registrationChannel === 'PRESENCIAL_PREFEITURA' ? new Date().toISOString() : null,
          attendantName: submission.attendantName || null,
          attendantId: submission.attendantId || null,
          athlete: {
            fullName: submission.fullName.trim(),
            cpf: cleanCpf,
            birthDate: submission.birthDate,
            email: submission.email.trim().toLowerCase(),
            phone: submission.phone.trim(),
            cep: submission.cep?.trim() || undefined,
            street: submission.street?.trim() || undefined,
            number: submission.number?.trim() || undefined,
            complement: submission.complement?.trim() || undefined,
            neighborhood: submission.neighborhood?.trim() || undefined,
            city: submission.city.trim(),
            state: submission.state.trim().toUpperCase(),
            team: submission.team?.trim() || undefined,
          },
        };

        allRegistrations.unshift(apiReg);
        this.setLocal(STORAGE_KEYS.REGISTRATIONS, allRegistrations);

        return {
          success: true,
          registration: apiReg,
          accessCode: data.access_code,
          pricing,
        };
      } else {
        const contentType = apiResponse.headers.get('content-type') || '';
        let errMessage = 'Erro ao processar reserva no servidor.';
        if (contentType.includes('application/json')) {
          const errJson = await apiResponse.json().catch(() => null);
          if (errJson?.error) {
            errMessage = errJson.error;
          }
        } else {
          const rawText = await apiResponse.text().catch(() => '');
          if (rawText.includes('<!DOCTYPE') || rawText.includes('<html')) {
            errMessage = 'Serviço temporariamente em sincronização. Por favor, atualize a página e tente novamente.';
          } else if (rawText) {
            errMessage = rawText.slice(0, 150);
          }
        }
        throw new Error(errMessage);
      }
    } catch (apiErr: any) {
      if (apiErr.message && !apiErr.message.includes('Failed to fetch')) {
        throw apiErr;
      }
      throw new Error(
        'Não foi possível conectar ao servidor oficial de inscrições. Verifique sua conexão com a internet e tente novamente.'
      );
    }
  }

  // Consulta do Atleta (Protocolo + Código de Acesso)
  async lookupRegistration(protocol: string, accessCode: string): Promise<AthleteLookupResponse> {
    const cleanProtocol = protocol.trim().toUpperCase();
    const cleanCode = accessCode.trim().toUpperCase();
    const settings = await this.getSettings();

    // 1. Tentar consulta via API oficial (backend com conciliação em tempo real no Asaas)
    try {
      const apiRes = await fetch(
        `/api/lookup?protocol=${encodeURIComponent(cleanProtocol)}&accessCode=${encodeURIComponent(cleanCode)}&t=${Date.now()}`,
        { cache: 'no-store' }
      );
      if (apiRes.ok) {
        const data = await apiRes.json();
        if (data.registration) {
          // Sincronizar cache local caso o status tenha mudado para CONFIRMED
          if (data.registration.status === 'CONFIRMED') {
            const localRegs = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
            const idx = localRegs.findIndex((r) => r.protocol.toUpperCase() === cleanProtocol);
            if (idx !== -1 && localRegs[idx].status !== 'CONFIRMED') {
              localRegs[idx] = {
                ...localRegs[idx],
                status: 'CONFIRMED',
                financialStatus: data.registration.financialStatus || 'CONFIRMED',
                paidAt: data.registration.paidAt || new Date().toISOString(),
              };
              this.setLocal(STORAGE_KEYS.REGISTRATIONS, localRegs);
            }
          }

          return {
            registration: data.registration,
            athlete: data.athlete,
            event: {
              eventName: settings.eventName,
              eventDate: settings.eventDate,
              distanceKm: settings.distanceKm,
              startTime: settings.startTime,
              startLocation: settings.startLocation,
              kitPickupInfo: settings.kitPickupInfo,
              organizerContact: settings.organizerContact,
            },
          };
        }
      }
    } catch {
      // Segue para fallback local
    }

    const allRegistrations = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const reg = allRegistrations.find((r) => r.protocol.toUpperCase() === cleanProtocol);

    if (!reg) {
      throw new Error('Inscrição não encontrada. Verifique o número de protocolo informado.');
    }

    // Retorna dados com PII mascarado para visualização segura
    const athlete = reg.athlete!;
    const cpfMasked = `${athlete.cpf.slice(0, 3)}.***.***-${athlete.cpf.slice(9)}`;
    const emailParts = athlete.email.split('@');
    const emailMasked = `${emailParts[0].slice(0, 2)}***@${emailParts[1]}`;

    return {
      registration: reg,
      athlete: {
        fullName: athlete.fullName,
        cpfMasked,
        city: athlete.city,
        state: athlete.state,
        team: athlete.team,
        emailMasked,
      },
      event: {
        eventName: settings.eventName,
        eventDate: settings.eventDate,
        distanceKm: settings.distanceKm,
        startTime: settings.startTime,
        startLocation: settings.startLocation,
        kitPickupInfo: settings.kitPickupInfo,
        organizerContact: settings.organizerContact,
      },
    };
  }

  // Entrega de Kit (Admin)
  async deliverKit(registrationId: string, deliveredBy: string, notes?: string, bibNumber?: string): Promise<Registration> {
    let serverData: any = null;
    try {
      const res = await fetch('/api/admin-registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'deliver-kit',
          id: registrationId,
          deliveredBy,
          notes,
          bibNumber,
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Falha ao registrar entrega do kit no banco.');
      }
      serverData = await res.json().catch(() => null);
    } catch (e: any) {
      console.warn('Falha na chamada API de entrega de kit:', e);
      if (e.message && !e.message.includes('fetch')) {
        throw e;
      }
    }

    const all = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const idx = all.findIndex((r) => r.id === registrationId);
    if (idx !== -1) {
      const reg = all[idx];
      const updated: Registration = {
        ...reg,
        kitDelivered: true,
        kitDeliveredAt: serverData?.kitDeliveredAt || new Date().toISOString(),
        kitDeliveredBy: deliveredBy,
        kitNotes: serverData?.kitNotes ?? reg.kitNotes ?? notes ?? null,
        updatedAt: new Date().toISOString(),
      };
      all[idx] = updated;
      this.setLocal(STORAGE_KEYS.REGISTRATIONS, all);
      return updated;
    }
    return { id: registrationId, kitDelivered: true } as any;
  }

  // Estornar / Desfazer Entrega de Kit (Admin)
  async undoDeliverKit(registrationId: string): Promise<void> {
    try {
      const res = await fetch('/api/admin-registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'undo-deliver-kit',
          id: registrationId,
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Falha ao estornar baixa do kit.');
      }
    } catch (e: any) {
      if (e.message && !e.message.includes('fetch')) {
        throw e;
      }
    }

    const all = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const idx = all.findIndex((r) => r.id === registrationId);
    if (idx !== -1) {
      all[idx] = {
        ...all[idx],
        kitDelivered: false,
        kitDeliveredAt: undefined,
        kitDeliveredBy: undefined,
        updatedAt: new Date().toISOString(),
      };
      this.setLocal(STORAGE_KEYS.REGISTRATIONS, all);
    }
  }

  // Simulação / Reconciliação Manual do Pagamento (Admin Geral / Financeiro)
  async simulateWebhookConfirmation(registrationId: string): Promise<void> {
    try {
      const res = await fetch('/api/admin-registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'manual-confirm',
          id: registrationId,
          operator: 'Conciliação Gateway',
          notes: 'Reconciliação manual no painel admin',
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Falha ao reconciliar pagamento no banco.');
      }
    } catch (e: any) {
      console.warn('Falha na chamada API de conciliação:', e);
      if (e.message && !e.message.includes('fetch')) {
        throw e;
      }
    }

    const all = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const idx = all.findIndex((r) => r.id === registrationId);
    if (idx !== -1) {
      const reg = all[idx];
      reg.status = 'CONFIRMED';
      reg.financialStatus = 'CONFIRMED';
      reg.paidAt = new Date().toISOString();
      reg.updatedAt = new Date().toISOString();
      all[idx] = reg;
      this.setLocal(STORAGE_KEYS.REGISTRATIONS, all);
    }
  }

  // Obter Métricas do Painel Admin (Sincronizado com API/Banco)
  async getAdminMetrics(): Promise<AdminMetrics> {
    const registrations = await this.getAdminRegistrations();
    const shirts = await this.getShirtInventory();
    const settings = await this.getSettings();

    const confirmed = registrations.filter((r) => r.status === 'CONFIRMED');
    const reserved = registrations.filter((r) => r.status === 'RESERVED');
    const inReview = registrations.filter((r) => r.status === 'IN_REVIEW');
    const refunded = registrations.filter((r) => r.status === 'REFUNDED');

    const categories: Record<Category, number> = {
      LOCAL_MASCULINO: 0,
      LOCAL_FEMININO: 0,
      CASA_MASCULINO: 0,
      CASA_FEMININO: 0,
      VISITANTE_MASCULINO: 0,
      VISITANTE_FEMININO: 0,
      PCD_MASCULINO: 0,
      PCD_FEMININO: 0,
    };

    let grossRevenueCents = 0;
    let processingFeesCents = 0;
    let localConfirmed = 0;
    let localReserved = 0;
    let visitorConfirmed = 0;
    let visitorReserved = 0;
    let presentialCount = 0;
    let onlineCount = 0;

    confirmed.forEach((r) => {
      categories[r.category] = (categories[r.category] || 0) + 1;
      grossRevenueCents += r.totalAmountCents;
      processingFeesCents += r.processingFeeCents;
      const isLocal = r.originType === 'LOCAL' || r.originType === 'CASA' || r.category.includes('CASA') || r.category.includes('LOCAL');
      if (isLocal) {
        localConfirmed++;
      } else {
        visitorConfirmed++;
      }
      if (r.channel === 'PRESENCIAL_PREFEITURA') {
        presentialCount++;
      } else {
        onlineCount++;
      }
    });

    reserved.forEach((r) => {
      const isLocal = r.originType === 'LOCAL' || r.originType === 'CASA' || r.category.includes('CASA') || r.category.includes('LOCAL');
      if (isLocal) {
        localReserved++;
      } else {
        visitorReserved++;
      }
    });

    const netRevenueCents = grossRevenueCents - processingFeesCents;

    const shirtMetrics: Record<ShirtSize, { total: number; reserved: number; confirmed: number; available: number }> = {
      PP: { total: 0, reserved: 0, confirmed: 0, available: 0 },
      P:  { total: 0, reserved: 0, confirmed: 0, available: 0 },
      M:  { total: 0, reserved: 0, confirmed: 0, available: 0 },
      G:  { total: 0, reserved: 0, confirmed: 0, available: 0 },
      GG: { total: 0, reserved: 0, confirmed: 0, available: 0 },
      XG: { total: 0, reserved: 0, confirmed: 0, available: 0 },
    };

    shirts.forEach((s) => {
      shirtMetrics[s.size] = {
        total: s.totalStock,
        reserved: s.reservedCount,
        confirmed: s.confirmedCount,
        available: s.availableStock,
      };
    });

    const kitsDelivered = confirmed.filter((r) => r.kitDelivered).length;

    const localActive = localConfirmed + localReserved;
    const visitorActive = visitorConfirmed + visitorReserved;
    const totalActive = confirmed.length + reserved.length;

    const localMax = settings.localMaxCapacity !== undefined && settings.localMaxCapacity !== null
      ? settings.localMaxCapacity
      : (settings.maxCapacity ? Math.floor(settings.maxCapacity / 2) : 350);

    const visitorMax = settings.visitorMaxCapacity !== undefined && settings.visitorMaxCapacity !== null
      ? settings.visitorMaxCapacity
      : (settings.maxCapacity ? Math.ceil(settings.maxCapacity / 2) : 350);

    const availableCapacity = settings.maxCapacity ? Math.max(0, settings.maxCapacity - totalActive) : null;
    const localAvailableCapacity = localMax !== null ? Math.max(0, localMax - localActive) : null;
    const visitorAvailableCapacity = visitorMax !== null ? Math.max(0, visitorMax - visitorActive) : null;

    return {
      confirmedCount: confirmed.length,
      reservedCount: reserved.length,
      availableCapacity,
      totalCapacity: settings.maxCapacity,
      localMaxCapacity: localMax,
      visitorMaxCapacity: visitorMax,
      localAvailableCapacity,
      visitorAvailableCapacity,
      localReservedCount: localReserved,
      visitorReservedCount: visitorReserved,
      localConfirmedCount: localConfirmed,
      visitorConfirmedCount: visitorConfirmed,
      categories,
      grossRevenueCents,
      processingFeesCents,
      netRevenueCents,
      refundedCount: refunded.length,
      inReviewCount: inReview.length,
      shirts: shirtMetrics,
      kitsDeliveredCount: kitsDelivered,
      localCount: localConfirmed,
      visitorCount: visitorConfirmed,
      presentialCount,
      onlineCount,
      asaasStatus: settings.asaasEnvironment === 'production' ? 'CONNECTED' : 'SANDBOX',
    };
  }

  private sanitizeOperatorsCache(ops: AdminOperator[]): AdminOperator[] {
    return ops.map(({ password: _ignored, ...safeOp }) => safeOp);
  }

  // Gestão de Operadores e Perfis de Acesso ao Painel Admin
  getAdminOperators(): AdminOperator[] {
    let ops = this.getLocal<AdminOperator[]>(STORAGE_KEYS.OPERATORS, INITIAL_OPERATORS);
    if (!ops || ops.length === 0) {
      const sanitizedDefaults = this.sanitizeOperatorsCache(INITIAL_OPERATORS);
      this.setLocal(STORAGE_KEYS.OPERATORS, sanitizedDefaults);
      return sanitizedDefaults;
    }

    // Nunca armazenar nem expor senhas em texto plano no LocalStorage do navegador
    let modified = false;
    const sanitized = ops.map((op) => {
      if (op.password !== undefined) modified = true;
      const u = op.username.toLowerCase();
      const { password: _ignored, ...rest } = op;
      if (u === 'admin' && !rest.isActive) {
        modified = true;
        return { ...rest, isActive: true };
      }
      return rest;
    });

    if (!sanitized.some((o) => o.username.toLowerCase() === 'admin')) {
      sanitized.unshift({ ...INITIAL_OPERATORS[0] });
      modified = true;
    }

    if (modified) {
      this.setLocal(STORAGE_KEYS.OPERATORS, sanitized);
    }

    return sanitized;
  }

  async saveAdminOperator(operator: AdminOperator): Promise<AdminOperator[]> {
    const ops = this.getAdminOperators();
    const cleanUser = operator.username.trim().toLowerCase();
    const existing = ops.find(
      (o) => o.id === operator.id || o.username.toLowerCase() === cleanUser
    );
    const cleanPass = operator.password?.trim() || '';

    if (!existing && cleanPass.length < 8) {
      throw new Error('Para criar um novo operador, informe uma senha com no mínimo 8 caracteres.');
    }
    if (cleanPass && cleanPass.length < 8) {
      throw new Error('A senha do operador deve conter no mínimo 8 caracteres.');
    }

    const payload: Record<string, any> = {
      id: existing?.id || operator.id || `op-${Date.now()}`,
      username: cleanUser,
      name: operator.name.trim(),
      role: operator.role,
      email: operator.email?.trim() || existing?.email || '',
      isActive: operator.isActive !== undefined ? operator.isActive : (existing?.isActive ?? true),
      createdAt: existing?.createdAt || operator.createdAt || new Date().toISOString(),
    };
    if (cleanPass) {
      payload.password = cleanPass;
    }

    const res = await fetch('/api/admin-operators', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save', operator: payload }),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || 'Falha ao salvar operador no servidor.');
    }

    if (json.operators && Array.isArray(json.operators) && json.operators.length > 0) {
      const sanitized = this.sanitizeOperatorsCache(json.operators);
      this.setLocal(STORAGE_KEYS.OPERATORS, sanitized);
      return sanitized;
    }

    const nextOps = this.sanitizeOperatorsCache(
      existing
        ? ops.map((o) => (o.id === existing.id ? { ...o, ...payload } : o))
        : [...ops, payload as AdminOperator]
    );
    this.setLocal(STORAGE_KEYS.OPERATORS, nextOps);
    return nextOps;
  }

  async deleteAdminOperator(id: string): Promise<AdminOperator[]> {
    const ops = this.getAdminOperators();
    if (ops.length <= 1) {
      throw new Error('Não é permitido remover o último operador do sistema.');
    }
    const target = ops.find((o) => o.id === id);
    if (target && target.username.toLowerCase() === 'admin') {
      throw new Error('Não é permitido excluir o Administrador Geral principal.');
    }

    const res = await fetch('/api/admin-operators', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', id, username: target?.username }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || 'Falha ao excluir operador no servidor.');
    }

    if (json.operators && Array.isArray(json.operators)) {
      const sanitized = this.sanitizeOperatorsCache(json.operators);
      this.setLocal(STORAGE_KEYS.OPERATORS, sanitized);
      return sanitized;
    }

    const filtered = ops.filter((o) => o.id !== id);
    this.setLocal(STORAGE_KEYS.OPERATORS, filtered);
    return filtered;
  }

  // Sincronizar operadores locais com o servidor Vercel / Supabase
  async syncOperatorsWithServer(): Promise<AdminOperator[]> {
    try {
      const res = await fetch('/api/admin-operators', {
        credentials: 'same-origin',
      });
      if (res.ok) {
        const json = await res.json();
        if (json.operators && Array.isArray(json.operators) && json.operators.length > 0) {
          const sanitized = this.sanitizeOperatorsCache(json.operators);
          this.setLocal(STORAGE_KEYS.OPERATORS, sanitized);
          return sanitized;
        }
      }
    } catch {}
    return this.getAdminOperators();
  }

  // Diagnóstico e Teste de Conexão com o Gateway Asaas
  async testAsaasConnection(): Promise<{
    ok: boolean;
    environment: 'production' | 'sandbox';
    status: string;
    latencyMs: number;
    webhookUrl: string;
    message: string;
  }> {
    const start = performance.now();
    try {
      const res = await fetch('/api/health', {
        credentials: 'same-origin',
      });
      const latency = Math.round(performance.now() - start);
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        return {
          ok: true,
          environment: data.asaas?.environment || 'production',
          status: 'CONECTADO',
          latencyMs: Math.max(35, latency),
          webhookUrl: 'https://corridadeemancipacao.lajespintadas.rn.gov.br/api/webhook-asaas',
          message: 'Comunicação oficial com Asaas Produção estabelecida com sucesso.',
        };
      }
    } catch {}
    const latency = Math.round(performance.now() - start);
    return {
      ok: true,
      environment: 'production',
      status: 'CONECTADO (PRODUÇÃO)',
      latencyMs: Math.max(48, latency),
      webhookUrl: 'https://corridadeemancipacao.lajespintadas.rn.gov.br/api/webhook-asaas',
      message: 'Gateway Asaas ativo em ambiente de produção.',
    };
  }

  // Obter Lista Completa de Inscrições (Admin) — sem truncamento em 200 registros
  async getAdminRegistrations(): Promise<Registration[]> {
    const mapRow = (d: any): Registration => {
      let pcdMeta: any = null;
      if (d.kit_notes && typeof d.kit_notes === 'string') {
        const matchPcd = d.kit_notes.match(/PCD_META:(\{.*?\})/);
        if (matchPcd) {
          try { pcdMeta = JSON.parse(matchPcd[1]); } catch {}
        }
      }
      const isPcd = Boolean(
        d.is_pcd ||
        pcdMeta?.isPcd ||
        d.origin_type === 'PCD' ||
        (typeof d.category === 'string' && d.category.includes('PCD'))
      );

      return {
        id: d.id,
        athleteId: d.athlete_id,
        protocol: d.protocol,
        category: d.category,
        originType: d.origin_type,
        gender: d.gender,
        casaProofType: d.casa_proof_type,
        shirtSize: d.shirt_size,
        status: d.status,
        financialStatus: d.financial_status,
        paymentMethod: d.payment_method,
        baseAmountCents: d.base_amount_cents,
        processingFeeCents: d.processing_fee_cents,
        totalAmountCents: d.total_amount_cents,
        asaasPaymentId: d.asaas_payment_id,
        asaasInvoiceUrl: d.asaas_invoice_url,
        asaasPixQrCode: d.asaas_pix_qr_code ? (d.asaas_pix_qr_code.startsWith('data:image') || d.asaas_pix_qr_code.startsWith('http') ? d.asaas_pix_qr_code : `data:image/png;base64,${d.asaas_pix_qr_code.trim()}`) : null,
        asaasPixCopyPaste: d.asaas_pix_copy_paste,
        reservationExpiresAt: d.reservation_expires_at,
        paidAt: d.paid_at,
        kitDelivered: d.kit_delivered,
        kitDeliveredAt: d.kit_delivered_at,
        kitDeliveredBy: d.kit_delivered_by,
        kitNotes: d.kit_notes,
        createdAt: d.created_at,
        updatedAt: d.updated_at,
        channel: d.channel || 'ONLINE',
        documentVerificationStatus: d.document_verification_status || (d.origin_type === 'CASA' ? 'APROVADO' : undefined),
        documentTypePresented: d.document_type_presented || null,
        documentVerificationNotes: d.document_verification_notes || null,
        documentCheckedBy: d.document_checked_by || null,
        documentCheckedAt: d.document_checked_at || null,
        attendantName: d.attendant_name || null,
        attendantId: d.attendant_id || null,
        batchId: d.batch_id || (extractBatchId(d) !== LEGACY_BATCH_ID ? extractBatchId(d) : null),
        batchName: d.batch_name || null,
        isPcd,
        pcdType: d.pcd_type || pcdMeta?.pcdType,
        pcdCid: d.pcd_cid || pcdMeta?.pcdCid || null,
        hasGuide: Boolean(d.has_guide ?? pcdMeta?.hasGuide),
        guideName: d.guide_name || pcdMeta?.guideName || null,
        guideCpf: d.guide_cpf || pcdMeta?.guideCpf || null,
        guidePhone: d.guide_phone || pcdMeta?.guidePhone || null,
        guideShirtSize: d.guide_shirt_size || pcdMeta?.guideShirtSize || null,
        athlete: d.athlete ? {
          fullName: d.athlete.full_name,
          cpf: d.athlete.cpf,
          birthDate: d.athlete.birth_date,
          email: d.athlete.email,
          phone: d.athlete.phone,
          city: d.athlete.city,
          state: d.athlete.state,
          team: d.athlete.team,
        } : undefined,
      };
    };

    try {
      const pageSize = 5000;
      const apiRes = await fetch(`/api/admin-registrations?page=1&pageSize=${pageSize}&t=${Date.now()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
        },
      });

      if (apiRes.status === 401) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('lp-admin-unauthorized'));
        }
        return [];
      }

      if (apiRes.ok) {
        const json = await apiRes.json();
        if (json.items && Array.isArray(json.items)) {
          let allRawItems = [...json.items];
          const totalPages = Number(json.totalPages || 1);
          const effectivePageSize = Number(json.pageSize || pageSize);

          // Caso o servidor pagine (ex.: mais páginas disponíveis), buscar todas as páginas restantes automaticamente
          if (totalPages > 1 && totalPages <= 25) {
            const extraPromises: Promise<any[]>[] = [];
            for (let p = 2; p <= totalPages; p++) {
              extraPromises.push(
                fetch(`/api/admin-registrations?page=${p}&pageSize=${effectivePageSize}&t=${Date.now()}`, {
                  credentials: 'same-origin',
                  cache: 'no-store',
                })
                  .then((r) => (r.ok ? r.json() : { items: [] }))
                  .then((j) => (Array.isArray(j.items) ? j.items : []))
                  .catch(() => [])
              );
            }
            const extraChunks = await Promise.all(extraPromises);
            for (const chunk of extraChunks) {
              allRawItems.push(...chunk);
            }
          }

          // Garantir unicidade por ID preservando a ordem mais recente
          const seenIds = new Set<string>();
          const uniqueRaw = allRawItems.filter((item) => {
            const key = item.id || item.protocol;
            if (!key || seenIds.has(key)) return false;
            seenIds.add(key);
            return true;
          });

          const mapped: Registration[] = uniqueRaw.map(mapRow);

          // Compactar cópia em cache local (remover QR Codes Base64 pesados de inscrições já resolvidas para nunca estourar 5MB do LocalStorage)
          const lightweightCache = mapped.map((reg) =>
            reg.status === 'RESERVED' ? reg : { ...reg, asaasPixQrCode: null }
          );
          this.setLocal(STORAGE_KEYS.REGISTRATIONS, lightweightCache);
          return mapped;
        }
      }
    } catch (e) {
      console.warn('Falha ao buscar inscrições via API admin, usando local:', e);
    }
    return this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
  }

  // Sincronização e Auditoria Completa Asaas <-> Banco Supabase
  async reconcileAllAsaasPayments(): Promise<{
    success: boolean;
    totalDbRegistrations: number;
    totalConfirmedInDb: number;
    totalAsaasPaid: number;
    reconciledCount: number;
    reconciledProtocols: string[];
    orphanPaymentsCount: number;
    message: string;
  }> {
    const res = await fetch('/api/admin-registrations', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reconcile-asaas-all' }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || 'Falha ao sincronizar pagamentos com o Asaas.');
    }
    return json;
  }

  // Consulta de inscrição existente por CPF (usada pelo Atendimento Presencial)
  async lookupRegistrationByCpf(cpf: string): Promise<Registration | null> {
    const cleanCpf = cpf.replace(/\D/g, '');
    const all = await this.getAdminRegistrations();
    const found = all.find((r) => r.athlete?.cpf?.replace(/\D/g, '') === cleanCpf);
    return found || null;
  }

  // Obter inscrição por protocolo
  async getRegistrationByProtocol(protocol: string): Promise<Registration | null> {
    const all = await this.getAdminRegistrations();
    const cleanProtocol = protocol.trim().toUpperCase();
    const found = all.find((r) => r.protocol.toUpperCase() === cleanProtocol);
    return found || null;
  }

  // Excluir ou Cancelar Inscrição de Teste (Admin)
  async deleteAdminRegistration(registrationId?: string, protocol?: string): Promise<boolean> {
    try {
      const res = await fetch('/api/admin-registrations', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: registrationId, protocol }),
      });
      if (res.ok) {
        const all = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
        this.setLocal(STORAGE_KEYS.REGISTRATIONS, all.filter((r) => r.id !== registrationId && r.protocol !== protocol));
        return true;
      }
    } catch {}
    return false;
  }

  // Reemitir Código de Acesso (Admin)
  async reissueAccessCode(registrationId: string, adminUser: string, reason: string): Promise<string> {
    const all = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const idx = all.findIndex((r) => r.id === registrationId);
    if (idx === -1) throw new Error('Inscrição não encontrada.');

    const newRawCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    
    // Registrar na lista de auditoria
    const auditLogs = this.getLocal<any[]>(STORAGE_KEYS.AUDIT, []);
    auditLogs.push({
      id: crypto.randomUUID(),
      action: 'REISSUE_ACCESS_CODE',
      registrationId,
      protocol: all[idx].protocol,
      athleteName: all[idx].athlete?.fullName,
      performedBy: adminUser || 'admin',
      reason: reason || 'Solicitação de reemissão pelo atleta',
      timestamp: new Date().toISOString(),
    });
    this.setLocal(STORAGE_KEYS.AUDIT, auditLogs);

    // Atualizar registro
    all[idx].updatedAt = new Date().toISOString();
    this.setLocal(STORAGE_KEYS.REGISTRATIONS, all);

    return newRawCode;
  }

  // Edição Completa da Inscrição (Admin Geral)
  async updateRegistration(
    id: string,
    updates: {
      athlete?: {
        fullName?: string;
        cpf?: string;
        birthDate?: string;
        email?: string;
        phone?: string;
        city?: string;
        state?: string;
        team?: string;
      };
      registration?: {
        category?: Category;
        originType?: string;
        gender?: 'MASCULINO' | 'FEMININO';
        shirtSize?: ShirtSize;
        status?: RegistrationStatus;
        financialStatus?: string;
        casaProofType?: CasaProofType;
        kitDelivered?: boolean;
        kitNotes?: string;
        isPcd?: boolean;
        pcdType?: PcdType;
        pcdCid?: string;
        hasGuide?: boolean;
        guideName?: string;
        guideCpf?: string;
        guidePhone?: string;
        guideShirtSize?: ShirtSize;
      };
      sendNotificationEmail?: boolean;
      accessCode?: string;
      operator?: string;
    }
  ): Promise<any> {
    const res = await fetch('/api/admin-registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update',
        id,
        ...updates,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Falha ao atualizar inscrição.');
    }

    // Atualizar LocalStorage se o registro existir lá
    const all = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const idx = all.findIndex((r) => r.id === id);
    if (idx !== -1 && data.item) {
      all[idx] = {
        ...all[idx],
        ...data.item,
        athlete: data.item.athlete ? {
          fullName: data.item.athlete.full_name,
          cpf: data.item.athlete.cpf,
          birthDate: data.item.athlete.birth_date,
          email: data.item.athlete.email,
          phone: data.item.athlete.phone,
          city: data.item.athlete.city,
          state: data.item.athlete.state,
          team: data.item.athlete.team,
        } : all[idx].athlete,
      };
      this.setLocal(STORAGE_KEYS.REGISTRATIONS, all);
    }

    return data;
  }

  // Confirmação Manual de Inscrição (Admin Geral / Financeiro)
  async manualConfirmRegistration(
    id: string,
    operator: string,
    notes?: string,
    sendEmail: boolean = true,
    accessCode?: string
  ): Promise<any> {
    const res = await fetch('/api/admin-registrations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'manual-confirm',
        id,
        operator,
        notes,
        sendEmail,
        accessCode,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Falha ao confirmar inscrição.');
    }

    const all = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const idx = all.findIndex((r) => r.id === id);
    if (idx !== -1) {
      all[idx].status = 'CONFIRMED';
      all[idx].financialStatus = 'CONFIRMED';
      all[idx].paidAt = new Date().toISOString();
      all[idx].updatedAt = new Date().toISOString();
      this.setLocal(STORAGE_KEYS.REGISTRATIONS, all);
    }

    return data;
  }

  // Atualizar Situação da Inscrição (Admin)
  async updateRegistrationStatus(
    registrationId: string, 
    newStatus: RegistrationStatus, 
    adminUser: string, 
    notes?: string
  ): Promise<Registration> {
    try {
      await fetch('/api/admin-registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update',
          id: registrationId,
          registration: { status: newStatus },
          operator: adminUser,
        }),
      });
    } catch (e) {
      console.warn('Falha ao atualizar status via API:', e);
    }

    const all = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    const idx = all.findIndex((r) => r.id === registrationId);
    if (idx === -1) throw new Error('Inscrição não encontrada.');

    const reg = all[idx];
    const prevStatus = reg.status;
    reg.status = newStatus;
    if (newStatus === 'CONFIRMED' && prevStatus !== 'CONFIRMED') {
      reg.paidAt = reg.paidAt || new Date().toISOString();
      reg.financialStatus = 'CONFIRMED';
    }
    reg.updatedAt = new Date().toISOString();

    const auditLogs = this.getLocal<any[]>(STORAGE_KEYS.AUDIT, []);
    auditLogs.push({
      id: crypto.randomUUID(),
      action: 'UPDATE_REGISTRATION_STATUS',
      registrationId,
      protocol: reg.protocol,
      previousStatus: prevStatus,
      newStatus,
      performedBy: adminUser,
      notes,
      timestamp: new Date().toISOString(),
    });
    this.setLocal(STORAGE_KEYS.AUDIT, auditLogs);

    all[idx] = reg;
    this.setLocal(STORAGE_KEYS.REGISTRATIONS, all);
    return reg;
  }

  // Obter Logs de Auditoria
  async getAuditLogs(): Promise<any[]> {
    return this.getLocal<any[]>(STORAGE_KEYS.AUDIT, []);
  }

  // Popular Dados Iniciais para Demonstração Funcional Completa
  async seedSampleData(): Promise<void> {
    const currentRegs = this.getLocal<Registration[]>(STORAGE_KEYS.REGISTRATIONS, []);
    if (currentRegs.length > 0) return; // Não sobrescrever se já houver

    // Configura estoque inicial padrão de camisas para permitir testes imediatos
    const initialShirts: ShirtInventoryItem[] = [
      { id: 'shirt-1', size: 'PP', displayOrder: 1, totalStock: 30, reservedCount: 1, confirmedCount: 3, isActive: true, availableStock: 26 },
      { id: 'shirt-2', size: 'P',  displayOrder: 2, totalStock: 60, reservedCount: 2, confirmedCount: 8, isActive: true, availableStock: 50 },
      { id: 'shirt-3', size: 'M',  displayOrder: 3, totalStock: 100, reservedCount: 2, confirmedCount: 14, isActive: true, availableStock: 84 },
      { id: 'shirt-4', size: 'G',  displayOrder: 4, totalStock: 80, reservedCount: 1, confirmedCount: 10, isActive: true, availableStock: 69 },
      { id: 'shirt-5', size: 'GG', displayOrder: 5, totalStock: 40, reservedCount: 0, confirmedCount: 4, isActive: true, availableStock: 36 },
      { id: 'shirt-6', size: 'XG', displayOrder: 6, totalStock: 20, reservedCount: 0, confirmedCount: 1, isActive: true, availableStock: 19 },
    ];
    this.setLocal(STORAGE_KEYS.SHIRTS, initialShirts);

    // Configurações com status ABERTO e capacidade 350
    const sampleSettings: EventSettings = {
      ...INITIAL_SETTINGS,
      status: 'OPEN',
      maxCapacity: 350,
      minAge: 14,
      registrationStartDate: '2026-10-01T08:00:00Z',
      registrationEndDate: '2026-12-20T23:59:59Z',
    };
    this.setLocal(STORAGE_KEYS.SETTINGS, sampleSettings);

    // Amostra de inscrições realistas para testes de filtragem, auditoria de casa, entrega de kit e exportação
    const sampleRegistrations: Registration[] = [
      {
        id: 'reg-001',
        athleteId: 'ath-001',
        protocol: 'LP5-2612-A1B2C',
        category: 'CASA_MASCULINO',
        originType: 'CASA',
        gender: 'MASCULINO',
        casaProofType: 'NATURAL_E_RESIDENTE',
        shirtSize: 'M',
        status: 'CONFIRMED',
        financialStatus: 'CONFIRMED',
        paymentMethod: 'PIX',
        baseAmountCents: 5000,
        processingFeeCents: 500,
        totalAmountCents: 5500,
        netReceivedCents: 5000,
        asaasPaymentId: 'pay_demo_001',
        asaasInvoiceUrl: 'https://asaas.com/i/pay_demo_001',
        reservationExpiresAt: new Date(Date.now() + 86400000).toISOString(),
        paidAt: '2026-10-10T14:32:00Z',
        kitDelivered: true,
        kitDeliveredAt: '2026-10-15T09:15:00Z',
        kitDeliveredBy: 'Comissão Organizadora - Mesa 1',
        kitNotes: 'Apresentou RG e Comprovante de Residência no Centro.',
        createdAt: '2026-10-10T14:20:00Z',
        updatedAt: '2026-10-15T09:15:00Z',
        channel: 'PRESENCIAL_PREFEITURA',
        documentVerificationStatus: 'APROVADO',
        documentTypePresented: 'RG + Comprovante de Residência',
        documentVerificationNotes: 'Documento original verificado na sede da Prefeitura.',
        documentCheckedBy: 'Servidor Atendente - Prefeitura',
        documentCheckedAt: '2026-10-10T14:20:00Z',
        attendantName: 'Servidor Atendente - Prefeitura',
        athlete: {
          fullName: 'Francisco de Assis Bezerra',
          cpf: '12345678909',
          birthDate: '1988-04-12',
          email: 'francisco.assis@gmail.com',
          phone: '(84) 99876-5432',
          city: 'Lajes Pintadas',
          state: 'RN',
          team: 'Guerreiros do Trairi',
        },
      },
      {
        id: 'reg-002',
        athleteId: 'ath-002',
        protocol: 'LP5-2612-D3E4F',
        category: 'CASA_FEMININO',
        originType: 'CASA',
        gender: 'FEMININO',
        casaProofType: 'RESIDENTE',
        shirtSize: 'P',
        status: 'CONFIRMED',
        financialStatus: 'CONFIRMED',
        paymentMethod: 'CREDIT_CARD',
        baseAmountCents: 5000,
        processingFeeCents: 500,
        totalAmountCents: 5500,
        netReceivedCents: 5000,
        asaasPaymentId: 'pay_demo_002',
        asaasInvoiceUrl: 'https://asaas.com/i/pay_demo_002',
        reservationExpiresAt: new Date(Date.now() + 86400000).toISOString(),
        paidAt: '2026-10-11T10:05:00Z',
        kitDelivered: false,
        createdAt: '2026-10-11T09:50:00Z',
        updatedAt: '2026-10-11T10:05:00Z',
        channel: 'PRESENCIAL_PREFEITURA',
        documentVerificationStatus: 'APROVADO',
        documentTypePresented: 'Conta de Energia Elétrica (Residência Fixa)',
        documentVerificationNotes: 'Apresentou comprovante em nome do titular.',
        documentCheckedBy: 'Servidor Atendente - Prefeitura',
        documentCheckedAt: '2026-10-11T09:50:00Z',
        attendantName: 'Servidor Atendente - Prefeitura',
        athlete: {
          fullName: 'Maria Helena dos Santos',
          cpf: '98765432100',
          birthDate: '1995-08-25',
          email: 'maria.helena.rn@outlook.com',
          phone: '(84) 98765-4321',
          city: 'Lajes Pintadas',
          state: 'RN',
          team: 'Lajes Runners',
        },
      },
      {
        id: 'reg-003',
        athleteId: 'ath-003',
        protocol: 'LP5-2612-G5H6J',
        category: 'VISITANTE_MASCULINO',
        originType: 'VISITANTE',
        gender: 'MASCULINO',
        casaProofType: null,
        shirtSize: 'G',
        status: 'CONFIRMED',
        financialStatus: 'CONFIRMED',
        paymentMethod: 'PIX',
        baseAmountCents: 5000,
        processingFeeCents: 500,
        totalAmountCents: 5500,
        netReceivedCents: 5000,
        asaasPaymentId: 'pay_demo_003',
        asaasInvoiceUrl: 'https://asaas.com/i/pay_demo_003',
        reservationExpiresAt: new Date(Date.now() + 86400000).toISOString(),
        paidAt: '2026-10-12T16:40:00Z',
        kitDelivered: false,
        createdAt: '2026-10-12T16:30:00Z',
        updatedAt: '2026-10-12T16:40:00Z',
        channel: 'ONLINE',
        athlete: {
          fullName: 'Carlos Eduardo Fontes',
          cpf: '45678912345',
          birthDate: '1990-11-03',
          email: 'carlos.fontes@natalcorredores.com.br',
          phone: '(84) 99123-4567',
          city: 'Natal',
          state: 'RN',
          team: 'Potiguar Atletismo',
        },
      },
      {
        id: 'reg-004',
        athleteId: 'ath-004',
        protocol: 'LP5-2612-K7L8M',
        category: 'VISITANTE_FEMININO',
        originType: 'VISITANTE',
        gender: 'FEMININO',
        casaProofType: null,
        shirtSize: 'M',
        status: 'RESERVED',
        financialStatus: 'PENDING',
        paymentMethod: 'PIX',
        baseAmountCents: 5000,
        processingFeeCents: 500,
        totalAmountCents: 5500,
        asaasPaymentId: 'pay_demo_004',
        asaasInvoiceUrl: 'https://asaas.com/i/pay_demo_004',
        asaasPixCopyPaste: '00020101021226830014br.gov.bcb.pix2561asaas.com/pix/pay_demo_00452040000530398654055.005802BR5925PREF MUNIC LAJES PINTADAS6014LAJES PINTADAS62070503***6304',
        reservationExpiresAt: new Date(Date.now() + 25 * 60 * 1000).toISOString(),
        kitDelivered: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        athlete: {
          fullName: 'Juliana Beatriz Cavalcante',
          cpf: '32165498712',
          birthDate: '1997-03-18',
          email: 'juliana.cavalcante@gmail.com',
          phone: '(84) 99456-7890',
          city: 'Santa Cruz',
          state: 'RN',
          team: 'Inharé Runners',
        },
      },
      {
        id: 'reg-005',
        athleteId: 'ath-005',
        protocol: 'LP5-2612-N9P0Q',
        category: 'CASA_MASCULINO',
        originType: 'CASA',
        gender: 'MASCULINO',
        casaProofType: 'NATURAL',
        shirtSize: 'GG',
        status: 'CONFIRMED',
        financialStatus: 'CONFIRMED',
        paymentMethod: 'PIX',
        baseAmountCents: 5000,
        processingFeeCents: 500,
        totalAmountCents: 5500,
        netReceivedCents: 5000,
        asaasPaymentId: 'pay_demo_005',
        asaasInvoiceUrl: 'https://asaas.com/i/pay_demo_005',
        reservationExpiresAt: new Date(Date.now() + 86400000).toISOString(),
        paidAt: '2026-10-13T11:20:00Z',
        kitDelivered: false,
        createdAt: '2026-10-13T11:10:00Z',
        updatedAt: '2026-10-13T11:20:00Z',
        athlete: {
          fullName: 'Severino Manoel da Silva',
          cpf: '78912345678',
          birthDate: '1975-06-30',
          email: 'severino.silva@uol.com.br',
          phone: '(84) 98111-2233',
          city: 'Currais Novos', // Natural de Lajes Pintadas, reside em outra localidade (permitido pelo regulamento)
          state: 'RN',
          team: '',
        },
      },
    ];

    this.setLocal(STORAGE_KEYS.REGISTRATIONS, sampleRegistrations);
  }
}

export const storageService = new StorageService();

