<div align="center">

# FourBot

**Asisten operasional untuk ekosistem Four Project — hadir langsung di Discord.**

Menjaga layanan tetap sehat, menyampaikan kabar penting tepat waktu,
dan menjawab pertanyaan tim dengan data yang nyata.

</div>

---

## Tentang FourBot

FourBot adalah bot Discord yang berperan sebagai pusat kendali seluruh layanan Four Project. Alih-alih membuka banyak dasbor dan terminal untuk mengetahui kondisi sistem, tim cukup melihat ke satu tempat yang sudah mereka gunakan setiap hari: server Discord.

FourBot bekerja di belakang layar tanpa henti. Ia memantau setiap layanan, memberi tahu tim saat ada gangguan, mencatat riwayat insiden, dan dapat diajak berdialog layaknya rekan kerja. Lebih dari itu, FourBot dapat **memperluas kemampuannya sendiri**: anggota komunitas cukup meminta fitur baru, dan setelah disetujui pemilik, fitur tersebut langsung tersedia.

## Ekosistem yang Dijaga

FourBot mengawasi empat platform hiburan dalam keluarga Four Project, masing-masing terdiri dari situs web dan layanan data pendukungnya.

| Platform | Fokus |
|---|---|
| **FourFlix** | Streaming film dan serial |
| **FourNime** | Streaming anime dengan subtitle Indonesia |
| **FourComic** | Perpustakaan manga, manhwa, manhua, dan komik barat |
| **FourHua** | Streaming donghua dengan subtitle Indonesia |

Menambahkan platform baru ke dalam pengawasan cukup dilakukan sekali, dan seluruh fitur FourBot otomatis ikut menjangkaunya.

## Kemampuan Utama

### Pemantauan Layanan Tanpa Henti
FourBot memeriksa kesehatan setiap layanan secara berkala dan mengelompokkannya ke dalam tiga kondisi: **sehat**, **lambat**, atau **tidak dapat diakses**. Dengan satu perintah `/status`, tim mendapatkan ringkasan menyeluruh lengkap dengan peta hubungan antar layanan, sehingga sumber masalah dapat dikenali dalam sekejap.

### Peringatan Dini yang Rapi
Ketika sebuah layanan bermasalah, FourBot segera mengirimkan peringatan ke kanal admin — sering kali sebelum pengguna sempat menyadarinya. Saat layanan kembali normal, pesan peringatan yang sama diperbarui menjadi status pulih beserta lama gangguannya. Hasilnya, kanal tetap bersih dan riwayat setiap insiden mudah ditelusuri.

### Pusat Notifikasi Lintas Platform
Setiap platform dalam ekosistem dapat mengirimkan kabar melalui FourBot — mulai dari informasi rutin hingga peringatan kritis. Semua pesan ditampilkan dengan identitas warna masing-masing platform dan diarsipkan untuk keperluan audit.

### Asisten Percakapan Berbasis AI
Cukup sebut atau balas pesan FourBot, dan ia akan menanggapi dengan bahasa yang natural. FourBot memahami alur obrolan yang sedang berlangsung dan, yang terpenting, **tidak mengarang jawaban**: ketika ditanya tentang kondisi layanan, insiden, atau kemampuannya sendiri, ia mengambil data terkini secara langsung sebelum menjawab.

### Fitur Baru Berdasarkan Permintaan
Inilah keunggulan utama FourBot. Siapa pun di server dapat meminta perintah baru melalui percakapan biasa:

> **Anggota:** FourBot, tolong buatkan perintah untuk melempar dadu.
> **FourBot:** Siap, rancangannya sudah saya siapkan. Saya mintakan persetujuan pemilik terlebih dahulu.
> *Pemilik menekan tombol **Setujui** di kanal admin.*
> **FourBot:** Perintah `/dice` sudah aktif dan siap digunakan!

Tidak perlu memulai ulang bot, tidak perlu proses rilis manual. Fitur baru hanya aktif di server tempat permintaan dibuat, sehingga setiap komunitas memiliki koleksi perintahnya sendiri.

## Keamanan dan Kendali

Kemampuan untuk berkembang sendiri diimbangi dengan pengamanan berlapis:

- **Persetujuan pemilik** — Setiap fitur baru wajib disetujui pemilik sebelum aktif. Hanya pemilik yang dapat menyetujui, menolak, atau menghapus fitur.
- **Lingkungan terbatas** — Fitur baru diperiksa secara otomatis dan tidak diizinkan mengakses berkas, jaringan, maupun data rahasia sistem.
- **Pemulihan otomatis** — Jika sebuah fitur gagal dimuat, FourBot membatalkannya dengan bersih dan tetap berjalan normal.
- **Tahan gangguan** — Permintaan yang belum diputuskan tetap tersimpan meskipun bot dimulai ulang, lalu diajukan kembali secara otomatis.
- **Kendali lintas server** — Pemilik dapat mengelola fitur di seluruh server dari satu tempat, dengan konfirmasi sebelum penghapusan.

## Teknologi

FourBot dibangun dengan teknologi modern yang ringan dan cepat:

- **TypeScript** sebagai bahasa pemrograman
- **Bun** sebagai lingkungan eksekusi
- **discord.js** untuk integrasi dengan Discord
- **Elysia** untuk layanan web pendukung
- **SQLite** untuk penyimpanan data
- **Model bahasa (LLM)** untuk kemampuan percakapan

## Rencana Pengembangan

- [x] Pemantauan layanan dan peringatan otomatis
- [x] Pusat notifikasi lintas platform
- [x] Asisten percakapan berbasis AI
- [x] Fitur baru berdasarkan permintaan, per server
- [ ] Penjelajahan katalog seluruh platform langsung dari Discord
- [ ] Langganan pemberitahuan rilis episode dan chapter terbaru
- [ ] Pengelolaan layanan (log dan mulai ulang) dari Discord
- [ ] FourTune — bot musik dalam keluarga Four Project

## Lisensi

Dirilis di bawah lisensi MIT.
