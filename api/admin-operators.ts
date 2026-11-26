// ==============================================================================
// VERCEL SERVERLESS FUNCTION: /api/admin-operators
// Gestão segura de operadores, perfis RBAC, hash scrypt e sessão em cookie HttpOnly
// ==============================================================================

import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { SupabaseClient } from '@supabase/supabase-js';
import { memoryStore, StoredOperator } from './_lib/state.js';
import {
  applyCors,
  checkRateLimit,
  clearAdminSessionCookie,
  getClientIp,
  getSessionFromRequest,
  getSupabase,
  hashPassword,
  isPasswordHashed,
  OperatorRole,
  requireAdminSession,
  setAdminSessionCookie,
  signAdminSession,
} from './_lib/security.js';

const OPERATORS_AUDIT_RESOURCE = 'ADMIN_OPERATORS_STATE';
const VALID_ROLES: OperatorRole[] = ['ADMIN_GERAL', 'ATENDIMENTO', 'FINANCEIRO', 'ENTREGA_KIT'];

function sanitizeOperator(op: StoredOperator) {
  return {
    id: op.id,
    username: op.username,
    name: op.name,
    role: op.role,
    email: op.email || '',
    isActive: op.isActive,
    createdAt: op.createdAt,
    lastLoginAt: op.lastLoginAt || null,
    hasPassword: Boolean(op.passwordHash || op.password),
  };
}

function serializeOperatorForDb(op: StoredOperator) {
  let passwordHash = op.passwordHash;
  if (!passwordHash && op.password && op.password.trim()) {
    passwordHash = isPasswordHashed(op.password.trim())
      ? op.password.trim()
      : hashPassword(op.password.trim());
  }

  return {
    id: op.id,
    username: op.username,
    name: op.name,
    role: op.role,
    email: op.email || '',
    isActive: op.isActive,
    createdAt: op.createdAt,
    lastLoginAt: op.lastLoginAt || null,
    passwordHash,
  };
}

async function loadOperatorsFromDb(supabase: SupabaseClient | null): Promise<StoredOperator[]> {
  if (!supabase) {
    return memoryStore.getOperators();
  }
  try {
    const { data: logs } = await supabase
      .from('audit_logs')
      .select('details')
      .eq('resource_type', OPERATORS_AUDIT_RESOURCE)
      .order('created_at', { ascending: false })
      .limit(1);

    if (logs && logs.length > 0 && logs[0].details && Array.isArray((logs[0].details as any).operators)) {
      const dbOps = (logs[0].details as any).operators as StoredOperator[];
      if (dbOps.length > 0) {
        memoryStore.operators.clear();
        for (const op of dbOps) {
          if (op && op.username) {
            memoryStore.operators.set(op.username.trim().toLowerCase(), op);
          }
        }
      }
    }
  } catch (err) {
    console.warn('Falha ao carregar operadores do Supabase, usando memória:', err);
  }
  return memoryStore.getOperators();
}

async function saveOperatorsToDb(supabase: SupabaseClient | null, actor = 'ADMIN'): Promise<StoredOperator[]> {
  const all = memoryStore.getOperators();
  if (!supabase) return all;
  try {
    const sanitizedForDb = all.map(serializeOperatorForDb);
    await supabase.from('audit_logs').insert({
      actor_id: actor,
      action: 'SYNC_OPERATORS',
      resource_type: OPERATORS_AUDIT_RESOURCE,
      details: { operators: sanitizedForDb },
    });
  } catch (err) {
    console.warn('Falha ao persistir operadores no Supabase:', err);
  }
  return all;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, 'GET, POST, OPTIONS', true)) {
    return;
  }

  const supabase = getSupabase();

  try {
    await loadOperatorsFromDb(supabase);

    // 1. GET: Verifica sessão atual ou lista operadores (restrito a ADMIN_GERAL)
    if (req.method === 'GET') {
      if (req.query?.action === 'session') {
        const session = getSessionFromRequest(req);
        if (!session) {
          return res.status(200).json({ success: true, authenticated: false, operator: null });
        }

        const dbOp = memoryStore.operators.get(session.username.toLowerCase());
        if (dbOp && !dbOp.isActive) {
          clearAdminSessionCookie(res, req);
          return res.status(200).json({ success: true, authenticated: false, operator: null });
        }

        return res.status(200).json({
          success: true,
          authenticated: true,
          operator: {
            id: session.sub,
            username: dbOp?.username || session.username,
            name: dbOp?.name || session.name,
            role: dbOp?.role || session.role,
            email: dbOp?.email || '',
          },
        });
      }

      const session = requireAdminSession(req, res, ['ADMIN_GERAL']);
      if (!session) return;

      const ops = memoryStore.getOperators().map(sanitizeOperator);
      return res.status(200).json({
        success: true,
        operators: ops,
      });
    }

    if (req.method === 'POST') {
      const { action, username, password, operator, id } = req.body || {};

      // 2. Logout
      if (action === 'logout') {
        clearAdminSessionCookie(res, req);
        return res.status(200).json({ success: true });
      }

      // 3. Autenticação / Login com criação de sessão HttpOnly assinada
      if (action === 'auth') {
        const clientIp = getClientIp(req);
        const rl = checkRateLimit(`admin-auth:${clientIp}`, 12, 15 * 60 * 1000);
        if (!rl.allowed) {
          res.setHeader('Retry-After', String(rl.retryAfterSec));
          return res.status(429).json({
            success: false,
            error: `Muitas tentativas de login. Aguarde ${rl.retryAfterSec}s antes de tentar novamente.`,
          });
        }

        const cleanUser = String(username || '').trim().toLowerCase().replace(/^@/, '');
        const cleanPass = String(password || '').trim();

        if (!cleanUser || !cleanPass) {
          return res.status(400).json({ success: false, error: 'Usuário e senha são obrigatórios.' });
        }

        const hasAnyConfiguredPassword = memoryStore
          .getOperators()
          .some((op) => Boolean(op.passwordHash || op.password));

        if (!hasAnyConfiguredPassword) {
          return res.status(401).json({
            success: false,
            error: 'Nenhum operador possui senha configurada no servidor. Configure ADMIN_DEFAULT_PASS nas variáveis de ambiente.',
          });
        }

        const authenticated = memoryStore.authenticateOperator(cleanUser, cleanPass);
        if (authenticated) {
          await saveOperatorsToDb(supabase, authenticated.username);
          const token = signAdminSession({
            sub: authenticated.id,
            username: authenticated.username,
            role: authenticated.role,
            name: authenticated.name,
          });
          setAdminSessionCookie(res, token, req);

          return res.status(200).json({
            success: true,
            operator: {
              id: authenticated.id,
              username: authenticated.username,
              name: authenticated.name,
              role: authenticated.role,
              email: authenticated.email,
              loggedAt: new Date().toISOString(),
            },
          });
        }

        return res.status(401).json({
          success: false,
          error: 'Credenciais incorretas. Verifique o usuário e a senha digitados.',
        });
      }

      // A partir daqui todas as ações exigem sessão válida de ADMIN_GERAL
      const session = requireAdminSession(req, res, ['ADMIN_GERAL']);
      if (!session) return;

      // 4. Salvar / Criar / Editar Operador
      if (action === 'save') {
        if (!operator || !operator.name || !operator.username) {
          return res.status(400).json({ success: false, error: 'Nome e usuário são obrigatórios.' });
        }

        if (!VALID_ROLES.includes(operator.role)) {
          return res.status(400).json({ success: false, error: 'Perfil de acesso inválido.' });
        }

        const cleanUsername = String(operator.username).trim().toLowerCase().replace(/^@/, '');
        if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
          return res.status(400).json({
            success: false,
            error: 'O nome de usuário deve ter entre 3 e 32 caracteres (letras, números, ponto, hífen ou _).',
          });
        }

        const newPassword = typeof operator.password === 'string' ? operator.password.trim() : '';
        if (newPassword && newPassword.length < 8) {
          return res.status(400).json({
            success: false,
            error: 'A senha do operador deve ter no mínimo 8 caracteres.',
          });
        }

        if ((cleanUsername === 'admin' || operator.id === 'op-admin') && operator.isActive === false) {
          return res.status(400).json({
            success: false,
            error: 'O administrador principal não pode ser desativado.',
          });
        }

        // Se o username mudou durante edição (mesmo id, outro username), remover chave antiga
        if (operator.id) {
          for (const [k, existingOp] of memoryStore.operators.entries()) {
            if (existingOp.id === operator.id && k !== cleanUsername) {
              memoryStore.operators.delete(k);
            }
          }
        }

        const saved = memoryStore.saveOperator({
          ...operator,
          username: cleanUsername,
          password: newPassword || undefined,
        } as StoredOperator);

        const operators = await saveOperatorsToDb(supabase, session.username);

        return res.status(200).json({
          success: true,
          operator: sanitizeOperator(saved),
          operators: operators.map(sanitizeOperator),
        });
      }

      // 5. Excluir Operador
      if (action === 'delete') {
        const targetId = id || username;
        if (!targetId) {
          return res.status(400).json({ success: false, error: 'ID do operador não informado.' });
        }

        if (targetId === session.sub || String(targetId).toLowerCase() === session.username.toLowerCase()) {
          return res.status(400).json({
            success: false,
            error: 'Não é possível excluir o operador atualmente autenticado.',
          });
        }

        const deleted = memoryStore.deleteOperator(String(targetId));
        const operators = deleted
          ? await saveOperatorsToDb(supabase, session.username)
          : memoryStore.getOperators();

        return res.status(200).json({
          success: deleted,
          operators: operators.map(sanitizeOperator),
          message: deleted ? 'Operador excluído com sucesso.' : 'Não foi possível excluir o operador principal.',
        });
      }

      // 6. Listagem via POST
      if (action === 'list') {
        return res.status(200).json({
          success: true,
          operators: memoryStore.getOperators().map(sanitizeOperator),
        });
      }

      return res.status(400).json({ success: false, error: 'Ação inválida.' });
    }

    return res.status(405).json({ error: 'Método não permitido.' });
  } catch (err: any) {
    console.error('Erro na API /api/admin-operators:', err);
    return res.status(400).json({
      success: false,
      error: err.message || 'Erro ao processar requisição de operadores.',
    });
  }
}
