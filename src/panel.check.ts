import { defineCheck } from 'orca/testing'
import { overview, requests, synced } from './samples.ts'

export default defineCheck({
  threads: { requests },
  empty: { requests: { ...requests, 'threads.list': () => ({ threads: [], total: 0 }) } },
  offline: {
    requests: {
      ...requests,
      overview: () => ({
        ...overview,
        servers: overview.servers.map((s) => (s.id === 'srv' ? { ...s, error: 'orca worktree: timed out after 15s' } : s))
      }),
      'sync.status': () => ({ ...synced, live: false })
    }
  }
})
