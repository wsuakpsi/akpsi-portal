import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { supabase } from '../../../lib/supabase'
import { formatDateTime, getActiveSemester } from '../lib/queries'

const MEETING_STATUSES = ['present', 'excused', 'unexcused']

const EXCUSE_LABELS = {
  pending: 'Excuse pending review',
  approved: 'Excuse approved',
  denied: 'Excuse denied',
}
import Topbar from '../components/Topbar'
import { BrotherPageSkeleton } from '../../../components/Skeleton'
import { isOverExcusedLimit, isOverUnexcusedLimit } from '../../../lib/absences'

function ExcuseForm({ event, onClose, onSubmitted }) {
  const [reason, setReason] = useState('')
  const [file, setFile] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setSubmitting(true)
    try {
      let proofUrl = null
      if (file) {
        const path = `missing-meeting/${event.member_id}/${event.event_id}-${Date.now()}-${file.name}`
        const { error: uploadError } = await supabase.storage.from('proofs').upload(path, file)
        if (uploadError) throw uploadError
        const { data: publicUrlData } = supabase.storage.from('proofs').getPublicUrl(path)
        proofUrl = publicUrlData.publicUrl
      }

      const { error: insertError } = await supabase.from('missing_meeting_forms').insert({
        member_id: event.member_id,
        event_id: event.event_id,
        reason,
        proof_url: proofUrl,
      })
      if (insertError) throw insertError

      toast.success('Excuse form submitted.')
      onSubmitted()
    } catch (err) {
      toast.error(`Could not submit excuse form: ${err.message}`)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="card">
      <h2>Request excusal</h2>
      <form onSubmit={handleSubmit}>
        <div className="form-field">
          <label htmlFor="reason">Reason</label>
          <textarea
            id="reason"
            rows={4}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
        </div>
        <div className="form-field">
          <label htmlFor="proof">Proof (optional)</label>
          <input id="proof" type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button type="submit" className="btn" disabled={submitting}>
            {submitting ? 'Submitting...' : 'Submit'}
          </button>
          <button type="button" className="btn secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  )
}

export default function Attendance({ profile }) {
  const [tab, setTab] = useState('events')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [eventAttendance, setEventAttendance] = useState([])
  const [meetingAttendance, setMeetingAttendance] = useState([])
  const [upcomingMeetings, setUpcomingMeetings] = useState([])
  // event_id -> status of the brother's most recent excuse form for it
  const [formsByEvent, setFormsByEvent] = useState({})
  const [semester, setSemester] = useState(null)
  const [meetingFilter, setMeetingFilter] = useState('all') // 'all' | one of MEETING_STATUSES
  const [excuseTarget, setExcuseTarget] = useState(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const excuseFormRef = useRef(null)

  // The form renders below the meeting lists, so bring it into view when it
  // opens (and again once loading finishes, since the layout shifts then).
  useEffect(() => {
    if (!excuseTarget || loading) return
    excuseFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [excuseTarget, loading])

  // Deep link from the Events pages: /brother/attendance?excuse=<eventId>
  // opens the excuse form for that event (meeting or required event).
  useEffect(() => {
    const eventId = searchParams.get('excuse')
    if (!eventId) return
    setTab('meetings')
    setExcuseTarget({ event_id: eventId, member_id: profile.id })
    setSearchParams({}, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const now = new Date().toISOString()
      const [activeSemester, attendanceRes, meetingRes, formsRes, upcomingRes] = await Promise.all([
        getActiveSemester(),
        supabase
          .from('attendance')
          .select('*, events(*)')
          .eq('member_id', profile.id),
        supabase
          .from('meeting_attendance')
          .select('*, events(*)')
          .eq('member_id', profile.id),
        supabase
          .from('missing_meeting_forms')
          .select('event_id, status, created_at')
          .eq('member_id', profile.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('events')
          .select('*')
          .eq('category', 'meeting')
          .gt('starts_at', now)
          .order('starts_at', { ascending: true }),
      ])

      if (attendanceRes.error) throw attendanceRes.error
      if (meetingRes.error) throw meetingRes.error
      if (formsRes.error) throw formsRes.error
      if (upcomingRes.error) throw upcomingRes.error

      const sortByStartsDesc = (rows) =>
        [...rows]
          .filter((r) => r.events)
          .sort((a, b) => new Date(b.events.starts_at) - new Date(a.events.starts_at))

      // Ordered oldest-first, so the latest form for each event wins.
      // Voided forms (event cancelled) don't count as an open excuse.
      const formMap = {}
      for (const f of formsRes.data) {
        if (f.status === 'voided') continue
        formMap[f.event_id] = f.status
      }

      setSemester(activeSemester)
      setEventAttendance(sortByStartsDesc(attendanceRes.data))
      setMeetingAttendance(sortByStartsDesc(meetingRes.data))
      setUpcomingMeetings(upcomingRes.data || [])
      setFormsByEvent(formMap)
    } catch (err) {
      setError(err.message)
      toast.error(`Could not load attendance: ${err.message}`)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id])

  const semesterMeetings = semester
    ? meetingAttendance.filter((row) => row.events.semester_id === semester.id)
    : meetingAttendance
  const meetingCounts = Object.fromEntries(MEETING_STATUSES.map((s) => [s, 0]))
  for (const row of semesterMeetings) {
    if (row.status in meetingCounts) meetingCounts[row.status] += 1
  }
  const filteredMeetings =
    meetingFilter === 'all' ? meetingAttendance : meetingAttendance.filter((row) => row.status === meetingFilter)

  return (
    <div>
      <Topbar profile={profile}>
        <div className="topbar-title">Attendance</div>
      </Topbar>
      <div className="page">
      {loading && <BrotherPageSkeleton variant="list" />}
      {error && <p className="error-text" role="alert">{error}</p>}

      {!loading && (
      <div className="tabs" role="tablist" aria-label="Attendance type">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'events'}
          className={`tab ${tab === 'events' ? 'active' : ''}`}
          onClick={() => {
            setTab('events')
            setExcuseTarget(null)
          }}
        >
          Events
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'meetings'}
          className={`tab ${tab === 'meetings' ? 'active' : ''}`}
          onClick={() => {
            setTab('meetings')
            setExcuseTarget(null)
          }}
        >
          Meetings
          {meetingCounts.unexcused > 0 && (
            <span
              className={`tab-count ${isOverUnexcusedLimit(meetingCounts.unexcused) ? 'over-limit' : ''}`}
              aria-label={`${meetingCounts.unexcused} unexcused`}
            >
              {meetingCounts.unexcused}
            </span>
          )}
        </button>
      </div>
      )}

      {!loading && tab === 'events' && (
        <div className="card">
          {eventAttendance.length === 0 && <p className="empty-state">No attendance records yet.</p>}
          {eventAttendance.map((row) => (
            <div className="list-item" key={row.id}>
              <div className="title">{row.events.name}</div>
              <div className="meta">{formatDateTime(row.events.starts_at)}</div>
              <div style={{ marginTop: '0.35rem' }}>
                <span className="status-badge attended">Attended</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && tab === 'meetings' && (
        <>
          <p className="section-head">{semester ? semester.name : 'All time'} — meeting record</p>
          <div className="meeting-summary" role="group" aria-label="Filter past meetings by status">
            {MEETING_STATUSES.map((status) => (
              <button
                key={status}
                type="button"
                className={`meeting-summary-tile ${status} ${
                  (status === 'excused' && isOverExcusedLimit(meetingCounts.excused)) ||
                  (status === 'unexcused' && isOverUnexcusedLimit(meetingCounts.unexcused))
                    ? 'over-limit'
                    : ''
                } ${meetingFilter === status ? 'active' : ''}`}
                aria-pressed={meetingFilter === status}
                onClick={() => setMeetingFilter(meetingFilter === status ? 'all' : status)}
              >
                <span className="meeting-summary-count">{meetingCounts[status]}</span>
                <span className="meeting-summary-label">{status}</span>
              </button>
            ))}
          </div>
          {meetingCounts.unexcused > 0 && (
            <p className="note-text meeting-summary-note">
              Missed a meeting for a valid reason? Tap "Request excusal" on it below and E-Board will review it.
            </p>
          )}

          {upcomingMeetings.length > 0 && (
            <>
              <p className="section-head">Upcoming — submit excuse in advance</p>
              <div className="card">
                {upcomingMeetings.map((event) => (
                  <div className="list-item" key={event.id}>
                    <div className="title">{event.name}</div>
                    <div className="meta">{formatDateTime(event.starts_at)}</div>
                    <div style={{ marginTop: '0.35rem' }}>
                      {formsByEvent[event.id] ? (
                        <span className="status-badge pending">Excuse submitted</span>
                      ) : (
                        <button
                          className="btn secondary"
                          onClick={() =>
                            setExcuseTarget({ event_id: event.id, member_id: profile.id })
                          }
                        >
                          Submit excuse form
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="section-head-row">
            <p className="section-head">
              Past meetings{meetingFilter !== 'all' && <> &middot; {meetingFilter}</>}
            </p>
            {meetingFilter !== 'all' && (
              <button type="button" className="link-button" onClick={() => setMeetingFilter('all')}>
                Show all
              </button>
            )}
          </div>
          <div className="card">
            {filteredMeetings.length === 0 && (
              <p className="empty-state">
                {meetingFilter === 'all' ? 'No meeting records yet.' : `No ${meetingFilter} meetings.`}
              </p>
            )}
            {filteredMeetings.map((row) => {
              const excuseStatus = formsByEvent[row.event_id]
              return (
                <div className="list-item" key={row.id}>
                  <div className="title">{row.events.name}</div>
                  <div className="meta">{formatDateTime(row.events.starts_at)}</div>
                  <div className="meeting-row-badges">
                    <span className={`status-badge ${row.status}`}>{row.status}</span>
                    {excuseStatus && row.status !== 'present' && (
                      <span className={`status-badge ${excuseStatus}`}>{EXCUSE_LABELS[excuseStatus]}</span>
                    )}
                    {row.status === 'unexcused' && !excuseStatus && (
                      <button
                        type="button"
                        className="btn secondary small"
                        onClick={() => setExcuseTarget({ event_id: row.event_id, member_id: profile.id })}
                      >
                        Request excusal
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {excuseTarget && (
        <div ref={excuseFormRef}>
          <ExcuseForm
            event={excuseTarget}
            onClose={() => setExcuseTarget(null)}
            onSubmitted={() => {
              setExcuseTarget(null)
              load()
            }}
          />
        </div>
      )}
      </div>
    </div>
  )
}
