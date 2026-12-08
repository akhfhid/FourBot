// Tes alur AI propose_plugin di server (dipanggil dengan env ter-set)
import { aiReply } from './src/ai/tools'

const r = await aiReply(
  'bikinin /whois dong, tag user terus data lengkapnya muncul',
  [],
  '870115369174564914',
  null,
  '1442081027408400416',
)
console.log('JAWABAN:', r.slice(0, 300))
process.exit(0)
