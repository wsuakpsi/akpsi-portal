// Meeting absence allowance per semester. Up to this many of each is fine;
// only going past either one is a problem worth flagging in red.
export const MAX_EXCUSED_ABSENCES = 2
export const MAX_UNEXCUSED_ABSENCES = 1

export function isOverExcusedLimit(excused) {
  return excused > MAX_EXCUSED_ABSENCES
}

export function isOverUnexcusedLimit(unexcused) {
  return unexcused > MAX_UNEXCUSED_ABSENCES
}

export function isOverAbsenceLimit({ excused = 0, unexcused = 0 }) {
  return isOverExcusedLimit(excused) || isOverUnexcusedLimit(unexcused)
}

// Used all of the allowance without going over: still fine, but worth a
// heads-up so E-Board knows the next absence puts them over.
export function isAtAbsenceLimit({ excused = 0, unexcused = 0 }) {
  return !isOverAbsenceLimit({ excused, unexcused }) &&
    (excused === MAX_EXCUSED_ABSENCES || unexcused === MAX_UNEXCUSED_ABSENCES)
}
