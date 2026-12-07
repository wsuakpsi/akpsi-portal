/**
 * Returns a Map<memberId, { total: number, [category]: number }> summing
 * every points_ledger row for the given semester, grouped by member and
 * category.
 */
import { selectAllRows } from './selectAll.js';

export async function fetchMemberPointTotals(supabase, semesterId) {
  const data = await selectAllRows(() =>
    supabase.from('points_ledger').select('id, member_id, category, delta').eq('semester_id', semesterId),
  );

  const totals = new Map();
  for (const row of data) {
    if (!totals.has(row.member_id)) {
      totals.set(row.member_id, { total: 0 });
    }
    const memberTotals = totals.get(row.member_id);
    memberTotals[row.category] = (memberTotals[row.category] || 0) + row.delta;
    memberTotals.total += row.delta;
  }
  return totals;
}

/**
 * Returns a Map<memberId, { present: number, excused: number, unexcused: number }>
 * counting meeting_attendance rows across the semester's 'meeting' category events.
 */
export async function fetchMeetingAttendanceCounts(supabase, semesterId) {
  const { data: meetingEvents, error: eventsError } = await supabase
    .from('events')
    .select('id')
    .eq('semester_id', semesterId)
    .eq('category', 'meeting');
  if (eventsError) throw eventsError;

  const counts = new Map();
  const eventIds = meetingEvents.map((e) => e.id);
  if (eventIds.length === 0) return counts;

  const data = await selectAllRows(() =>
    supabase.from('meeting_attendance').select('id, member_id, status').in('event_id', eventIds),
  );

  for (const row of data) {
    if (!counts.has(row.member_id)) {
      counts.set(row.member_id, { present: 0, excused: 0, unexcused: 0 });
    }
    counts.get(row.member_id)[row.status] += 1;
  }
  return counts;
}
