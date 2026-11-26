import type { VercelRequest, VercelResponse } from '@vercel/node';
import { memoryStore } from './_lib/state.js';
import {
  applyCors,
  getSessionFromRequest,
  getSupabase,
  normalizeKey,
} from './_lib/security.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, 'GET, OPTIONS', true)) {
    return;
  }

  const session = getSessionFromRequest(req);
  const asaasKey = normalizeKey(process.env.ASAAS_API_KEY);
  const asaasEnv = normalizeKey(process.env.ASAAS_ENVIRONMENT).toLowerCase() || 'sandbox';
  const smtpUser = normalizeKey(process.env.SMTP_USER);
  const smtpHost = normalizeKey(process.env.SMTP_HOST);

  // Resposta mínima pública para uptime monitors sem expor prefixo de chaves ou credenciais
  if (!session) {
    return res.status(200).json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      asaas: {
        environment: asaasEnv,
      },
    });
  }

  // Diagnóstico completo somente para operador autenticado
  const supabase = getSupabase();
  let supaStatus = 'not_configured';

  if (supabase) {
    try {
      const { data, error } = await supabase.from('event_settings').select('status').limit(1);
      supaStatus = error ? `error: ${error.message}` : `connected (event status: ${data?.[0]?.status})`;
    } catch (e: any) {
      supaStatus = `exception: ${e.message}`;
    }
  }

  const memUsage = process.memoryUsage();
  return res.status(200).json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    supabase: {
      status: supaStatus,
    },
    asaas: {
      isConfigured: Boolean(asaasKey),
      environment: asaasEnv,
    },
    email: {
      isConfigured: Boolean(smtpHost && smtpUser && process.env.SMTP_PASS),
      provider: 'SMTP',
    },
    memory: {
      rssMb: Math.round(memUsage.rss / 1024 / 1024),
      heapUsedMb: Math.round(memUsage.heapUsed / 1024 / 1024),
    },
    p95LatencyMs: memoryStore.getP95Latency(),
    activeRegistrations: memoryStore.registrations.size,
  });
}
