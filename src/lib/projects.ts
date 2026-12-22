/**
 * Registry: sumber kebenaran semua Four Project.
 * Project baru = tambah entri di sini; poller, /status, dan /notify ikut otomatis.
 */

export interface ServiceDef {
  key: string
  label: string
  kind: 'web' | 'api'
  url: string
  /** Nama unit systemd di server SEMATA (untuk /logs, /restart). */
  systemd: string
}

export interface ProjectDef {
  key: string
  label: string
  /** Warna embed khas project. */
  color: number
  /** Channel notifikasi default (fallback: CH_LOG). */
  notifyChannelId?: string
  services: ServiceDef[]
}

export const PROJECTS: Record<string, ProjectDef> = {
  fourflix: {
    key: 'fourflix',
    label: 'FourFlix',
    color: 0x5865f2,
    services: [
      { key: 'fourflix-web', label: 'FourFlix Web', kind: 'web', url: 'http://127.0.0.1:3010/health', systemd: 'edge-gateway' },
      { key: 'fourflix-api', label: 'FourAPI', kind: 'api', url: 'http://127.0.0.1:8011', systemd: 'core-api@8011' },
    ],
  },
  fournime: {
    key: 'fournime',
    label: 'FourNime',
    color: 0xf47fff,
    services: [
      { key: 'fournime-web', label: 'FourNime Web', kind: 'web', url: 'http://127.0.0.1:3020/health', systemd: 'nime-web' },
      { key: 'fournime-api', label: 'FourNime API', kind: 'api', url: 'http://127.0.0.1:8020', systemd: 'nime-api' },
    ],
  },
  fourcomic: {
    key: 'fourcomic',
    label: 'FourComic',
    color: 0xffa500,
    services: [
      { key: 'fourcomic-web', label: 'FourComic Web', kind: 'web', url: 'http://127.0.0.1:3030/health', systemd: 'comic-web' },
      { key: 'fourcomic-api', label: 'FourComic API', kind: 'api', url: 'http://127.0.0.1:8030', systemd: 'comic-api' },
    ],
  },
  fourhua: {
    key: 'fourhua',
    label: 'FourHua',
    color: 0xff5555,
    services: [
      { key: 'fourhua-web', label: 'FourHua Web', kind: 'web', url: 'http://127.0.0.1:3040/health', systemd: 'hua-web' },
      { key: 'fourhua-api', label: 'FourHua API', kind: 'api', url: 'http://127.0.0.1:8040', systemd: 'hua-api' },
    ],
  },
}

export type Profile = 'all' | keyof typeof PROJECTS | string

/** Semua service yang aktif untuk profile tertentu. */
export function servicesFor(profile: Profile): ServiceDef[] {
  if (profile === 'all') return Object.values(PROJECTS).flatMap((p) => p.services)
  const project = PROJECTS[profile]
  return project ? project.services : []
}

/** Cari service berdasarkan key atau nama systemd. */
export function findService(keyOrSystemd: string): ServiceDef | undefined {
  for (const p of Object.values(PROJECTS)) {
    for (const s of p.services) {
      if (s.key === keyOrSystemd || s.systemd === keyOrSystemd) return s
    }
  }
  return undefined
}

export const Projects = {
  list: () => Object.values(PROJECTS),
  get: (key: string) => PROJECTS[key],
  isProfile: (p: string) => p === 'all' || p in PROJECTS,
  servicesFor,
  findService,
}
