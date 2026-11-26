// ==============================================================================
// VERCEL SERVERLESS FUNCTION: /api/admin-registrations
// Listagem paginada e otimizada de inscrições para o Painel Administrativo
// ==============================================================================

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { memoryStore } from './_lib/state.js';
import {
  sendConfirmationEmail,
  dispatchRegistrationEmailByStatus,
  updateNotesEmailFlag,
  isEmailConfigured,
  type DispatchedEmailKind,
} from './_lib/email.js';
import {
  applyCors,
  getSupabase,
  normalizeKey,
  requireAdminSession,
  sanitizePostgrestToken,
} from './_lib/security.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, 'GET, POST, DELETE, OPTIONS', true)) {
    return;
  }

  const startTime = Date.now();
  const supabase = getSupabase();

  try {
    // 1.0 Reenvio de e-mail institucional oficial (Individual)
    if (req.method === 'POST' && req.body?.action === 'resend-email') {
      const session = requireAdminSession(req, res, ['ADMIN_GERAL', 'ATENDIMENTO']);
      if (!session) return;

      if (!isEmailConfigured()) {
        return res.status(503).json({ error: 'Servidor de e-mail SMTP não está configurado.' });
      }

      let { 
        id,
        athleteName, 
        athleteEmail, 
        athleteCpf, 
        protocol, 
        accessCode, 
        category, 
        gender, 
        shirtSize, 
        status,
        totalAmountCents,
        baseAmountCents,
        feeCents,
        paymentMethod,
        isPcd,
        pcdType,
        pcdCid,
        hasGuide,
        guideName,
        guideCpf,
        guidePhone,
        guideShirtSize,
        originType
      } = req.body;

      let regRow: any = null;

      // Se id ou protocol foi fornecido, recuperar os dados completos do Supabase
      if (supabase && (id || protocol)) {
        let q = supabase.from('registrations').select('*, athlete:athletes(*)');
        if (id) q = q.eq('id', id);
        else if (protocol) q = q.eq('protocol', protocol);
        const { data: dbReg } = await q.maybeSingle();
        if (dbReg) {
          regRow = dbReg;
          athleteName = athleteName || dbReg.athlete?.full_name;
          athleteEmail = (athleteEmail || dbReg.athlete?.email || '').trim().toLowerCase();
          athleteCpf = athleteCpf || dbReg.athlete?.cpf || '';
          protocol = protocol || dbReg.protocol;
          category = category || dbReg.category;
          originType = originType || dbReg.origin_type;
          gender = gender || dbReg.gender;
          shirtSize = shirtSize || dbReg.shirt_size;
          status = status || dbReg.status;
          totalAmountCents = totalAmountCents ?? dbReg.total_amount_cents;
          baseAmountCents = baseAmountCents ?? dbReg.base_amount_cents;
          feeCents = feeCents ?? dbReg.processing_fee_cents;
          paymentMethod = paymentMethod || dbReg.payment_method;

          const rawNotes = typeof dbReg.kit_notes === 'string' ? dbReg.kit_notes : '';
          if (!accessCode && rawNotes) {
            const m = rawNotes.match(/ACCESS_CODE:([A-Za-z0-9]+)/);
            if (m) accessCode = m[1];
          }

          let pcdMeta: any = null;
          if (rawNotes) {
            const mPcd = rawNotes.match(/PCD_META:(\{.*?\})/);
            if (mPcd) { try { pcdMeta = JSON.parse(mPcd[1]); } catch {} }
          }
          if (isPcd === undefined) {
            isPcd = Boolean(
              pcdMeta?.isPcd ||
              dbReg.origin_type === 'PCD' ||
              dbReg.category?.includes('PCD') ||
              (dbReg.total_amount_cents && dbReg.total_amount_cents <= 3000)
            );
          }
          pcdType = pcdType || pcdMeta?.pcdType;
          pcdCid = pcdCid || pcdMeta?.pcdCid;
          hasGuide = hasGuide ?? Boolean(pcdMeta?.hasGuide);
          guideName = guideName || pcdMeta?.guideName;
          guideCpf = guideCpf || pcdMeta?.guideCpf;
          guidePhone = guidePhone || pcdMeta?.guidePhone;
          guideShirtSize = guideShirtSize || pcdMeta?.guideShirtSize;
        }
      }

      if (!accessCode) {
        accessCode = Math.random().toString(36).substring(2, 8).toUpperCase();
      }

      if (!athleteEmail || !protocol) {
        return res.status(400).json({ error: 'E-mail e protocolo da inscrição são obrigatórios.' });
      }

      if (String(status || '').toUpperCase() === 'IN_REVIEW') {
        return res.status(400).json({
          error: 'Não é possível enviar comprovante de confirmação enquanto a inscrição está Em Auditoria (IN_REVIEW).',
        });
      }

      const dispatchResult = await dispatchRegistrationEmailByStatus({
        status: status || 'CONFIRMED',
        financialStatus: regRow?.financial_status,
        athleteName: athleteName || 'Atleta',
        athleteEmail: athleteEmail.trim().toLowerCase(),
        athleteCpf: athleteCpf || '',
        protocol: protocol.trim().toUpperCase(),
        accessCode: accessCode.trim().toUpperCase(),
        category: category || 'GERAL',
        originType,
        gender: gender || 'MASCULINO',
        shirtSize: shirtSize || 'M',
        totalAmountCents: typeof totalAmountCents === 'number' ? totalAmountCents : undefined,
        baseAmountCents: typeof baseAmountCents === 'number' ? baseAmountCents : undefined,
        feeCents: typeof feeCents === 'number' ? feeCents : undefined,
        paymentMethod,
        isPcd: Boolean(isPcd),
        pcdType,
        pcdCid,
        hasGuide: Boolean(hasGuide),
        guideName,
        guideCpf,
        guidePhone,
        guideShirtSize,
      });

      if (dispatchResult.sent) {
        const isCancelEmail = dispatchResult.emailType === 'CANCELLATION';
        // Gravar no banco a flag de envio correspondente e o ACCESS_CODE
        const targetId = id || regRow?.id;
        const targetProtocol = protocol || regRow?.protocol;
        if (supabase && (targetId || targetProtocol)) {
          try {
            const { data: upReg } = await (targetId 
              ? supabase.from('registrations').select('id, kit_notes').eq('id', targetId).single()
              : supabase.from('registrations').select('id, kit_notes').eq('protocol', targetProtocol).single()
            );
            if (upReg) {
              const newNotes = updateNotesEmailFlag(
                upReg.kit_notes,
                isCancelEmail ? 'CANCELLATION' : 'CONFIRMATION',
                isCancelEmail ? undefined : accessCode
              );
              await supabase
                .from('registrations')
                .update({ kit_notes: newNotes, updated_at: new Date().toISOString() })
                .eq('id', upReg.id);
            }
          } catch (e) {
            console.warn('[resend-email] Falha ao atualizar flag no Supabase:', e);
          }
        }
        return res.status(200).json({
          success: true,
          emailType: dispatchResult.emailType,
          message: isCancelEmail
            ? `E-mail de cancelamento de vaga enviado com sucesso para ${athleteEmail}!`
            : `E-mail de confirmação enviado com sucesso para ${athleteEmail}!`,
        });
      } else {
        return res.status(500).json({ error: 'Falha ao disparar e-mail pelo servidor SMTP.' });
      }
    }

    // 1.0b Disparo em lote de e-mails para inscritos da Categoria Casa
    if (req.method === 'POST' && req.body?.action === 'batch-resend-casa') {
      const session = requireAdminSession(req, res, ['ADMIN_GERAL', 'ATENDIMENTO']);
      if (!session) return;

      if (!isEmailConfigured()) {
        return res.status(503).json({ error: 'Servidor de e-mail SMTP não está configurado.' });
      }

      if (!supabase) {
        return res.status(503).json({ error: 'Conexão com banco de dados indisponível.' });
      }

      const forceAll = Boolean(req.body?.forceAll);

      // Buscar todas as inscrições confirmadas da Categoria Casa / Local
      const { data: casaRegs, error: fetchErr } = await supabase
        .from('registrations')
        .select('*, athlete:athletes(*)')
        .or('origin_type.eq.CASA,category.in.(CASA_MASCULINO,CASA_FEMININO)')
        .eq('status', 'CONFIRMED');

      if (fetchErr) {
        return res.status(500).json({ error: fetchErr.message });
      }

      const results = [];
      let sentCount = 0;
      let failedCount = 0;
      let skippedCount = 0;

      for (const reg of (casaRegs || [])) {
        const email = reg.athlete?.email?.trim();
        const rawNotes = typeof reg.kit_notes === 'string' ? reg.kit_notes : '';
        const alreadySent = rawNotes.includes('CONFIRMATION_EMAIL_SENT:true');

        if (!email || !email.includes('@')) {
          results.push({ protocol: reg.protocol, status: 'SKIPPED_NO_EMAIL', athlete: reg.athlete?.full_name });
          skippedCount++;
          continue;
        }

        if (alreadySent && !forceAll) {
          results.push({ protocol: reg.protocol, status: 'ALREADY_SENT', athlete: reg.athlete?.full_name });
          skippedCount++;
          continue;
        }

        let accessCode = reg.access_code;
        if (!accessCode && rawNotes) {
          const match = rawNotes.match(/ACCESS_CODE:([A-Za-z0-9]+)/);
          if (match) accessCode = match[1];
        }
        if (!accessCode) {
          accessCode = Math.random().toString(36).substring(2, 8).toUpperCase();
        }

        let pcdMeta: any = null;
        if (rawNotes) {
          const mPcd = rawNotes.match(/PCD_META:(\{.*?\})/);
          if (mPcd) {
            try { pcdMeta = JSON.parse(mPcd[1]); } catch {}
          }
        }
        const isPcd = Boolean(
          pcdMeta?.isPcd ||
          reg.origin_type === 'PCD' ||
          reg.category?.includes('PCD') ||
          (reg.total_amount_cents && reg.total_amount_cents <= 3000)
        );

        try {
          const sent = await sendConfirmationEmail({
            athleteName: reg.athlete?.full_name || 'Atleta',
            athleteEmail: email.toLowerCase(),
            athleteCpf: reg.athlete?.cpf || '',
            protocol: reg.protocol,
            accessCode,
            category: reg.category,
            originType: reg.origin_type || 'CASA',
            gender: reg.gender,
            shirtSize: reg.shirt_size || 'M',
            status: 'CONFIRMED',
            totalAmountCents: reg.total_amount_cents,
            baseAmountCents: reg.base_amount_cents,
            feeCents: reg.processing_fee_cents,
            paymentMethod: reg.payment_method,
            isPcd,
            pcdType: pcdMeta?.pcdType,
            pcdCid: pcdMeta?.pcdCid,
            hasGuide: Boolean(pcdMeta?.hasGuide),
            guideName: pcdMeta?.guideName,
            guideCpf: pcdMeta?.guideCpf,
            guidePhone: pcdMeta?.guidePhone,
            guideShirtSize: pcdMeta?.guideShirtSize,
          });

          if (sent) {
            sentCount++;
            const updatedNotes = updateNotesEmailFlag(rawNotes, 'CONFIRMATION', accessCode);
            await supabase
              .from('registrations')
              .update({
                kit_notes: updatedNotes,
                updated_at: new Date().toISOString(),
              })
              .eq('id', reg.id);
            results.push({ protocol: reg.protocol, status: 'SENT', athlete: reg.athlete?.full_name, email });
          } else {
            failedCount++;
            results.push({ protocol: reg.protocol, status: 'FAILED', athlete: reg.athlete?.full_name, email });
          }
        } catch (sendErr: any) {
          failedCount++;
          results.push({ protocol: reg.protocol, status: 'ERROR', error: sendErr.message, athlete: reg.athlete?.full_name });
        }

        // Delay defensivo de 400ms entre disparos
        await new Promise((resolve) => setTimeout(resolve, 400));
      }

      return res.status(200).json({
        success: true,
        totalCasaConfirmed: (casaRegs || []).length,
        sentCount,
        failedCount,
        skippedCount,
        results,
      });
    }

    // 1.1 Atualização / Edição Completa da Inscrição (Admin Geral)
    if (req.method === 'POST' && req.body?.action === 'update') {
      const session = requireAdminSession(req, res, ['ADMIN_GERAL']);
      if (!session) return;

      const { id, registrationId, athlete, registration, sendNotificationEmail, accessCode } = req.body;
      const regId = id || registrationId;

      if (!regId) {
        return res.status(400).json({ error: 'ID da inscrição é obrigatório.' });
      }

      if (supabase) {
        // Buscar dados atuais para cálculo de troca de tamanho de camisa e status
        const { data: currentReg, error: fetchErr } = await supabase
          .from('registrations')
          .select('*, athlete:athletes(*)')
          .eq('id', regId)
          .single();

        if (fetchErr || !currentReg) {
          return res.status(404).json({ error: 'Inscrição não encontrada no banco.' });
        }

        const athleteId = currentReg.athlete_id;
        const oldSize = currentReg.shirt_size;
        const newSize = registration?.shirtSize || oldSize;
        const oldStatus = currentReg.status;
        const newStatus = registration?.status || oldStatus;

        // 1. Atualizar dados do atleta se fornecidos
        if (athlete && athleteId) {
          const athleteUpdate: any = {
            updated_at: new Date().toISOString(),
          };
          if (athlete.fullName) athleteUpdate.full_name = athlete.fullName.trim();
          if (athlete.cpf) athleteUpdate.cpf = athlete.cpf.replace(/\D/g, '');
          if (athlete.birthDate) athleteUpdate.birth_date = athlete.birthDate;
          if (athlete.email) athleteUpdate.email = athlete.email.trim().toLowerCase();
          if (athlete.phone) athleteUpdate.phone = athlete.phone.trim();
          if (athlete.city) athleteUpdate.city = athlete.city.trim();
          if (athlete.state) athleteUpdate.state = athlete.state.trim().toUpperCase();
          if (athlete.team !== undefined) athleteUpdate.team = athlete.team ? athlete.team.trim() : null;

          const { error: athErr } = await supabase
            .from('athletes')
            .update(athleteUpdate)
            .eq('id', athleteId);

          if (athErr) throw athErr;
        }

        // 2. Troca de tamanho de camisa (shirt inventory swap)
        if (oldSize !== newSize) {
          if (oldStatus === 'CONFIRMED') {
            const { data: oldStock } = await supabase.from('shirt_inventory').select('confirmed_count').eq('size', oldSize).single();
            const { data: newStock } = await supabase.from('shirt_inventory').select('confirmed_count').eq('size', newSize).single();
            if (oldStock) {
              await supabase.from('shirt_inventory').update({
                confirmed_count: Math.max(0, oldStock.confirmed_count - 1),
                updated_at: new Date().toISOString(),
              }).eq('size', oldSize);
            }
            if (newStock) {
              await supabase.from('shirt_inventory').update({
                confirmed_count: (newStock.confirmed_count || 0) + 1,
                updated_at: new Date().toISOString(),
              }).eq('size', newSize);
            }
          } else if (oldStatus === 'RESERVED') {
            const { data: oldStock } = await supabase.from('shirt_inventory').select('reserved_count').eq('size', oldSize).single();
            const { data: newStock } = await supabase.from('shirt_inventory').select('reserved_count').eq('size', newSize).single();
            if (oldStock) {
              await supabase.from('shirt_inventory').update({
                reserved_count: Math.max(0, oldStock.reserved_count - 1),
                updated_at: new Date().toISOString(),
              }).eq('size', oldSize);
            }
            if (newStock) {
              await supabase.from('shirt_inventory').update({
                reserved_count: (newStock.reserved_count || 0) + 1,
                updated_at: new Date().toISOString(),
              }).eq('size', newSize);
            }
          }
        }

        // 3. Mudança de status da inscrição
        if (oldStatus !== newStatus) {
          const effectiveSize = newSize;
          if (newStatus === 'CONFIRMED' && oldStatus !== 'CONFIRMED') {
            const { data: stock } = await supabase.from('shirt_inventory').select('reserved_count, confirmed_count').eq('size', effectiveSize).single();
            if (stock) {
              await supabase.from('shirt_inventory').update({
                reserved_count: Math.max(0, stock.reserved_count - 1),
                confirmed_count: (stock.confirmed_count || 0) + 1,
                updated_at: new Date().toISOString(),
              }).eq('size', effectiveSize);
            }
          } else if (['CANCELLED', 'REFUNDED', 'EXPIRED'].includes(newStatus)) {
            const { data: stock } = await supabase.from('shirt_inventory').select('reserved_count, confirmed_count').eq('size', effectiveSize).single();
            if (stock) {
              if (oldStatus === 'CONFIRMED') {
                await supabase.from('shirt_inventory').update({
                  confirmed_count: Math.max(0, stock.confirmed_count - 1),
                  updated_at: new Date().toISOString(),
                }).eq('size', effectiveSize);
              } else if (oldStatus === 'RESERVED') {
                await supabase.from('shirt_inventory').update({
                  reserved_count: Math.max(0, stock.reserved_count - 1),
                  updated_at: new Date().toISOString(),
                }).eq('size', effectiveSize);
              }
            }
          }
        }

        // 4. Atualizar registro da inscrição
        const regUpdate: any = {
          updated_at: new Date().toISOString(),
        };

        // Gênero alvo normalizado (garante MASCULINO ou FEMININO)
        const targetGender: 'MASCULINO' | 'FEMININO' = 
          (registration?.gender || currentReg.gender || 'MASCULINO').toUpperCase() === 'FEMININO'
            ? 'FEMININO'
            : 'MASCULINO';

        // Origem alvo normalizada (CASA ou VISITANTE)
        let targetOrigin = (registration?.originType || currentReg.origin_type || 'VISITANTE').toUpperCase();
        if (targetOrigin === 'LOCAL') targetOrigin = 'CASA';

        const rawCat = String(registration?.category || currentReg.category || '').toUpperCase();
        const isLocal = targetOrigin === 'CASA' || rawCat.includes('LOCAL') || rawCat.includes('CASA');

        // Categoria rigorosamente alinhada com o Gênero e a Origem
        let sanitizedCategory: 'CASA_MASCULINO' | 'CASA_FEMININO' | 'VISITANTE_MASCULINO' | 'VISITANTE_FEMININO';
        if (isLocal) {
          sanitizedCategory = targetGender === 'FEMININO' ? 'CASA_FEMININO' : 'CASA_MASCULINO';
        } else {
          sanitizedCategory = targetGender === 'FEMININO' ? 'VISITANTE_FEMININO' : 'VISITANTE_MASCULINO';
        }

        regUpdate.category = sanitizedCategory;
        regUpdate.gender = targetGender;
        regUpdate.origin_type = isLocal ? 'CASA' : 'VISITANTE';

        if (registration?.shirtSize) regUpdate.shirt_size = registration.shirtSize;
        if (registration?.casaProofType !== undefined) {
          regUpdate.casa_proof_type = isLocal ? (registration.casaProofType || null) : null;
        }
        if (registration?.status) regUpdate.status = registration.status;
        if (registration?.financialStatus) regUpdate.financial_status = registration.financialStatus;
        if (registration?.kitDelivered !== undefined) {
          regUpdate.kit_delivered = Boolean(registration.kitDelivered);
          if (registration.kitDelivered && !currentReg.kit_delivered_at) {
            regUpdate.kit_delivered_at = new Date().toISOString();
            regUpdate.kit_delivered_by = session.name || session.username;
          }
        }

        // Atualizar PCD_META em kit_notes se fornecido
        let baseNotes = typeof registration?.kitNotes === 'string' 
          ? registration.kitNotes 
          : (typeof currentReg.kit_notes === 'string' ? currentReg.kit_notes : '');

        if (registration?.isPcd !== undefined) {
          baseNotes = baseNotes.replace(/\|?PCD_META:\{.*?\}/g, '').trim();
          if (registration.isPcd) {
            const pcdMeta = {
              isPcd: true,
              pcdType: registration.pcdType || 'OUTRA',
              pcdCid: registration.pcdCid ? registration.pcdCid.trim() : '',
              hasGuide: Boolean(registration.hasGuide),
              guideName: registration.guideName ? registration.guideName.trim() : null,
              guideCpf: registration.guideCpf ? registration.guideCpf.replace(/\D/g, '') : null,
              guidePhone: registration.guidePhone ? registration.guidePhone.trim() : null,
              guideShirtSize: registration.guideShirtSize || null,
            };
            baseNotes = baseNotes ? `${baseNotes}|PCD_META:${JSON.stringify(pcdMeta)}` : `PCD_META:${JSON.stringify(pcdMeta)}`;
          }
          regUpdate.kit_notes = baseNotes;
        } else if (registration?.kitNotes !== undefined) {
          regUpdate.kit_notes = registration.kitNotes;
        }

        if (newStatus === 'CONFIRMED' && !currentReg.paid_at) {
          regUpdate.paid_at = new Date().toISOString();
          regUpdate.financial_status = 'CONFIRMED';
        }

        const { error: regUpErr } = await supabase
          .from('registrations')
          .update(regUpdate)
          .eq('id', regId);

        if (regUpErr) throw regUpErr;

        // 5. Envio opcional de e-mail coerente com o status final (Cancelamento vs Confirmação/Pré-Reserva)
        let emailTypeSent: DispatchedEmailKind = 'NONE';
        let emailSentOk = false;

        if (sendNotificationEmail && isEmailConfigured()) {
          const finalAthlete = athlete || currentReg.athlete;
          const targetEmail = (finalAthlete?.email || currentReg.athlete?.email || '').trim().toLowerCase();
          if (targetEmail) {
            let pcdMeta: any = null;
            const effectiveNotes = regUpdate.kit_notes ?? currentReg.kit_notes;
            if (effectiveNotes && typeof effectiveNotes === 'string') {
              const matchPcd = effectiveNotes.match(/PCD_META:(\{.*?\})/);
              if (matchPcd) {
                try { pcdMeta = JSON.parse(matchPcd[1]); } catch {}
              }
            }
            const isPcd = Boolean(
              registration?.isPcd ?? (
                pcdMeta?.isPcd ||
                currentReg.origin_type === 'PCD' ||
                currentReg.category?.includes('PCD') ||
                (currentReg.total_amount_cents && currentReg.total_amount_cents <= 3000)
              )
            );

            // Extrair accessCode de kit_notes se não tiver sido passado explicitamente
            let effectiveAccessCode = accessCode;
            if (!effectiveAccessCode && effectiveNotes) {
              const matchCode = effectiveNotes.match(/ACCESS_CODE:([A-Za-z0-9]+)/i);
              if (matchCode) effectiveAccessCode = matchCode[1].toUpperCase();
            }

            try {
              const result = await dispatchRegistrationEmailByStatus({
                status: newStatus,
                financialStatus: registration?.financialStatus || regUpdate.financial_status || currentReg.financial_status,
                athleteName: finalAthlete?.fullName || currentReg.athlete?.full_name || 'Atleta',
                athleteEmail: targetEmail,
                athleteCpf: finalAthlete?.cpf || currentReg.athlete?.cpf || '',
                protocol: currentReg.protocol,
                accessCode: effectiveAccessCode || 'CONSULTE NO PAINEL',
                category: isPcd ? (targetGender === 'FEMININO' ? 'PCD_FEMININO' : 'PCD_MASCULINO') : sanitizedCategory,
                originType: isLocal ? 'CASA' : 'VISITANTE',
                gender: targetGender,
                shirtSize: registration?.shirtSize || currentReg.shirt_size,
                totalAmountCents: currentReg.total_amount_cents,
                baseAmountCents: currentReg.base_amount_cents,
                feeCents: currentReg.processing_fee_cents,
                paymentMethod: currentReg.payment_method,
                isPcd,
                pcdType: registration?.pcdType || pcdMeta?.pcdType,
                pcdCid: registration?.pcdCid || pcdMeta?.pcdCid,
                hasGuide: Boolean(registration?.hasGuide ?? pcdMeta?.hasGuide),
                guideName: registration?.guideName || pcdMeta?.guideName,
                guideCpf: registration?.guideCpf || pcdMeta?.guideCpf,
                guidePhone: registration?.guidePhone || pcdMeta?.guidePhone,
                guideShirtSize: registration?.guideShirtSize || pcdMeta?.guideShirtSize,
              });

              emailTypeSent = result.emailType;
              emailSentOk = result.sent;

              if (result.sent && (result.emailType === 'CANCELLATION' || result.emailType === 'CONFIRMATION')) {
                const updatedFlagNotes = updateNotesEmailFlag(
                  effectiveNotes,
                  result.emailType === 'CANCELLATION' ? 'CANCELLATION' : 'CONFIRMATION'
                );
                await supabase
                  .from('registrations')
                  .update({ kit_notes: updatedFlagNotes, updated_at: new Date().toISOString() })
                  .eq('id', regId);
              }
            } catch (emailErr) {
              console.error('[admin-registrations:update] Falha ao enviar notificação por e-mail:', emailErr);
            }
          }
        }

        // Buscar registro consolidado atualizado
        const { data: updatedReg } = await supabase
          .from('registrations')
          .select('*, athlete:athletes(*)')
          .eq('id', regId)
          .single();

        const responseMessage =
          emailTypeSent === 'CANCELLATION' && emailSentOk
            ? 'Inscrição cancelada e e-mail oficial de cancelamento enviado com sucesso!'
            : emailTypeSent === 'SKIPPED_IN_REVIEW'
              ? 'Inscrição salva Em Auditoria (nenhum comprovante de confirmação foi enviado).'
              : 'Inscrição e dados do atleta atualizados com sucesso!';

        return res.status(200).json({
          success: true,
          emailType: emailTypeSent,
          emailSent: emailSentOk,
          message: responseMessage,
          item: updatedReg,
        });
      }

      return res.status(200).json({ success: true, localOnly: true });
    }

    // 1.2 Confirmação Manual Rápida (Admin Geral / Financeiro)
    if (req.method === 'POST' && req.body?.action === 'manual-confirm') {
      const session = requireAdminSession(req, res, ['ADMIN_GERAL', 'FINANCEIRO']);
      if (!session) return;

      const { id, registrationId, notes, sendEmail = true, accessCode } = req.body;
      const regId = id || registrationId;

      if (!regId) {
        return res.status(400).json({ error: 'ID da inscrição é obrigatório.' });
      }

      if (supabase) {
        const { data: currentReg, error: fetchErr } = await supabase
          .from('registrations')
          .select('*, athlete:athletes(*)')
          .eq('id', regId)
          .single();

        if (fetchErr || !currentReg) {
          return res.status(404).json({ error: 'Inscrição não encontrada.' });
        }

        if (currentReg.status !== 'CONFIRMED') {
          const sz = currentReg.shirt_size || 'M';
          const { data: stock } = await supabase
            .from('shirt_inventory')
            .select('reserved_count, confirmed_count')
            .eq('size', sz)
            .single();

          if (stock) {
            await supabase
              .from('shirt_inventory')
              .update({
                reserved_count: Math.max(0, stock.reserved_count - 1),
                confirmed_count: (stock.confirmed_count || 0) + 1,
                updated_at: new Date().toISOString(),
              })
              .eq('size', sz);
          }
        }

        const now = new Date().toISOString();
        const { error: upErr } = await supabase
          .from('registrations')
          .update({
            status: 'CONFIRMED',
            financial_status: 'CONFIRMED',
            paid_at: currentReg.paid_at || now,
            kit_notes: notes ? `${currentReg.kit_notes ? currentReg.kit_notes + ' | ' : ''}Confirmação Manual: ${notes} (por ${session.name || session.username})` : currentReg.kit_notes,
            updated_at: now,
          })
          .eq('id', regId);

        if (upErr) throw upErr;

        if (sendEmail && isEmailConfigured() && currentReg.athlete?.email) {
          let pcdMeta: any = null;
          if (currentReg.kit_notes && typeof currentReg.kit_notes === 'string') {
            const matchPcd = currentReg.kit_notes.match(/PCD_META:(\{.*?\})/);
            if (matchPcd) {
              try { pcdMeta = JSON.parse(matchPcd[1]); } catch {}
            }
          }
          const isPcd = Boolean(
            pcdMeta?.isPcd ||
            currentReg.origin_type === 'PCD' ||
            currentReg.category?.includes('PCD') ||
            (currentReg.total_amount_cents && currentReg.total_amount_cents <= 3000)
          );

          let finalCode = accessCode;
          if (!finalCode && currentReg.kit_notes) {
            const mCode = currentReg.kit_notes.match(/ACCESS_CODE:([A-Za-z0-9]+)/);
            if (mCode) finalCode = mCode[1];
          }
          if (!finalCode) {
            finalCode = Math.random().toString(36).substring(2, 8).toUpperCase();
          }

          const sentOk = await sendConfirmationEmail({
            athleteName: currentReg.athlete.full_name,
            athleteEmail: currentReg.athlete.email.trim().toLowerCase(),
            athleteCpf: currentReg.athlete.cpf || '',
            protocol: currentReg.protocol,
            accessCode: finalCode,
            category: isPcd ? (currentReg.gender === 'FEMININO' ? 'PCD_FEMININO' : 'PCD_MASCULINO') : currentReg.category,
            originType: currentReg.origin_type || (isPcd ? 'PCD' : undefined),
            gender: currentReg.gender,
            shirtSize: currentReg.shirt_size,
            status: 'CONFIRMED',
            totalAmountCents: currentReg.total_amount_cents,
            baseAmountCents: currentReg.base_amount_cents,
            feeCents: currentReg.processing_fee_cents,
            paymentMethod: currentReg.payment_method,
            isPcd,
            pcdType: pcdMeta?.pcdType,
            pcdCid: pcdMeta?.pcdCid,
            hasGuide: Boolean(pcdMeta?.hasGuide),
            guideName: pcdMeta?.guideName,
            guideCpf: pcdMeta?.guideCpf,
            guidePhone: pcdMeta?.guidePhone,
            guideShirtSize: pcdMeta?.guideShirtSize,
          }).catch((err) => {
            console.error('[manual-confirm] Falha ao enviar e-mail:', err);
            return false;
          });

          if (sentOk) {
            const updatedKn = updateNotesEmailFlag(currentReg.kit_notes || '', 'CONFIRMATION', finalCode);
            await supabase
              .from('registrations')
              .update({ kit_notes: updatedKn, updated_at: new Date().toISOString() })
              .eq('id', regId);
          }
        }

        return res.status(200).json({
          success: true,
          message: `Inscrição ${currentReg.protocol} confirmada com sucesso!`,
        });
      }

      return res.status(200).json({ success: true, localOnly: true });
    }

    // 1.3 Entrega de Kit Oficial com baixa segura no Supabase (preservando metadados de kit_notes e suportando Número de Peito)
    if (req.method === 'POST' && req.body?.action === 'deliver-kit') {
      const session = requireAdminSession(req, res, ['ADMIN_GERAL', 'ENTREGA_KIT']);
      if (!session) return;

      const { id, registrationId, notes, bibNumber } = req.body;
      const regId = id || registrationId;

      if (!regId) {
        return res.status(400).json({ error: 'ID da inscrição é obrigatório.' });
      }

      if (supabase) {
        const { data: existingReg, error: findErr } = await supabase
          .from('registrations')
          .select('id, protocol, status, kit_delivered, kit_delivered_at, kit_delivered_by, kit_notes, shirt_size')
          .eq('id', regId)
          .single();

        if (findErr || !existingReg) {
          return res.status(404).json({ error: 'Inscrição não encontrada no banco de dados.' });
        }

        if (existingReg.status !== 'CONFIRMED') {
          return res.status(400).json({
            error: `Não é permitido entregar o kit: a inscrição ${existingReg.protocol} está com status "${existingReg.status}" (não quitada).`,
          });
        }

        if (existingReg.kit_delivered) {
          return res.status(409).json({
            error: `Kit da inscrição ${existingReg.protocol} já foi entregue anteriormente por ${existingReg.kit_delivered_by || 'Atendente'}!`,
          });
        }

        const now = new Date().toISOString();
        let preservedNotes = typeof existingReg.kit_notes === 'string' ? existingReg.kit_notes : '';
        preservedNotes = preservedNotes
          .replace(/\|?BIB:[^|]+/g, '')
          .replace(/\|?KIT_DELIVERY_NOTE:[^|]+/g, '');

        if (bibNumber && String(bibNumber).trim()) {
          const cleanBib = encodeURIComponent(String(bibNumber).trim());
          preservedNotes = preservedNotes ? `${preservedNotes}|BIB:${cleanBib}` : `BIB:${cleanBib}`;
        }
        if (notes && String(notes).trim()) {
          const cleanNote = encodeURIComponent(String(notes).trim());
          preservedNotes = preservedNotes ? `${preservedNotes}|KIT_DELIVERY_NOTE:${cleanNote}` : `KIT_DELIVERY_NOTE:${cleanNote}`;
        }

        const { error: kitErr } = await supabase
          .from('registrations')
          .update({
            kit_delivered: true,
            kit_delivered_at: now,
            kit_delivered_by: session.name || session.username,
            kit_notes: preservedNotes || null,
            updated_at: now,
          })
          .eq('id', regId);

        if (kitErr) throw kitErr;

        return res.status(200).json({
          success: true,
          kitDeliveredAt: now,
          kitDeliveredBy: session.name || session.username,
          kitNotes: preservedNotes || null,
          message: 'Baixa de kit registrada no banco com sucesso!',
        });
      }

      return res.status(200).json({ success: true, localOnly: true });
    }

    // 1.3b Estorno / Reversão de Baixa de Kit (caso entregue por engano)
    if (req.method === 'POST' && req.body?.action === 'undo-deliver-kit') {
      const session = requireAdminSession(req, res, ['ADMIN_GERAL', 'ENTREGA_KIT']);
      if (!session) return;

      const { id, registrationId } = req.body;
      const regId = id || registrationId;

      if (!regId) {
        return res.status(400).json({ error: 'ID da inscrição é obrigatório.' });
      }

      if (supabase) {
        const { data: existingReg } = await supabase
          .from('registrations')
          .select('id, kit_notes')
          .eq('id', regId)
          .single();

        let preservedNotes = typeof existingReg?.kit_notes === 'string' ? existingReg.kit_notes : '';
        preservedNotes = preservedNotes
          .replace(/\|?BIB:[^|]+/g, '')
          .replace(/\|?KIT_DELIVERY_NOTE:[^|]+/g, '');

        const now = new Date().toISOString();
        const { error: undoErr } = await supabase
          .from('registrations')
          .update({
            kit_delivered: false,
            kit_delivered_at: null,
            kit_delivered_by: null,
            kit_notes: preservedNotes || null,
            updated_at: now,
          })
          .eq('id', regId);

        if (undoErr) throw undoErr;

        return res.status(200).json({
          success: true,
          kitNotes: preservedNotes || null,
          message: 'Baixa de kit estornada com sucesso. O kit voltou para o status Pendente de Retirada.',
        });
      }

      return res.status(200).json({ success: true, localOnly: true });
    }

    // 1.3b Conciliação Completa Asaas <-> Supabase (Recupera/Confirma pagamentos compensados mesmo após expiração de reserva)
    if (req.method === 'POST' && req.body?.action === 'reconcile-asaas-all') {
      const session = requireAdminSession(req, res, ['ADMIN_GERAL', 'FINANCEIRO', 'ATENDIMENTO']);
      if (!session) return;

      if (!supabase) {
        return res.status(503).json({ error: 'Banco de dados Supabase não configurado.' });
      }

      const asaasKey = normalizeKey(process.env.ASAAS_API_KEY || '');
      const asaasEnv = normalizeKey(process.env.ASAAS_ENVIRONMENT || '').toLowerCase();
      if (!asaasKey) {
        return res.status(503).json({ error: 'Chave ASAAS_API_KEY não configurada no servidor.' });
      }

      const isProdAsaas = asaasEnv === 'production' || asaasEnv === 'prod' || asaasKey.startsWith('$aact_prod_');
      const asaasBaseUrl = isProdAsaas ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3';

      // 1. Buscar todas as cobranças no Asaas
      const allAsaasPayments: any[] = [];
      let offset = 0;
      while (offset < 5000) {
        const pRes = await fetch(`${asaasBaseUrl}/payments?limit=100&offset=${offset}`, {
          headers: {
            access_token: asaasKey,
            'User-Agent': 'Corrida-LajesPintadas-Backend/1.0',
          },
        });
        if (!pRes.ok) break;
        const pJson = await pRes.json();
        const batch = pJson.data || [];
        allAsaasPayments.push(...batch);
        if (batch.length < 100 || allAsaasPayments.length >= (pJson.totalCount || 0)) break;
        offset += 100;
      }

      const paidPayments = allAsaasPayments.filter((p) =>
        ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(p.status)
      );

      // 2. Buscar todas as inscrições no Supabase (em lotes de 1000)
      const allDbRegs: any[] = [];
      let dbOffset = 0;
      while (dbOffset < 10000) {
        const { data: chunk, error: chunkErr } = await supabase
          .from('registrations')
          .select('*, athlete:athletes(*)')
          .order('created_at', { ascending: false })
          .range(dbOffset, dbOffset + 999);
        if (chunkErr || !chunk || chunk.length === 0) break;
        allDbRegs.push(...chunk);
        if (chunk.length < 1000) break;
        dbOffset += 1000;
      }

      const byPaymentId = new Map<string, any>();
      const byProtocol = new Map<string, any>();
      for (const r of allDbRegs) {
        if (r.asaas_payment_id) byPaymentId.set(String(r.asaas_payment_id).trim(), r);
        if (r.protocol) byProtocol.set(String(r.protocol).trim().toUpperCase(), r);
      }

      const reconciledProtocols: string[] = [];
      const orphanPayments: Array<{ id: string; externalReference: string; value: number; dateCreated: string }> = [];
      const nowIso = new Date().toISOString();

      for (const pay of paidPayments) {
        const refProto = pay.externalReference ? String(pay.externalReference).trim().toUpperCase() : '';
        const matchedReg = byPaymentId.get(pay.id) || (refProto ? byProtocol.get(refProto) : null);

        if (!matchedReg) {
          orphanPayments.push({
            id: pay.id,
            externalReference: pay.externalReference || '',
            value: pay.value,
            dateCreated: pay.dateCreated,
          });
          continue;
        }

        if (matchedReg.status !== 'CONFIRMED') {
          const finStatus = pay.status === 'RECEIVED' || pay.status === 'RECEIVED_IN_CASH' ? 'RECEIVED' : 'CONFIRMED';
          await supabase
            .from('registrations')
            .update({
              status: 'CONFIRMED',
              financial_status: finStatus,
              asaas_payment_id: matchedReg.asaas_payment_id || pay.id,
              paid_at: matchedReg.paid_at || nowIso,
              updated_at: nowIso,
            })
            .eq('id', matchedReg.id);

          matchedReg.status = 'CONFIRMED';
          reconciledProtocols.push(matchedReg.protocol);

          // Disparar e-mail de confirmação caso ainda não tenha sido enviado
          const rawNotes = typeof matchedReg.kit_notes === 'string' ? matchedReg.kit_notes : '';
          if (!rawNotes.includes('CONFIRMATION_EMAIL_SENT:true') && isEmailConfigured() && matchedReg.athlete?.email) {
            const codeMatch = rawNotes.match(/ACCESS_CODE:([A-Za-z0-9]+)/i);
            const extractedCode = codeMatch ? codeMatch[1].toUpperCase() : Math.random().toString(36).substring(2, 8).toUpperCase();
            try {
              const sentOk = await sendConfirmationEmail({
                athleteName: matchedReg.athlete.full_name || 'Atleta',
                athleteEmail: matchedReg.athlete.email,
                athleteCpf: matchedReg.athlete.cpf || '',
                protocol: matchedReg.protocol,
                accessCode: extractedCode,
                category: matchedReg.category,
                originType: matchedReg.origin_type,
                gender: matchedReg.gender,
                shirtSize: matchedReg.shirt_size,
                status: 'CONFIRMED',
                totalAmountCents: matchedReg.total_amount_cents,
                baseAmountCents: matchedReg.base_amount_cents,
                feeCents: matchedReg.processing_fee_cents,
                paymentMethod: matchedReg.payment_method,
              });
              if (sentOk) {
                const updatedNotes = updateNotesEmailFlag(
                  rawNotes.includes('ACCESS_CODE:') ? rawNotes : `${rawNotes ? rawNotes + '|' : ''}ACCESS_CODE:${extractedCode}`,
                  'CONFIRMATION'
                );
                await supabase
                  .from('registrations')
                  .update({ kit_notes: updatedNotes, updated_at: nowIso })
                  .eq('id', matchedReg.id);
              }
            } catch {}
          }
        }
      }

      // 3. Recalcular contadores reais de camisas (incluindo guias PCD)
      const nowDate = new Date();
      const shirtCounts: Record<string, { reserved: number; confirmed: number }> = {
        PP: { reserved: 0, confirmed: 0 },
        P: { reserved: 0, confirmed: 0 },
        M: { reserved: 0, confirmed: 0 },
        G: { reserved: 0, confirmed: 0 },
        GG: { reserved: 0, confirmed: 0 },
        XG: { reserved: 0, confirmed: 0 },
      };

      for (const r of allDbRegs) {
        const sz = r.shirt_size || 'M';
        if (!shirtCounts[sz]) shirtCounts[sz] = { reserved: 0, confirmed: 0 };
        const isConf = r.status === 'CONFIRMED';
        const isRes = r.status === 'RESERVED' && (!r.reservation_expires_at || new Date(r.reservation_expires_at) > nowDate);

        if (isConf) shirtCounts[sz].confirmed++;
        else if (isRes) shirtCounts[sz].reserved++;

        if (typeof r.kit_notes === 'string') {
          const mPcd = r.kit_notes.match(/PCD_META:(\{.*?\})/);
          if (mPcd) {
            try {
              const meta = JSON.parse(mPcd[1]);
              if (meta?.hasGuide && meta?.guideShirtSize && shirtCounts[meta.guideShirtSize]) {
                if (isConf) shirtCounts[meta.guideShirtSize].confirmed++;
                else if (isRes) shirtCounts[meta.guideShirtSize].reserved++;
              }
            } catch {}
          }
        }
      }

      for (const [s, c] of Object.entries(shirtCounts)) {
        await supabase
          .from('shirt_inventory')
          .update({
            total_stock: 9999,
            is_active: true,
            reserved_count: c.reserved,
            confirmed_count: c.confirmed,
            updated_at: nowIso,
          })
          .eq('size', s);
      }

      const totalConfirmedInDb = allDbRegs.filter((r) => r.status === 'CONFIRMED').length;

      return res.status(200).json({
        success: true,
        totalDbRegistrations: allDbRegs.length,
        totalConfirmedInDb,
        totalAsaasPaid: paidPayments.length,
        reconciledCount: reconciledProtocols.length,
        reconciledProtocols,
        orphanPaymentsCount: orphanPayments.length,
        orphanPayments,
        message:
          reconciledProtocols.length > 0
            ? `Sincronização concluída: ${reconciledProtocols.length} inscrição(ões) paga(s) no Asaas foram confirmadas agora! Total de confirmadas no banco: ${totalConfirmedInDb}.`
            : `Auditoria concluída: todas as ${totalConfirmedInDb} inscrições confirmadas e cobranças Asaas estão 100% sincronizadas (${allDbRegs.length} registros totais no banco).`,
      });
    }

    // 1.4 Limpeza completa para início da Fase de Produção Real (bloqueada quando há inscrições confirmadas)
    if (req.method === 'POST' && req.body?.action === 'reset-production') {
      const session = requireAdminSession(req, res, ['ADMIN_GERAL']);
      if (!session) return;

      if (supabase) {
        const { count: confirmedInProd } = await supabase
          .from('registrations')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'CONFIRMED');

        if ((confirmedInProd || 0) > 0) {
          return res.status(403).json({
            error: `Operação bloqueada por segurança: existem ${confirmedInProd} inscrições confirmadas em produção.`,
          });
        }

        const { data: allRegs } = await supabase.from('registrations').select('id');
        const regCount = allRegs?.length || 0;

        // 1. Limpar eventos de pagamento se existirem
        try {
          await supabase.from('payment_events').delete().neq('id', '00000000-0000-0000-0000-000000000000');
        } catch {}

        // 2. Limpar todas as inscrições de teste
        await supabase.from('registrations').delete().neq('id', '00000000-0000-0000-0000-000000000000');

        // 3. Limpar todos os atletas de teste
        await supabase.from('athletes').delete().neq('id', '00000000-0000-0000-0000-000000000000');

        // 4. Zerar contadores de camisas mantendo modo Sob Demanda (9999)
        const nowIso = new Date().toISOString();
        await supabase
          .from('shirt_inventory')
          .update({
            total_stock: 9999,
            reserved_count: 0,
            confirmed_count: 0,
            is_active: true,
            updated_at: nowIso,
          })
          .gt('display_order', 0);

        // 5. Limpar estado em memória
        memoryStore.registrations.clear();
        memoryStore.registrationsByCpf.clear();
        for (const s of memoryStore.shirts.values()) {
          s.totalStock = 9999;
          s.reservedCount = 0;
          s.confirmedCount = 0;
        }

        return res.status(200).json({
          success: true,
          clearedRegistrations: regCount,
          message: 'Base de dados limpa e preparada para produção oficial!',
        });
      }

      return res.status(200).json({ success: true, clearedRegistrations: 0 });
    }

    // 1. DELETE: Excluir ou cancelar inscrição específica ou limpar testes
    if (req.method === 'DELETE' || (req.method === 'POST' && (req.body?.action === 'delete' || req.body?.action === 'clear-tests'))) {
      const session = requireAdminSession(req, res, ['ADMIN_GERAL']);
      if (!session) return;

      const id = (req.query.id as string) || req.body?.id;
      const protocol = (req.query.protocol as string) || req.body?.protocol;
      const action = req.body?.action || req.query.action;

      if (action === 'clear-tests') {
        if (supabase) {
          // Deletar inscrições de teste em estado RESERVED
          const { data: testRegs } = await supabase
            .from('registrations')
            .select('id, shirt_size, status')
            .eq('status', 'RESERVED');

          if (testRegs && testRegs.length > 0) {
            for (const tr of testRegs) {
              await supabase.from('registrations').delete().eq('id', tr.id);
              // Devolver estoque
              if (tr.shirt_size) {
                const { data: stock } = await supabase
                  .from('shirt_inventory')
                  .select('reserved_count')
                  .eq('size', tr.shirt_size)
                  .single();
                if (stock) {
                  await supabase
                    .from('shirt_inventory')
                    .update({
                      reserved_count: Math.max(0, stock.reserved_count - 1),
                      updated_at: new Date().toISOString(),
                    })
                    .eq('size', tr.shirt_size);
                }
              }
            }
          }
          return res.status(200).json({ success: true, cleared: testRegs?.length || 0 });
        }
        return res.status(200).json({ success: true, cleared: 0 });
      }

      if (!id && !protocol) {
        return res.status(400).json({ error: 'ID ou Protocolo da inscrição é obrigatório para exclusão.' });
      }

      if (supabase) {
        // Obter inscrição para devolver estoque se pendente
        let findQuery = supabase.from('registrations').select('id, shirt_size, status');
        if (id) findQuery = findQuery.eq('id', id);
        else if (protocol) findQuery = findQuery.eq('protocol', protocol);

        const { data: foundReg } = await findQuery.single();

        let delQuery = supabase.from('registrations').delete();
        if (id) delQuery = delQuery.eq('id', id);
        else if (protocol) delQuery = delQuery.eq('protocol', protocol);

        const { error: delErr } = await delQuery;
        if (delErr) throw delErr;

        if (foundReg && foundReg.shirt_size) {
          const { data: stock } = await supabase
            .from('shirt_inventory')
            .select('reserved_count, confirmed_count')
            .eq('size', foundReg.shirt_size)
            .single();
          if (stock) {
            if (foundReg.status === 'RESERVED') {
              await supabase
                .from('shirt_inventory')
                .update({
                  reserved_count: Math.max(0, (stock.reserved_count || 0) - 1),
                  updated_at: new Date().toISOString(),
                })
                .eq('size', foundReg.shirt_size);
            } else if (foundReg.status === 'CONFIRMED') {
              await supabase
                .from('shirt_inventory')
                .update({
                  confirmed_count: Math.max(0, (stock.confirmed_count || 0) - 1),
                  updated_at: new Date().toISOString(),
                })
                .eq('size', foundReg.shirt_size);
            }
          }
        }

        return res.status(200).json({ success: true, message: 'Inscrição removida com sucesso.' });
      }

      // MemoryStore fallback
      if (protocol) memoryStore.registrations.delete(protocol);
      return res.status(200).json({ success: true, message: 'Inscrição removida da memória.' });
    }

    // 2. GET: Listar inscrições com paginação e busca robusta (exige operador autenticado)
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Método ou ação inválida.' });
    }
    const session = requireAdminSession(req, res);
    if (!session) return;

    const page = Math.max(1, parseInt((req.query.page as string) || '1', 10) || 1);
    const pageSize = Math.min(5000, Math.max(1, parseInt((req.query.pageSize as string) || '2000', 10) || 2000));
    const search = sanitizePostgrestToken((req.query.search as string) || '');
    const category = (req.query.category as string) || 'ALL';
    const status = (req.query.status as string) || 'ALL';

    if (supabase) {
      let matchedAthleteIds: string[] | null = null;
      if (search) {
        const { data: matchedAthletes } = await supabase
          .from('athletes')
          .select('id')
          .or(`full_name.ilike.%${search}%,cpf.ilike.%${search}%`);

        matchedAthleteIds = (matchedAthletes || [])
          .map((a) => String(a.id || ''))
          .filter((aid) => /^[0-9a-f-]{36}$/i.test(aid));
      }

      const buildFilteredQuery = () => {
        let q = supabase
          .from('registrations')
          .select('*, athlete:athletes(*)', { count: 'exact' });

        if (category !== 'ALL') {
          q = q.eq('category', category);
        }
        if (status !== 'ALL') {
          q = q.eq('status', status);
        }
        if (search) {
          if (matchedAthleteIds && matchedAthleteIds.length > 0) {
            q = q.or(`protocol.ilike.%${search}%,athlete_id.in.(${matchedAthleteIds.join(',')})`);
          } else {
            q = q.ilike('protocol', `%${search}%`);
          }
        }
        return q;
      };

      // Buscar em blocos de até 1000 linhas para contornar o limite padrão max-rows (1000) do PostgREST/Supabase
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      const data: any[] = [];
      let totalCountFromDb = 0;
      let cursor = from;
      const POSTGREST_CHUNK = 1000;

      while (cursor <= to) {
        const chunkEnd = Math.min(cursor + POSTGREST_CHUNK - 1, to);
        const { data: chunkData, count: chunkCount, error } = await buildFilteredQuery()
          .order('created_at', { ascending: false })
          .range(cursor, chunkEnd);

        if (error) {
          throw error;
        }
        if (typeof chunkCount === 'number') {
          totalCountFromDb = chunkCount;
        }
        const rows = chunkData || [];
        data.push(...rows);

        if (rows.length < chunkEnd - cursor + 1) {
          break;
        }
        cursor = chunkEnd + 1;
      }

      const count = totalCountFromDb || data.length;

      // Conciliação automática em tempo real com Asaas para reservas Pix pendentes ou recém-expiradas (pagamento tardio)
      const asaasKey = normalizeKey(process.env.ASAAS_API_KEY || '');
      const asaasEnv = normalizeKey(process.env.ASAAS_ENVIRONMENT || '').toLowerCase();
      const isProdAsaas =
        asaasEnv === 'production' ||
        asaasEnv === 'prod' ||
        asaasKey.startsWith('$aact_prod_');
      const asaasBaseUrl = isProdAsaas
        ? 'https://api.asaas.com/v3'
        : 'https://api-sandbox.asaas.com/v3';

      const recentCutoffMs = Date.now() - 72 * 60 * 60 * 1000; // últimas 72h
      const pendingRows = (data || [])
        .filter((r: any) => {
          if (!r.asaas_payment_id || String(r.asaas_payment_id).startsWith('pay_mock_')) return false;
          if (r.status === 'RESERVED') return true;
          if (r.status === 'EXPIRED' && r.created_at && new Date(r.created_at).getTime() >= recentCutoffMs) return true;
          return false;
        })
        .slice(0, 12);

      if (asaasKey && pendingRows.length > 0) {
        await Promise.all(
          pendingRows.map(async (row: any) => {
            try {
              const payRes = await fetch(`${asaasBaseUrl}/payments/${row.asaas_payment_id}`, {
                headers: {
                  access_token: asaasKey,
                  'User-Agent': 'Corrida-LajesPintadas-Backend/1.0',
                },
              });
              if (!payRes.ok) return;
              const payJson = await payRes.json();
              if (!['CONFIRMED', 'RECEIVED'].includes(payJson.status)) return;
              const expectedReais = Number(row.total_amount_cents || 0) / 100;
              const paidValue = Number(payJson.value || 0);
              if (expectedReais > 0 && paidValue + 0.01 < expectedReais) return;

              const nowIso = new Date().toISOString();
              row.status = 'CONFIRMED';
              row.financial_status = payJson.status === 'RECEIVED' ? 'RECEIVED' : 'CONFIRMED';
              row.paid_at = nowIso;

              await supabase
                .from('registrations')
                .update({
                  status: 'CONFIRMED',
                  financial_status: row.financial_status,
                  paid_at: nowIso,
                  updated_at: nowIso,
                })
                .eq('id', row.id);

              if (row.shirt_size) {
                const { data: sInv } = await supabase
                  .from('shirt_inventory')
                  .select('reserved_count, confirmed_count')
                  .eq('size', row.shirt_size)
                  .maybeSingle();
                if (sInv) {
                  await supabase
                    .from('shirt_inventory')
                    .update({
                      reserved_count: Math.max(0, (sInv.reserved_count || 0) - 1),
                      confirmed_count: (sInv.confirmed_count || 0) + 1,
                      updated_at: nowIso,
                    })
                    .eq('size', row.shirt_size);
                }
              }

              const rawNotes = typeof row.kit_notes === 'string' ? row.kit_notes : '';
              const sendingMatch = rawNotes.match(/EMAIL_SENDING:(\d+)/);
              const isSending = sendingMatch && Date.now() - Number(sendingMatch[1]) < 20000;
              if (!rawNotes.includes('CONFIRMATION_EMAIL_SENT:true') && !isSending && isEmailConfigured() && row.athlete?.email) {
                const codeMatch = rawNotes.match(/ACCESS_CODE:([A-Za-z0-9]+)/i);
                const extractedCode = codeMatch ? codeMatch[1].toUpperCase() : 'CONFIRMADO';
                const cleanNotes = rawNotes.replace(/\|?EMAIL_SENDING:\d+/g, '');
                await supabase
                  .from('registrations')
                  .update({
                    kit_notes: cleanNotes ? `${cleanNotes}|EMAIL_SENDING:${Date.now()}` : `EMAIL_SENDING:${Date.now()}`,
                  })
                  .eq('id', row.id);

                const sentOk = await sendConfirmationEmail({
                  athleteName: row.athlete.full_name || 'Atleta',
                  athleteEmail: row.athlete.email,
                  athleteCpf: row.athlete.cpf || '',
                  protocol: row.protocol,
                  accessCode: extractedCode,
                  category: row.category,
                  originType: row.origin_type,
                  gender: row.gender,
                  shirtSize: row.shirt_size,
                  status: 'CONFIRMED',
                  totalAmountCents: row.total_amount_cents,
                  baseAmountCents: row.base_amount_cents,
                  feeCents: row.processing_fee_cents,
                  paymentMethod: row.payment_method,
                });

                if (sentOk) {
                  const updatedNotes = cleanNotes ? `${cleanNotes}|CONFIRMATION_EMAIL_SENT:true` : 'CONFIRMATION_EMAIL_SENT:true';
                  row.kit_notes = updatedNotes;
                  await supabase
                    .from('registrations')
                    .update({ kit_notes: updatedNotes, updated_at: nowIso })
                    .eq('id', row.id);
                } else {
                  await supabase
                    .from('registrations')
                    .update({ kit_notes: cleanNotes })
                    .eq('id', row.id);
                }
              }
            } catch {}
          })
        );
      }

      const canViewAccessCode = ['ADMIN_GERAL', 'ATENDIMENTO'].includes(session.role);
      const enrichedItems = (data || []).map((row: any) => {
        const notes = typeof row.kit_notes === 'string' ? row.kit_notes : '';
        if (canViewAccessCode && !row.access_code && notes) {
          const m = notes.match(/ACCESS_CODE:([A-Za-z0-9]+)/);
          if (m) row.access_code = m[1];
        } else if (!canViewAccessCode) {
          delete row.access_code;
          if (notes) {
            row.kit_notes = notes.replace(/\|?ACCESS_CODE:[A-Za-z0-9]+/gi, '').replace(/^\|/, '');
          }
        }
        delete row.access_code_hash;
        if (row.status !== 'RESERVED') {
          delete row.asaas_pix_qr_code;
        }
        if (!row.batch_id && notes) {
          const m = notes.match(/\|BATCH:([A-Za-z0-9_-]+)/);
          if (m) row.batch_id = m[1];
        }
        if (!row.batch_name && notes) {
          const m = notes.match(/\|BATCH_NAME:([^|]+)/);
          if (m) {
            try { row.batch_name = decodeURIComponent(m[1]); } catch { row.batch_name = m[1]; }
          }
        }
        if (!row.channel && notes) {
          const m = notes.match(/\|CHANNEL:([A-Za-z0-9_-]+)/);
          if (m) row.channel = m[1];
        }
        return row;
      });

      const durationMs = Date.now() - startTime;
      return res.status(200).json({
        items: enrichedItems,
        totalCount: count || 0,
        page,
        pageSize,
        totalPages: Math.ceil((count || 0) / pageSize),
        latencyMs: durationMs,
      });
    }

    // Fallback motor em memória
    const paginated = memoryStore.getPaginatedRegistrations({
      page,
      pageSize,
      search,
      category,
      status,
    });

    const durationMs = Date.now() - startTime;
    return res.status(200).json({
      ...paginated,
      latencyMs: durationMs,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Erro ao processar inscrições' });
  }
}
