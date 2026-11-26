// ==============================================================================
// VERCEL SERVERLESS FUNCTION: /api/admin/settings
// Atualização e leitura segura de configurações do evento via Service Role
// ==============================================================================

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getBatchState, saveBatches } from './_lib/state.js';
import { applyCors, getSupabase, requireAdminSession } from './_lib/security.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, 'GET, POST, OPTIONS', true)) {
    return;
  }

  const supabase = getSupabase();

  if (req.method === 'POST') {
    const session = requireAdminSession(req, res, ['ADMIN_GERAL']);
    if (!session) return;

    const updates = req.body || {};

    // Lotes de inscrição (persistência própria, independente das demais colunas)
    if (updates.registrationBatches !== undefined) {
      try {
        await saveBatches(supabase, updates.registrationBatches, session.username || updates.updatedBy);
      } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Erro ao salvar os lotes de inscrição.' });
      }
    }

    if (supabase) {
      try {
        const dbUpdates: any = { updated_at: new Date().toISOString() };
        if (updates.status) dbUpdates.status = updates.status;
        if (updates.basePriceCents !== undefined && Number(updates.basePriceCents) > 0) {
          dbUpdates.base_price_cents = Math.round(Number(updates.basePriceCents));
        }
        if (updates.maxCapacity !== undefined) dbUpdates.max_capacity = updates.maxCapacity;
        if (updates.localMaxCapacity !== undefined) dbUpdates.local_max_capacity = updates.localMaxCapacity;
        if (updates.visitorMaxCapacity !== undefined) dbUpdates.visitor_max_capacity = updates.visitorMaxCapacity;
        if (updates.minAge !== undefined) dbUpdates.min_age = updates.minAge;
        if (updates.minorRules !== undefined) dbUpdates.minor_rules = updates.minorRules;
        if (updates.startTime !== undefined) dbUpdates.start_time = updates.startTime;
        if (updates.startLocation !== undefined) dbUpdates.start_location = updates.startLocation;
        if (updates.registrationStartDate !== undefined) dbUpdates.registration_start_date = updates.registrationStartDate;
        if (updates.registrationEndDate !== undefined) dbUpdates.registration_end_date = updates.registrationEndDate;
        if (updates.kitPickupInfo !== undefined) dbUpdates.kit_pickup_info = updates.kitPickupInfo;
        if (updates.cancellationPolicy !== undefined) dbUpdates.cancellation_policy = updates.cancellationPolicy;
        if (updates.organizerName !== undefined) dbUpdates.organizer_name = updates.organizerName;
        if (updates.organizerContact !== undefined) dbUpdates.organizer_contact = updates.organizerContact;
        if (updates.revenueResponsible !== undefined) dbUpdates.revenue_responsible = updates.revenueResponsible;
        if (updates.asaasEnvironment !== undefined) dbUpdates.asaas_environment = updates.asaasEnvironment;
        if (updates.asaasPixFixedFeeCents !== undefined) dbUpdates.asaas_pix_fixed_fee_cents = updates.asaasPixFixedFeeCents;
        if (updates.asaasCreditFixedFeeCents !== undefined) dbUpdates.asaas_credit_fixed_fee_cents = updates.asaasCreditFixedFeeCents;
        if (updates.asaasCreditPercentFee !== undefined) dbUpdates.asaas_credit_percent_fee = updates.asaasCreditPercentFee;
        if (updates.termsContent !== undefined) dbUpdates.terms_content = updates.termsContent;
        if (updates.privacyContent !== undefined) dbUpdates.privacy_content = updates.privacyContent;

        let { error } = await supabase
          .from('event_settings')
          .update(dbUpdates)
          .eq('is_singleton', true);

        // Se colunas de cota ainda não existirem na tabela event_settings do Postgres, salvar via audit_logs
        if (error && (error.message.includes('local_max_capacity') || error.message.includes('visitor_max_capacity') || error.code === 'PGRST204')) {
          const fallbackUpdates = { ...dbUpdates };
          delete fallbackUpdates.local_max_capacity;
          delete fallbackUpdates.visitor_max_capacity;

          const retryRes = await supabase
            .from('event_settings')
            .update(fallbackUpdates)
            .eq('is_singleton', true);

          if (retryRes.error) {
            return res.status(500).json({ error: retryRes.error.message });
          }

          // Persistir cotas no banco via audit_logs
          try {
            await supabase.from('audit_logs').insert({
              actor_id: session.username,
              action: 'UPDATE_QUOTAS',
              resource_type: 'CATEGORY_QUOTAS',
              details: {
                localMaxCapacity: updates.localMaxCapacity,
                visitorMaxCapacity: updates.visitorMaxCapacity,
              },
            });
          } catch {}
          error = null;
        }

        if (error) {
          return res.status(500).json({ error: error.message });
        }
        let batchState = null;
        try {
          batchState = await getBatchState(supabase);
        } catch {}
        return res.status(200).json({ success: true, batchState });
      } catch (err: any) {
        return res.status(500).json({ error: err.message });
      }
    }

    let localBatchState = null;
    try {
      localBatchState = await getBatchState(null);
    } catch {}
    return res.status(200).json({ success: true, localOnly: true, batchState: localBatchState });
  }

  // GET: Somente leitura (sem mutações implícitas de status)
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('event_settings')
        .select('*')
        .limit(1)
        .single();

      if (error) {
        return res.status(500).json({ error: error.message });
      }

      // Garantir que valor base no banco seja válido (> 0)
      if (data && (!data.base_price_cents || data.base_price_cents <= 0)) {
        data.base_price_cents = 5000;
      }

      // Se cotas não vierem na tabela event_settings, carregar do audit_logs
      if (data) {
        if (data.local_max_capacity === undefined || data.local_max_capacity === null) {
          try {
            const { data: quotaLogs } = await supabase
              .from('audit_logs')
              .select('details')
              .eq('resource_type', 'CATEGORY_QUOTAS')
              .order('created_at', { ascending: false })
              .limit(1);
            if (quotaLogs && quotaLogs.length > 0 && quotaLogs[0].details) {
              data.local_max_capacity = quotaLogs[0].details.localMaxCapacity;
              data.visitor_max_capacity = quotaLogs[0].details.visitorMaxCapacity;
            }
          } catch {}
        }
        if (data.local_max_capacity === undefined || data.local_max_capacity === null) {
          data.local_max_capacity = data.max_capacity ? Math.floor(data.max_capacity / 2) : 350;
          data.visitor_max_capacity = data.max_capacity ? Math.ceil(data.max_capacity / 2) : 350;
        }
      }

      let batchState = null;
      try {
        batchState = await getBatchState(supabase, data);
        if (data && batchState?.current) {
          data.base_price_cents = batchState.current.basePriceCents;
        }
      } catch (batchErr) {
        console.warn('[admin-settings] Falha ao calcular lotes:', batchErr);
      }

      return res.status(200).json({ settings: data, batchState });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  // Sem Supabase: lotes mantidos no motor em memória
  let memoryBatchState = null;
  try {
    memoryBatchState = await getBatchState(null);
  } catch {}
  return res.status(200).json({ settings: null, batchState: memoryBatchState });
}
