// ==============================================================================
// VERCEL SERVERLESS FUNCTION: /api/admin/inventory
// Atualização e leitura segura de estoque de camisas no Supabase via Service Role
// ==============================================================================

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { memoryStore } from './_lib/state.js';
import { applyCors, getSupabase, requireAdminSession } from './_lib/security.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (applyCors(req, res, 'GET, POST, OPTIONS', true)) {
    return;
  }

  const supabase = getSupabase();

  if (req.method === 'POST') {
    const session = requireAdminSession(req, res, ['ADMIN_GERAL', 'ENTREGA_KIT']);
    if (!session) return;

    const { size, totalStock, items, action } = req.body || {};

    // 1. Ação de Reconciliação / Auditoria do Estoque Real
    if (action === 'reconcile') {
      if (supabase) {
        try {
          const allRegs: any[] = [];
          let offset = 0;
          while (offset < 10000) {
            const { data: chunk, error: regErr } = await supabase
              .from('registrations')
              .select('shirt_size, status, reservation_expires_at, kit_notes')
              .range(offset, offset + 999);

            if (regErr) throw regErr;
            if (!chunk || chunk.length === 0) break;
            allRegs.push(...chunk);
            if (chunk.length < 1000) break;
            offset += 1000;
          }

          const now = new Date();
          const counts: Record<string, { reserved: number; confirmed: number }> = {
            PP: { reserved: 0, confirmed: 0 },
            P: { reserved: 0, confirmed: 0 },
            M: { reserved: 0, confirmed: 0 },
            G: { reserved: 0, confirmed: 0 },
            GG: { reserved: 0, confirmed: 0 },
            XG: { reserved: 0, confirmed: 0 },
          };

          if (allRegs) {
            for (const reg of allRegs) {
              const sz = reg.shirt_size || 'M';
              if (!counts[sz]) counts[sz] = { reserved: 0, confirmed: 0 };
              const isConf = reg.status === 'CONFIRMED';
              const notExpired = reg.status === 'RESERVED' && (!reg.reservation_expires_at || new Date(reg.reservation_expires_at) > now);

              if (isConf) {
                counts[sz].confirmed++;
              } else if (notExpired) {
                counts[sz].reserved++;
              }

              if (typeof reg.kit_notes === 'string') {
                const mPcd = reg.kit_notes.match(/PCD_META:(\{.*?\})/);
                if (mPcd) {
                  try {
                    const meta = JSON.parse(mPcd[1]);
                    if (meta?.hasGuide && meta?.guideShirtSize && counts[meta.guideShirtSize]) {
                      if (isConf) counts[meta.guideShirtSize].confirmed++;
                      else if (notExpired) counts[meta.guideShirtSize].reserved++;
                    }
                  } catch {}
                }
              }
            }
          }

          for (const [s, c] of Object.entries(counts)) {
            await supabase
              .from('shirt_inventory')
              .update({
                total_stock: 9999,
                is_active: true,
                reserved_count: c.reserved,
                confirmed_count: c.confirmed,
                updated_at: new Date().toISOString(),
              })
              .eq('size', s);

            const mem = memoryStore.shirts.get(s);
            if (mem) {
              mem.totalStock = 9999;
              mem.reservedCount = c.reserved;
              mem.confirmedCount = c.confirmed;
            }
          }

          const { data: updatedList } = await supabase
            .from('shirt_inventory')
            .select('*')
            .order('display_order', { ascending: true });

          return res.status(200).json({ 
            success: true, 
            message: 'Estoque auditado e sincronizado com sucesso com as inscrições do banco!', 
            items: updatedList 
          });
        } catch (recErr: any) {
          return res.status(500).json({ error: recErr.message || 'Erro ao reconciliar estoque.' });
        }
      }
      return res.status(200).json({ success: true, localOnly: true });
    }

    if (supabase) {
      try {
        // 2. Atualização em lote (batch)
        if (Array.isArray(items) && items.length > 0) {
          for (const item of items) {
            if (item.size && typeof item.totalStock === 'number') {
              const updateData: any = {
                total_stock: item.totalStock,
                updated_at: new Date().toISOString(),
              };
              if (typeof item.isActive === 'boolean') updateData.is_active = item.isActive;

              await supabase
                .from('shirt_inventory')
                .update(updateData)
                .eq('size', item.size);

              const mem = memoryStore.shirts.get(item.size);
              if (mem) {
                mem.totalStock = item.totalStock;
              }
            }
          }

          const { data: freshList } = await supabase
            .from('shirt_inventory')
            .select('*')
            .order('display_order', { ascending: true });

          return res.status(200).json({ success: true, count: items.length, items: freshList });
        }

        // 3. Atualização individual
        if (!size || typeof totalStock !== 'number') {
          return res.status(400).json({ error: 'Campos "size" e "totalStock" são obrigatórios.' });
        }

        const updateData: any = {
          total_stock: totalStock,
          updated_at: new Date().toISOString(),
        };
        if (typeof req.body?.isActive === 'boolean') updateData.is_active = req.body.isActive;

        const { error } = await supabase
          .from('shirt_inventory')
          .update(updateData)
          .eq('size', size);

        if (error) {
          return res.status(500).json({ error: error.message });
        }

        const mem = memoryStore.shirts.get(size);
        if (mem) {
          mem.totalStock = totalStock;
        }

        const { data: freshList } = await supabase
          .from('shirt_inventory')
          .select('*')
          .order('display_order', { ascending: true });

        return res.status(200).json({ success: true, size, totalStock, items: freshList });
      } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Erro ao atualizar estoque no banco.' });
      }
    }

    return res.status(200).json({ success: true, localOnly: true });
  }

  // GET: Obter estoque direto do Supabase via Service Role (garantindo modo Sob Demanda)
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('shirt_inventory')
        .select('*')
        .order('display_order', { ascending: true });

      if (error) {
        return res.status(500).json({ error: error.message });
      }

      return res.status(200).json({ items: data || [] });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  // Fallback se variáveis não estiverem configuradas
  return res.status(200).json({ items: [] });
}
