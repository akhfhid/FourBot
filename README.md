# FourBot

## 1. Apa ini

FourBot adalah bot Discord sekaligus HTTP API untuk monitoring semua Four Project (FourFlix, FourNime, FourComic, FourHua) yang berjalan sebagai systemd user service di server SEMATA. Poller health check rutin memantau setiap service, mengirim alert ke channel saat service mati, dan mengedit pesan yang sama saat service pulih (anti-spam), sementara endpoint `/notify/:project` dipakai project lain untuk mengirim notifikasi.

## 2. Fitur Phase 1

- **Slash command `/status`** — ringkasan status semua service (atau per project) berdasarkan hasil poller terakhir.
- **Slash command `/ping`** — cek latency bot & API.
- **Health poller** — ping setiap service tiap 60 detik; status DOWN kirim alert, status pulih **edit pesan alert yang sama** (tidak spam channel), termasuk deteksi status "slow".
- **`POST /notify/:project`** — endpoint HTTP (butuh header `X-Notify-Key`) untuk notifikasi dari project lain (misal FourAPI error, OOM, dsb).

## 3. Setup lokal

```bash
bun install
cp env.example .env      # lalu isi nilai asli
bun run dev
```

Deploy slash command ke guild (sekali setiap kali daftar command berubah):

```bash
bun run src/bot/deploy-commands.ts
```

## 4. Environment variables

| Variable | Keterangan |
| --- | --- |
| `DISCORD_TOKEN` | Token bot Discord (aktifkan *Message Content Intent* di Bot settings) |
| `DISCORD_GUILD_ID` | ID guild utama untuk deploy slash command |
| `CH_ADMIN` | ID channel `#four-admin` (alert & kontrol) |
| `CH_LOG` | ID channel `#four-log` (notifikasi gabungan) |
| `NOTIFY_KEY` | Secret untuk `POST /notify/:project` (header `X-Notify-Key`) |
| `PORT` | Port HTTP API (default `3011`) |
| `DB_PATH` | Jalur file SQLite (default `data/fourbot.sqlite`) |
| `FOURBOT_PROFILE` | `all` atau satu project: `fourflix` \| `fournime` \| `fourcomic` \| `fourhua` |

## 5. API

Kirim notifikasi dari project lain (contoh dari FourAPI di server):

```bash
curl -X POST http://127.0.0.1:3011/notify/fourapi \
  -H 'X-Notify-Key: <NOTIFY_KEY>' \
  -H 'Content-Type: application/json' \
  -d '{"level":"error","event":"oom","title":"FourAPI OOM","message":"Process killed, MemoryMax 5G terlampaui"}'
```

Cek API hidup:

```bash
curl http://127.0.0.1:3011/health
```

## 6. Deploy ke SEMATA

Pola sama seperti FourAPI (unit systemd **user**, jalankan sebagai `sikap_new`):

1. Commit lokal:

   ```bash
   git add -A && git commit -m "..."
   ```

2. Salin ke server (atau `git pull` di server):

   ```bash
   scp -r src package.json tsconfig.json sikap_new@192.168.21.24:/home/sikap_new/fourbot/FourBot/
   ```

3. **PENTING** — scp dari Windows membawa CRLF; rapikan di server:

   ```bash
   sed -i 's/\r$//' /home/sikap_new/fourbot/FourBot/src/**/*.ts /home/sikap_new/fourbot/FourBot/src/*.ts /home/sikap_new/fourbot/FourBot/package.json /home/sikap_new/fourbot/FourBot/tsconfig.json
   ```

4. (Hanya pertama kali / saat service file berubah) pasang unit:

   ```bash
   mkdir -p ~/.config/systemd/user
   cp ~/.fourbot/FourBot/deploy/fourbot.service ~/.config/systemd/user/  # atau salin via scp
   ```

5. Reload & restart:

   ```bash
   systemctl --user daemon-reload && systemctl --user restart fourbot
   ```

6. Cek log:

   ```bash
   journalctl --user -u fourbot -n 20 --no-pager
   ```

> Catatan: unit memakai `%h/.bun/bin/bun`. Jika bun terpasang di lokasi lain di server, cek dengan `which bun` lalu sesuaikan `ExecStart`.

## 7. Struktur folder

```
FourBot/
├── src/
│   ├── index.ts          # entrypoint: validate → migrate → bot → api → poller
│   ├── config.ts         # config env + validateConfig()
│   ├── bot/
│   │   ├── client.ts     # startBot() — login discord.js
│   │   └── deploy-commands.ts
│   ├── api/
│   │   └── index.ts      # startApi() — Elysia di 127.0.0.1:3011
│   ├── monitor/
│   │   └── poller.ts     # startPoller() — health check berkala
│   └── lib/
│       ├── db.ts         # Bun.sqlite + migrate()
│       ├── projects.ts   # registry 4 project
│       └── embed.ts      # helper EmbedBuilder
├── deploy/
│   └── fourbot.service   # systemd user unit
├── env.example
├── package.json
└── tsconfig.json
```

## 8. Roadmap

- **Phase 1 (sekarang)** — `/status`, `/ping`, health poller anti-spam dengan recover edit, `POST /notify/:project`.
- **Phase 2** — `/logs` (tail journalctl), `/movie` & `/content` (query data project), `/subscribe` notifikasi rilis, command moderasi.
- **Phase 3** — `/restart` dan `/deploy` service langsung dari Discord (dengan konfirmasi).
- **Nanti** — FourTune: bot musik, project terpisah.
