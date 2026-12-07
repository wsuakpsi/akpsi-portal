import { getSupabaseClient } from './lib/supabaseClient.js';
import { wrapEboardHandler } from './lib/httpResponse.js';

// Spec 10.1: warn if the current active semester still has scheduled
// events, require explicit confirmation to proceed. The actual is_active
// flip on the previous semester is a DB trigger (migration 0009,
// `semesters_flip_active`) per the spec's own wording — this function only
// inserts the new row with `is_active = true` and lets the trigger do the
// rest, so there's no risk of this Lambda's own insert racing/duplicating
// what the trigger already guarantees.
export async function createSemester(name, startDate, endDate, { confirm = false } = {}) {
  if (!name || !startDate || !endDate) {
    return { success: false, error: 'name, startDate, and endDate are required' };
  }
  const supabase = getSupabaseClient();

  const { data: currentActive, error: activeError } = await supabase
    .from('semesters')
    .select('id, name')
    .eq('is_active', true)
    .maybeSingle();
  if (activeError) return { success: false, error: activeError.message };

  if (currentActive && !confirm) {
    const { count, error: countError } = await supabase
      .from('events')
      .select('id', { count: 'exact', head: true })
      .eq('semester_id', currentActive.id)
      .eq('status', 'scheduled');
    if (countError) return { success: false, error: countError.message };

    if (count > 0) {
      return {
        success: false,
        error: 'active_semester_has_scheduled_events',
        activeSemesterName: currentActive.name,
        scheduledEventsCount: count,
      };
    }
  }

  const { data: inserted, error: insertError } = await supabase
    .from('semesters')
    .insert({ name, start_date: startDate, end_date: endDate, is_active: true })
    .select('id, name, start_date, end_date, is_active')
    .single();
  if (insertError) return { success: false, error: insertError.message };

  const rollover = await rolloverInactiveStatuses(supabase, currentActive?.id ?? null, inserted.name);

  return {
    success: true,
    semester: inserted,
    reactivated: rollover.reactivated,
    madeInactive: rollover.madeInactive,
    inactiveError: rollover.error,
  };
}

// Inactive status lasts one semester. When a new semester starts:
//   1. every inactive brother goes back to active, unless
//   2. they were approved (inactive_requests, migration 0044) to go inactive
//      "next semester" during the semester that just ended. Those brothers
//      are set (or kept) inactive instead.
// Failures here don't undo the semester; they're reported back so E-Board
// can fix statuses by hand from Brother Detail.
async function rolloverInactiveStatuses(supabase, previousSemesterId, newSemesterName) {
  const result = { reactivated: 0, madeInactive: 0 };

  const { data: inactiveMembers, error: inactiveError } = await supabase
    .from('members')
    .select('id')
    .eq('status', 'inactive');
  if (inactiveError) return { ...result, error: inactiveError.message };
  const currentlyInactive = new Set((inactiveMembers || []).map((m) => m.id));

  let requests = [];
  if (previousSemesterId) {
    const { data, error } = await supabase
      .from('inactive_requests')
      .select('id, member_id')
      .eq('semester_id', previousSemesterId)
      .eq('applies_to', 'next')
      .eq('status', 'approved')
      .is('applied_at', null);
    if (error) return { ...result, error: error.message };
    requests = data || [];
  }
  const stayingInactive = new Set(requests.map((r) => r.member_id));

  const notifications = [];

  // 1. Back to active.
  const reactivateIds = [...currentlyInactive].filter((id) => !stayingInactive.has(id));
  if (reactivateIds.length > 0) {
    const { error } = await supabase
      .from('members')
      .update({ status: 'active' })
      .in('id', reactivateIds)
      .eq('status', 'inactive');
    if (error) return { ...result, error: error.message };
    result.reactivated = reactivateIds.length;
    for (const memberId of reactivateIds) {
      notifications.push({
        member_id: memberId,
        title: 'Welcome back',
        body: `${newSemesterName} has started and your status is back to active.`,
      });
    }
  }

  // 2. Approved "next semester" requests.
  if (requests.length > 0) {
    const newlyInactiveIds = [...stayingInactive].filter((id) => !currentlyInactive.has(id));
    if (newlyInactiveIds.length > 0) {
      const { error } = await supabase
        .from('members')
        .update({ status: 'inactive' })
        .in('id', newlyInactiveIds)
        .in('status', ['active', 'probation']);
      if (error) return { ...result, error: error.message };
    }
    result.madeInactive = stayingInactive.size;

    const { error: markError } = await supabase
      .from('inactive_requests')
      .update({ applied_at: new Date().toISOString() })
      .in('id', requests.map((r) => r.id));
    if (markError) return { ...result, error: markError.message };

    for (const memberId of stayingInactive) {
      notifications.push({
        member_id: memberId,
        title: 'You are inactive this semester',
        body: `Your approved inactive request is in effect for ${newSemesterName}. You'll go back to active when the semester after it starts.`,
      });
    }
  }

  if (notifications.length > 0) {
    const { error } = await supabase.from('notifications').insert(notifications);
    if (error) return { ...result, error: `Statuses updated, but notifications failed: ${error.message}` };
  }

  return result;
}

export const handler = wrapEboardHandler(createSemester, (payload) => [
  payload.name,
  payload.startDate,
  payload.endDate,
  { confirm: Boolean(payload.confirm) },
]);
