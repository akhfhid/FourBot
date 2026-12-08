# FourBot

> Bot Discord yang jadi pusat operasi ekosistem Four Project — monitoring service, kurir notifikasi, asisten AI, dan **bisa bikin plugin-nya sendiri**.

[![Runtime](https://img.shields.io/badge/runtime-Bun-black)](https://bun.sh) [![Discord](https://img.shields.io/badge/lib-discord.js-5865F2)](https://discord.js.org) [![API](https://img.shields.io/badge/http-Elysia-ff8f5a)](https://elysiajs.com) [![DB](https://img.shields.io/badge/db-Bun.sqlite-9cf)](https://bun.sh/docs/api/sqlite)

---

## Kenapa FourBot beda

Kebanyakan bot cuma jawab command. FourBot **tahu apa yang dia jagakan**:

- Dia nge-ping semua service tiap menit, dan **ngabarin kamu duluan** sebelum user komplain
- Dia bisa diajak ngobrol (AI) dan **mengambil data asli** lewat tool call — bukan mengarang
- Dia bisa **menulis kode untuk dirinya sendiri**: kamu minta command baru, dia nulis, kamu approve, langsung jalan — tanpa restart, tanpa deploy manual

## Fitur

### Monitoring & Alerting
- **Health poller** — cek semua service tiap 60 detik (paralel, timeout per-service)
- Klasifikasi `UP` / `SLOW` / `DOWN` berdasarkan latency & error
- Alert insiden ke channel admin — dan saat pulih, **pesan alert yang sama diedit** jadi 🟢 recovered + durasi downtime (nol spam)
- Respons HTTP apa pun (termasuk 404) dihitung hidup — cuma error jaringan, timeout, atau 5xx yang dianggap down
- `/status` — grid status per project **+ diagram topologi** (core API → 4 app)

### Notifikasi Antar-Service
- `POST /notify/:project` — service lain bisa kirim embed ke Discord lewat bot (auth via `X-Notify-Key`)
- Embed warna & level per project (info/warn/error), audit log ke SQLite

### AI Chat dengan Tool Call
- Tag atau reply bot → dijawab AI (GLM 5.3 Flash via provider OpenAI-compatible)
- Baca konteks 14 pesan terakhir, jadi obrolannya nyambung
- Tools: `get_service_status` (live check), `get_incidents`, `get_bot_info`, `list_plugins` (command per server), `manage_feature`, `remove_plugin`, `propose_plugin`
- Persona bisa diset lewat system prompt dinamis (owner dikenali via `OWNER_ID`)

### Self-Implementation (bintang utamanya)
```
user   : @FourBot bikinin command /dice dong
bot    : menulis kode plugin lengkap
       : "aku izin dulu ke @owner ya"
owner  : klik [✅ Approve] di channel admin
bot    : validasi → hot-load → command langsung aktif
       : kabarin balik ke channel: "/dice udah jadi!"
```
- **Per-guild**: command baru cuma aktif di server tempat dia dibuat — server lain tidak melihatnya
- **Owner lintas server**: owner bisa approve & menghapus plugin di guild mana pun
- **Sandbox**: kode plugin dilarang akses filesystem, network, `eval`, dan env — divalidasi otomatis sebelum aktif
- **Rollback otomatis**: import gagal → file dibuang, registry bersih, bot tetap hidup
- **Tahan restart**: proposal pending disimpan ke disk, otomatis di-restore + embed approve dikirim ulang saat bot nyala lagi
- **Hapus dengan konfirmasi**: command yang sama di beberapa server → bot nanya dulu mau hapus yang mana

### HTTP API (Elysia)
| Endpoint | Keterangan |
|---|---|
| `GET /health` | status bot (uptime, discord, db) |
| `GET /status` | status semua service (JSON, auth) |
| `POST /notify/:project` | kirim notifikasi (auth `X-Notify-Key`) |

## Stack

- **Bun** — runtime + SQLite built-in
- **Elysia** — HTTP API
- **discord.js** — gateway & slash command
- **Plugin system** — dynamic `import()`, hot-load, sandbox validator

## Menjalankan

```bash
bun install
cp env.example .env   # isi token Discord, channel, OWNER_ID, API key AI
bun run dev
```

Slash command didaftarkan per-guild (instan) secara otomatis saat bot start — atau manual:

```bash
bun run src/bot/deploy-commands.ts
```

## Struktur

```
src/
├── index.ts              # entrypoint
├── config.ts             # env + validasi
├── bot/
│   ├── client.ts         # discord.js client
│   ├── commands/         # /status, /ping + registry plugin
│   └── handlers/         # interaksi & message (AI trigger)
├── api/                  # Elysia: /health, /status, /notify/:project
├── monitor/              # health poller + checker
├── ai/                   # LLM client + tools
├── plugins/              # self-implementation: loader, manager, sandbox
│   └── pending/          # proposal menunggu approve
└── lib/                  # registry project, sqlite, embed
```

## Roadmap

- [x] Monitoring + alerting anti-spam
- [x] Notify API antar project
- [x] AI chat + tool call
- [x] Self-implementation plugin per-guild
- [ ] `/content` — jelajah katalog 4 project dari Discord
- [ ] `/subscribe` — notifikasi rilis episode/chapter baru
- [ ] `/logs` & `/restart` service dari Discord
- [ ] FourTune — bot musik (project terpisah)

## Lisensi

MIT
