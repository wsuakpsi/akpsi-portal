import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { supabase } from '../../../lib/supabase'
import { getActiveSemester, POINT_CATEGORIES, EXTRA_POINT_CATEGORIES, initials } from '../lib/queries'
import { selectAllRows } from '../../../lib/selectAll'
import { EboardPageSkeleton } from '../../../components/Skeleton'

// Rush/extra points count toward the Total column but have no standing
// threshold, so they're appended after the threshold-bound categories.
const ALL_CATEGORIES = [...POINT_CATEGORIES, ...EXTRA_POINT_CATEGORIES]

export default function Points() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [semester, setSemester] = useState(null)
  const [rows, setRows] = useState([])
  const [search, setSearch] = useState('')

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      setError(null)
      try {
        const activeSemester = await getActiveSemester()
        if (!cancelled) setSemester(activeSemester)
        if (!activeSemester) {
          if (!cancelled) {
            setRows([])
            setLoading(false)
          }
          return
        }

        const [membersRes, ledgerRows] = await Promise.all([
          supabase.from('members').select('id, full_name').order('full_name', { ascending: true }),
          // Grows with members × events — page past the 1000-row cap.
          selectAllRows((db) =>
            db.from('points_ledger').select('id, member_id, category, delta').eq('semester_id', activeSemester.id)
          ),
        ])
        if (membersRes.error) throw membersRes.error
        const ledgerRes = { data: ledgerRows }

        const totalsByMember = {}
        for (const member of membersRes.data || []) {
          totalsByMember[member.id] = {
            id: member.id,
            name: member.full_name,
            byCategory: Object.fromEntries(ALL_CATEGORIES.map((c) => [c, 0])),
            total: 0,
          }
        }

        for (const row of ledgerRes.data || []) {
          if (!totalsByMember[row.member_id]) continue
          if (ALL_CATEGORIES.includes(row.category)) {
            totalsByMember[row.member_id].byCategory[row.category] += row.delta
          }
          totalsByMember[row.member_id].total += row.delta
        }

        const result = Object.values(totalsByMember).sort((a, b) => a.name.localeCompare(b.name))

        if (!cancelled) setRows(result)
      } catch (err) {
        if (!cancelled) {
          setError(err.message)
          toast.error(`Could not load points: ${err.message}`)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [])

  if (loading) return <EboardPageSkeleton variant="table" />

  const filteredRows = rows.filter((row) => row.name.toLowerCase().includes(search.trim().toLowerCase()))

  return (
    <div className="eboard-main">
      <div className="page-header">
        <div>
          <h1>Points</h1>
          <p className="page-subtitle">
            {semester ? semester.name : 'No active semester'} &middot; computed from ledger
          </p>
        </div>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}

      {!semester && <p className="empty-state">No active semester configured.</p>}

      {semester && (
        <>
          <div className="toolbar">
            <input
              type="search"
              aria-label="Search by name"
              placeholder="Search by name"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="card">
            {rows.length === 0 && <p className="empty-state">No members found.</p>}
            {rows.length > 0 && filteredRows.length === 0 && (
              <p className="empty-state">No members match "{search}".</p>
            )}
            {filteredRows.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    {ALL_CATEGORIES.map((c) => (
                      <th key={c} style={{ textTransform: 'capitalize' }}>{c}</th>
                    ))}
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <div className="member-cell">
                          <div className="avatar">{initials(row.name)}</div>
                          <div className="member-name">{row.name}</div>
                        </div>
                      </td>
                      {ALL_CATEGORIES.map((c) => (
                        <td key={c}>{row.byCategory[c]}</td>
                      ))}
                      <td><strong>{row.total}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

        </>
      )}
    </div>
  )
}
