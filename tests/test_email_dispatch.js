// Teste Automatizado de Despacho de E-mails (Confirmação vs Cancelamento/Estorno/Expiração)
// Compila api/_lib/email.ts e api/admin-registrations.ts em diretório temporário isolado e valida roteamento por status

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function compileEmailAndAdminApi(outDir) {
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
    path.join(ROOT_DIR, 'api', '_lib', 'email.ts'),
    path.join(ROOT_DIR, 'api', 'admin-registrations.ts'),
  ];
  execFileSync(process.execPath, args, { cwd: ROOT_DIR, stdio: 'pipe' });
  fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ type: 'module' }));
}

async function runTests() {
  console.log('--- INICIANDO TESTES DE E-MAIL DE CANCELAMENTO E ROTEAMENTO ---');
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

  const tmpDir = fs.mkdtempSync(path.join(ROOT_DIR, 'node_modules', '.tmp-email-test-'));

  try {
    compileEmailAndAdminApi(tmpDir);
    assert(
      fs.existsSync(path.join(tmpDir, 'admin-registrations.js')) &&
        fs.existsSync(path.join(tmpDir, '_lib', 'email.js')),
      'Compilação TypeScript limpa de api/_lib/email.ts e api/admin-registrations.ts'
    );

    const emailMod = await import(pathToFileURL(path.join(tmpDir, '_lib', 'email.js')).href);

    // 1. Conteúdo do e-mail de cancelamento (CANCELLED)
    const cancelPayload = emailMod.buildCancellationEmailPayload({
      athleteName: 'Atleta <script>Teste</script>',
      athleteEmail: 'atleta@exemplo.com',
      athleteCpf: '12345678901',
      protocol: 'LP5-9999',
      category: 'VISITANTE_MASCULINO',
      gender: 'MASCULINO',
      shirtSize: 'M',
      status: 'CANCELLED',
      financialStatus: 'PENDING',
      totalAmountCents: 5500,
    });

    assert(
      cancelPayload.subject.includes('Cancelamento') && !cancelPayload.subject.includes('Comprovante'),
      'Assunto de CANCELLED indica cancelamento e nunca comprovante de inscrição'
    );
    assert(
      cancelPayload.html.includes('Inscrição Cancelada') &&
        cancelPayload.html.includes('Comprovante Anulado') &&
        cancelPayload.html.includes('não habilita retirada de kit') &&
        !cancelPayload.html.includes('100% garantida') &&
        !cancelPayload.html.includes('cid:voucher-qrcode') &&
        !cancelPayload.html.includes('Voucher Oficial'),
      'HTML de cancelamento não contém texto de confirmação nem QR Code de retirada'
    );
    assert(
      !cancelPayload.html.includes('<script>Teste</script>') &&
        cancelPayload.html.includes('&lt;script&gt;Teste&lt;/script&gt;'),
      'Escape HTML aplicado no nome do atleta no template de cancelamento'
    );
    assert(
      !cancelPayload.html.includes('12345678901') &&
        cancelPayload.html.includes('123.***.***-01') &&
        cancelPayload.text.includes('123.***.***-01'),
      'CPF mascarado LGPD no HTML e texto do e-mail de cancelamento'
    );

    // 2. Variantes REFUNDED e EXPIRED
    const refundedPayload = emailMod.buildCancellationEmailPayload({
      athleteName: 'Maria Estorno',
      athleteEmail: 'maria@exemplo.com',
      athleteCpf: '12345678901',
      protocol: 'LP5-8888',
      category: 'CASA_FEMININO',
      gender: 'FEMININO',
      shirtSize: 'P',
      status: 'REFUNDED',
      financialStatus: 'REFUNDED',
      totalAmountCents: 5500,
    });
    assert(
      refundedPayload.subject.includes('Estorno') && refundedPayload.html.includes('Estornada'),
      'Template REFUNDED comunica cancelamento e estorno'
    );

    const expiredPayload = emailMod.buildCancellationEmailPayload({
      athleteName: 'José Expirado',
      athleteEmail: 'jose@exemplo.com',
      athleteCpf: '12345678901',
      protocol: 'LP5-7777',
      category: 'VISITANTE_MASCULINO',
      gender: 'MASCULINO',
      shirtSize: 'G',
      status: 'EXPIRED',
      financialStatus: 'PENDING',
    });
    assert(
      expiredPayload.subject.includes('Expirada') && expiredPayload.html.includes('Pré-Reserva Expirada'),
      'Template EXPIRED comunica pré-reserva expirada e vaga liberada'
    );

    // 3. Bloqueio de defesa em profundidade no sendConfirmationEmail
    const blockedCancel = await emailMod.sendConfirmationEmail({
      athleteName: 'Teste Bloqueio',
      athleteEmail: 'bloqueio@exemplo.com',
      athleteCpf: '12345678901',
      protocol: 'LP5-6666',
      category: 'VISITANTE_MASCULINO',
      gender: 'MASCULINO',
      shirtSize: 'M',
      status: 'CANCELLED',
    });
    assert(blockedCancel === false, 'sendConfirmationEmail recusa disparo se status não for CONFIRMED ou RESERVED');

    // 4. Roteamento de dispatchRegistrationEmailByStatus por status
    const baseInput = {
      athleteName: 'Atleta Roteamento',
      athleteEmail: 'rota@exemplo.com',
      athleteCpf: '12345678901',
      protocol: 'LP5-5555',
      accessCode: 'ABC123',
      category: 'CASA_FEMININO',
      gender: 'FEMININO',
      shirtSize: 'M',
    };

    for (const cancelStatus of ['CANCELLED', 'REFUNDED', 'EXPIRED']) {
      let confirmCalled = 0;
      let cancelCalled = 0;
      const res = await emailMod.dispatchRegistrationEmailByStatus(
        { ...baseInput, status: cancelStatus },
        {
          sendConfirmFn: async () => { confirmCalled++; return true; },
          sendCancelFn: async (payload) => { cancelCalled++; return payload.status === cancelStatus; },
        }
      );
      assert(
        res.sent === true && res.emailType === 'CANCELLATION' && cancelCalled === 1 && confirmCalled === 0,
        `Status ${cancelStatus} roteado exclusivamente para sendCancellationEmail (0 confirmações)`
      );
    }

    {
      let confirmCalled = 0;
      let cancelCalled = 0;
      const res = await emailMod.dispatchRegistrationEmailByStatus(
        { ...baseInput, status: 'IN_REVIEW' },
        {
          sendConfirmFn: async () => { confirmCalled++; return true; },
          sendCancelFn: async () => { cancelCalled++; return true; },
        }
      );
      assert(
        res.sent === false && res.emailType === 'SKIPPED_IN_REVIEW' && confirmCalled === 0 && cancelCalled === 0,
        'Status IN_REVIEW não dispara e-mail de confirmação nem de cancelamento'
      );
    }

    {
      let confirmCalled = 0;
      let cancelCalled = 0;
      let receivedStatus = '';
      const res = await emailMod.dispatchRegistrationEmailByStatus(
        { ...baseInput, status: 'CONFIRMED' },
        {
          sendConfirmFn: async (p) => { confirmCalled++; receivedStatus = p.status || ''; return true; },
          sendCancelFn: async () => { cancelCalled++; return true; },
        }
      );
      assert(
        res.sent === true && res.emailType === 'CONFIRMATION' && receivedStatus === 'CONFIRMED' && confirmCalled === 1 && cancelCalled === 0,
        'Status CONFIRMED roteado exclusivamente para sendConfirmationEmail'
      );
    }

    {
      let confirmCalled = 0;
      let cancelCalled = 0;
      let receivedStatus = '';
      const res = await emailMod.dispatchRegistrationEmailByStatus(
        { ...baseInput, status: 'RESERVED' },
        {
          sendConfirmFn: async (p) => { confirmCalled++; receivedStatus = p.status || ''; return true; },
          sendCancelFn: async () => { cancelCalled++; return true; },
        }
      );
      assert(
        res.sent === true && res.emailType === 'RESERVATION' && receivedStatus === 'RESERVED' && confirmCalled === 1 && cancelCalled === 0,
        'Status RESERVED roteado exclusivamente para sendConfirmationEmail (status RESERVED)'
      );
    }

    // 5. Atualização limpa de flags em kit_notes sem perder ACCESS_CODE nem PCD_META
    const afterCancelNotes = emailMod.updateNotesEmailFlag(
      'ACCESS_CODE:XYZ789|CONFIRMATION_EMAIL_SENT:true|PCD_META:{"isPcd":true}',
      'CANCELLATION'
    );
    assert(
      afterCancelNotes.includes('CANCELLATION_EMAIL_SENT:true') &&
        !afterCancelNotes.includes('CONFIRMATION_EMAIL_SENT:true') &&
        afterCancelNotes.includes('ACCESS_CODE:XYZ789') &&
        afterCancelNotes.includes('PCD_META:{"isPcd":true}'),
      'updateNotesEmailFlag substitui CONFIRMATION_EMAIL_SENT por CANCELLATION_EMAIL_SENT preservando metadados'
    );

    console.log(`\nRESUMO: ${passed} passaram, ${failed} falharam.`);
    if (failed > 0) process.exit(1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests();
