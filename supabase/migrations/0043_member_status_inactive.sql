-- ============================================================================
-- New member status: 'inactive'. A brother who has been approved to step
-- back for a semester. Kept in its own migration because a new enum value
-- can't be used in the same transaction that adds it.
--
-- Like 'suspended', inactive brothers are left out of everything that only
-- looks at status IN ('active', 'probation'): the meeting roll-call sweep in
-- completeEvent.js (no unexcused absences pile up), the leaderboard RPC, and
-- the brother roster. Unlike 'suspended', they can still sign in.
-- ============================================================================

alter type member_status add value if not exists 'inactive';
