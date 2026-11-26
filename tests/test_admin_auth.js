// Teste Automatizado de Segurança, Autenticação e Gestão de Operadores
// Compila api/_lib/*.ts em diretório temporário isolado e valida scrypt, HMAC session cookie, RBAC e sanitização

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function compileApiLibs(outDir) {
  const tscBin = path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc');
  const args = [
    tscBin,
    '--target', 'ES2022',
    '--module', 'nodenext',
    '--moduleResolution', 'nodenext',
    '--esModuleInterop',
    '--skipLibCheck',
    '--outDir', outDir,
    path.join(ROOT_DIR, 'api', '_lib', 'security.ts'),
    path.join(ROOT_DIR, 'api', '_lib', 'state.ts'),
  ];
  execFileSync(process.execPath, args, { cwd: ROOT_DIR, stdio: 'pipe' });
  fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'module' }));
}

async function runTests() {
  console.log('--- INICIANDO TESTES DE SEGURANÇA, AUTENTICAÇÃO E OPERADORES ---');
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`✅ PASS: ${message}`);
      passed++;
    } else {
      console.error(`❌ FAIL: ${message}`);
      failed++;
    }
  }

  const tmpDir = fs.mkdtempSync(path.join(ROOT_DIR, 'node_modules', '.tmp-sec-test-'));

  try {
    compileApiLibs(tmpDir);

    process.env.ADMIN_DEFAULT_USER = 'admin';
    process.env.ADMIN_DEFAULT_PASS = 'SenhaForteBootstrap#2026';
    process.env.ADMIN_SESSION_SECRET = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6';

    const security = await import(pathToFileURL(path.join(tmpDir, 'security.js')).href);
    const { memoryStore } = await import(pathToFileURL(path.join(tmpDir, 'state.js')).href);

    // 1. Bootstrap com senha de ambiente + hash scrypt (nunca senhas padrão fracas)
    const rootOp = memoryStore.operators.get('admin');
    assert(
      rootOp && security.isPasswordHashed(rootOp.passwordHash) && !rootOp.password,
      'Operador root inicializado com hash scrypt (sem senha em texto plano)'
    );

    const rejectWeakAdmin = memoryStore.authenticateOperator('admin', 'admin123');
    assert(rejectWeakAdmin === null, 'Rejeição da antiga senha padrão fraca (admin123)');

    const authAdminBoot = memoryStore.authenticateOperator('admin', 'SenhaForteBootstrap#2026');
    assert(authAdminBoot && authAdminBoot.role === 'ADMIN_GERAL', 'Login de admin com ADMIN_DEFAULT_PASS via scrypt');

    // 2. Token de sessão HMAC-SHA256 e proteção contra adulteração/expiração
    const validToken = security.signAdminSession({
      sub: 'op-admin',
      username: 'admin',
      role: 'ADMIN_GERAL',
      name: 'Administrador Geral',
    });
    const verifiedSession = security.verifyAdminSessionToken(validToken);
    assert(verifiedSession && verifiedSession.username === 'admin' && verifiedSession.role === 'ADMIN_GERAL', 'Assinatura e verificação de sessão HMAC-SHA256');

    const [payloadPart, sigPart] = validToken.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ sub: 'op-admin', username: 'admin', role: 'ADMIN_GERAL', name: 'Hacked', iat: 1, exp: 9999999999 }),
      'utf8'
    ).toString('base64url');
    assert(security.verifyAdminSessionToken(`${tamperedPayload}.${sigPart}`) === null, 'Rejeição de sessão com payload adulterado');
    assert(security.verifyAdminSessionToken(`${payloadPart}.assinatura_invalida`) === null, 'Rejeição de sessão com assinatura inválida');

    // 3. Migração automática (rehash scrypt) de registro legado em texto plano
    memoryStore.operators.set('legado.test', {
      id: 'op-legado',
      username: 'legado.test',
      name: 'Operador Legado',
      role: 'FINANCEIRO',
      email: 'legado@lajespintadas.rn.gov.br',
      password: 'SenhaLegadaAntiga#99',
      isActive: true,
      createdAt: '2026-01-01T08:00:00Z',
    });
    const authLegado = memoryStore.authenticateOperator('legado.test', 'SenhaLegadaAntiga#99');
    const upgradedLegado = memoryStore.operators.get('legado.test');
    assert(
      authLegado && upgradedLegado && security.isPasswordHashed(upgradedLegado.passwordHash) && !upgradedLegado.password,
      'Upgrade automático de senha legada em texto plano para scrypt no login'
    );

    // 4. Exigência de senha ao criar novo operador e hashing automático
    let emptyPassRejected = false;
    try {
      memoryStore.saveOperator({
        id: 'op-sem-senha',
        username: 'sem.senha',
        name: 'Sem Senha',
        role: 'ATENDIMENTO',
        email: 'sem@lajespintadas.rn.gov.br',
        isActive: true,
        createdAt: new Date().toISOString(),
      });
    } catch {
      emptyPassRejected = true;
    }
    assert(emptyPassRejected, 'Bloqueio na criação de operador sem senha inicial');

    const novoOperador = memoryStore.saveOperator({
      id: 'op-teste-1',
      username: 'maria.atendimento',
      name: 'Maria Helena Silva',
      role: 'ATENDIMENTO',
      email: 'maria.helena@lajespintadas.rn.gov.br',
      password: 'MinhaSenhaForte2026!',
      isActive: true,
      createdAt: new Date().toISOString(),
    });
    assert(
      novoOperador && novoOperador.username === 'maria.atendimento' && security.isPasswordHashed(novoOperador.passwordHash) && !novoOperador.password,
      'Criação de novo operador armazenado apenas com hash scrypt'
    );

    // 5. Login por username, @username e e-mail
    const authNovoUser = memoryStore.authenticateOperator('maria.atendimento', 'MinhaSenhaForte2026!');
    assert(authNovoUser && authNovoUser.role === 'ATENDIMENTO', 'Login do novo operador por username');

    const authNovoEmail = memoryStore.authenticateOperator('maria.helena@lajespintadas.rn.gov.br', 'MinhaSenhaForte2026!');
    assert(authNovoEmail && authNovoEmail.username === 'maria.atendimento', 'Login do novo operador por e-mail');

    const authWithAt = memoryStore.authenticateOperator('@maria.atendimento', 'MinhaSenhaForte2026!');
    assert(authWithAt && authWithAt.username === 'maria.atendimento', 'Login com arroba no início (@maria.atendimento)');

    // 6. Preservação de senha hash na edição com senha em branco
    memoryStore.saveOperator({
      id: 'op-teste-1',
      username: 'maria.atendimento',
      name: 'Maria Helena Silva Souza',
      role: 'ATENDIMENTO',
      email: 'maria.helena@lajespintadas.rn.gov.br',
      password: '',
      isActive: true,
      createdAt: novoOperador.createdAt,
    });
    const authAposEdicao = memoryStore.authenticateOperator('maria.atendimento', 'MinhaSenhaForte2026!');
    assert(authAposEdicao && authAposEdicao.name === 'Maria Helena Silva Souza', 'Preservação de hash scrypt ao editar sem informar nova senha');

    // 7. Operador desativado e exclusão
    memoryStore.saveOperator({
      id: 'op-teste-1',
      username: 'maria.atendimento',
      name: 'Maria Helena Silva Souza',
      role: 'ATENDIMENTO',
      email: 'maria.helena@lajespintadas.rn.gov.br',
      isActive: false,
      createdAt: novoOperador.createdAt,
    });
    assert(memoryStore.authenticateOperator('maria.atendimento', 'MinhaSenhaForte2026!') === null, 'Operador desativado tem acesso negado');

    assert(memoryStore.deleteOperator('maria.atendimento') === true, 'Exclusão de operador com sucesso');
    assert(memoryStore.authenticateOperator('maria.atendimento', 'MinhaSenhaForte2026!') === null, 'Operador excluído não consegue mais logar');
    assert(memoryStore.deleteOperator('admin') === false, 'Root admin não pode ser excluído');

    // 8. Sanitização PostgREST, HTML escaping e mascaramento LGPD
    const cleanFilter = security.sanitizePostgrestToken('joao,status.eq.CONFIRMED,(1=1)');
    assert(!cleanFilter.includes(',') && !cleanFilter.includes('(') && !cleanFilter.includes('.'), 'Sanitização de metacaracteres PostgREST');
    assert(security.escapeHtml('<script>alert(1)</script>') === '&lt;script&gt;alert(1)&lt;/script&gt;', 'Escape HTML contra XSS em e-mails');
    assert(security.maskCpf('12345678901') === '***.456.789-**', 'Mascaramento LGPD de CPF');
    assert(security.maskPhone('84999991234') === '(84) *****-1234', 'Mascaramento LGPD de telefone');

    console.log(`\nRESUMO: ${passed} passaram, ${failed} falharam.`);
    if (failed > 0) process.exit(1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests();
