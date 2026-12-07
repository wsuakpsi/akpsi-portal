import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { supabase } from '../../../lib/supabase'
import { callLambda } from '../../../lib/lambdas'
import {
  getActiveSemester,
  formatDate,
  POINT_CATEGORIES,
  EXTRA_POINT_CATEGORIES,
  STANDARD_THRESHOLDS,
  LOWER_THRESHOLDS,
  initials,
} from '../lib/queries'
import { EboardPageSkeleton } from '../../../components/Skeleton'

const POST_ADJUSTMENT_URL = import.meta.env.VITE_POST_ADJUSTMENT_URL
const ADJUSTMENT_CATEGORIES = ['adjustment', ...POINT_CATEGORIES, ...EXTRA_POINT_CATEGORIES, 'meeting']
const STATUS_OPTIONS = ['active', 'probation', 'inactive', 'suspended', 'alumni', 'archived']

function roleLabel(role) {
  if (role === 'eboard') return 'E-Board'
  if (role === 'committee_head') return 'Committee Head'
  return 'Brother'
}

function roleClass(role) {
  if (role === 'eboard') return 'role-eboard'
  if (role === 'committee_head') return 'role-committee-head'
  return 'role-brother'
}

// Spec 2.4: role flip is brother <-> eboard/committee_head only (pledge/
// alumni/archived aren't part of this control) and eboard_position must be
// set/cleared in
// the same atomic operation as the role change. The DB constraint from
// migration 0004 (members_eboard_position_matches_role) enforces that no
// matter what this UI sends, so a bug here can leave a bad row queued but
// never committed.
function RoleFlip({ member, onChanged }) {
  const [position, setPosition] = useState('')
  const [busy, setBusy] = useState(false)

  async function handlePromote(e) {
    e.preventDefault()
    if (!position.trim()) return
    const confirmed = window.confirm(
      `Promote ${member.full_name} to E-Board as "${position.trim()}"? They will be notified immediately.`
    )
    if (!confirmed) return
    setBusy(true)
    try {
      const { error: updateError } = await supabase
        .from('members')
        .update({ role: 'eboard', eboard_position: position.trim() })
        .eq('id', member.id)
      if (updateError) throw updateError
      const { error: notifError } = await supabase.from('notifications').insert({
        member_id: member.id,
        title: 'Role updated',
        body: `You've been promoted to E-Board as ${position.trim()}.`,
      })
      if (notifError) throw notifError
      setPosition('')
      toast.success(`${member.full_name} promoted to E-Board.`)
      onChanged()
    } catch (err) {
      toast.error(`Could not promote ${member.full_name}: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleDemote() {
    const fromLabel = member.role === 'committee_head' ? 'Committee Head' : 'E-Board'
    const confirmed = window.confirm(
      `Demote ${member.full_name} from ${fromLabel} back to brother? This clears their E-Board position and they will be notified immediately.`
    )
    if (!confirmed) return
    setBusy(true)
    try {
      const { error: updateError } = await supabase
        .from('members')
        .update({ role: 'brother', eboard_position: null })
        .eq('id', member.id)
      if (updateError) throw updateError
      const { error: notifError } = await supabase.from('notifications').insert({
        member_id: member.id,
        title: 'Role updated',
        body: "You've been moved back to brother status.",
      })
      if (notifError) throw notifError
      toast.success(`${member.full_name} demoted to brother.`)
      onChanged()
    } catch (err) {
      toast.error(`Could not demote ${member.full_name}: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  async function handlePromoteCommitteeHead() {
    const confirmed = window.confirm(
      `Promote ${member.full_name} to Committee Head? They'll get eboard-portal access limited to creating events, and will be notified immediately.`
    )
    if (!confirmed) return
    setBusy(true)
    try {
      const { error: updateError } = await supabase
        .from('members')
        .update({ role: 'committee_head' })
        .eq('id', member.id)
      if (updateError) throw updateError
      const { error: notifError } = await supabase.from('notifications').insert({
        member_id: member.id,
        title: 'Role updated',
        body: "You've been promoted to Committee Head — you can now create events in the E-Board portal.",
      })
      if (notifError) throw notifError
      toast.success(`${member.full_name} promoted to Committee Head.`)
      onChanged()
    } catch (err) {
      toast.error(`Could not promote ${member.full_name}: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  if (member.role !== 'brother' && member.role !== 'eboard' && member.role !== 'committee_head') {
    return <p className="note-text">Role flip only applies to brother/Committee Head/E-Board members ({member.role}).</p>
  }

  return (
    <div>
      {member.role === 'brother' && (
        <>
          <form onSubmit={handlePromote}>
            <div className="form-field">
              <label htmlFor="eboard-position">E-Board position</label>
              <input
                id="eboard-position"
                type="text"
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="e.g. VP Membership"
                required
              />
            </div>
            <button type="submit" className="btn" disabled={busy || !position.trim()}>
              {busy ? 'Promoting...' : 'Promote to E-Board'}
            </button>
          </form>
          <button
            type="button"
            className="btn secondary"
            style={{ marginTop: '0.5rem' }}
            disabled={busy}
            onClick={handlePromoteCommitteeHead}
          >
            {busy ? 'Promoting...' : 'Promote to Committee Head'}
          </button>
        </>
      )}
      {(member.role === 'eboard' || member.role === 'committee_head') && (
        <button type="button" className="btn danger" disabled={busy} onClick={handleDemote}>
          {busy ? 'Demoting...' : 'Demote to brother'}
        </button>
      )}
    </div>
  )
}

function ThresholdChange({ member, semester, application, reviewerId, onChanged }) {
  const [busy, setBusy] = useState(false)
  const isLower = application?.status === 'approved'

  async function handleSetThreshold(nextStatus) {
    if (!semester) return
    setBusy(true)
    try {
      const now = new Date().toISOString()
      if (application) {
        const { error: updateError } = await supabase
          .from('lower_threshold_applications')
          .update({ status: nextStatus, reviewed_by: reviewerId, reviewed_at: now })
          .eq('id', application.id)
        if (updateError) throw updateError
      } else {
        const { error: insertError } = await supabase.from('lower_threshold_applications').insert({
          member_id: member.id,
          semester_id: semester.id,
          reason: 'Set by E-Board',
          // proof_url is NOT NULL (migration 0004); E-Board-set rows have no
          // upload, so use a sentinel — same convention as 0004's backfill.
          proof_url: 'eboard:set-manually',
          status: nextStatus,
          reviewed_by: reviewerId,
          reviewed_at: now,
        })
        if (insertError) throw insertError
      }
      const { error: notifError } = await supabase.from('notifications').insert({
        member_id: member.id,
        title: 'Threshold updated',
        body:
          nextStatus === 'approved'
            ? "You've been moved to the lower point threshold."
            : 'Your threshold has been reset to the standard requirement.',
      })
      if (notifError) throw notifError
      toast.success(`${member.full_name} moved to ${nextStatus === 'approved' ? 'lower' : 'standard'} threshold.`)
      onChanged()
    } catch (err) {
      toast.error(`Could not update threshold: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  if (!semester) return <p className="note-text">No active semester configured.</p>

  return (
    <div>
      <p className="note-text">Currently on the {isLower ? 'lower' : 'standard'} threshold.</p>
      {isLower ? (
        <button type="button" className="btn secondary" disabled={busy} onClick={() => handleSetThreshold('denied')}>
          {busy ? 'Saving...' : 'Revert to standard threshold'}
        </button>
      ) : (
        <button type="button" className="btn" disabled={busy} onClick={() => handleSetThreshold('approved')}>
          {busy ? 'Saving...' : 'Move to lower threshold'}
        </button>
      )}
    </div>
  )
}

function StatusChange({ member, onChanged }) {
  const [status, setStatus] = useState(member.status)
  const [busy, setBusy] = useState(false)

  async function handleSave() {
    if (status === member.status) return
    setBusy(true)
    try {
      const { error: updateError } = await supabase.from('members').update({ status }).eq('id', member.id)
      if (updateError) throw updateError
      toast.success(`${member.full_name}'s status set to ${status}.`)
      onChanged()
    } catch (err) {
      toast.error(`Could not update status: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="form-field">
        <label htmlFor="status">Status</label>
        <select id="status" value={status} onChange={(e) => setStatus(e.target.value)}>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>
      <button type="button" className="btn" disabled={busy || status === member.status} onClick={handleSave}>
        {busy ? 'Saving...' : 'Save status'}
      </button>
    </div>
  )
}


function ManualAdjustmentForm({ member, semester, onAdjusted }) {
  const [delta, setDelta] = useState('')
  const [category, setCategory] = useState('adjustment')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    const deltaNumber = Number.parseInt(delta, 10)
    if (!Number.isInteger(deltaNumber) || !note.trim()) return
    setBusy(true)
    try {
      await callLambda(POST_ADJUSTMENT_URL, {
        memberId: member.id,
        semesterId: semester.id,
        delta: deltaNumber,
        category,
        note: note.trim(),
      })
      setDelta('')
      setCategory('adjustment')
      setNote('')
      toast.success(`Posted ${deltaNumber > 0 ? '+' : ''}${deltaNumber} ${category} points for ${member.full_name}.`)
      onAdjusted()
    } catch (err) {
      toast.error(`Could not post adjustment: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  if (!semester) return <p className="empty-state">No active semester configured.</p>

  return (
    <form onSubmit={handleSubmit}>
      <div className="form-field">
        <label htmlFor="delta">Points delta</label>
        <input
          id="delta"
          type="number"
          step="1"
          value={delta}
          onChange={(e) => setDelta(e.target.value)}
          placeholder="e.g. 10 or -10"
          required
        />
      </div>
      <div className="form-field">
        <label htmlFor="adjustment-category">Category</label>
        <select id="adjustment-category" value={category} onChange={(e) => setCategory(e.target.value)}>
          {ADJUSTMENT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <p className="note-text">
          Only points tagged with a specific category (e.g. fundraising) count toward that category's standing
          threshold. Use "adjustment" for miscellaneous corrections that shouldn't count toward any category.
        </p>
      </div>
      <div className="form-field">
        <label htmlFor="adjustment-note">Note (required)</label>
        <textarea id="adjustment-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} required />
      </div>
      <button type="submit" className="btn" disabled={busy || delta === '' || !note.trim()}>
        {busy ? 'Posting...' : 'Post adjustment'}
      </button>
    </form>
  )
}

// Spec 9: resolving OR escalating a BiP both require a note in this schema
// — the table's check constraint is `status = 'open' or resolution_note is
// not null`, which covers escalated as well as resolved even though the
// spec prose only calls out resolution_note for the resolved case. Building
// the UI around the literal constraint (not just the prose) avoids a insert
// that the DB would reject.
function BipActions({ bip, onChanged }) {
  const [acting, setActing] = useState(null) // null | 'resolved' | 'escalated'
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  if (bip.status !== 'open') return null

  async function handleSubmit(e) {
    e.preventDefault()
    if (!note.trim()) return
    setBusy(true)
    try {
      const { error: updateError } = await supabase
        .from('brother_improvement_plans')
        .update({ status: acting, resolution_note: note.trim() })
        .eq('id', bip.id)
      if (updateError) throw updateError
      const { error: notifError } = await supabase.from('notifications').insert({
        member_id: bip.member_id,
        title: acting === 'resolved' ? 'Improvement plan resolved' : 'Improvement plan escalated',
        body: note.trim(),
      })
      if (notifError) throw notifError
      toast.success(`Improvement plan ${acting}.`)
      setActing(null)
      setNote('')
      onChanged()
    } catch (err) {
      toast.error(`Could not ${acting === 'resolved' ? 'resolve' : 'escalate'} improvement plan: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  if (!acting) {
    return (
      <div style={{ display: 'flex', gap: '0.4rem' }}>
        <button type="button" className="btn small" onClick={() => setActing('resolved')}>
          Mark resolved
        </button>
        <button type="button" className="btn small danger" onClick={() => setActing('escalated')}>
          Escalate
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="form-field">
        <label htmlFor={`bip-note-${bip.id}`}>
          {acting === 'resolved' ? 'Resolution note (required)' : 'Escalation note (required)'}
        </label>
        <textarea id={`bip-note-${bip.id}`} value={note} onChange={(e) => setNote(e.target.value)} rows={2} required />
      </div>
      <div style={{ display: 'flex', gap: '0.4rem' }}>
        <button type="submit" className="btn small" disabled={busy || !note.trim()}>
          {busy ? 'Saving...' : `Confirm ${acting}`}
        </button>
        <button type="button" className="btn small secondary" disabled={busy} onClick={() => setActing(null)}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function CreateBipForm({ member, createdBy, onClose, onCreated }) {
  const [description, setDescription] = useState('')
  const [requirements, setRequirements] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    if (!description.trim() || !requirements.trim() || !dueDate) return
    setBusy(true)
    try {
      const { error: insertError } = await supabase.from('brother_improvement_plans').insert({
        member_id: member.id,
        created_by: createdBy,
        description: description.trim(),
        requirements: requirements.trim(),
        due_date: dueDate,
      })
      if (insertError) throw insertError
      const { error: notifError } = await supabase.from('notifications').insert({
        member_id: member.id,
        title: 'Improvement plan opened',
        body: `An improvement plan was opened for you, due ${dueDate}. Requirements: ${requirements.trim()}`,
      })
      if (notifError) throw notifError
      toast.success('Improvement plan created.')
      onCreated()
    } catch (err) {
      toast.error(`Could not create improvement plan: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="form-field">
        <label htmlFor="bip-description">Description</label>
        <textarea id="bip-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} required />
      </div>
      <div className="form-field">
        <label htmlFor="bip-requirements">Requirements</label>
        <textarea id="bip-requirements" value={requirements} onChange={(e) => setRequirements(e.target.value)} rows={2} required />
      </div>
      <div className="form-field">
        <label htmlFor="bip-due-date">Due date</label>
        <input id="bip-due-date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
      </div>
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <button type="submit" className="btn" disabled={busy || !description.trim() || !requirements.trim() || !dueDate}>
          {busy ? 'Creating...' : 'Create improvement plan'}
        </button>
        <button type="button" className="btn secondary" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  )
}

// Non-meeting events this brother checked in to (the `attendance` table),
// plus the completed events they didn't show up for. Meetings are tracked
// separately in meeting_attendance and shown in their own card.
function EventsAttendedCard({ semester, attendanceRows, completedEvents }) {
  const [view, setView] = useState('attended') // 'attended' | 'missed'
  const attendedIds = new Set(attendanceRows.map((row) => row.event_id))
  const missedEvents = completedEvents.filter((event) => !attendedIds.has(event.id))
  const attendedCompletedCount = completedEvents.length - missedEvents.length
  const rate = completedEvents.length > 0 ? Math.round((attendedCompletedCount / completedEvents.length) * 100) : null

  return (
    <div className="card">
      <div className="card-head">
        <h2>Events attended &mdash; {semester ? semester.name : 'active semester'}</h2>
        <span className="card-subtitle" style={{ margin: 0 }}>
          {attendedCompletedCount} of {completedEvents.length} completed events
          {rate !== null && <> &middot; {rate}%</>}
        </span>
      </div>
      <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.75rem' }}>
        <button
          type="button"
          className={`btn small ${view === 'attended' ? '' : 'secondary'}`}
          aria-pressed={view === 'attended'}
          onClick={() => setView('attended')}
        >
          Attended ({attendanceRows.length})
        </button>
        <button
          type="button"
          className={`btn small ${view === 'missed' ? '' : 'secondary'}`}
          aria-pressed={view === 'missed'}
          onClick={() => setView('missed')}
        >
          Missed ({missedEvents.length})
        </button>
      </div>

      {view === 'attended' && (
        <>
          {attendanceRows.length === 0 && <p className="empty-state">No event check-ins this semester.</p>}
          {attendanceRows.map((row) => (
            <div className="list-row" key={row.id}>
              <div className="list-icon ok">✓</div>
              <div className="list-row-body">
                <div className="list-row-title">
                  <Link to={`/eboard/events/${row.event_id}`}>{row.events.name}</Link>
                </div>
                <div className="list-row-sub">
                  {formatDate(row.events.starts_at)} &middot;{' '}
                  {row.check_in_method === 'qr_scan' ? 'QR check-in' : 'Manual check-in'}
                </div>
              </div>
              <span className={`pill ${row.events.category}`}>{row.events.category}</span>
            </div>
          ))}
        </>
      )}

      {view === 'missed' && (
        <>
          {missedEvents.length === 0 && <p className="empty-state">Hasn't missed any completed events.</p>}
          {missedEvents.map((event) => (
            <div className="list-row" key={event.id}>
              <div className="list-icon bad">✕</div>
              <div className="list-row-body">
                <div className="list-row-title">
                  <Link to={`/eboard/events/${event.id}`}>{event.name}</Link>
                </div>
                <div className="list-row-sub">
                  {formatDate(event.starts_at)}
                  {event.is_required && <> &middot; Required</>}
                </div>
              </div>
              <span className={`pill ${event.category}`}>{event.category}</span>
            </div>
          ))}
        </>
      )}
    </div>
  )
}

export default function BrotherDetail({ profile }) {
  const { id } = useParams()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [member, setMember] = useState(null)
  const [semester, setSemester] = useState(null)
  const [ledgerRows, setLedgerRows] = useState([])
  const [meetingRows, setMeetingRows] = useState([])
  const [eventAttendanceRows, setEventAttendanceRows] = useState([])
  const [completedEvents, setCompletedEvents] = useState([])
  const [bipRows, setBipRows] = useState([])
  const [showBipForm, setShowBipForm] = useState(false)
  const [thresholdApp, setThresholdApp] = useState(null)
  const [activePanel, setActivePanel] = useState(null) // null | 'role' | 'status' | 'points' | 'threshold'

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const activeSemester = await getActiveSemester()

      const [memberRes, ledgerRes, meetingRes, bipRes, ltaRes, eventAttendanceRes, completedEventsRes] = await Promise.all([
        supabase.from('members').select('*').eq('id', id).single(),
        activeSemester
          ? supabase
              .from('points_ledger')
              .select('*, events(name)')
              .eq('member_id', id)
              .eq('semester_id', activeSemester.id)
              .order('created_at', { ascending: false })
          : Promise.resolve({ data: [], error: null }),
        supabase
          .from('meeting_attendance')
          .select('*, events(name, starts_at, semester_id)')
          .eq('member_id', id),
        // BiPs persist across semesters until resolved/escalated (spec 9.4)
        // — not scoped to the active semester like points/meeting attendance.
        supabase
          .from('brother_improvement_plans')
          .select('*')
          .eq('member_id', id)
          .order('created_at', { ascending: false }),
        activeSemester
          ? supabase
              .from('lower_threshold_applications')
              .select('id, status')
              .eq('member_id', id)
              .eq('semester_id', activeSemester.id)
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        // events!inner + the semester filter keeps this to the active
        // semester server-side instead of pulling every check-in ever.
        activeSemester
          ? supabase
              .from('attendance')
              .select('id, event_id, check_in_method, events!inner(name, category, starts_at, semester_id)')
              .eq('member_id', id)
              .eq('events.semester_id', activeSemester.id)
          : Promise.resolve({ data: [], error: null }),
        activeSemester
          ? supabase
              .from('events')
              .select('id, name, category, starts_at, is_required')
              .eq('semester_id', activeSemester.id)
              .eq('status', 'completed')
              .neq('category', 'meeting')
              .order('starts_at', { ascending: false })
          : Promise.resolve({ data: [], error: null }),
      ])

      if (memberRes.error) throw memberRes.error
      if (eventAttendanceRes.error) throw eventAttendanceRes.error
      if (completedEventsRes.error) throw completedEventsRes.error
      if (ledgerRes.error) throw ledgerRes.error
      if (meetingRes.error) throw meetingRes.error
      if (bipRes.error) throw bipRes.error
      if (ltaRes.error) throw ltaRes.error

      const filteredMeetings = (meetingRes.data || [])
        .filter((row) => row.events && (!activeSemester || row.events.semester_id === activeSemester.id))
        .sort((a, b) => new Date(b.events.starts_at) - new Date(a.events.starts_at))

      setSemester(activeSemester)
      setMember(memberRes.data)
      setLedgerRows(ledgerRes.data || [])
      setMeetingRows(filteredMeetings)
      setEventAttendanceRows(
        (eventAttendanceRes.data || [])
          .filter((row) => row.events && row.events.category !== 'meeting')
          .sort((a, b) => new Date(b.events.starts_at) - new Date(a.events.starts_at))
      )
      setCompletedEvents(completedEventsRes.data || [])
      setBipRows(bipRes.data || [])
      setThresholdApp(ltaRes.data || null)
    } catch (err) {
      setError(err.message)
      toast.error(`Could not load brother details: ${err.message}`)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  if (loading) return <EboardPageSkeleton variant="detail" />
  if (error) return <div className="eboard-main"><p className="error-text" role="alert">{error}</p></div>
  if (!member) return <div className="eboard-main">Brother not found.</div>

  const thresholdType = thresholdApp?.status === 'approved' ? 'lower' : 'standard'
  const thresholds = thresholdType === 'lower' ? LOWER_THRESHOLDS : STANDARD_THRESHOLDS
  const categoryTotals = Object.fromEntries([...POINT_CATEGORIES, ...EXTRA_POINT_CATEGORIES].map((c) => [c, 0]))
  for (const row of ledgerRows) {
    if (row.category in categoryTotals) categoryTotals[row.category] += row.delta
  }

  return (
    <div className="eboard-main">
      <Link className="back-link" to="/eboard/brothers">&larr; Back to brothers</Link>
      <div className="page-header">
        <div>
          <h1>{member.full_name}</h1>
          <p className="page-subtitle">{semester ? semester.name : 'No active semester'} &middot; {roleLabel(member.role)}</p>
        </div>
      </div>

      <div className="detail-layout">
        <div>
          <div className="card">
            {member.avatar_url ? (
              <img
                src={member.avatar_url}
                alt=""
                style={{ width: 72, height: 72, borderRadius: '50%', objectFit: 'cover', marginBottom: '0.75rem' }}
              />
            ) : (
              <div className="avatar lg" style={{ marginBottom: '0.75rem' }}>{initials(member.full_name)}</div>
            )}
            <h2 style={{ fontSize: '1.15rem' }}>{member.full_name}</h2>
            <div style={{ display: 'flex', gap: '0.4rem', margin: '0.5rem 0 1rem' }}>
              <span className={`status-badge ${member.status}`}>{member.status}</span>
              <span className={`pill ${roleClass(member.role)}`}>{roleLabel(member.role)}</span>
            </div>
            <table>
              <tbody>
                <tr><th>Pledge class</th><td>{member.pledge_class}</td></tr>
                <tr><th>Email</th><td>{member.email}</td></tr>
                <tr><th>Phone</th><td>{member.phone_number || '—'}</td></tr>
                <tr>
                  <th>Resume</th>
                  <td>
                    {member.resume_url ? (
                      <a href={member.resume_url} target="_blank" rel="noreferrer">View resume</a>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
                <tr><th>Position</th><td>{member.eboard_position || '—'}</td></tr>
                <tr><th>Threshold</th><td>{thresholdType === 'lower' ? 'Lower' : 'Standard'}</td></tr>
              </tbody>
            </table>
          </div>

          <div className="card">
            <h2>Actions</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
              <button type="button" className="btn secondary" style={{ textAlign: 'left' }} onClick={() => setActivePanel(activePanel === 'points' ? null : 'points')}>
                Post point adjustment
              </button>
              <button type="button" className="btn secondary" style={{ textAlign: 'left' }} onClick={() => setActivePanel(activePanel === 'role' ? null : 'role')}>
                Change role
              </button>
              <button type="button" className="btn secondary" style={{ textAlign: 'left' }} onClick={() => setActivePanel(activePanel === 'status' ? null : 'status')}>
                Change status
              </button>
              <button type="button" className="btn secondary" style={{ textAlign: 'left' }} onClick={() => setActivePanel(activePanel === 'threshold' ? null : 'threshold')}>
                Change threshold
              </button>
<button type="button" className="btn secondary" style={{ textAlign: 'left' }} onClick={() => setShowBipForm((v) => !v)}>
                Open improvement plan
              </button>
              {member.status !== 'suspended' && (
                <button
                  type="button"
                  className="btn danger"
                  style={{ textAlign: 'left' }}
                  onClick={async () => {
                    if (!window.confirm(`Suspend ${member.full_name}?`)) return
                    const { error: updateError } = await supabase.from('members').update({ status: 'suspended' }).eq('id', member.id)
                    if (updateError) {
                      toast.error(`Could not suspend: ${updateError.message}`)
                    } else {
                      toast.success(`${member.full_name} suspended.`)
                      load()
                    }
                  }}
                >
                  Suspend
                </button>
              )}
            </div>

            {activePanel === 'points' && (
              <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #f0f0ee' }}>
                <ManualAdjustmentForm member={member} semester={semester} onAdjusted={load} />
              </div>
            )}
            {activePanel === 'role' && (
              <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #f0f0ee' }}>
                <RoleFlip member={member} onChanged={load} />
              </div>
            )}
            {activePanel === 'status' && (
              <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #f0f0ee' }}>
                <StatusChange member={member} onChanged={load} />
              </div>
            )}
            {activePanel === 'threshold' && (
              <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #f0f0ee' }}>
                <ThresholdChange
                  member={member}
                  semester={semester}
                  application={thresholdApp}
                  reviewerId={profile.id}
                  onChanged={load}
                />
              </div>
            )}
{showBipForm && (
              <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #f0f0ee' }}>
                <CreateBipForm
                  member={member}
                  createdBy={profile.id}
                  onClose={() => setShowBipForm(false)}
                  onCreated={() => {
                    setShowBipForm(false)
                    load()
                  }}
                />
              </div>
            )}
          </div>
        </div>

        <div>
          <div className="card">
            <h2>Points &mdash; {semester ? semester.name : 'active semester'}</h2>
            <p className="card-subtitle">Computed from ledger</p>
            <div className="progress-grid">
              {POINT_CATEGORIES.map((c) => {
                const value = categoryTotals[c]
                const required = thresholds[c]
                const pct = required > 0 ? Math.min(100, (value / required) * 100) : 0
                const met = value >= required
                return (
                  <div className="progress-tile" key={c}>
                    <div className="progress-label">{c}</div>
                    <div className="progress-value">{value}</div>
                    <div className="progress-required">of {required} required</div>
                    <div className="progress-bar-track">
                      <div className={`progress-bar-fill ${met ? 'met' : ''}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )
              })}
              {EXTRA_POINT_CATEGORIES.map((c) => (
                <div className="progress-tile" key={c}>
                  <div className="progress-label">{c}</div>
                  <div className="progress-value">{categoryTotals[c]}</div>
                  <div className="progress-required">no threshold</div>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Point ledger &mdash; {semester ? semester.name : 'active semester'}</h2>
              <span className="card-subtitle" style={{ margin: 0 }}>Append-only &middot; all entries</span>
            </div>
            {ledgerRows.length === 0 && <p className="empty-state">No points recorded this semester.</p>}
            {ledgerRows.map((row) => (
              <div className="list-row" key={row.id}>
                <div className={`list-icon ${row.delta >= 0 ? 'ok' : 'bad'}`}>{row.delta >= 0 ? '✓' : '✕'}</div>
                <div className="list-row-body">
                  <div className="list-row-title">{row.events?.name || row.note || row.category}</div>
                  <div className="list-row-sub">
                    <span style={{ textTransform: 'capitalize' }}>{row.category}</span> &middot; {formatDate(row.created_at)}
                  </div>
                </div>
                <div className={`list-row-value ${row.delta >= 0 ? 'pos' : 'neg'}`}>
                  {row.delta >= 0 ? '+' : ''}{row.delta}
                </div>
              </div>
            ))}
          </div>

          <EventsAttendedCard
            semester={semester}
            attendanceRows={eventAttendanceRows}
            completedEvents={completedEvents}
          />

          <div className="card">
            <div className="card-head">
              <h2>Meeting attendance &mdash; {semester ? semester.name : 'active semester'}</h2>
            </div>
            {meetingRows.length === 0 && <p className="empty-state">No meeting attendance this semester.</p>}
            {meetingRows.map((row) => (
              <div className="list-row" key={row.id}>
                <div className="list-row-body">
                  <div className="list-row-title">{formatDate(row.events.starts_at)}</div>
                  <div className="list-row-sub">{row.events.name}</div>
                </div>
                <span className={`status-badge ${row.status}`}>{row.status}</span>
              </div>
            ))}
          </div>

          <div className="card">
            <h2>Brother Improvement Plans</h2>
            {bipRows.length === 0 && <p className="empty-state">No improvement plans on file.</p>}
            {bipRows.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>Requirements</th>
                    <th>Due</th>
                    <th>Status</th>
                    <th>Resolution note</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {bipRows.map((bip) => (
                    <tr key={bip.id}>
                      <td>{bip.description}</td>
                      <td>{bip.requirements}</td>
                      <td>{bip.due_date}</td>
                      <td><span className={`status-badge ${bip.status === 'open' ? 'pending' : bip.status === 'resolved' ? 'active' : 'unexcused'}`}>{bip.status}</span></td>
                      <td>{bip.resolution_note || '-'}</td>
                      <td><BipActions bip={bip} onChanged={load} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
