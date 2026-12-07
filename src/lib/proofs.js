import { supabase } from './supabase'

// Proof files (excuse notes, lower-threshold and inactive-request evidence)
// live in the private `proofs` bucket under `<kind>/<member id>/<file>`;
// storage policies (migration 0044) only let a brother upload under their
// own id, and only the owner or E-Board can read. Rows store the object
// path; viewers get a short-lived signed URL.

const BUCKET = 'proofs'
const SIGNED_URL_SECONDS = 60 * 60

function safeFileName(name) {
  return name.replace(/[^\w.-]+/g, '_').slice(-120) || 'file'
}

export async function uploadProof(kind, memberId, file, prefix = '') {
  const path = `${kind}/${memberId}/${prefix ? `${prefix}-` : ''}${Date.now()}-${safeFileName(file.name)}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file)
  if (error) {
    throw new Error(
      /bucket not found/i.test(error.message)
        ? 'File uploads are not set up yet. Ask E-Board to apply the latest database migration.'
        : error.message
    )
  }
  return path
}

// Older rows stored a full public URL; sentinel values like
// 'legacy:no-proof-on-file' or 'eboard:set-manually' have no file.
export function proofPath(value) {
  if (!value) return null
  if (!value.includes('/')) return null
  if (/^https?:\/\//.test(value)) {
    const match = value.match(/\/object\/(?:public|sign)\/proofs\/([^?]+)/)
    return match ? decodeURIComponent(match[1]) : null
  }
  if (/^[a-z]+:/.test(value)) return null
  return value
}

// Returns { [storedValue]: signedUrl } for every value that points at a file.
export async function signProofUrls(values) {
  const byPath = new Map()
  for (const value of values) {
    const path = proofPath(value)
    if (path) byPath.set(path, value)
  }
  if (byPath.size === 0) return {}
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls([...byPath.keys()], SIGNED_URL_SECONDS)
  if (error) throw error
  const result = {}
  for (const row of data || []) {
    if (row.signedUrl && byPath.has(row.path)) result[byPath.get(row.path)] = row.signedUrl
  }
  return result
}
