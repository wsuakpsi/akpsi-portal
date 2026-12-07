import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { supabase } from '../../../lib/supabase'
import { uploadProof } from '../../../lib/proofs'

const APPLIES_TO_LABEL = {
  current: 'this semester',
  next: 'next semester',
}

function RequestForm({ profile, semester, onClose, onSubmitted }) {
  const [appliesTo, setAppliesTo] = useState('current')
  const [reason, setReason] = useState('')
  const [file, setFile] = useState(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    if (!file) {
      toast.error('Proof is required.')
      return
    }
    setSubmitting(true)
    try {
      const proofPath = await uploadProof('inactive', profile.id, file, semester.id)
      const { error: insertError } = await supabase.from('inactive_requests').insert({
        member_id: profile.id,
        semester_id: semester.id,
        applies_to: appliesTo,
        reason: reason.trim(),
        proof_path: proofPath,
      })
      if (insertError) {
        if (insertError.code === '23505') {
          throw new Error(`You already have a pending or approved request for ${APPLIES_TO_LABEL[appliesTo]}.`)
        }
        throw insertError
      }
      toast.success('Request sent to E-Board.')
      onSubmitted()
    } catch (err) {
      toast.error(`Could not submit request: ${err.message}`)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} style={{ marginTop: '0.75rem' }}>
      <div className="form-field">
        <label htmlFor="inactive_applies_to">Go inactive for</label>
        <select id="inactive_applies_to" value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)}>
          <option value="current">This semester ({semester.name})</option>
          <option value="next">Next semester</option>
        </select>
      </div>
      <div className="form-field">
        <label htmlFor="inactive_reason">Reason</label>
        <textarea
          id="inactive_reason"
          rows={4}
          maxLength={2000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Studying abroad, co-op out of state, medical leave"
          required
        />
      </div>
      <div className="form-field">
        <label htmlFor="inactive_proof">Proof (required)</label>
        <input id="inactive_proof" type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} required />
      </div>
      <p className="note-text">
        E-Board reviews every request. Inactive lasts one semester: you go back to active automatically when the
        next one starts. While inactive you won't be marked absent from meetings or appear on the leaderboard,
        and you can still sign in.
      </p>
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <button type="submit" className="btn" disabled={submitting || !file || !reason.trim()}>
          {submitting ? 'Submitting...' : 'Submit request'}
        </button>
        <button type="button" className="btn secondary" onClick={onClose} disabled={submitting}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export default function InactiveRequestCard({ profile, semester, semesterLoading }) {
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)

  async function load() {
    if (!semester) {
      setRequests([])
      setLoading(false)
      return
    }
    setLoading(true)
    const { data, error } = await supabase
      .from('inactive_requests')
      .select('id, applies_to, reason, status, review_note, created_at')
      .eq('member_id', profile.id)
      .eq('semester_id', semester.id)
      .order('created_at', { ascending: false })
    if (error) toast.error(`Could not load inactive requests: ${error.message}`)
    setRequests(data || [])
    setLoading(false)
  }

  useEffect(() => {
    if (!semesterLoading) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id, semester?.id, semesterLoading])

  const hasLiveRequest = requests.some((r) => r.status === 'pending')
  const canRequest = profile.status !== 'inactive' && !hasLiveRequest

  return (
    <div className="card">
      <h2>Go inactive</h2>
      {(semesterLoading || loading) && <p className="empty-state">Loading...</p>}
      {!semesterLoading && !semester && <p className="empty-state">No active semester.</p>}
      {!semesterLoading && !loading && semester && (
        <>
          {profile.status === 'inactive' && (
            <p className="note-text">
              You're currently inactive. You'll go back to active automatically when the next semester starts.
            </p>
          )}
          {requests.map((r) => (
            <div className="list-item" key={r.id}>
              <div className="meta">
                For {APPLIES_TO_LABEL[r.applies_to]} &middot;{' '}
                <span className={`status-badge ${r.status}`}>
                  {r.status === 'pending' ? 'Pending review' : r.status}
                </span>
              </div>
              <div className="title">{r.reason}</div>
              {r.review_note && <div className="meta">E-Board note: {r.review_note}</div>}
            </div>
          ))}
          {canRequest && !showForm && (
            <button className="btn secondary" onClick={() => setShowForm(true)}>
              Request to go inactive
            </button>
          )}
          {showForm && (
            <RequestForm
              profile={profile}
              semester={semester}
              onClose={() => setShowForm(false)}
              onSubmitted={() => {
                setShowForm(false)
                load()
              }}
            />
          )}
        </>
      )}
    </div>
  )
}
