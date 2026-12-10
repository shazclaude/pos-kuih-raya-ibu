# POS Kuih Raya Ibu (offline)

Sistem jualan kedai yang berjalan dalam pelayar (browser) dan **berfungsi tanpa internet**.
Tiada server dan tiada yuran bulanan. Semua data disimpan dalam peranti kedai sahaja.

## Fail
| Fail | Fungsi |
|---|---|
| `index.html` | Halaman app |
| `app.js` | Semua logik: jualan, combo, order, stok, tutup kedai, laporan, backup |
| `style.css` | Rupa (telefon, tablet, laptop; tema cerah Kuih Raya Ibu) |
| `img/` | Gambar kuih (kod 1–26) dan logo |
| `sw.js` | Simpan fail app dalam peranti supaya boleh dibuka tanpa internet |
| `manifest.webmanifest`, `icons/` | Untuk pasang di skrin utama sebagai app |

## Cara guna
1. Buka alamat app sekali dengan internet (Chrome di Android, Safari di iPhone/iPad, Chrome/Edge di laptop).
2. Pasang ke skrin utama: Android "Tambah ke skrin utama", iPhone/iPad butang Kongsi → "Add to Home Screen".
3. Tetapan pertama: nama pekerja, PIN owner (4–8 digit), no. WhatsApp owner, float harian.
4. Lepas tu app boleh dibuka walaupun tiada internet.

## Aliran harian
- **Pagi:** Stok → *Stok masuk* (bilangan bekas yang masuk kedai).
- **Jual (walk-in):** tekan kuih → *Bayar* → Tunai (masukkan duit diterima, app kira baki) atau QR (masukkan 4 digit akhir no. rujukan). Harga combo dikira automatik.
- **Order (hospital / WhatsApp / COD):** *Order baru* → tulis no. order (cth. H-001) pada slip → *Siap pek* (stok ditolak) → *Hantar / diambil* (kutip bayaran jika belum bayar).
- **Order agent / borong:** *Order baru* → saluran *Agent* atau *Borong* (atau pilih *Jenis harga*). Harga ikut senarai agent (Krim RM20, Marun RM25, Premium RM30, min. 48 bekas) atau borong (Krim RM17, Marun RM20, min. 96 bekas), tanpa combo. Bawah minimum perlu tekan *Simpan juga* dan direkod dalam log audit. Harga dan minimum boleh diubah dalam Tetapan.
- **Rosak / sampel:** Stok → *Rosak / sampel*.
- **Malam:** Tutup → isi belanja kecil, kira duit ikut pecahan, (seminggu sekali) kira stok fizikal → *Simpan tutup kedai* → laporan dihantar ke WhatsApp owner → owner *sahkan* dengan PIN.
- **Backup setiap malam:** Laporan → *Backup sekarang* → simpan fail ke WhatsApp / Google Drive owner.

## Printer resit (thermal)
Tetapan (PIN) → *Printer resit*. Pilih lebar kertas (58 mm atau 80 mm) dan cara cetak:
| Cara cetak | Untuk | Nota |
|---|---|---|
| **Bluetooth terus** | Chrome di Android, Chrome/Edge di laptop | Tekan *Pilih printer Bluetooth*, pilih printer, *Cetak ujian*. Untuk printer Bluetooth LE (BLE). Tiada di iPhone/iPad. |
| **App RawBT** | Android | Pasang app RawBT (Play Store), sambung printer dalam RawBT. Sesuai untuk printer Bluetooth biasa yang tak keluar dalam *Bluetooth terus*. |
| **Dialog cetak** | Printer USB di laptop, AirPrint | Pasang driver printer dahulu. Dalam dialog cetak pilih saiz kertas 58/80 mm, margin *Tiada/None*. |

Boleh pilih *Cetak resit automatik selepas bayaran*. Slip order dan laporan tutup kedai (dengan ruang tandatangan) juga boleh dicetak.

## Gambar kuih
Kod 1–26 guna foto katalog. Siri Premium (27–34) belum ada foto, jadi dipapar sebagai petak emas bertulis nama.
Owner boleh tukar gambar mana-mana kuih: Tetapan (PIN) → *Kuih & harga* → *Tukar* → ambil foto atau pilih dari galeri.
Gambar yang ditukar disimpan dalam peranti dan ikut sekali dalam backup.

## Kawalan
- Jualan tidak boleh dipadam, hanya *dibatalkan dengan sebab*. Semua pembatalan masuk laporan malam dan log audit.
- PIN owner diperlukan untuk: tetapan dan harga, laras stok, pulih backup, log audit, sahkan tutup kedai.
- Combo: 3 Siri Marun RM90, 4 Siri Krim RM100, 7 campur (Krim + Marun) RM200, 2 Premium RM70. App pilih gabungan paling murah untuk pelanggan, dan boleh dimatikan untuk satu-satu jualan.

## Penting
- Data hanya ada dalam **satu peranti**. Jika peranti rosak/hilang atau data pelayar dipadam, data hilang. **Backup setiap malam.**
- Untuk pindah ke peranti lain: Backup di peranti lama → Laporan → *Pulih dari backup* di peranti baru.
- Jangan "Clear browsing data" / "Clear site data" untuk alamat app ini.
- Untuk dibuka tanpa internet, app mesti dihoskan di alamat **https** (cth. GitHub Pages). Buka sekali dengan internet, kemudian ia berfungsi offline.
