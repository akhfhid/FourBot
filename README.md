# FourBot

## 1. Apa ini

FourBot adalah bot Discord sekaligus HTTP API untuk monitoring semua Four Project (FourFlix, FourNime, FourComic, FourHua) yang berjalan sebagai systemd user service di server SEMATA. Poller health check rutin memantau setiap service, mengirim alert ke channel saat service mati, dan mengedit pesan yang sama saat service pulih (anti-spam), sementara endpoint `/notify/:project` dipakai project lain untuk mengirim notifikasi.

## 2. Fitur

- **Health poller** — ping setiap service Four Project tiap 60 detik; alert insiden ke channel admin (`#four-admin`) saat service **down** / **slow**, dan kirim notifikasi **recovered** lengkap dengan durasi insiden. Status pulih **edit pesan alert yang sama** (tidak spam channel).
- **Slash command `/status`** — ringkasan status live semua service (atau filter per project) berdasarkan hasil poller terakhir.
- **Slash command `/ping`** — cek latency bot & API.
- **`POST /notify/:project`** — endpoint HTTP (butuh header `X-Notify-Key`) untuk notifikasi antar project (misal FourAPI error, OOM, dsb), embed dengan warna per project.
- **Ops API** — `GET /health` (cek API hidup) dan `GET /status` (status semua service dalam JSON).
- **AI Chat** — tag/reply bot di chat → dijawab oleh **GLM 5.3 Flash** (kenari.id, reasoning `low`) dengan tools: cek status live, cek insiden, info bot, dan kelola fitur registry.
- **Self-implementation (plugin)** — siapa pun boleh usul command baru (plugin): kode ditulis AI → owner approve via tombol → hot-load **tanpa restart** → command aktif **per-guild** (cuma di server tempat request dibuat). Plugin terisolasi: dilarang `fs`/`net`/`eval`/`env` (scan otomatis), rollback otomatis kalau import gagal. Proposal persist ke disk (`src/plugins/pending/`) dan auto-restore setelah restart.
- **Hapus plugin** — tool AI `remove_plugin`, hanya bisa dipakai owner dan cuma untuk plugin milik guild itu.

## 3. Setup lokal

```bash
bun install
cp env.example .env      # lalu isi nilai asli
bun run dev
```

Deploy slash command ke guild (sekali setiap kali daftar command berubah). Command slash FourBot kini didaftarkan **per-guild**; `deploy-commands.ts` otomatis sinkron ke semua guild tempat bot tinggal dan menghapus global command yang lama:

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
| `OWNER_ID` | User ID Discord pemilik bot (approve plugin, `remove_plugin`) |
| `KENARI_BASE_URL` | Base URL API Kenari (default `https://kenari.id/v1`) |
| `KENARI_MODEL` | Model AI untuk chat (default `glm-5-3-flash`) |
| `KENARI_REASONING` | Level reasoning model AI (default `low`) |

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

   scp juga folder `src/plugins` (termasuk `pending`) supaya proposal plugin yang belum di-approve ikut terbawa:

   ```bash
   scp -r src/plugins sikap_new@192.168.21.24:/home/sikap_new/fourbot/FourBot/src/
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
>
> Catatan: proposal plugin yang belum di-approve disimpan di `src/plugins/pending/` dan di-restore otomatis saat service start.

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
│   │   └── index.ts      # startApi() — Elysia di 127.0.0.1:3011 (/health, /status, /notify/:project)
│   ├── monitor/
│   │   ├── poller.ts     # startPoller() — health check tiap 60 detik + alert/recover
│   │   └── check.ts      # helper health check per service
│   ├── ai/
│   │   ├── llm.ts        # client GLM 5.3 Flash (kenari.id)
│   │   └── tools.ts      # tools AI: status, insiden, info bot, registry plugin
│   ├── plugins/
│   │   ├── types.ts      # tipe plugin & proposal
│   │   ├── loader.ts     # hot-load + scan keamanan (fs/net/eval/env) + rollback
│   │   ├── manager.ts    # registry plugin per-guild + remove_plugin
│   │   └── pending/      # proposal belum di-approve (persist ke disk)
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

- **Phase 1 (selesai)** — `/status`, `/ping`, health poller anti-spam dengan recover edit, `POST /notify/:project`, ops API (`/health`, `/status`), AI chat (GLM 5.3 Flash), self-implementation plugin per-guild.
- **Phase 2** — `/logs` (tail journalctl), `/movie` & `/content` (query data project), `/subscribe` notifikasi rilis, command moderasi.
- **Phase 3** — `/restart` dan `/deploy` service langsung dari Discord (dengan konfirmasi).
- **Nanti** — FourTune: bot musik, project terpisah.
