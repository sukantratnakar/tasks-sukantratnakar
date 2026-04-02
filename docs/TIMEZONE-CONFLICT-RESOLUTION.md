# Timezone & Conflict Resolution Plan

## Overview

This document outlines the timezone handling and conflict resolution strategy for the Task Management System with Calendar Integration.

## User Context

- **Primary User**: Sukant Ratnakar
- **Timezone**: America/Regina (CST/CDT = UTC-6/UTC-5)
- **Calendars**: 3 Google Calendars with potential meetings from different timezones

---

## Timezone Strategy

### 1. Storage Format

| Field | Format | Example |
|-------|--------|---------|
| `meetingDate` | YYYY-MM-DD (local) | `2026-02-12` |
| `meetingTime` | HH:MM (24h, local) | `19:30` |
| Calendar API | ISO 8601 with TZ | `2026-02-12T19:30:00-06:00` |

**Key Principle**: Dates stored without time (YYYY-MM-DD) are ALWAYS interpreted as local time (America/Regina), never UTC.

### 2. Parsing Rules

```javascript
// ❌ WRONG - Creates UTC midnight, shifts day in local time!
new Date('2026-02-12')  // Feb 11, 6 PM in CST!

// ✅ CORRECT - Explicit local date construction
const [y, m, d] = '2026-02-12'.split('-').map(Number);
new Date(y, m - 1, d)  // Feb 12, midnight local
```

### 3. Display Rules

- All times displayed in `America/Regina` timezone
- Use `toLocaleString()` with explicit `timeZone` option
- Format: "Feb 12, 2026 7:30 PM" (user-friendly)

### 4. Comparison Rules

- Convert both times to same reference (local or UTC) before comparing
- Use `getTime()` for millisecond-precision comparison
- Add buffer time for conflict detection (default: 15 minutes)

---

## Conflict Resolution Strategy

### Multi-Calendar Conflict Detection

When creating a meeting, the system:

1. **Fetches busy times** from all 3 calendars
2. **Applies buffer** (15 min before/after)
3. **Flags conflicts** before allowing creation
4. **Creates blocking events** on other calendars after creation

### Conflict Response

```javascript
{
  available: false,
  conflicts: [
    {
      calendar: "Business (Primary)",
      event: {
        summary: "Team Standup",
        start: "2026-02-12T19:00:00-06:00",
        end: "2026-02-12T19:30:00-06:00"
      }
    }
  ]
}
```

### Blocking Events

When a meeting is created on one calendar:
- Other calendars receive "🔒 Blocked: [Meeting Title]"
- Blocked events are marked with `transparency: 'opaque'`
- Extended properties track the original event for cleanup

---

## Edge Cases Handled

### 1. Meeting Invites from Other Timezones

**Scenario**: Someone in EST (UTC-5) sends invite for "3 PM EST"

**Handling**:
- Google Calendar API returns timezone-aware datetime
- System converts to user's timezone for display
- Stored as local time after conversion
- Example: "3 PM EST" → "2 PM CST" → stored as `14:00`

### 2. Daylight Saving Time

**Scenario**: Meeting scheduled during DST transition

**Handling**:
- Use named timezone (`America/Regina`) not fixed offset
- JavaScript/Google handle DST automatically
- Always store with timezone context

### 3. All-Day Events

**Scenario**: All-day event without specific time

**Handling**:
- Stored with date only, no time
- Displayed without time component
- Blocks entire day for conflict checking

### 4. Recurring Meetings

**Scenario**: Weekly recurring meeting

**Handling**:
- Google Calendar expands recurrences
- Each instance checked individually
- Exceptions (single occurrence changes) respected

---

## Implementation Checklist

### Backend (`calendar-integration.js`)
- [x] Use `timezone-utils.js` for all date operations
- [x] Parse calendar API dates with timezone awareness
- [x] Store dates in local format (YYYY-MM-DD + HH:MM)
- [x] Compare times in UTC for conflict detection
- [x] Include timezone in Google Calendar event creation

### Frontend (`index.html`)
- [x] `parseLocalDate()` function for safe date parsing
- [x] `getTimeBoundaries()` for filter calculations
- [x] `meetingInRange()` for time-based filtering
- [x] Display times using `toLocaleString()` with timezone

### Calendar Sync
- [x] Sync preserves timezone from source calendar
- [x] Converted to user timezone for storage/display
- [x] Conflict check spans all 3 calendars

---

## Testing Scenarios

### Test 1: Local Meeting
- Create meeting: Feb 12, 7:30 PM
- Expected: Shows in "This Week", NOT "Tomorrow" (if today is Feb 10)
- Verify: Appears in Google Calendar at 7:30 PM CST

### Test 2: External Invite (Different TZ)
- Receive invite: "3 PM EST on Feb 15"
- Expected: Syncs as "2 PM CST" in task app
- Verify: Time conversion is correct

### Test 3: Conflict Detection
- Existing: Meeting 2-3 PM on Feb 15
- Try to book: 2:30-3:30 PM on Feb 15
- Expected: Conflict warning with 30 min overlap

### Test 4: Cross-Calendar Blocking
- Create meeting on Primary calendar
- Expected: Secondary + Quantraz Canada show blocking events
- Verify: All 3 calendars show busy at same time

---

## Files Modified

- `Tasks/server/timezone-utils.js` - Core timezone utilities
- `Tasks/server/calendar-integration.js` - Calendar sync with TZ handling
- `Tasks/server/sync-server.js` - Server using TZ utilities
- `Tasks/app/index.html` - Frontend with TZ-safe date parsing

---

## Monitoring

Log messages to watch for:
- `🔍 Checking conflicts:` - Shows UTC range being checked
- `📅 Creating meeting:` - Shows parsed local datetime
- `⚠️ Meeting has conflicts:` - Conflict detected
- `🔄 Blocked on [calendar]` - Cross-calendar blocking success

---

*Last Updated: 2026-02-11*
*Timezone: America/Regina (CST)*
