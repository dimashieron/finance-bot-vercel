/**
 * telegram.js
 * ----------------------------------------------------------------------------
 * Wrapper tipis di atas Telegram Bot API memakai axios.
 * Semua pemanggilan Telegram API (sendMessage, dst) HARUS lewat file ini.
 * ----------------------------------------------------------------------------
 */

import axios from 'axios';
import { logError } from './utils.js';

const BOT_TOKEN = process.env.BOT_TOKEN;
const TELEGRAM_API_BASE = `https://api.telegram.org/bot${BOT_TOKEN}`;

/**
 * Kirim pesan teks biasa ke chat tertentu.
 * Sengaja TIDAK memakai parse_mode (Markdown/HTML) supaya keterangan bebas
 * dari user (yang mungkin mengandung karakter spesial seperti _ * < >)
 * tidak memicu error "can't parse entities" dari Telegram.
 */
export async function sendMessage(chatId, text) {
  if (!BOT_TOKEN) {
    throw new Error('BOT_TOKEN belum diset di environment variables.');
  }

  try {
    await axios.post(`${TELEGRAM_API_BASE}/sendMessage`, {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    });
  } catch (err) {
    logError('telegram.js', 'Gagal mengirim pesan:', err.response?.data || err.message);
    throw err;
  }
}
