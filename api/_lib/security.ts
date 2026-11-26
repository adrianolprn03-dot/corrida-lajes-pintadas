// ==============================================================================
// SECURITY UTILITIES: Sessão assinada (HMAC-SHA256 + HttpOnly Cookie), RBAC,
// Password Hashing (scrypt), CORS restritivo, Rate Limiting e Sanitização
// ==============================================================================

import crypto from 'crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export type OperatorRole = 'ADMIN_GERAL' | 'ATENDIMENTO' | 'FINANCEIRO' | 'ENTREGA_KIT';

export interface AdminSessionPayload {
  sub: string;
  username: string;
  role: OperatorRole;
  name: string;
  iat: number;
  exp: number;
}

const SESSION_COOKIE_NAME = 'lp_admin_session';
const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 horas
const GLOBAL_STORE_KEY = '__lpSecurityState';

interface SecurityGlobalState {
  ephemeralSecret?: string;
  rateLimitMap: Map<string, { count: number; resetAt: number }>;
}

function getSecurityGlobals(): SecurityGlobalState {
  const g = globalThis as unknown as Record<string, SecurityGlobalState | undefined>;
  if (!g[GLOBAL_STORE_KEY]) {
    g[GLOBAL_STORE_KEY] = {
      rateLimitMap: new Map(),
    };
  }
  return g[GLOBAL_STORE_KEY]!;
}

// ------------------------------------------------------------------------------
// Normalização de credenciais e conexão Supabase (sem VITE_SERVICE_ROLE_KEY)
// ------------------------------------------------------------------------------

export function normalizeSupabaseUrl(rawUrl?: string): string {
  if (!rawUrl) return '';
  let url = rawUrl.trim().replace(/^["']|["']$/g, '');
  const dashboardMatch = url.match(/supabase\.com\/dashboard\/project\/([a-z0-9_-]+)/i);
  if (dashboardMatch) return `https://${dashboardMatch[1]}.supabase.co`;
  url = url.replace(/\/rest\/v1\/?$/, '');
  url = url.replace(/\/+$/, '');
  return url;
}

export function normalizeKey(rawKey?: string): string {
  if (!rawKey) return '';
  return rawKey
    .replace(/\\n/g, '')
    .replace(/\\r/g, '')
    .replace(/[\r\n]+/g, '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
}

export function getSupabase(): SupabaseClient | null {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);
  const key = normalizeKey(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SERVICE_ROLE_KEY);
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

// ------------------------------------------------------------------------------
// Password Hashing com Node crypto.scrypt + compatibilidade legada controlada
// ------------------------------------------------------------------------------

export function hashPassword(password: string): string {
  const clean = (password || '').trim();
  if (!clean) {
    throw new Error('Senha não pode ser vazia.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function isPasswordHashed(stored?: string | null): boolean {
  return typeof stored === 'string' && stored.startsWith('scrypt$');
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB) && a.length === b.length;
}

export function verifyPassword(
  password: string,
  stored?: string | null
): { valid: boolean; needsRehash: boolean } {
  const clean = (password || '').trim();
  const target = (stored || '').trim();
  if (!clean || !target) return { valid: false, needsRehash: false };

  if (target.startsWith('scrypt$')) {
    const parts = target.split('$');
    if (parts.length !== 3) return { valid: false, needsRehash: false };
    const [, salt, expectedHex] = parts;
    if (!salt || !expectedHex) return { valid: false, needsRehash: false };

    try {
      const derivedBuf = crypto.scryptSync(clean, salt, 64, { N: 16384, r: 8, p: 1 });
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      if (derivedBuf.length !== expectedBuf.length) {
        return { valid: false, needsRehash: false };
      }
      const valid = crypto.timingSafeEqual(derivedBuf, expectedBuf);
      return { valid, needsRehash: false };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // Fallback temporário apenas para registros legados pré-hash no banco, marcando para upgrade automático
  const valid = timingSafeTextEqual(clean, target);
  return { valid, needsRehash: valid };
}

// ------------------------------------------------------------------------------
// Assinatura HMAC e verificação de Sessão Administrativa em Cookie HttpOnly
// ------------------------------------------------------------------------------

function getSessionSecret(): string {
  const explicit = normalizeKey(process.env.ADMIN_SESSION_SECRET);
  if (explicit && explicit.length >= 16) {
    return explicit;
  }

  // Deriva chave determinística por projeto a partir de segredo server-side existente
  // caso ADMIN_SESSION_SECRET ainda não tenha sido configurado no Vercel.
  const serverAnchor = normalizeKey(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SERVICE_ROLE_KEY ||
      process.env.ASAAS_API_KEY
  );

  if (serverAnchor) {
    return crypto
      .createHash('sha256')
      .update(`lp-corrida-admin-session-v1:${serverAnchor}`)
      .digest('hex');
  }

  const globals = getSecurityGlobals();
  if (!globals.ephemeralSecret) {
    globals.ephemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return globals.ephemeralSecret;
}

export function signAdminSession(input: {
  sub: string;
  username: string;
  role: OperatorRole;
  name: string;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: AdminSessionPayload = {
    sub: input.sub,
    username: input.username,
    role: input.role,
    name: input.name,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifyAdminSessionToken(token?: string | null): AdminSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as AdminSessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed || !parsed.sub || !parsed.username || !parsed.role || !parsed.exp) {
      return null;
    }
    if (parsed.exp <= nowSec) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(req: VercelRequest): Record<string, string> {
  const header = req.headers.cookie;
  const result: Record<string, string> = {};
  if (!header || typeof header !== 'string') return result;

  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    try {
      result[name] = decodeURIComponent(rawVal);
    } catch {
      result[name] = rawVal;
    }
  }
  return result;
}

export function getSessionFromRequest(req: VercelRequest): AdminSessionPayload | null {
  const cookies = parseCookies(req);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const verified = verifyAdminSessionToken(cookieToken);
    if (verified) return verified;
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    const verified = verifyAdminSessionToken(bearer);
    if (verified) return verified;
  }

  return null;
}

function shouldUseSecureCookie(req: VercelRequest): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const host = String(req.headers.host || '').toLowerCase();
  if (host.startsWith('localhost:') || host.startsWith('127.0.0.1:')) {
    return proto === 'https';
  }
  return proto === 'https' || process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
}

export function setAdminSessionCookie(res: VercelResponse, token: string, req: VercelRequest): void {
  const secureAttr = shouldUseSecureCookie(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secureAttr}`
  );
}

export function clearAdminSessionCookie(res: VercelResponse, req: VercelRequest): void {
  const secureAttr = shouldUseSecureCookie(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`
  );
}

export function requireAdminSession(
  req: VercelRequest,
  res: VercelResponse,
  allowedRoles?: OperatorRole[]
): AdminSessionPayload | null {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({
      error: 'Sessão administrativa expirada ou não autenticada. Faça login novamente.',
    });
    return null;
  }

  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(session.role)) {
    res.status(403).json({
      error: 'Seu perfil não possui permissão para executar esta operação.',
    });
    return null;
  }

  return session;
}

// ------------------------------------------------------------------------------
// CORS restrito a domínios autorizados
// ------------------------------------------------------------------------------

const STATIC_ALLOWED_ORIGINS = new Set([
  'https://corridadeemancipacao.lajespintadas.rn.gov.br',
  'https://www.corridadeemancipacao.lajespintadas.rn.gov.br',
  'https://corrida-lajes-pintadas-rn.vercel.app',
]);

export function isAllowedOrigin(origin: string, hostHeader?: string): boolean {
  if (!origin) return false;
  if (STATIC_ALLOWED_ORIGINS.has(origin)) return true;

  const extraOrigin = normalizeKey(process.env.ALLOWED_ORIGIN);
  if (extraOrigin && origin === extraOrigin) return true;

  const vercelUrl = normalizeKey(process.env.VERCEL_URL);
  if (vercelUrl && origin === `https://${vercelUrl}`) return true;

  const prodUrl = normalizeKey(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (prodUrl && origin === `https://${prodUrl}`) return true;

  if (hostHeader && (origin === `https://${hostHeader}` || origin === `http://${hostHeader}`)) {
    return true;
  }

  if (/^https:\/\/corrida-lajes-pintadas-[a-z0-9-]+\.vercel\.app$/i.test(origin)) {
    return true;
  }

  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }

  return false;
}

export function applyCors(
  req: VercelRequest,
  res: VercelResponse,
  methods: string,
  allowCredentials = true
): boolean {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';

  if (origin && isAllowedOrigin(origin, hostHeader)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    if (allowCredentials) {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
  }

  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    if (origin && !isAllowedOrigin(origin, hostHeader)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return true;
    }
    res.status(200).end();
    return true;
  }

  return false;
}

// ------------------------------------------------------------------------------
// Rate limiting em memória por IP + chave de rota
// ------------------------------------------------------------------------------

export function getClientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded[0]) {
    return forwarded[0].split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const { rateLimitMap } = getSecurityGlobals();
  const now = Date.now();

  if (rateLimitMap.size > 4000) {
    for (const [k, entry] of rateLimitMap.entries()) {
      if (entry.resetAt <= now) {
        rateLimitMap.delete(k);
      }
    }
  }

  const current = rateLimitMap.get(bucketKey);
  if (!current || current.resetAt <= now) {
    rateLimitMap.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (current.count >= maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  current.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

// ------------------------------------------------------------------------------
// Sanitização (PostgREST, HTML e mascaramento LGPD)
// ------------------------------------------------------------------------------

export function sanitizePostgrestToken(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[,().:*\\"'%`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function escapeHtml(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function maskCpf(cpf?: string | null): string | undefined {
  if (!cpf) return undefined;
  const digits = cpf.replace(/\D/g, '');
  if (digits.length !== 11) return undefined;
  return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
}

export function maskPhone(phone?: string | null): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return undefined;
  return `(${digits.slice(0, 2)}) *****-${digits.slice(-4)}`;
}
