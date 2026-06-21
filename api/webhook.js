/**
 * api/webhook.js
 * ----------------------------------------------------------------------------
 * Entry point Vercel Serverless Function. Telegram akan mengirim setiap
 * update (pesan baru) sebagai HTTP POST ke endpoint ini.
 *
 * Setelah deploy, daftarkan URL endpoint ini sebagai webhook Telegram:
 *   https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=https://<domain-vercel>/api/webhook
 * ----------------------------------------------------------------------------
 */

import { handleUpdate } from '../lib/commands.js';
import { logError, logInfo } from '../lib/utils.js';

export default async function handler(req, res) {
  // Telegram hanya mengirim POST. Method lain (mis. GET dari browser saat
  // mengecek apakah endpoint hidup) dibalas 200 supaya tidak membingungkan.
  if (req.method !== 'POST') {
    res.status(200).json({ ok: true, message: 'Finance Bot webhook aktif.' });
    return;
  }

  try {
    const update = req.body;
    logInfo('webhook.js', 'Update diterima:', update?.update_id);

    await handleUpdate(update);

    // PENTING: selalu balas 200 ke Telegram secepat mungkin walau ada error
    // internal, supaya Telegram tidak terus-menerus retry mengirim update
    // yang sama (yang bisa menyebabkan duplikasi transaksi).
    res.status(200).json({ ok: true });
  } catch (err) {
    logError('webhook.js', 'Gagal memproses update:', err);
    res.status(200).json({ ok: true });
  }
}
