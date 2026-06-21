/**
 * utils.js
 * ----------------------------------------------------------------------------
 * Kumpulan fungsi utilitas yang dipakai di seluruh project:
 * - Logging berstandar (info / warn / error) dengan timestamp
 * - Format angka menjadi format Rupiah
 * - Normalisasi string untuk pencocokan case-insensitive & alias
 * - Helper tanggal & bulan dalam Bahasa Indonesia
 * - Generator ID unik untuk setiap transaksi
 *
 * File ini TIDAK boleh meng-import file lain di /lib supaya tidak terjadi
 * circular dependency (utils berada di paling bawah dependency tree).
 * ----------------------------------------------------------------------------
 */

export const INDONESIAN_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

// Alias umum supaya user bisa mengetik bentuk singkat (jan, feb, dst).
const MONTH_ALIASES = {
  jan: 0, januari: 0,
  feb: 1, februari: 1,
  mar: 2, maret: 2,
  apr: 3, april: 3,
  mei: 4,
  jun: 5, juni: 5,
  jul: 6, juli: 6,
  agu: 7, ags: 7, agustus: 7,
  sep: 8, sept: 8, september: 8,
  okt: 9, oktober: 9,
  nov: 10, november: 10,
  des: 11, desember: 11,
};

/* ------------------------------ LOGGING --------------------------------- */

function timestamp() {
  return new Date().toISOString();
}

export function logInfo(scope, ...args) {
  console.log(`[INFO] [${timestamp()}] [${scope}]`, ...args);
}

export function logWarn(scope, ...args) {
  console.warn(`[WARN] [${timestamp()}] [${scope}]`, ...args);
}

export function logError(scope, ...args) {
  console.error(`[ERROR] [${timestamp()}] [${scope}]`, ...args);
}

/* ------------------------------ FORMAT ----------------------------------- */

/**
 * Format angka menjadi string Rupiah, contoh: 50000 -> "Rp 50.000"
 * Nilai negatif akan diberi tanda minus di depan "Rp".
 */
export function formatRupiah(value) {
  const num = Number(value) || 0;
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(Math.round(num));
  const formatted = abs.toLocaleString('id-ID');
  return `${sign}Rp ${formatted}`;
}

/* ------------------------------ STRING ------------------------------------ */

/**
 * Normalisasi string untuk pencocokan: lowercase, hapus diakritik, & hapus
 * karakter non alfanumerik. Dipakai untuk pencocokan nama dompet / alias
 * secara case-insensitive (mis. "Bank Jago" vs "bank jago" vs "BANKJAGO").
 */
export function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/* ------------------------------ TANGGAL ------------------------------------ */

export function getCurrentMonthYear(date = new Date()) {
  return {
    bulanNum: date.getMonth(), // 0-11
    bulanNama: INDONESIAN_MONTHS[date.getMonth()],
    tahun: date.getFullYear(),
  };
}

export function monthNumberToName(num) {
  return INDONESIAN_MONTHS[num] || null;
}

/**
 * Ubah teks bulan (nama Indonesia / alias / angka) menjadi index 0-11.
 * Return null jika tidak valid.
 */
export function monthNameToNumber(text) {
  const normalized = normalizeText(text);
  if (!normalized) return null;
  if (MONTH_ALIASES[normalized] !== undefined) return MONTH_ALIASES[normalized];

  const idx = INDONESIAN_MONTHS.findIndex((m) => normalizeText(m) === normalized);
  return idx === -1 ? null : idx;
}

/**
 * Format tanggal menjadi "DD/MM/YYYY" untuk kolom Tanggal di Sheet Transaksi.
 */
export function formatTanggal(date = new Date()) {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/* ------------------------------ ID GENERATOR -------------------------------- */

/**
 * Generate ID unik untuk setiap baris transaksi.
 * Format: TX-<timestamp epoch ms>-<random 4 digit>
 * Cukup unik untuk kebutuhan bot personal & mudah dibaca/diurutkan.
 */
export function generateId(prefix = 'TX') {
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${Date.now()}-${rand}`;
}

/* ------------------------------ VALIDASI ------------------------------------ */

export function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function chunkArray(arr, size) {
  const result = [];
  for (let i = 0; i < arr.length; i += size) {
    result.push(arr.slice(i, i + size));
  }
  return result;
}
