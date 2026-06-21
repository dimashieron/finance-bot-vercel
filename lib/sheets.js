/**
 * sheets.js
 * ----------------------------------------------------------------------------
 * Lapisan akses data ke Google Spreadsheet. Semua command di commands.js
 * berbicara ke Google Sheets MELALUI file ini saja - tidak ada file lain
 * yang boleh memanggil Google Sheets API secara langsung (kecuali
 * dashboard.js yang meminjam client lewat getSheetsApi() di bawah, supaya
 * autentikasi tidak duplikat).
 *
 * Sheet yang dipakai:
 *   - "Transaksi" : seluruh riwayat transaksi (pemasukan, pengeluaran,
 *                   tabungan, dana darurat, investasi)
 *   - "Dompet"    : daftar dompet aktif beserta saldo berjalan (running
 *                   balance, supaya /saldo cepat tanpa harus menjumlah
 *                   seluruh transaksi)
 *   - "Config"    : key-value store serbaguna (dipakai untuk menyimpan
 *                   status konfirmasi /reset yang tertunda per user)
 *
 * Catatan desain penting:
 *   - Saldo Tabungan / Dana Darurat / Investasi TIDAK disimpan sebagai
 *     running balance, melainkan dihitung on-the-fly dengan menjumlah
 *     seluruh baris Transaksi sesuai Tipe-nya. Ini membuat fitur /gajadi
 *     (undo) otomatis konsisten - cukup hapus baris transaksinya saja,
 *     tanpa perlu rollback saldo terpisah.
 *   - Saldo Dompet (active wallet) memang disimpan sebagai running balance
 *     di Sheet Dompet karena dipakai sangat sering (tiap /masuk & /keluar)
 *     dan perlu cepat diakses tanpa menjumlah seluruh histori transaksi.
 * ----------------------------------------------------------------------------
 */

import { google } from 'googleapis';
import { generateId, formatTanggal, normalizeText } from './utils.js';

const SHEET_TRANSAKSI = 'Transaksi';
const SHEET_DOMPET = 'Dompet';
const SHEET_CONFIG = 'Config';

export const TRANSAKSI_HEADERS = [
  'ID', 'Tanggal', 'Bulan', 'Tahun', 'Tipe', 'Kategori',
  'Dompet', 'Nominal', 'Keterangan', 'UserID', 'Timestamp',
];
export const DOMPET_HEADERS = ['NamaDompet', 'Saldo'];
export const CONFIG_HEADERS = ['Key', 'Value'];

export const SPREADSHEET_ID = process.env.SPREADSHEET_ID;

/* ------------------------------------------------------------------------ */
/*                              AUTH & CLIENT                               */
/* ------------------------------------------------------------------------ */

let cachedSheetsApi = null;

/**
 * Buat (atau pakai cache) client googleapis Sheets yang sudah terautentikasi
 * pakai Service Account (JWT). Di environment serverless, instance modul
 * bisa dipakai ulang antar invocation (warm start) sehingga cache ini
 * membantu mengurangi overhead autentikasi berulang.
 *
 * Diekspor (export) supaya dashboard.js bisa memakai client yang sama tanpa
 * harus melakukan autentikasi sendiri (DRY - satu sumber autentikasi).
 */
export async function getSheetsApi() {
  if (cachedSheetsApi) return cachedSheetsApi;

  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
  const privateKeyRaw = process.env.GOOGLE_PRIVATE_KEY;

  if (!clientEmail || !privateKeyRaw || !SPREADSHEET_ID) {
    throw new Error(
      'Konfigurasi Google Sheets belum lengkap. Pastikan SPREADSHEET_ID, ' +
      'GOOGLE_CLIENT_EMAIL, dan GOOGLE_PRIVATE_KEY sudah diset di environment variables.'
    );
  }

  // Private key dari .env biasanya berisi "\n" literal, harus diubah jadi newline asli.
  const privateKey = privateKeyRaw.replace(/\\n/g, '\n');

  const auth = new google.auth.JWT({
    email: clientEmail,
    key: privateKey,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  await auth.authorize();

  cachedSheetsApi = google.sheets({ version: 'v4', auth });
  return cachedSheetsApi;
}

/* ------------------------------------------------------------------------ */
/*                          HELPER GENERIK SHEET                            */
/* ------------------------------------------------------------------------ */

// Cache nama sheet -> sheetId (numeric) supaya tidak perlu spreadsheets.get
// berkali-kali setiap mau menghapus baris.
let sheetIdCache = null;

async function getSheetIdMap() {
  if (sheetIdCache) return sheetIdCache;
  const api = await getSheetsApi();
  const res = await api.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const map = {};
  for (const sheet of res.data.sheets) {
    map[sheet.properties.title] = sheet.properties.sheetId;
  }
  sheetIdCache = map;
  return map;
}

async function getSheetId(sheetName) {
  const map = await getSheetIdMap();
  if (map[sheetName] === undefined) {
    throw new Error(`Sheet "${sheetName}" tidak ditemukan di spreadsheet. Pastikan nama sheet sudah benar.`);
  }
  return map[sheetName];
}

function columnLetterFromIndex(index0Based) {
  let n = index0Based + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/**
 * Baca seluruh data sebuah sheet. Baris pertama dianggap header.
 * Return: { headers: string[], rows: string[][] }
 * rows TIDAK termasuk header, dan setiap baris sudah di-pad supaya
 * panjangnya sama dengan jumlah kolom header (menghindari error index
 * undefined kalau ada sel kosong di akhir baris).
 */
async function readSheet(sheetName) {
  const api = await getSheetsApi();
  const res = await api.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: sheetName,
  });

  const values = res.data.values || [];
  if (values.length === 0) return { headers: [], rows: [] };

  const headers = values[0];
  const rows = values.slice(1).map((row) => {
    const padded = [...row];
    while (padded.length < headers.length) padded.push('');
    return padded;
  });

  return { headers, rows };
}

async function appendRow(sheetName, rowArray) {
  const api = await getSheetsApi();
  await api.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: sheetName,
    valueInputOption: 'USER_ENTERED',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [rowArray] },
  });
}

/**
 * Update satu baris penuh. rowNumber = nomor baris ASLI di spreadsheet
 * (1-indexed, termasuk header). Data pertama setelah header = rowNumber 2.
 */
async function updateRow(sheetName, rowNumber, rowArray) {
  const api = await getSheetsApi();
  const lastCol = columnLetterFromIndex(rowArray.length - 1);
  const range = `${sheetName}!A${rowNumber}:${lastCol}${rowNumber}`;
  await api.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [rowArray] },
  });
}

/**
 * Update satu sel saja (dipakai untuk update kolom Saldo dompet).
 */
async function updateCell(sheetName, rowNumber, colIndex0Based, value) {
  const api = await getSheetsApi();
  const colLetter = columnLetterFromIndex(colIndex0Based);
  const range = `${sheetName}!${colLetter}${rowNumber}`;
  await api.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [[value]] },
  });
}

/**
 * Hapus satu baris dari sheet berdasarkan nomor baris asli (1-indexed,
 * termasuk header). Memakai batchUpdate deleteDimension karena Sheets API
 * "values" tidak punya operasi delete row langsung.
 */
async function deleteRow(sheetName, rowNumber) {
  await deleteRows(sheetName, [rowNumber]);
}

/**
 * Hapus BANYAK baris sekaligus dalam SATU batchUpdate (lebih efisien &
 * menghindari rate limit dibanding memanggil delete satu-satu, terutama
 * untuk /reset semua). rowNumbers tidak perlu urut, fungsi ini yang
 * mengurutkannya secara DESCENDING supaya penghapusan baris bawah tidak
 * mengubah index baris atas yang belum dihapus dalam request yang sama.
 */
async function deleteRows(sheetName, rowNumbers) {
  if (!rowNumbers || rowNumbers.length === 0) return;
  const api = await getSheetsApi();
  const sheetId = await getSheetId(sheetName);

  const sorted = [...rowNumbers].sort((a, b) => b - a);

  const requests = sorted.map((rowNumber) => ({
    deleteDimension: {
      range: {
        sheetId,
        dimension: 'ROWS',
        startIndex: rowNumber - 1,
        endIndex: rowNumber,
      },
    },
  }));

  await api.spreadsheets.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    requestBody: { requests },
  });
}

/* ------------------------------------------------------------------------ */
/*                                  DOMPET                                  */
/* ------------------------------------------------------------------------ */

/**
 * Ambil seluruh dompet dari Sheet Dompet.
 * Return array of { nama, saldo, rowNumber } - rowNumber adalah nomor baris
 * asli di spreadsheet (dipakai untuk update/hapus).
 */
export async function getWallets() {
  const { rows } = await readSheet(SHEET_DOMPET);
  return rows
    .map((row, idx) => ({
      nama: row[0],
      saldo: Number(row[1]) || 0,
      rowNumber: idx + 2, // +1 untuk header, +1 karena idx mulai dari 0
    }))
    .filter((w) => w.nama && w.nama.trim().length > 0);
}

/**
 * Cari dompet berdasarkan query (case-insensitive, support alias/substring).
 * Strategi pencarian:
 *   1. Exact match setelah normalisasi (mis. "gopay" == "GoPay")
 *   2. Substring match: nama dompet mengandung query, ATAU query mengandung
 *      nama dompet (mis. "jago" -> "Bank Jago", "bank jago" -> "Bank Jago")
 * Return wallet object atau null jika tidak ditemukan.
 */
export async function findWallet(query) {
  const wallets = await getWallets();
  const normQuery = normalizeText(query);
  if (!normQuery) return null;

  const exact = wallets.find((w) => normalizeText(w.nama) === normQuery);
  if (exact) return exact;

  const partial = wallets.find((w) => {
    const normNama = normalizeText(w.nama);
    return normNama.includes(normQuery) || normQuery.includes(normNama);
  });

  return partial || null;
}

export async function walletExists(name) {
  const normName = normalizeText(name);
  const wallets = await getWallets();
  return wallets.some((w) => normalizeText(w.nama) === normName);
}

export async function addWallet(name) {
  const exists = await walletExists(name);
  if (exists) {
    throw new Error(`Dompet "${name}" sudah ada.`);
  }
  await appendRow(SHEET_DOMPET, [name, 0]);
}

export async function removeWallet(name) {
  const wallet = await findWallet(name);
  if (!wallet) {
    throw new Error(`Dompet "${name}" tidak ditemukan.`);
  }
  await deleteRow(SHEET_DOMPET, wallet.rowNumber);
  return wallet;
}

/**
 * Tambah/kurangi saldo dompet sebesar delta (boleh negatif).
 * Return { wallet, newBalance }.
 */
export async function adjustWalletBalance(walletNameQuery, delta) {
  const wallet = await findWallet(walletNameQuery);
  if (!wallet) {
    throw new Error(
      `Dompet "${walletNameQuery}" tidak ditemukan. Ketik /dompet untuk melihat daftar dompet, ` +
      `atau /tambahdompet untuk menambah dompet baru.`
    );
  }
  const newBalance = wallet.saldo + delta;
  await updateCell(SHEET_DOMPET, wallet.rowNumber, 1, newBalance); // kolom index 1 = Saldo
  return { wallet, newBalance };
}

/* ------------------------------------------------------------------------ */
/*                                TRANSAKSI                                 */
/* ------------------------------------------------------------------------ */

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function rowToTransaction(row, rowNumber) {
  return {
    id: row[0],
    tanggal: row[1],
    bulan: row[2],
    tahun: Number(row[3]),
    tipe: row[4],
    kategori: row[5],
    dompet: row[6],
    nominal: Number(row[7]) || 0,
    keterangan: row[8],
    userId: row[9],
    timestamp: row[10],
    rowNumber,
  };
}

/**
 * Simpan satu baris transaksi baru ke Sheet Transaksi.
 * Input: { tipe, kategori, dompet, nominal, keterangan, userId }
 * Tanggal/Bulan/Tahun/Timestamp/ID di-generate otomatis di sini.
 */
export async function appendTransaction({ tipe, kategori, dompet, nominal, keterangan, userId }) {
  const now = new Date();
  const id = generateId('TX');
  const tanggal = formatTanggal(now);
  const bulanNama = capitalize(now.toLocaleString('id-ID', { month: 'long' }));
  const tahun = now.getFullYear();

  const row = [
    id,
    tanggal,
    bulanNama,
    tahun,
    tipe,
    kategori || '',
    dompet || '',
    nominal,
    keterangan || '',
    String(userId),
    now.toISOString(),
  ];

  await appendRow(SHEET_TRANSAKSI, row);
  return rowToTransaction(row, null);
}

/**
 * Ambil seluruh transaksi. Dipakai untuk laporan bulanan, dashboard, dan
 * pencarian transaksi terakhir milik user. rowNumber pada setiap object
 * adalah nomor baris asli di spreadsheet (untuk keperluan delete saat undo).
 */
export async function getAllTransactions() {
  const { rows } = await readSheet(SHEET_TRANSAKSI);
  return rows.map((row, idx) => rowToTransaction(row, idx + 2));
}

export async function deleteTransactionByRow(rowNumber) {
  await deleteRows(SHEET_TRANSAKSI, [rowNumber]);
}

export async function deleteTransactionsByRows(rowNumbers) {
  await deleteRows(SHEET_TRANSAKSI, rowNumbers);
}

/**
 * Cari transaksi TERAKHIR milik seorang user (berdasarkan urutan baris di
 * sheet, karena transaksi selalu di-append berurutan secara kronologis).
 * JANGAN ambil transaksi terakhir global - harus spesifik milik UserID ini.
 */
export async function getLastUserTransaction(userId) {
  const all = await getAllTransactions();
  const userTx = all.filter((tx) => tx.userId === String(userId));
  if (userTx.length === 0) return null;
  return userTx[userTx.length - 1];
}

export async function getLastNTransactions(n = 10) {
  const all = await getAllTransactions();
  return all.slice(-n).reverse();
}

export async function getTransactionsByMonth(bulanNama, tahun) {
  const all = await getAllTransactions();
  return all.filter(
    (tx) => normalizeText(tx.bulan) === normalizeText(bulanNama) && Number(tx.tahun) === Number(tahun)
  );
}

/* ------------------------------------------------------------------------ */
/*                                  CONFIG                                  */
/* ------------------------------------------------------------------------ */

export async function getConfigValue(key) {
  const { rows } = await readSheet(SHEET_CONFIG);
  const idx = rows.findIndex((row) => row[0] === key);
  if (idx === -1) return null;
  return { value: rows[idx][1], rowNumber: idx + 2 };
}

export async function setConfigValue(key, value) {
  const existing = await getConfigValue(key);
  if (existing) {
    await updateRow(SHEET_CONFIG, existing.rowNumber, [key, value]);
  } else {
    await appendRow(SHEET_CONFIG, [key, value]);
  }
}

export async function deleteConfigValue(key) {
  const existing = await getConfigValue(key);
  if (existing) {
    await deleteRow(SHEET_CONFIG, existing.rowNumber);
  }
}
