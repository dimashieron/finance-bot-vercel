# Finance Bot - Telegram + Vercel + Google Sheets

Bot Telegram untuk pencatatan keuangan pribadi. 100% gratis, tanpa database
berbayar - semua data tersimpan di Google Spreadsheet milik kamu sendiri.

```
Telegram → Vercel (Serverless) → Node.js → Google Sheets API → Google Spreadsheet
```

---

## 1. Buat Google Spreadsheet

1. Buka [sheets.google.com](https://sheets.google.com), buat spreadsheet baru.
2. Catat **Spreadsheet ID** dari URL-nya:
   ```
   https://docs.google.com/spreadsheets/d/SPREADSHEET_ID_ADA_DI_SINI/edit
   ```
3. Buat 3 sheet (tab) dengan nama dan header **persis** seperti ini (huruf besar/kecil berpengaruh):

### Sheet `Transaksi`
| ID | Tanggal | Bulan | Tahun | Tipe | Kategori | Dompet | Nominal | Keterangan | UserID | Timestamp |
|----|---------|-------|-------|------|----------|--------|---------|------------|--------|-----------|

(Cukup baris header saja, isi akan otomatis ditambahkan oleh bot.)

### Sheet `Dompet`
| NamaDompet | Saldo |
|------------|-------|
| Cash       | 0     |
| Rekening   | 0     |
| GoPay      | 0     |
| Dana       | 0     |
| ShopeePay  | 0     |
| OVO        | 0     |

(Isi baris default di atas, dompet baru bisa ditambah lewat `/tambahdompet` tanpa deploy ulang.)

### Sheet `Config`
| Key | Value |
|-----|-------|

(Biarkan kosong, dipakai internal oleh bot untuk fitur `/reset` & `/jadi`.)

> Tab `Dashboard` akan dibuat **otomatis** oleh bot saat pertama kali ada transaksi.

---

## 2. Buat Google Service Account (untuk akses Sheets API gratis)

1. Buka [Google Cloud Console](https://console.cloud.google.com/).
2. Buat project baru (atau pakai yang sudah ada).
3. Aktifkan **Google Sheets API**: menu *APIs & Services* → *Enable APIs and Services* → cari "Google Sheets API" → Enable.
4. Buat Service Account: *APIs & Services* → *Credentials* → *Create Credentials* → *Service Account*.
5. Setelah service account dibuat, masuk ke tab **Keys** → *Add Key* → *Create new key* → pilih **JSON** → download.
6. Buka file JSON tersebut, kamu akan butuh 2 nilai:
   - `client_email` → ini jadi `GOOGLE_CLIENT_EMAIL`
   - `private_key` → ini jadi `GOOGLE_PRIVATE_KEY`
7. **Penting**: buka kembali Google Spreadsheet kamu, klik **Share**, lalu tambahkan email dari `client_email` di atas sebagai **Editor**. Tanpa langkah ini bot tidak akan bisa membaca/menulis spreadsheet.

---

## 3. Buat Bot Telegram

1. Chat [@BotFather](https://t.me/BotFather) di Telegram.
2. Kirim `/newbot`, ikuti instruksinya (nama bot, username harus diakhiri `bot`).
3. BotFather akan memberikan **Bot Token** → ini jadi `BOT_TOKEN`.

---

## 4. Deploy ke Vercel

1. Push folder project ini ke repository GitHub kamu.
2. Buka [vercel.com](https://vercel.com), login dengan GitHub.
3. *Add New* → *Project* → pilih repository ini → *Import*.
4. Sebelum klik Deploy, buka bagian **Environment Variables** dan isi 4 variabel ini:

   | Key | Value |
   |---|---|
   | `BOT_TOKEN` | token dari BotFather |
   | `SPREADSHEET_ID` | ID spreadsheet dari langkah 1 |
   | `GOOGLE_CLIENT_EMAIL` | `client_email` dari file JSON service account |
   | `GOOGLE_PRIVATE_KEY` | `private_key` dari file JSON service account (paste APA ADANYA, termasuk `-----BEGIN PRIVATE KEY-----` dan `\n`) |

5. Klik **Deploy**. Setiap kali kamu push ke GitHub, Vercel akan auto-deploy ulang (GitHub Auto Deploy).

---

## 5. Hubungkan Bot ke Webhook Vercel

Setelah deploy sukses, kamu akan punya URL seperti `https://nama-project.vercel.app`.
Jalankan request berikut (lewat browser atau `curl`) untuk mendaftarkan webhook:

```
https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=https://nama-project.vercel.app/api/webhook
```

Ganti `<BOT_TOKEN>` dan domain Vercel-nya. Jika berhasil akan muncul respons
`{"ok":true,"result":true,"description":"Webhook was set"}`.

---

## 6. Testing

Chat bot kamu di Telegram, kirim `/start`. Lalu coba:

```
/tambahdompet Bank Jago
/masuk GoPay 50k Gaji Freelance
/keluar Cash 25000 Kopi
/saldo
/dompet
/bulan
```

---

## Daftar Command

**Transaksi**
- `/masuk <dompet> <nominal> <keterangan>` — catat pemasukan
- `/keluar <dompet> <nominal> <keterangan>` — catat pengeluaran
- `/tabung <nominal> [keterangan]` — catat tabungan (tidak masuk saldo aktif)
- `/darurat <nominal> [keterangan]` — catat dana darurat (terpisah dari tabungan)
- `/investasi <kategori> <nominal> [keterangan]` — kategori: `saham`, `emas`, `kripto`, `reksadana`

**Dompet**
- `/dompet` — lihat semua dompet & saldo
- `/tambahdompet <nama>` — tambah dompet baru (langsung aktif, tanpa deploy ulang)
- `/hapusdompet <nama>` — hapus dompet

**Saldo & Laporan**
- `/saldo` — ringkasan saldo aktif, tabungan, dana darurat, investasi, total kekayaan
- `/saldo <dompet>` — saldo dompet tertentu (case-insensitive, support alias: `/saldo jago` → Bank Jago)
- `/bulan` — laporan bulan ini
- `/bulan mei` / `/bulan juni` / `/bulan 05-2026` — laporan bulan tertentu
- `/terakhir` — 10 transaksi terakhir

**Lainnya**
- `/gajadi` — undo transaksi TERAKHIR milik kamu sendiri (rollback saldo dompet otomatis)
- `/reset bulan` — hapus transaksi bulan ini (minta konfirmasi `/jadi`, kedaluwarsa 5 menit)
- `/reset semua` — hapus seluruh transaksi (minta konfirmasi `/jadi`, kedaluwarsa 5 menit)
- `/jadi` — konfirmasi reset yang tertunda

Nominal mendukung format singkat: `50k`, `500rb`, `1jt`, `2.5jt`, `10jt`.

---

## Struktur Project

```
finance-bot-vercel/
├── api/
│   └── webhook.js        # Entry point Vercel - menerima update dari Telegram
├── lib/
│   ├── telegram.js        # Kirim pesan ke Telegram API
│   ├── sheets.js           # Semua akses baca/tulis Google Sheets
│   ├── parser.js           # Parser nominal (50k/1jt), argumen command, argumen bulan
│   ├── commands.js         # Router & seluruh logika command bot
│   ├── dashboard.js        # Kalkulasi & sinkronisasi tab "Dashboard"
│   └── utils.js             # Logging, format Rupiah, helper tanggal/bulan
├── package.json
├── vercel.json
├── .env.example
└── .gitignore
```

## Catatan Desain

- **Saldo Dompet** disimpan sebagai running balance di Sheet `Dompet` (cepat diakses).
- **Saldo Tabungan/Dana Darurat/Investasi** dihitung on-the-fly dari Sheet
  `Transaksi` (bukan running balance), sehingga `/gajadi` otomatis konsisten
  tanpa logika rollback tambahan.
- Nama dompet **tidak pernah di-hardcode** di mana pun. Bot selalu membaca
  daftar dompet dari Sheet `Dompet`, sehingga `/tambahdompet` langsung
  berfungsi tanpa redeploy.
- Tab `Dashboard` ditulis ulang otomatis setiap ada mutasi data (transaksi
  baru, undo, reset), siap dipakai sebagai sumber data Chart bawaan Google
  Sheets (*Insert* → *Chart*, pilih range di tab Dashboard).

## Menambah Command Baru

1. Tulis fungsi handler baru di `lib/commands.js`, contoh:
   ```js
   async function handleContoh({ chatId, userId, args }) {
     await sendMessage(chatId, 'Halo dari command baru!');
   }
   ```
2. Daftarkan di object `COMMAND_HANDLERS` di bagian bawah file:
   ```js
   const COMMAND_HANDLERS = {
     // ...command lain
     contoh: handleContoh,
   };
   ```
3. Push ke GitHub → Vercel auto-deploy.

## Troubleshooting

- **Bot tidak merespons sama sekali**: cek webhook sudah benar dengan
  `https://api.telegram.org/bot<BOT_TOKEN>/getWebhookInfo`.
- **Error "Konfigurasi Google Sheets belum lengkap"**: pastikan ke-4
  environment variable sudah diisi di Vercel (Settings → Environment
  Variables), lalu redeploy.
- **Error permission/403 dari Google Sheets**: pastikan spreadsheet sudah
  di-Share ke email `GOOGLE_CLIENT_EMAIL` sebagai Editor.
- **Error parsing private key**: pastikan `GOOGLE_PRIVATE_KEY` dipaste utuh
  termasuk header `-----BEGIN PRIVATE KEY-----` dan footer-nya.
