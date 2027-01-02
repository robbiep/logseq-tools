
const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

const MONTHS_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const WEEKDAYS_FULL = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]

const WEEKDAY_ALIASES: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
}

const MONTH_ALIASES: Record<string, number> = {}
MONTHS_SHORT.forEach((m, i) => {
  MONTH_ALIASES[m.toLowerCase()] = i
})
MONTHS_FULL.forEach((m, i) => {
  MONTH_ALIASES[m.toLowerCase()] = i
})
MONTH_ALIASES.sept = 8

function ordinal(n: number): string {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  switch (n % 10) {
    case 1:
      return `${n}st`
    case 2:
      return `${n}nd`
    case 3:
      return `${n}rd`
    default:
      return `${n}th`
  }
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

const IN_REL_RE =
  /^(?:in\s+|\+)(\d+)\s*(d|day|days|w|wk|wks|week|weeks|m|mo|mos|month|months)$/
const AGO_REL_RE =
  /^(?:-)?(\d+)\s*(d|day|days|w|wk|wks|week|weeks|m|mo|mos|month|months)(?:\s+ago)?$/
const WEEKDAY_RE = /^(?:(next|last|this)\s+)?([a-z]+)$/

function stripOuterBrackets(raw: string): string {
  let clean = (raw || '').trim()
  if (!clean) return ''
  const bracketMatch = clean.match(/^\[\[(.+)\]\]$/)
  if (bracketMatch) {
    clean = bracketMatch[1].trim()
  }
  return clean
}

function parseShortYear(rawYear: string | undefined, fallbackYear: number): number {
  if (!rawYear) return fallbackYear
  const yNum = Number(rawYear)
  return rawYear.length === 2 ? 2000 + yNum : yNum
}

export function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function isSameDay(a: Date | null, b: Date | null): boolean {
  if (!a || !b) return false
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/** Date-fns style tokens understood in Logseq's `preferredDateFormat`; quoted runs are literals. */
const DATE_TOKEN_RE = /'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|do|dd|d|EEEE|EEE|E/g

/**
 * True when `pattern` places the day of month before the month (`dd-MM-yyyy`,
 * `E, dd.MM.yyyy`, `do MMM yyyy`). False for month-first and year-month-day
 * patterns, and when no pattern is given.
 */
export function isDayFirstDateFormat(pattern: string | undefined): boolean {
  const tokens: string[] = (pattern ?? '').match(DATE_TOKEN_RE) ?? []
  const dayIdx = tokens.findIndex((t) => t === 'd' || t === 'dd' || t === 'do')
  const monthIdx = tokens.findIndex((t) => t.startsWith('M'))
  return dayIdx !== -1 && dayIdx < monthIdx
}

function makeValidDate(year: number, monthIdx: number, day: number): Date | null {
  if (year < 1 || year > 9999 || monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) {
    return null
  }
  const d = new Date(year, monthIdx, day)
  if (d.getFullYear() !== year || d.getMonth() !== monthIdx || d.getDate() !== day) {
    return null
  }
  return d
}

export function formatLogseqDate(date: Date, pattern = 'MMM do, yyyy'): string {
  const pat = pattern || 'MMM do, yyyy'
  const y = date.getFullYear()
  const m = date.getMonth()
  const d = date.getDate()
  const dow = date.getDay()

  return pat.replace(DATE_TOKEN_RE, (tok, quoted: string | undefined) => {
    if (quoted !== undefined) return quoted
    switch (tok) {
      case 'yyyy':
        return String(y).padStart(4, '0')
      case 'yy':
        return String(y % 100).padStart(2, '0')
      case 'MMMM':
        return MONTHS_FULL[m]
      case 'MMM':
        return MONTHS_SHORT[m]
      case 'MM':
        return pad2(m + 1)
      case 'M':
        return String(m + 1)
      case 'do':
        return ordinal(d)
      case 'dd':
        return pad2(d)
      case 'd':
        return String(d)
      case 'EEEE':
        return WEEKDAYS_FULL[dow]
      case 'EEE':
      case 'E':
        return WEEKDAYS_SHORT[dow]
      default:
        return tok
    }
  })
}

export function formatJournalDateLink(date: Date, pattern = 'MMM do, yyyy'): string {
  return `[[${formatLogseqDate(date, pattern)}]]`
}

/**
 * Format a Date as a plaintext date + time string without [[page]] brackets,
 * using Logseq's `preferredDateFormat` for the date portion and 24-hour HH:mm for time.
 */
export function formatTimestamp(date: Date, pattern = 'MMM do, yyyy'): string {
  const datePart = formatLogseqDate(date, pattern)
  const timePart = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  return `${datePart} ${timePart}`
}

/** `formatTimestamp` with seconds (`HH:mm:ss`), for comments; read back by `parseTimestamp`. */
export function formatTimestampWithSeconds(date: Date, pattern = 'MMM do, yyyy'): string {
  return `${formatTimestamp(date, pattern)}:${pad2(date.getSeconds())}`
}

/**
 * Parse a plaintext date+time timestamp (or date-only expression) into a local Date.
 * Supports 24h (`16:24`, `16:24:19`), 12h (`4:24 PM`), and ISO (`2026-11-25T16:24:19`) formats.
 * `dateFormat` is forwarded to {@link parsePlaintextDate} for the date portion.
 */
export function parseTimestamp(
  input: string | null | undefined,
  referenceDate: Date = new Date(),
  dateFormat?: string
): Date | null {
  if (!input) return null
  const clean = stripOuterBrackets(input)
  if (!clean) return null

  const isoDateTimeMatch = clean.match(
    /^(\d{4})[-/._](\d{1,2})[-/._](\d{1,2})[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i
  )
  if (isoDateTimeMatch) {
    if (isoDateTimeMatch[7]) {
      const parsed = new Date(clean)
      if (!Number.isNaN(parsed.getTime())) return parsed
    }
    const base = makeValidDate(
      Number(isoDateTimeMatch[1]),
      Number(isoDateTimeMatch[2]) - 1,
      Number(isoDateTimeMatch[3])
    )
    if (!base) return null
    const h = Number(isoDateTimeMatch[4])
    const m = Number(isoDateTimeMatch[5])
    const s = Number(isoDateTimeMatch[6] || 0)
    if (h > 23 || m > 59 || s > 59) return null
    return new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m, s)
  }

  const suffixMatch = clean.match(
    /^(.*?)(?:,\s*|\s+(?:at\s+|@\s*)?)(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i
  )
  if (suffixMatch && suffixMatch[1].trim()) {
    const datePart = suffixMatch[1].trim()
    let h = Number(suffixMatch[2])
    const m = Number(suffixMatch[3])
    const s = Number(suffixMatch[4] || 0)
    const ampm = suffixMatch[5]?.toLowerCase()

    if (ampm) {
      if (h < 1 || h > 12 || m > 59 || s > 59) return null
      if (ampm === 'am') {
        if (h === 12) h = 0
      } else if (h < 12) {
        h += 12
      }
    } else if (h > 23 || m > 59 || s > 59) {
      return null
    }

    const baseDate = parsePlaintextDate(datePart, referenceDate, dateFormat)
    if (baseDate) {
      return new Date(
        baseDate.getFullYear(),
        baseDate.getMonth(),
        baseDate.getDate(),
        h,
        m,
        s
      )
    }
  }

  return parsePlaintextDate(clean, referenceDate, dateFormat)
}

/** A local calendar day with an optional time of day. */
export interface EntityDateTime {
  /** The local moment, for comparing; local midnight without a time. */
  date: Date
  hasTime: boolean
  /**
   * The time as written, 24h `HH:mm`; unset without one. Always show and store this, not `date`'s
   * clock: a time skipped when daylight saving starts (`02:30`) doesn't exist there, so `date` is an
   * hour later.
   */
  time?: string
}

/** `14:00`, `9:30`, `14:00:30`, `2:30 PM`, `2pm`; an hour alone (`14`) is not a time. */
const TIME_SOURCE = String.raw`(\d{1,2})(?::(\d{2})(?::\d{2})?\s*(am|pm)?|\s*(am|pm))`
const TIME_RE = new RegExp(`^${TIME_SOURCE}$`, 'i')
/** `<date> <time>`, optionally joined by `,`, `at`, `@`, or an ISO `T`. */
const DATE_THEN_TIME_RE = new RegExp(
  String.raw`^(.*?\S)(?:\s*,\s*|\s+(?:at\s+|@\s*)?|T(?=\d))(${TIME_SOURCE})$`,
  'i'
)
/** A leading `[[<date>]]` (or `#[[<date>]]`) link and whatever follows it. */
const LEADING_DATE_LINK_RE = /^#?\[\[([^[\]]+)\]\](.*)$/

/** Hours and minutes of a 24h or 12h time of day, or null when `raw` is anything else. */
export function parseTimeOfDay(raw: string | null | undefined): { hours: number; minutes: number } | null {
  const match = (raw ?? '').trim().match(TIME_RE)
  if (!match) return null
  let hours = Number(match[1])
  const minutes = Number(match[2] ?? 0)
  const meridiem = (match[3] ?? match[4])?.toLowerCase()
  if (minutes > 59) return null
  if (meridiem) {
    if (hours < 1 || hours > 12) return null
    hours = (hours % 12) + (meridiem === 'pm' ? 12 : 0)
  } else if (hours > 23) {
    return null
  }
  return { hours, minutes }
}

/** `day` at a time of day, `time` written as `HH:mm`. */
export function atTimeOfDay(day: Date, { hours, minutes }: { hours: number; minutes: number }): EntityDateTime {
  return {
    date: new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes),
    hasTime: true,
    time: `${pad2(hours)}:${pad2(minutes)}`,
  }
}

/** `day` at the time of `current`; date-only when `current` has none. */
export function entityDateOnDay(day: Date, current: EntityDateTime | null): EntityDateTime {
  const time = parseTimeOfDay(current?.time)
  return time ? atTimeOfDay(day, time) : { date: startOfLocalDay(day), hasTime: false }
}

/**
 * Parse a built-in Task/Project date (`scheduled`, `due`, `start-date`, `target-date`): any
 * {@link parsePlaintextDate} expression, optionally followed by a 24h or 12h time
 * (`[[Dec 28th, 2026]] 14:00`, `tomorrow 9am`, `+3d 10:00`). A time alone means that time on the
 * reference day. Null when either part is invalid. Seconds are ignored.
 */
export function parseEntityDateTime(
  raw: string | null | undefined,
  referenceDate: Date = new Date(),
  dateFormat?: string
): EntityDateTime | null {
  const text = unwrapEntityDate(raw)
  if (!text) return null
  const day = parsePlaintextDate(text, referenceDate, dateFormat)
  if (day) return { date: day, hasTime: false }
  const timeOnly = parseTimeOfDay(text)
  if (timeOnly) return atTimeOfDay(referenceDate, timeOnly)
  const match = text.match(DATE_THEN_TIME_RE)
  const time = match && parseTimeOfDay(match[2])
  const timedDay = time && parsePlaintextDate(match[1], referenceDate, dateFormat)
  return timedDay ? atTimeOfDay(timedDay, time) : null
}

/**
 * A stored built-in date without its journal link brackets: `[[<date>]]` → `<date>` and
 * `[[<date>]] 2pm` → `<date> 14:00` (the time as 24h `HH:mm`). The form records are hydrated with.
 * Text after the link that is not a time is kept as written, brackets included.
 */
export function unwrapEntityDate(raw: string | null | undefined): string {
  const text = (raw ?? '').trim()
  const match = text.match(LEADING_DATE_LINK_RE)
  if (!match) return text
  const day = match[1].trim()
  const rest = match[2].trim()
  if (!rest) return day
  const time = parseTimeOfDay(rest)
  return time ? `${day} ${pad2(time.hours)}:${pad2(time.minutes)}` : text
}

/**
 * The Block 1 value of a built-in date: `[[<Journal Date>]]`, or `[[<Journal Date>]] HH:mm` when
 * timed. The time stays outside the link, so the value still links to the journal page.
 */
export function formatEntityDateLink(value: EntityDateTime, pattern = 'MMM do, yyyy'): string {
  const link = formatJournalDateLink(value.date, pattern)
  return value.time ? `${link} ${value.time}` : link
}

/**
 * Parse a date expression (relative words, numeric or month-name dates, with or
 * without `[[...]]`) into a local Date, or null when unrecognized.
 *
 * Numeric `a-b[-year]` dates (separators `-` `/` `.` `_`) are ambiguous when both
 * parts are <= 12. Pass the graph's `preferredDateFormat` as `dateFormat` so they
 * are read in the same order they were written; without it they are month-first.
 * A part > 12 is always taken as the day. Year-first dates are always year-month-day.
 */
export function parsePlaintextDate(
  input: string | null | undefined,
  referenceDate: Date = new Date(),
  dateFormat?: string
): Date | null {
  if (!input) return null
  const clean = stripOuterBrackets(input)
  if (!clean) return null

  const ref = startOfLocalDay(referenceDate)
  const lower = clean.toLowerCase().replace(/\s+/g, ' ')

  if (lower === 'today' || lower === 'tod' || lower === 'now') {
    return ref
  }
  if (lower === 'tomorrow' || lower === 'tom' || lower === 'tmr') {
    return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1)
  }
  if (lower === 'yesterday' || lower === 'yest') {
    return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 1)
  }

  const inRelMatch = lower.match(IN_REL_RE)
  if (inRelMatch) {
    const n = Number(inRelMatch[1])
    const unit = inRelMatch[2][0]
    if (unit === 'd') return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + n)
    if (unit === 'w') return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + n * 7)
    if (unit === 'm') return new Date(ref.getFullYear(), ref.getMonth() + n, ref.getDate())
  }

  const agoRelMatch = lower.match(AGO_REL_RE)
  if (agoRelMatch && (lower.startsWith('-') || lower.endsWith('ago'))) {
    const n = Number(agoRelMatch[1])
    const unit = agoRelMatch[2][0]
    if (unit === 'd') return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - n)
    if (unit === 'w') return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - n * 7)
    if (unit === 'm') return new Date(ref.getFullYear(), ref.getMonth() - n, ref.getDate())
  }

  const wdMatch = lower.match(WEEKDAY_RE)
  if (wdMatch && wdMatch[2] in WEEKDAY_ALIASES) {
    const targetDow = WEEKDAY_ALIASES[wdMatch[2]]
    const curDow = ref.getDay()
    let delta = targetDow - curDow
    if (wdMatch[1] === 'last') {
      if (delta >= 0) delta -= 7
    } else if (wdMatch[1] === 'next') {
      if (delta <= 0) delta += 7
    } else {
      if (delta < 0) delta += 7
    }
    return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + delta)
  }

  const withoutWeekday = clean.replace(
    /^(?:sun|sunday|mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday),?\s+/i,
    ''
  )

  const isoMatch = withoutWeekday.match(/^(\d{4})[-/._](\d{1,2})[-/._](\d{1,2})$/)
  if (isoMatch) {
    return makeValidDate(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
  }

  const numericMatch = withoutWeekday.match(
    /^(\d{1,2})[-/._](\d{1,2})(?:[-/._](\d{2,4}))?$/
  )
  if (numericMatch) {
    const a = Number(numericMatch[1])
    const b = Number(numericMatch[2])
    const year = parseShortYear(numericMatch[3], ref.getFullYear())
    const dayFirst = a > 12 || (b <= 12 && isDayFirstDateFormat(dateFormat))
    return dayFirst ? makeValidDate(year, b - 1, a) : makeValidDate(year, a - 1, b)
  }

  const monthFirstMatch = withoutWeekday.match(
    /^([a-zA-Z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{2,4}))?$/
  )
  if (monthFirstMatch) {
    const mIdx = MONTH_ALIASES[monthFirstMatch[1].toLowerCase()]
    if (mIdx !== undefined) {
      const day = Number(monthFirstMatch[2])
      const year = parseShortYear(monthFirstMatch[3], ref.getFullYear())
      return makeValidDate(year, mIdx, day)
    }
  }

  const dayFirstMatch = withoutWeekday.match(
    /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-zA-Z]+)(?:,?\s+(\d{2,4}))?$/
  )
  if (dayFirstMatch) {
    const mIdx = MONTH_ALIASES[dayFirstMatch[2].toLowerCase()]
    if (mIdx !== undefined) {
      const day = Number(dayFirstMatch[1])
      const year = parseShortYear(dayFirstMatch[3], ref.getFullYear())
      return makeValidDate(year, mIdx, day)
    }
  }

  return null
}

/**
 * Parse the Org timestamp of a `SCHEDULED:` / `DEADLINE:` line: `<2026-12-28 Mon>`, optionally with
 * a time (`<2026-12-28 Mon 14:00>`). Repeaters (`.+1d`) are ignored, an invalid time leaves the date.
 */
export function parseOrgScheduleTimestamp(raw: string): EntityDateTime | null {
  const match = raw.match(/<(\d{4})-(\d{2})-(\d{2})(?:\s+([^>]+))?>/)
  if (!match) return null
  const day = makeValidDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  if (!day) return null
  const time = parseTimeOfDay(match[4]?.match(/(?:^|\s)(\d{1,2}:\d{2})(?=\s|-|$)/)?.[1])
  return time ? atTimeOfDay(day, time) : { date: day, hasTime: false }
}

export function normalizeLogseqStartOfWeek(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    const n = Math.floor(val)
    if (n >= 0 && n <= 6) {
      return (n + 1) % 7
    }
  }
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase()
    if (lower in WEEKDAY_ALIASES) {
      return WEEKDAY_ALIASES[lower]
    }
    const asNum = Number(lower)
    if (Number.isFinite(asNum) && asNum >= 0 && asNum <= 6) {
      return (Math.floor(asNum) + 1) % 7
    }
  }
  return 0
}

export function getWeekdayShortHeaders(startOfWeek = 0): string[] {
  const start = ((startOfWeek % 7) + 7) % 7
  return Array.from({ length: 7 }, (_, i) => WEEKDAYS_SHORT[(start + i) % 7].slice(0, 2))
}

export function getMonthTitle(year: number, monthIdx: number): string {
  return `${MONTHS_FULL[monthIdx]} ${year}`
}

export function getMonthCalendarGrid(
  year: number,
  monthIdx: number,
  startOfWeek = 0
): Array<{ date: Date; inCurrentMonth: boolean }> {
  const start = ((startOfWeek % 7) + 7) % 7
  const firstDay = new Date(year, monthIdx, 1)
  const firstDow = firstDay.getDay()
  const leading = (firstDow - start + 7) % 7

  const grid: Array<{ date: Date; inCurrentMonth: boolean }> = []
  for (let i = 0; i < 42; i++) {
    const d = new Date(year, monthIdx, 1 - leading + i)
    grid.push({
      date: d,
      inCurrentMonth: d.getMonth() === monthIdx && d.getFullYear() === year,
    })
  }
  return grid
}

/**
 * Whether an open Task/Project's delivery date has passed: a date-only value from the day after it,
 * a timed one once its minute is over (`09:00` from 09:01).
 */
export function isDateOverdue(
  rawDate: string | null | undefined,
  closed: boolean,
  now: Date = new Date(),
  dateFormat?: string
): boolean {
  if (closed) return false
  const parsed = parseEntityDateTime(rawDate, now, dateFormat)
  if (!parsed) return false
  const current = parsed.hasTime
    ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes())
    : startOfLocalDay(now)
  return parsed.date.getTime() < current.getTime()
}

/** Same calendar day as `today`, whatever the time. */
export function isDateToday(
  rawDate: string | null | undefined,
  today: Date = new Date(),
  dateFormat?: string
): boolean {
  return isSameDay(parseEntityDateTime(rawDate, today, dateFormat)?.date ?? null, today)
}

/** On a later calendar day than `today`, whatever the time. */
export function isDateUpcoming(
  rawDate: string | null | undefined,
  today: Date = new Date(),
  dateFormat?: string
): boolean {
  const parsed = parseEntityDateTime(rawDate, today, dateFormat)
  if (!parsed) return false
  return startOfLocalDay(parsed.date).getTime() > startOfLocalDay(today).getTime()
}

/** Short display of a date-only value (custom `date` properties); see `formatEntityDateDisplay`. */
export function formatShortDateDisplay(
  rawDate: string | null | undefined,
  today: Date = new Date(),
  dateFormat?: string
): string {
  if (!rawDate) return ''
  const parsed = parsePlaintextDate(rawDate, today, dateFormat)
  if (!parsed) return stripOuterBrackets(rawDate)
  const todayStart = startOfLocalDay(today)
  const parsedStart = startOfLocalDay(parsed)
  const diffDays = Math.round(
    (parsedStart.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24)
  )
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Tomorrow'
  if (diffDays === -1) return 'Yesterday'
  if (parsed.getFullYear() === today.getFullYear()) {
    return `${MONTHS_SHORT[parsed.getMonth()]} ${parsed.getDate()}`
  }
  return `${MONTHS_SHORT[parsed.getMonth()]} ${parsed.getDate()}, ${parsed.getFullYear()}`
}

/**
 * Short display of a built-in date: `formatShortDateDisplay`, plus the 24h time when it has one
 * (`Today 14:00`, `Dec 28, 14:00`, `Dec 28, 2027 14:00`). `omitYear` leaves the year out.
 */
export function formatEntityDateDisplay(
  rawDate: string | null | undefined,
  today: Date = new Date(),
  dateFormat?: string,
  opts: { omitYear?: boolean } = {}
): string {
  const parsed = parseEntityDateTime(rawDate, today, dateFormat)
  if (!parsed) return unwrapEntityDate(rawDate)
  const { date, time } = parsed
  const day = formatShortDateDisplay(formatLogseqDate(date, 'yyyy-MM-dd'), today)
  const yearSuffix = `, ${date.getFullYear()}`
  const hasYear = day.endsWith(yearSuffix)
  const showYear = hasYear && !opts.omitYear
  const shown = hasYear && !showYear ? day.slice(0, -yearSuffix.length) : day
  if (!time) return shown
  // A comma only after a bare month and day: `Dec 28, 14:00`, `Dec 28, 2027 14:00`, `Today 14:00`.
  const separator = !showYear && /\d$/.test(shown) ? ', ' : ' '
  return `${shown}${separator}${time}`
}

/**
 * Sort key of a built-in date (`null` when empty or unparseable): by calendar day, and within a day
 * date-only values before timed ones, those by time. The 1ms offset puts a date-only value ahead of
 * `00:00` on its day yet after `23:59` on the day before.
 */
export function entityDateSortKey(
  rawDate: string | null | undefined,
  today: Date = new Date(),
  dateFormat?: string
): number | null {
  const parsed = parseEntityDateTime(rawDate, today, dateFormat)
  if (!parsed) return null
  return parsed.hasTime ? parsed.date.getTime() : parsed.date.getTime() - 1
}

/** Ascending `entityDateSortKey` order, empty values last. */
export function compareDatesAsc(
  aRaw: string | null | undefined,
  bRaw: string | null | undefined,
  today: Date = new Date(),
  dateFormat?: string
): number {
  const a = entityDateSortKey(aRaw, today, dateFormat)
  const b = entityDateSortKey(bRaw, today, dateFormat)
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  return a - b
}

export function compareTimestampsWithNullsLast(
  aRaw: string | null | undefined,
  bRaw: string | null | undefined,
  dir: number,
  referenceDate: Date = new Date(),
  dateFormat?: string
): number {
  const a = parseTimestamp(aRaw, referenceDate, dateFormat)
  const b = parseTimestamp(bRaw, referenceDate, dateFormat)
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  return dir * (a.getTime() - b.getTime())
}

export function formatShortTimestampDisplay(
  rawTimestamp: string | null | undefined,
  now: Date = new Date(),
  dateFormat?: string
): string {
  if (!rawTimestamp) return ''
  const parsed = parseTimestamp(rawTimestamp, now, dateFormat)
  if (!parsed) return stripOuterBrackets(rawTimestamp)
  const timePart = `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`
  const todayStart = startOfLocalDay(now)
  const parsedStart = startOfLocalDay(parsed)
  const diffDays = Math.round(
    (parsedStart.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24)
  )
  if (diffDays === 0) return `Today ${timePart}`
  if (diffDays === 1) return `Tomorrow ${timePart}`
  if (diffDays === -1) return `Yesterday ${timePart}`
  if (parsed.getFullYear() === now.getFullYear()) {
    return `${MONTHS_SHORT[parsed.getMonth()]} ${parsed.getDate()}, ${timePart}`
  }
  return `${MONTHS_SHORT[parsed.getMonth()]} ${parsed.getDate()}, ${parsed.getFullYear()} ${timePart}`
}

/**
 * `formatShortTimestampDisplay` without the time (RED-14 compact List row timestamp): `Today`,
 * `Yesterday`, `Tomorrow`, `Dec 1`, or `Dec 1, 2025` outside the current year. An unparseable
 * value is returned as is (outer brackets stripped), like the full form.
 */
export function formatShortTimestampDateDisplay(
  rawTimestamp: string | null | undefined,
  now: Date = new Date(),
  dateFormat?: string
): string {
  if (!rawTimestamp) return ''
  const parsed = parseTimestamp(rawTimestamp, now, dateFormat)
  if (!parsed) return stripOuterBrackets(rawTimestamp)
  const diffDays = Math.round(
    (startOfLocalDay(parsed).getTime() - startOfLocalDay(now).getTime()) / (1000 * 60 * 60 * 24)
  )
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Tomorrow'
  if (diffDays === -1) return 'Yesterday'
  const day = `${MONTHS_SHORT[parsed.getMonth()]} ${parsed.getDate()}`
  return parsed.getFullYear() === now.getFullYear() ? day : `${day}, ${parsed.getFullYear()}`
}
