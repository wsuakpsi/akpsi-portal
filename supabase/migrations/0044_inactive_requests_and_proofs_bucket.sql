-- ============================================================================
-- 1. inactive_requests: a brother asks E-Board to go inactive, with a reason
--    and mandatory proof. E-Board approves/denies from the Forms page.
--
--    semester_id is the semester that was active when they asked.
--    applies_to says whether they want to go inactive for that semester
--    ('current') or the one after it ('next'). Semesters are only created
--    when they start, so 'next' can't point at a semester row yet:
--    approving a 'current' request sets members.status = 'inactive' right
--    away; approved 'next' requests are applied by createSemester.js when
--    the following semester is created. Inactive lasts one semester:
--    createSemester.js also moves every other inactive brother back to
--    active when a new semester starts.
-- ============================================================================

create table inactive_requests (
  id uuid primary key default uuid_generate_v4(),
  member_id uuid not null references members (id),
  semester_id uuid not null references semesters (id),
  applies_to text not null default 'current' check (applies_to in ('current', 'next')),
  reason text not null check (length(trim(reason)) > 0 and length(reason) <= 2000),
  proof_path text not null check (length(proof_path) > 0),
  status review_status not null default 'pending',
  review_note text check (review_note is null or length(review_note) <= 1000),
  reviewed_by uuid references members (id),
  reviewed_at timestamptz,
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (status = 'pending' and reviewed_by is null and reviewed_at is null)
    or (status in ('approved', 'denied') and reviewed_by is not null and reviewed_at is not null)
  )
);

create index inactive_requests_member_id_idx on inactive_requests (member_id);
create index inactive_requests_semester_id_idx on inactive_requests (semester_id);
create index inactive_requests_reviewed_by_idx on inactive_requests (reviewed_by);

-- One live (pending or approved) request per brother per semester/target,
-- same rule as lower-threshold applications (0011). A denied request can be
-- resubmitted.
create unique index inactive_requests_one_active
  on inactive_requests (member_id, semester_id, applies_to)
  where status in ('pending', 'approved');

alter table inactive_requests enable row level security;

create policy inactive_requests_select on inactive_requests
  for select
  to authenticated
  using (member_id = auth.uid() or get_my_role() = 'eboard');

-- Brothers may only create their own pending, unreviewed rows (same shape
-- as 0024's tightened missing_meeting_forms / LTA policies).
create policy inactive_requests_insert_own on inactive_requests
  for insert
  to authenticated
  with check (
    member_id = auth.uid()
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and applied_at is null
  );

create policy inactive_requests_update_eboard on inactive_requests
  for update
  to authenticated
  using (get_my_role() = 'eboard')
  with check (get_my_role() = 'eboard');

-- ============================================================================
-- 2. proofs storage bucket. Missing-meeting excuses and lower-threshold
--    applications have always uploaded to a `proofs` bucket, but no
--    migration ever created it or gave brothers permission to upload, so
--    excused-absence uploads fail. Create it here (idempotent: does nothing
--    to the bucket's contents if it already exists).
--
--    Private, not public: these are doctor's notes, work schedules, etc.
--    (SECURITY_NOTES.md #3). The app now stores the object path and E-Board
--    opens files through short-lived signed URLs.
--
--    Paths are `<kind>/<member id>/<file>` (missing-meeting, lower-threshold,
--    inactive), so the member id is the second folder.
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('proofs', 'proofs', false)
on conflict (id) do update set public = false;

drop policy if exists proofs_insert_own on storage.objects;
create policy proofs_insert_own on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'proofs' and (storage.foldername(name))[2] = auth.uid()::text);

drop policy if exists proofs_select_own_or_eboard on storage.objects;
create policy proofs_select_own_or_eboard on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'proofs'
    and ((storage.foldername(name))[2] = auth.uid()::text or get_my_role() = 'eboard')
  );
