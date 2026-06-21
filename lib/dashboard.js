/**
 * dashboard.js
 * ----------------------------------------------------------------------------
 * Menghitung agregat keuangan (hero summary, breakdown dompet, tren 6 bulan)
 * dan menulis hasilnya ke tab "Dashboard" di Google Spreadsheet, supaya bisa
 * dipakai sebagai sumber data Chart bawaan Google Sheets (Insert > Chart).
 *
 * Modul ini TIDAK mengirim apapun ke Telegram - murni kalkulasi + tulis ke
 * spreadsheet. Pesan balasan Telegram untuk /saldo dirangkai di commands.js
 * memakai fungsi computeHeroSummary() & computeWalletBreakdown() di file ini.
 * ----------------------------------------------------------------------------
 */

import { getSheetsApi, SPREADSHEET_ID, getWallets, getAllTransactions } from './sheets.js';
import { INDONESIAN_MONTHS, logInfo, logError } from './utils.js';

const SHEET_DASHBOARD = 'Dashboard';

const TIPE_TABUNGAN = 'Tabungan';
const TIPE_DARURAT = 'DanaDarurat';
const TIPE_INVESTASI = 'Investasi';

/* ------------------------------------------------------------------------ */
/*                                KALKULASI                                 */
/* ------------------------------------------------------------------------ */

function sumByTipe(transactions, tipe) {
  return transactions
    .filter((tx) => tx.tipe === tipe)
    .reduce((sum, tx) => sum + (Number(tx.nominal) || 0), 0);
}

/**
 * Hitung ringkasan utama (Hero Dashboard):
 * TOTAL SALDO AKTIF, TOTAL TABUNGAN, TOTAL DANA DARURAT, TOTAL INVESTASI,
 * dan TOTAL KEKAYAAN = SALDO AKTIF + TABUNGAN + DANA DARURAT + INVESTASI.
 */
export function computeHeroSummary(wallets, transactions) {
  const totalSaldoAktif = wallets.reduce((sum, w) => sum + (Number(w.saldo) || 0), 0);
  const totalTabungan = sumByTipe(transactions, TIPE_TABUNGAN);
  const totalDanaDarurat = sumByTipe(transactions, TIPE_DARURAT);
  const totalInvestasi = sumByTipe(transactions, TIPE_INVESTASI);
  const totalKekayaan = totalSaldoAktif + totalTabungan + totalDanaDarurat + totalInvestasi;

  return {
    totalSaldoAktif,
    totalTabungan,
    totalDanaDarurat,
    totalInvestasi,
    totalKekayaan,
  };
}

export function computeWalletBreakdown(wallets) {
  return wallets.map((w) => ({ nama: w.nama, saldo: w.saldo }));
}

/**
 * Hitung tren Pemasukan/Pengeluaran/Saldo untuk N bulan terakhir (default 6),
 * TERMASUK bulan-bulan yang tidak punya transaksi sama sekali (nilai 0),
 * supaya grafik tetap rapi dan tidak hanya menampilkan bulan berjalan.
 */
export function computeMonthlyTrend(transactions, monthsBack = 6) {
  const now = new Date();
  const buckets = [];

  for (let i = monthsBack - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    buckets.push({
      label: `${INDONESIAN_MONTHS[d.getMonth()]} ${d.getFullYear()}`,
      bulanNum: d.getMonth(),
      tahun: d.getFullYear(),
      pemasukan: 0,
      pengeluaran: 0,
    });
  }

  for (const tx of transactions) {
    const bucket = buckets.find(
      (b) => INDONESIAN_MONTHS[b.bulanNum] === tx.bulan && b.tahun === Number(tx.tahun)
    );
    if (!bucket) continue;
    if (tx.tipe === 'Pemasukan') bucket.pemasukan += Number(tx.nominal) || 0;
    if (tx.tipe === 'Pengeluaran') bucket.pengeluaran += Number(tx.nominal) || 0;
  }

  return buckets.map((b) => ({
    bulan: b.label,
    pemasukan: b.pemasukan,
    pengeluaran: b.pengeluaran,
    saldo: b.pemasukan - b.pengeluaran,
  }));
}

/* ------------------------------------------------------------------------ */
/*                          TULIS KE SHEET DASHBOARD                        */
/* ------------------------------------------------------------------------ */

async function ensureDashboardSheetExists(api) {
  const meta = await api.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const exists = meta.data.sheets.some((s) => s.properties.title === SHEET_DASHBOARD);
  if (exists) return;

  await api.spreadsheets.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    requestBody: {
      requests: [{ addSheet: { properties: { title: SHEET_DASHBOARD } } }],
    },
  });
}

/**
 * Tulis ulang seluruh data dashboard (hero summary, breakdown dompet, tren
 * 6 bulan) ke tab "Dashboard". Dipanggil setelah setiap mutasi data
 * (transaksi baru, undo, reset) supaya chart di spreadsheet selalu up to date.
 *
 * Layout sheet Dashboard:
 *   A1:B6        -> Hero summary (label, value)
 *   A8:B(8+n)    -> Breakdown dompet (nama, saldo) - jumlah baris dinamis
 *                   sesuai jumlah dompet yang ada di Sheet Dompet
 *   A(...)       -> Tren 6 bulan (bulan, pemasukan, pengeluaran, saldo)
 *
 * Kegagalan refresh dashboard TIDAK BOLEH menggagalkan command utama bot
 * (mis. /masuk tetap harus sukses & membalas user walau sinkronisasi
 * dashboard gagal karena alasan apa pun), karena itu seluruh error di sini
 * ditangkap & hanya di-log.
 */
export async function refreshDashboard() {
  try {
    const api = await getSheetsApi();
    await ensureDashboardSheetExists(api);

    const wallets = await getWallets();
    const transactions = await getAllTransactions();

    const hero = computeHeroSummary(wallets, transactions);
    const breakdown = computeWalletBreakdown(wallets);
    const trend = computeMonthlyTrend(transactions, 6);

    const heroRows = [
      ['HERO DASHBOARD', ''],
      ['Total Saldo Aktif', hero.totalSaldoAktif],
      ['Total Tabungan', hero.totalTabungan],
      ['Total Dana Darurat', hero.totalDanaDarurat],
      ['Total Investasi', hero.totalInvestasi],
      ['Total Kekayaan', hero.totalKekayaan],
    ];

    const breakdownHeader = [['BREAKDOWN DOMPET', '']];
    const breakdownRows = breakdown.length > 0
      ? breakdown.map((b) => [b.nama, b.saldo])
      : [['(belum ada dompet)', '']];

    const trendHeader = [['Bulan', 'Pemasukan', 'Pengeluaran', 'Saldo']];
    const trendRows = trend.map((t) => [t.bulan, t.pemasukan, t.pengeluaran, t.saldo]);

    // Tulis ketiga blok secara berurutan dengan jarak baris kosong supaya
    // tidak saling tumpang tindih meskipun jumlah dompet berubah-ubah.
    await api.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_DASHBOARD}!A1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: heroRows },
    });

    await api.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_DASHBOARD}!A8`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [...breakdownHeader, ...breakdownRows] },
    });

    const trendStartRow = 8 + breakdownHeader.length + breakdownRows.length + 2;
    await api.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_DASHBOARD}!A${trendStartRow}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [...trendHeader, ...trendRows] },
    });

    logInfo('dashboard.js', 'Dashboard berhasil di-refresh.');
  } catch (err) {
    logError('dashboard.js', 'Gagal refresh dashboard:', err.message);
  }
}
