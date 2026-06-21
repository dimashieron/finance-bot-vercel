/**
 * commands.js
 * ----------------------------------------------------------------------------
 * "Otak" dari bot: menerima teks command yang sudah di-parse dari webhook,
 * menjalankan logika bisnis (baca/tulis Google Sheets lewat sheets.js),
 * lalu mengirim balasan lewat telegram.js.
 *
 * Menambah command baru cukup dengan:
 *   1. Tulis fungsi handler baru di bawah (pola: async function handleXxx(ctx))
 *   2. Daftarkan di object COMMAND_HANDLERS di paling bawah file ini
 * Tidak ada bagian lain yang perlu disentuh - tidak ada hardcode command
 * list di tempat lain.
 * ----------------------------------------------------------------------------
 */

import { sendMessage } from './telegram.js';
import {
  appendTransaction,
  adjustWalletBalance,
  addWallet,
  removeWallet,
  getWallets,
  findWallet,
  getAllTransactions,
  getLastUserTransaction,
  deleteTransactionByRow,
  deleteTransactionsByRows,
  getTransactionsByMonth,
  getLastNTransactions,
  getConfigValue,
  setConfigValue,
  deleteConfigValue,
} from './sheets.js';
import { refreshDashboard, computeHeroSummary } from './dashboard.js';
import {
  parseNominal,
  splitDompetNominalKeterangan,
  parseBulanArg,
  isValidKategoriInvestasi,
  KATEGORI_INVESTASI,
} from './parser.js';
import {
  formatRupiah,
  monthNumberToName,
  isNonEmptyString,
  logError,
  logInfo,
} from './utils.js';

const RESET_CONFIRM_WINDOW_MS = 5 * 60 * 1000; // konfirmasi /jadi berlaku 5 menit

/* ------------------------------------------------------------------------ */
/*                              ENTRY POINT                                 */
/* ------------------------------------------------------------------------ */

export async function handleUpdate(update) {
  const message = update?.message;
  if (!message || !isNonEmptyString(message.text)) {
    logInfo('commands.js', 'Update diabaikan (bukan pesan teks).');
    return;
  }

  const chatId = message.chat.id;
  const userId = message.from?.id;
  const text = message.text.trim();

  if (!text.startsWith('/')) {
    // Bot ini berbasis command saja, abaikan chat biasa supaya tidak spam.
    return;
  }

  const tokens = text.split(/\s+/);
  const command = tokens[0].slice(1).split('@')[0].toLowerCase(); // buang "@NamaBot" jika ada
  const args = tokens.slice(1);

  const handler = COMMAND_HANDLERS[command];

  if (!handler) {
    await sendMessage(
      chatId,
      `❓ Command "/${command}" tidak dikenal.\n\nKetik /help untuk melihat daftar command yang tersedia.`
    );
    return;
  }

  try {
    await handler({ chatId, userId, args });
  } catch (err) {
    logError('commands.js', `Error saat menjalankan /${command}:`, err);
    await sendMessage(chatId, `⚠️ Gagal memproses /${command}.\n\n${err.message}`);
  }
}

/* ------------------------------------------------------------------------ */
/*                            START & HELP                                  */
/* ------------------------------------------------------------------------ */

async function handleStart({ chatId }) {
  await sendMessage(
    chatId,
    'Halo 👋\n\nFinance Bot aktif.\n\nKetik /help untuk melihat seluruh perintah.'
  );
}

async function handleHelp({ chatId }) {
  const text = [
    '📖 DAFTAR COMMAND',
    '',
    '💸 Transaksi',
    '/masuk <dompet> <nominal> <keterangan> - Catat pemasukan',
    '/keluar <dompet> <nominal> <keterangan> - Catat pengeluaran',
    '/tabung <nominal> [keterangan] - Catat tabungan',
    '/darurat <nominal> [keterangan] - Catat dana darurat',
    '/investasi <kategori> <nominal> [keterangan] - Catat investasi',
    `   Kategori: ${KATEGORI_INVESTASI.join(', ')}`,
    '',
    '👛 Dompet',
    '/dompet - Lihat semua dompet & saldo',
    '/tambahdompet <nama> - Tambah dompet baru',
    '/hapusdompet <nama> - Hapus dompet',
    '',
    '💰 Saldo & Laporan',
    '/saldo - Lihat ringkasan saldo & kekayaan',
    '/saldo <dompet> - Lihat saldo dompet tertentu',
    '/bulan - Laporan bulan ini',
    '/bulan <nama bulan|MM-YYYY> - Laporan bulan tertentu',
    '/terakhir - 10 transaksi terakhir',
    '',
    '↩️ Lainnya',
    '/gajadi - Undo transaksi terakhir milik kamu',
    '/reset bulan - Hapus transaksi bulan ini (perlu konfirmasi)',
    '/reset semua - Hapus seluruh transaksi (perlu konfirmasi)',
    '/jadi - Konfirmasi reset yang tertunda',
  ].join('\n');

  await sendMessage(chatId, text);
}

/* ------------------------------------------------------------------------ */
/*                                TRANSAKSI                                 */
/* ------------------------------------------------------------------------ */

async function handleMasuk({ chatId, userId, args }) {
  const { dompet, nominal, keterangan } = splitDompetNominalKeterangan(args);

  if (!dompet || nominal === null) {
    await sendMessage(chatId, '⚠️ Format salah.\n\nContoh: /masuk GoPay 50000 Gaji Freelance');
    return;
  }
  if (nominal <= 0) {
    await sendMessage(chatId, '⚠️ Nominal harus lebih dari 0.');
    return;
  }

  const { wallet, newBalance } = await adjustWalletBalance(dompet, nominal);
  await appendTransaction({
    tipe: 'Pemasukan',
    kategori: 'Pemasukan',
    dompet: wallet.nama,
    nominal,
    keterangan,
    userId,
  });

  await sendMessage(
    chatId,
    `✅ Pemasukan tercatat\n\n💳 ${wallet.nama}\n💵 +${formatRupiah(nominal)}\n📝 ${keterangan || '-'}\n\nSaldo sekarang: ${formatRupiah(newBalance)}`
  );

  await refreshDashboard();
}

async function handleKeluar({ chatId, userId, args }) {
  const { dompet, nominal, keterangan } = splitDompetNominalKeterangan(args);

  if (!dompet || nominal === null) {
    await sendMessage(chatId, '⚠️ Format salah.\n\nContoh: /keluar Cash 25000 Kopi');
    return;
  }
  if (nominal <= 0) {
    await sendMessage(chatId, '⚠️ Nominal harus lebih dari 0.');
    return;
  }

  const { wallet, newBalance } = await adjustWalletBalance(dompet, -nominal);
  await appendTransaction({
    tipe: 'Pengeluaran',
    kategori: 'Pengeluaran',
    dompet: wallet.nama,
    nominal,
    keterangan,
    userId,
  });

  await sendMessage(
    chatId,
    `✅ Pengeluaran tercatat\n\n💳 ${wallet.nama}\n💸 -${formatRupiah(nominal)}\n📝 ${keterangan || '-'}\n\nSaldo sekarang: ${formatRupiah(newBalance)}`
  );

  await refreshDashboard();
}

async function handleSimplePot({ chatId, userId, args, tipe, label, contoh }) {
  if (args.length === 0) {
    await sendMessage(chatId, `⚠️ Format salah.\n\nContoh: ${contoh}`);
    return;
  }

  const nominal = parseNominal(args[0]);
  const keterangan = args.slice(1).join(' ');

  if (nominal === null) {
    await sendMessage(chatId, `⚠️ Nominal tidak valid.\n\nContoh: ${contoh}`);
    return;
  }
  if (nominal <= 0) {
    await sendMessage(chatId, '⚠️ Nominal harus lebih dari 0.');
    return;
  }

  await appendTransaction({ tipe, kategori: tipe, dompet: '', nominal, keterangan, userId });

  await sendMessage(chatId, `✅ ${label} tercatat\n\n💵 ${formatRupiah(nominal)}\n📝 ${keterangan || '-'}`);

  await refreshDashboard();
}

async function handleTabung(ctx) {
  await handleSimplePot({
    ...ctx,
    tipe: 'Tabungan',
    label: '🏦 Tabungan',
    contoh: '/tabung 500000',
  });
}

async function handleDarurat(ctx) {
  await handleSimplePot({
    ...ctx,
    tipe: 'DanaDarurat',
    label: '🛡 Dana Darurat',
    contoh: '/darurat 1000000',
  });
}

async function handleInvestasi({ chatId, userId, args }) {
  if (args.length < 2) {
    await sendMessage(
      chatId,
      `⚠️ Format salah.\n\nContoh: /investasi saham 2000000\n\nKategori: ${KATEGORI_INVESTASI.join(', ')}`
    );
    return;
  }

  const kategoriRaw = args[0];
  const nominal = parseNominal(args[1]);
  const keterangan = args.slice(2).join(' ');

  if (!isValidKategoriInvestasi(kategoriRaw)) {
    await sendMessage(
      chatId,
      `⚠️ Kategori investasi tidak dikenal: "${kategoriRaw}"\n\nKategori valid: ${KATEGORI_INVESTASI.join(', ')}`
    );
    return;
  }

  if (nominal === null || nominal <= 0) {
    await sendMessage(chatId, '⚠️ Nominal tidak valid.\n\nContoh: /investasi saham 2000000');
    return;
  }

  await appendTransaction({
    tipe: 'Investasi',
    kategori: kategoriRaw.toLowerCase(),
    dompet: '',
    nominal,
    keterangan,
    userId,
  });

  await sendMessage(
    chatId,
    `✅ Investasi tercatat\n\n📈 ${kategoriRaw}\n💵 ${formatRupiah(nominal)}\n📝 ${keterangan || '-'}`
  );

  await refreshDashboard();
}

/* ------------------------------------------------------------------------ */
/*                                  DOMPET                                  */
/* ------------------------------------------------------------------------ */

async function handleTambahDompet({ chatId, args }) {
  const nama = args.join(' ').trim();
  if (!nama) {
    await sendMessage(chatId, '⚠️ Format salah.\n\nContoh: /tambahdompet Bank Jago');
    return;
  }

  await addWallet(nama);
  await sendMessage(chatId, `✅ Dompet "${nama}" berhasil ditambahkan dengan saldo awal Rp 0.`);
}

async function handleHapusDompet({ chatId, args }) {
  const nama = args.join(' ').trim();
  if (!nama) {
    await sendMessage(chatId, '⚠️ Format salah.\n\nContoh: /hapusdompet Bank Jago');
    return;
  }

  const removed = await removeWallet(nama);
  await sendMessage(chatId, `🗑️ Dompet "${removed.nama}" berhasil dihapus.`);
}

async function handleDompet({ chatId }) {
  const wallets = await getWallets();
  if (wallets.length === 0) {
    await sendMessage(chatId, 'Belum ada dompet. Tambahkan dengan /tambahdompet <nama>.');
    return;
  }

  const lines = ['👛 DAFTAR DOMPET', ''];
  for (const w of wallets) {
    lines.push(`💳 ${w.nama}\n${formatRupiah(w.saldo)}`);
  }
  await sendMessage(chatId, lines.join('\n\n'));
}

/* ------------------------------------------------------------------------ */
/*                                  SALDO                                   */
/* ------------------------------------------------------------------------ */

async function handleSaldo({ chatId, args }) {
  if (args.length > 0) {
    const query = args.join(' ');
    const wallet = await findWallet(query);
    if (!wallet) {
      await sendMessage(chatId, `❓ Dompet "${query}" tidak ditemukan.\n\nKetik /dompet untuk melihat daftar dompet.`);
      return;
    }
    await sendMessage(chatId, `💳 ${wallet.nama}\n\nSaldo:\n${formatRupiah(wallet.saldo)}`);
    return;
  }

  const wallets = await getWallets();
  const transactions = await getAllTransactions();
  const hero = computeHeroSummary(wallets, transactions);

  const lines = ['💰 SALDO AKTIF', ''];
  for (const w of wallets) {
    lines.push(`💳 ${w.nama}\n${formatRupiah(w.saldo)}`);
  }
  lines.push('━━━━━━━━━━━━━━');
  lines.push(`💵 TOTAL SALDO AKTIF\n${formatRupiah(hero.totalSaldoAktif)}`);
  lines.push('━━━━━━━━━━━━━━');
  lines.push(`🏦 Tabungan\n${formatRupiah(hero.totalTabungan)}`);
  lines.push(`🛡 Dana Darurat\n${formatRupiah(hero.totalDanaDarurat)}`);
  lines.push(`📈 Investasi\n${formatRupiah(hero.totalInvestasi)}`);
  lines.push('━━━━━━━━━━━━━━');
  lines.push(`💎 TOTAL KEKAYAAN\n${formatRupiah(hero.totalKekayaan)}`);

  await sendMessage(chatId, lines.join('\n\n'));
}

/* ------------------------------------------------------------------------ */
/*                              LAPORAN BULANAN                             */
/* ------------------------------------------------------------------------ */

async function handleBulan({ chatId, args }) {
  const argText = args.join(' ');
  const parsed = parseBulanArg(argText);

  if (!parsed) {
    await sendMessage(chatId, '⚠️ Format bulan tidak valid.\n\nContoh: /bulan mei, /bulan juni, /bulan 05-2026');
    return;
  }

  const bulanNama = monthNumberToName(parsed.bulanNum);
  const transactions = await getTransactionsByMonth(bulanNama, parsed.tahun);

  const pemasukan = transactions.filter((t) => t.tipe === 'Pemasukan').reduce((s, t) => s + t.nominal, 0);
  const pengeluaran = transactions.filter((t) => t.tipe === 'Pengeluaran').reduce((s, t) => s + t.nominal, 0);
  const saldo = pemasukan - pengeluaran;

  const text = [
    `📅 Laporan Bulanan - ${bulanNama} ${parsed.tahun}`,
    '',
    `Pemasukan: ${formatRupiah(pemasukan)}`,
    `Pengeluaran: ${formatRupiah(pengeluaran)}`,
    `Saldo: ${formatRupiah(saldo)}`,
    `Jumlah Transaksi: ${transactions.length}`,
  ].join('\n');

  await sendMessage(chatId, text);
}

/* ------------------------------------------------------------------------ */
/*                            TRANSAKSI TERAKHIR                            */
/* ------------------------------------------------------------------------ */

async function handleTerakhir({ chatId }) {
  const transactions = await getLastNTransactions(10);

  if (transactions.length === 0) {
    await sendMessage(chatId, 'Belum ada transaksi.');
    return;
  }

  const lines = ['🧾 10 TRANSAKSI TERAKHIR', ''];
  for (const t of transactions) {
    const tanda = t.tipe === 'Pemasukan' ? '+' : t.tipe === 'Pengeluaran' ? '-' : '';
    const dompetInfo = t.dompet ? ` (${t.dompet})` : '';
    lines.push(`${t.tanggal} | ${t.tipe}\n${tanda}${formatRupiah(t.nominal)}${dompetInfo}\n${t.keterangan || '-'}`);
  }

  await sendMessage(chatId, lines.join('\n\n'));
}

/* ------------------------------------------------------------------------ */
/*                                   UNDO                                   */
/* ------------------------------------------------------------------------ */

async function handleGajadi({ chatId, userId }) {
  const tx = await getLastUserTransaction(userId);

  if (!tx) {
    await sendMessage(chatId, 'Tidak ada transaksi milik kamu yang bisa di-undo.');
    return;
  }

  // Rollback saldo dompet HANYA untuk tipe yang memang mempengaruhi saldo
  // dompet. Tabungan/DanaDarurat/Investasi tidak menyentuh saldo dompet,
  // jadi cukup hapus barisnya saja.
  if (tx.tipe === 'Pemasukan') {
    await adjustWalletBalance(tx.dompet, -tx.nominal);
  } else if (tx.tipe === 'Pengeluaran') {
    await adjustWalletBalance(tx.dompet, tx.nominal);
  }

  await deleteTransactionByRow(tx.rowNumber);

  await sendMessage(
    chatId,
    `↩️ Transaksi berhasil di-undo\n\n${tx.tipe}\n${formatRupiah(tx.nominal)}\n📝 ${tx.keterangan || '-'}`
  );

  await refreshDashboard();
}

/* ------------------------------------------------------------------------ */
/*                                  RESET                                   */
/* ------------------------------------------------------------------------ */

function pendingResetKey(userId) {
  return `pending_reset:${userId}`;
}

async function handleReset({ chatId, userId, args }) {
  const mode = (args[0] || '').toLowerCase();

  if (mode !== 'bulan' && mode !== 'semua') {
    await sendMessage(chatId, '⚠️ Format salah.\n\nGunakan /reset bulan atau /reset semua.');
    return;
  }

  await setConfigValue(pendingResetKey(userId), `${mode}:${Date.now()}`);
  await sendMessage(chatId, '⚠️ Ketik /jadi untuk melanjutkan');
}

async function handleJadi({ chatId, userId }) {
  const config = await getConfigValue(pendingResetKey(userId));

  if (!config) {
    await sendMessage(chatId, 'Tidak ada reset yang tertunda. Gunakan /reset bulan atau /reset semua terlebih dahulu.');
    return;
  }

  const [mode, timestampStr] = String(config.value).split(':');
  const elapsed = Date.now() - Number(timestampStr || 0);

  await deleteConfigValue(pendingResetKey(userId));

  if (elapsed > RESET_CONFIRM_WINDOW_MS) {
    await sendMessage(chatId, '⌛ Konfirmasi reset sudah kedaluwarsa. Silakan ulangi /reset bulan atau /reset semua.');
    return;
  }

  if (mode === 'bulan') {
    const now = new Date();
    const bulanNama = monthNumberToName(now.getMonth());
    const tahun = now.getFullYear();
    const transactions = await getTransactionsByMonth(bulanNama, tahun);

    await deleteTransactionsByRows(transactions.map((t) => t.rowNumber));

    await sendMessage(chatId, `✅ Reset berhasil. ${transactions.length} transaksi bulan ${bulanNama} ${tahun} telah dihapus.`);
  } else if (mode === 'semua') {
    const transactions = await getAllTransactions();

    await deleteTransactionsByRows(transactions.map((t) => t.rowNumber));

    await sendMessage(
      chatId,
      `✅ Reset berhasil. Seluruh transaksi (${transactions.length}) telah dihapus.\n\nCatatan: saldo dompet tidak ikut direset otomatis.`
    );
  }

  await refreshDashboard();
}

/* ------------------------------------------------------------------------ */
/*                            COMMAND REGISTRY                              */
/* ------------------------------------------------------------------------ */

const COMMAND_HANDLERS = {
  start: handleStart,
  help: handleHelp,

  masuk: handleMasuk,
  keluar: handleKeluar,
  tabung: handleTabung,
  darurat: handleDarurat,
  investasi: handleInvestasi,

  tambahdompet: handleTambahDompet,
  hapusdompet: handleHapusDompet,
  dompet: handleDompet,

  saldo: handleSaldo,
  bulan: handleBulan,
  terakhir: handleTerakhir,

  gajadi: handleGajadi,
  reset: handleReset,
  jadi: handleJadi,
};
