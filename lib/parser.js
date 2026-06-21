/**
 * parser.js
 * ----------------------------------------------------------------------------
 * Parser khusus untuk:
 * - Nominal uang dalam format singkat (50k, 500rb, 1jt, 2.5jt, dst)
 * - Argumen command Telegram (memisahkan nama dompet multi-kata dari nominal)
 * - Argumen bulan untuk command /bulan (nama bulan / MM-YYYY)
 * ----------------------------------------------------------------------------
 */

import { monthNameToNumber, getCurrentMonthYear, normalizeText } from './utils.js';

/**
 * Parse string nominal menjadi number (integer rupiah).
 * Mendukung:
 *   50000   -> 50000
 *   50k     -> 50000
 *   500rb   -> 500000
 *   1jt     -> 1000000
 *   2.5jt   -> 2500000
 *   10jt    -> 10000000
 * Return null jika tidak valid.
 */
export function parseNominal(input) {
  if (input === undefined || input === null) return null;

  const str = String(input).trim().toLowerCase();
  if (str.length === 0) return null;

  const unitMatch = str.match(/^([\d.,]+)\s*(k|rb|ribu|jt|juta|m|miliar)$/);

  if (unitMatch) {
    const numberPart = unitMatch[1].replace(',', '.');
    const unit = unitMatch[2];
    const value = parseFloat(numberPart);
    if (Number.isNaN(value)) return null;

    switch (unit) {
      case 'k':
      case 'rb':
      case 'ribu':
        return Math.round(value * 1_000);
      case 'jt':
      case 'juta':
        return Math.round(value * 1_000_000);
      case 'm':
      case 'miliar':
        return Math.round(value * 1_000_000_000);
      default:
        return null;
    }
  }

  // Tanpa suffix satuan -> anggap angka utuh, buang separator titik/koma ribuan.
  const cleaned = str.replace(/[.,]/g, '');
  if (!/^\d+$/.test(cleaned)) return null;

  const num = parseInt(cleaned, 10);
  return Number.isNaN(num) ? null : num;
}

/**
 * Cek apakah sebuah token KEMUNGKINAN adalah nominal (dipakai untuk mencari
 * posisi nominal di antara tokens command seperti /masuk Bank Jago 50000 Gaji).
 */
export function looksLikeNominal(token) {
  return /^[\d.,]+\s*(k|rb|ribu|jt|juta|m|miliar)?$/i.test(token) && parseNominal(token) !== null;
}

/**
 * Pisahkan argumen command bertipe: <dompet (multi kata)> <nominal> <keterangan...>
 * Contoh: ["Bank", "Jago", "50000", "Gaji", "Freelance"]
 *   -> { dompet: "Bank Jago", nominal: 50000, keterangan: "Gaji Freelance" }
 *
 * Strategi: cari token PERTAMA (mulai index 1, supaya nama dompet minimal 1
 * kata) yang valid sebagai nominal. Semua token sebelum itu = nama dompet,
 * semua token sesudah itu = keterangan. Dengan cara ini nama dompet TIDAK
 * perlu di-hardcode di mana pun.
 */
export function splitDompetNominalKeterangan(tokens) {
  if (!Array.isArray(tokens) || tokens.length < 2) {
    return { dompet: null, nominal: null, keterangan: '' };
  }

  let nominalIndex = -1;
  for (let i = 1; i < tokens.length; i++) {
    if (looksLikeNominal(tokens[i])) {
      nominalIndex = i;
      break;
    }
  }

  if (nominalIndex === -1) {
    return { dompet: null, nominal: null, keterangan: '' };
  }

  const dompet = tokens.slice(0, nominalIndex).join(' ').trim();
  const nominal = parseNominal(tokens[nominalIndex]);
  const keterangan = tokens.slice(nominalIndex + 1).join(' ').trim();

  return { dompet, nominal, keterangan };
}

/**
 * Parse argumen command /bulan.
 * Mendukung:
 *   (kosong)      -> bulan & tahun berjalan
 *   "mei"         -> Mei, tahun berjalan
 *   "juni"        -> Juni, tahun berjalan
 *   "mei 2025"    -> Mei 2025
 *   "05-2026"     -> Mei 2026
 *   "5-2026"      -> Mei 2026
 *
 * Return { bulanNum (0-11), tahun } atau null jika tidak valid.
 */
export function parseBulanArg(argText) {
  const text = String(argText || '').trim();
  const { bulanNum: curBulanNum, tahun: curTahun } = getCurrentMonthYear();

  if (!text) {
    return { bulanNum: curBulanNum, tahun: curTahun };
  }

  // Format MM-YYYY atau M-YYYY (boleh pakai - atau /)
  const numericMatch = text.match(/^(\d{1,2})[-/](\d{4})$/);
  if (numericMatch) {
    const mm = parseInt(numericMatch[1], 10);
    const yyyy = parseInt(numericMatch[2], 10);
    if (mm >= 1 && mm <= 12) {
      return { bulanNum: mm - 1, tahun: yyyy };
    }
    return null;
  }

  // Format "<nama bulan> <tahun>", contoh "mei 2025"
  const namedWithYear = text.match(/^([a-zA-Z]+)\s+(\d{4})$/);
  if (namedWithYear) {
    const bn = monthNameToNumber(namedWithYear[1]);
    const yyyy = parseInt(namedWithYear[2], 10);
    if (bn !== null) {
      return { bulanNum: bn, tahun: yyyy };
    }
    return null;
  }

  // Format nama bulan saja, contoh "mei", "juni"
  const bulanNum = monthNameToNumber(text);
  if (bulanNum !== null) {
    return { bulanNum, tahun: curTahun };
  }

  return null;
}

/**
 * Kategori investasi yang valid. Daftar ini sengaja terbatas sesuai
 * spesifikasi awal (saham, emas, kripto, reksadana) supaya laporan/dashboard
 * konsisten. Untuk menambah kategori baru, cukup tambahkan ke array ini.
 */
export const KATEGORI_INVESTASI = ['saham', 'emas', 'kripto', 'reksadana'];

export function isValidKategoriInvestasi(text) {
  return KATEGORI_INVESTASI.includes(normalizeText(text));
}
