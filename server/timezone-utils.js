/**
 * Timezone Utilities for Task/Meeting Management
 * 
 * TIMEZONE STRATEGY:
 * 1. STORAGE: All times stored as ISO 8601 with timezone OR as separate date + time + timezone
 * 2. INTERNAL: All comparisons done in UTC
 * 3. DISPLAY: Always convert to user's local timezone (America/Regina)
 * 4. CALENDAR API: Google Calendar handles TZ - we preserve it
 * 
 * USER TIMEZONE: America/Regina (CST/CDT - UTC-6/UTC-5)
 */

const USER_TIMEZONE = 'America/Regina';

/**
 * Parse a date string safely as LOCAL time (not UTC)
 * Handles: "2026-02-12", "2026-02-12T19:30", "2026-02-12T19:30:00"
 */
function parseLocalDate(dateStr, timeStr = null) {
  if (!dateStr) return null;
  
  // If already has time component
  if (dateStr.includes('T')) {
    // Check if it has timezone info
    if (dateStr.includes('Z') || dateStr.includes('+') || dateStr.includes('-', 10)) {
      // It's already timezone-aware, parse as-is
      return new Date(dateStr);
    }
    // No timezone - treat as local
    const [datePart, timePart] = dateStr.split('T');
    const [year, month, day] = datePart.split('-').map(Number);
    const [hour, minute, second = 0] = timePart.split(':').map(Number);
    return new Date(year, month - 1, day, hour, minute, second);
  }
  
  // Just a date string like "2026-02-12"
  const [year, month, day] = dateStr.split('-').map(Number);
  
  if (timeStr) {
    const [hour, minute] = timeStr.split(':').map(Number);
    return new Date(year, month - 1, day, hour, minute);
  }
  
  return new Date(year, month - 1, day, 0, 0, 0);
}

/**
 * Parse ISO datetime from Google Calendar (timezone-aware)
 * Google returns: "2026-02-12T19:30:00-06:00" or with timeZone field
 */
function parseCalendarDateTime(dateTimeStr, timeZone = null) {
  if (!dateTimeStr) return null;
  
  // Google Calendar datetime is already timezone-aware
  const date = new Date(dateTimeStr);
  
  // If it parsed to Invalid Date, try manual parsing
  if (isNaN(date.getTime())) {
    console.warn('Failed to parse calendar datetime:', dateTimeStr);
    return parseLocalDate(dateTimeStr);
  }
  
  return date;
}

/**
 * Convert a Date to the user's timezone for display
 */
function toUserTimezone(date) {
  if (!date || !(date instanceof Date)) return null;
  
  return new Date(date.toLocaleString('en-US', { timeZone: USER_TIMEZONE }));
}

/**
 * Get date components in user's timezone
 */
function getLocalDateParts(date) {
  if (!date) return null;
  
  const options = { timeZone: USER_TIMEZONE };
  
  return {
    year: parseInt(date.toLocaleString('en-US', { ...options, year: 'numeric' })),
    month: parseInt(date.toLocaleString('en-US', { ...options, month: 'numeric' })),
    day: parseInt(date.toLocaleString('en-US', { ...options, day: 'numeric' })),
    hour: parseInt(date.toLocaleString('en-US', { ...options, hour: 'numeric', hour12: false })),
    minute: parseInt(date.toLocaleString('en-US', { ...options, minute: 'numeric' })),
    weekday: date.toLocaleString('en-US', { ...options, weekday: 'long' }),
    dateStr: date.toLocaleDateString('en-CA', { timeZone: USER_TIMEZONE }), // YYYY-MM-DD
    timeStr: date.toLocaleTimeString('en-US', { ...options, hour12: false, hour: '2-digit', minute: '2-digit' })
  };
}

/**
 * Format date for display in user's timezone
 */
function formatForDisplay(date, options = {}) {
  if (!date) return '';
  
  const defaults = {
    timeZone: USER_TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short'
  };
  
  return date.toLocaleString('en-US', { ...defaults, ...options });
}

/**
 * Get start of day in user's timezone (as UTC timestamp for comparison)
 */
function getStartOfDay(date = new Date()) {
  const parts = getLocalDateParts(date);
  // Create date at midnight in user's timezone
  const localMidnight = new Date(`${parts.dateStr}T00:00:00`);
  return localMidnight;
}

/**
 * Get today/tomorrow/week boundaries in user's timezone
 */
function getTimeBoundaries() {
  const now = new Date();
  const parts = getLocalDateParts(now);
  
  // Today at midnight (local)
  const todayStart = new Date(parts.year, parts.month - 1, parts.day, 0, 0, 0);
  const todayEnd = new Date(parts.year, parts.month - 1, parts.day, 23, 59, 59);
  
  // Tomorrow
  const tomorrowStart = new Date(todayStart);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);
  const tomorrowEnd = new Date(tomorrowStart);
  tomorrowEnd.setHours(23, 59, 59);
  
  // This week (next 7 days)
  const weekEnd = new Date(todayStart);
  weekEnd.setDate(weekEnd.getDate() + 7);
  weekEnd.setHours(23, 59, 59);
  
  // This month
  const monthStart = new Date(parts.year, parts.month - 1, 1, 0, 0, 0);
  const monthEnd = new Date(parts.year, parts.month, 0, 23, 59, 59);
  
  return {
    now,
    today: { start: todayStart, end: todayEnd },
    tomorrow: { start: tomorrowStart, end: tomorrowEnd },
    week: { start: todayStart, end: weekEnd },
    month: { start: monthStart, end: monthEnd }
  };
}

/**
 * Check if a meeting time falls within a time range
 * Handles timezone-aware comparison
 */
function isInTimeRange(meetingDate, meetingTime, range) {
  const meeting = parseLocalDate(meetingDate, meetingTime);
  if (!meeting) return false;
  
  return meeting >= range.start && meeting <= range.end;
}

/**
 * Check for time conflicts between two events
 * Both times should be in the same timezone or UTC
 */
function hasTimeConflict(event1Start, event1End, event2Start, event2End, bufferMinutes = 0) {
  const e1Start = new Date(event1Start).getTime() - bufferMinutes * 60000;
  const e1End = new Date(event1End).getTime() + bufferMinutes * 60000;
  const e2Start = new Date(event2Start).getTime();
  const e2End = new Date(event2End).getTime();
  
  // Events overlap if one starts before the other ends
  return e1Start < e2End && e1End > e2Start;
}

/**
 * Convert meeting date/time to ISO string with timezone for Google Calendar
 */
function toCalendarDateTime(dateStr, timeStr, durationMinutes = 60) {
  const start = parseLocalDate(dateStr, timeStr);
  const end = new Date(start.getTime() + durationMinutes * 60000);
  
  return {
    start: {
      dateTime: start.toISOString(),
      timeZone: USER_TIMEZONE
    },
    end: {
      dateTime: end.toISOString(),
      timeZone: USER_TIMEZONE
    }
  };
}

/**
 * Validate and normalize a meeting time input
 * Returns normalized date/time or error
 */
function validateMeetingTime(dateStr, timeStr, timezone = USER_TIMEZONE) {
  if (!dateStr) {
    return { valid: false, error: 'Date is required' };
  }
  
  // Parse the date
  const meeting = parseLocalDate(dateStr, timeStr);
  if (!meeting || isNaN(meeting.getTime())) {
    return { valid: false, error: 'Invalid date/time format' };
  }
  
  // Check if in the past
  if (meeting < new Date()) {
    return { valid: false, error: 'Meeting time is in the past' };
  }
  
  // Return normalized values
  const parts = getLocalDateParts(meeting);
  return {
    valid: true,
    date: parts.dateStr,
    time: parts.timeStr,
    datetime: meeting,
    iso: meeting.toISOString(),
    display: formatForDisplay(meeting)
  };
}

module.exports = {
  USER_TIMEZONE,
  parseLocalDate,
  parseCalendarDateTime,
  toUserTimezone,
  getLocalDateParts,
  formatForDisplay,
  getStartOfDay,
  getTimeBoundaries,
  isInTimeRange,
  hasTimeConflict,
  toCalendarDateTime,
  validateMeetingTime
};
