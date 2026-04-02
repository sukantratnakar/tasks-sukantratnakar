#!/usr/bin/env node
/**
 * Calendar Integration for Task App
 * Bi-directional sync between Google Calendar and Tasks
 * Uses calendar-sync.mjs for conflict resolution across 3 calendars
 * 
 * TIMEZONE HANDLING:
 * - All internal comparisons in UTC
 * - Storage: ISO 8601 or YYYY-MM-DD + HH:MM with explicit timezone
 * - Display: Always in America/Regina (user's timezone)
 * - Google Calendar: Preserves timezone info from API
 */

const fs = require('fs');
const path = require('path');
const tz = require('./timezone-utils');

// Calendar configuration (matches calendar-sync.mjs)
const CALENDARS = {
  primary: {
    id: 'sukant@quantraz.com',
    name: 'Business (Primary)',
    tokenFile: 'sukant.quantraz.json',
    isPrimary: true
  },
  personal: {
    id: 'sukantratnakar@gmail.com',
    name: 'Personal',
    tokenFile: 'sukantratnakar.json',
    isPrimary: false
  },
  secondary: {
    id: 'quantraz.canada@gmail.com',
    name: 'Quantraz Canada',
    tokenFile: 'quantraz.canada.json',
    isPrimary: false
  }
};

const CREDS_FILE = path.join(__dirname, '../../.google-credentials.json');
const TOKENS_DIR = path.join(__dirname, '../../calendar-sync/.calendar-tokens');
const DATA_DIR = path.join(__dirname, '..', 'data');
const TASKS_JSON = path.join(DATA_DIR, 'tasks.json');

// Cache for calendar clients
const clients = {};
let credentials = null;

/**
 * Initialize credentials and tokens
 */
function loadCredentials() {
  if (!credentials) {
    credentials = JSON.parse(fs.readFileSync(CREDS_FILE)).installed;
  }
  return credentials;
}

/**
 * Load token for a specific calendar
 */
function loadToken(calendarKey) {
  const config = CALENDARS[calendarKey];
  const tokenPath = path.join(TOKENS_DIR, config.tokenFile);
  try {
    return JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Save updated token
 */
function saveToken(calendarKey, token) {
  const config = CALENDARS[calendarKey];
  const tokenPath = path.join(TOKENS_DIR, config.tokenFile);
  fs.writeFileSync(tokenPath, JSON.stringify(token, null, 2));
}

/**
 * Refresh OAuth token
 */
async function refreshToken(calendarKey) {
  const creds = loadCredentials();
  const token = loadToken(calendarKey);
  if (!token) return null;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: creds.client_id,
      client_secret: creds.client_secret,
      refresh_token: token.refresh_token,
      grant_type: 'refresh_token'
    })
  });

  const newTokens = await res.json();
  if (newTokens.access_token) {
    const updated = { ...token, ...newTokens };
    saveToken(calendarKey, updated);
    console.log(`🔄 Token refreshed for ${CALENDARS[calendarKey].name}`);
    return updated.access_token;
  }
  
  console.error(`❌ Token refresh failed for ${CALENDARS[calendarKey].name}:`, newTokens);
  return null;
}

/**
 * Get access token for a calendar
 */
async function getAccessToken(calendarKey) {
  return await refreshToken(calendarKey);
}

/**
 * Get connection status for all calendars
 */
async function getCalendarStatus() {
  const status = {};
  
  for (const [key, config] of Object.entries(CALENDARS)) {
    const token = loadToken(key);
    if (token) {
      try {
        const accessToken = await getAccessToken(key);
        if (accessToken) {
          status[key] = { connected: true, name: config.name, id: config.id };
        } else {
          status[key] = { connected: false, name: config.name, id: config.id, error: 'Token refresh failed' };
        }
      } catch (err) {
        status[key] = { connected: false, name: config.name, id: config.id, error: err.message };
      }
    } else {
      status[key] = { connected: false, name: config.name, id: config.id, error: 'No token file' };
    }
  }
  
  return status;
}

/**
 * Fetch meetings from a specific calendar
 */
async function fetchMeetingsFromCalendar(calendarKey, daysAhead = 30) {
  const accessToken = await getAccessToken(calendarKey);
  if (!accessToken) return [];

  const now = new Date();
  const future = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);

  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  url.searchParams.set('timeMin', now.toISOString());
  url.searchParams.set('timeMax', future.toISOString());
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('orderBy', 'startTime');
  url.searchParams.set('maxResults', '100');

  const res = await fetch(url, {
    headers: { 'Authorization': `Bearer ${accessToken}` }
  });

  const data = await res.json();
  
  if (!data.items) {
    console.error(`Failed to fetch from ${CALENDARS[calendarKey].name}:`, data);
    return [];
  }

  // Filter out blocking events and all-day events
  return data.items
    .filter(event => {
      if (event.status === 'cancelled') return false;
      if (event.summary?.startsWith('🔒 Blocked:')) return false;
      if (event.summary?.includes('Blocked')) return false;  // Skip any blocked time events
      if (event.summary?.includes('(Blocked)')) return false;
      if (!event.start?.dateTime) return false; // Skip all-day events
      return true;
    })
    .map(event => ({
      calendarKey,
      calendarName: CALENDARS[calendarKey].name,
      calendarEventId: event.id,
      summary: event.summary,
      start: event.start.dateTime,
      end: event.end.dateTime,
      location: event.location,
      description: event.description,
      meetLink: event.hangoutLink,
      htmlLink: event.htmlLink
    }));
}

/**
 * Fetch meetings from ALL connected calendars
 */
async function fetchAllMeetings(daysAhead = 30) {
  const allMeetings = [];
  
  for (const calendarKey of Object.keys(CALENDARS)) {
    try {
      const meetings = await fetchMeetingsFromCalendar(calendarKey, daysAhead);
      allMeetings.push(...meetings);
    } catch (err) {
      console.error(`Error fetching from ${calendarKey}:`, err.message);
    }
  }

  // Sort by start time
  allMeetings.sort((a, b) => new Date(a.start) - new Date(b.start));
  
  // Deduplicate (same time + similar title = same meeting)
  const seen = new Set();
  return allMeetings.filter(m => {
    const key = `${m.start}-${m.summary?.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Check for conflicts across all calendars
 * Times are compared in UTC to handle different timezone inputs
 */
async function checkConflicts(startTime, endTime, bufferMinutes = 15) {
  const conflicts = [];
  
  // Normalize times to Date objects (handles various input formats)
  const startDate = startTime instanceof Date ? startTime : new Date(startTime);
  const endDate = endTime instanceof Date ? endTime : new Date(endTime);
  
  // Add buffer for conflict detection
  const bufferedStart = new Date(startDate.getTime() - bufferMinutes * 60000);
  const bufferedEnd = new Date(endDate.getTime() + bufferMinutes * 60000);
  
  console.log(`🔍 Checking conflicts: ${bufferedStart.toISOString()} to ${bufferedEnd.toISOString()}`);

  for (const [calendarKey, config] of Object.entries(CALENDARS)) {
    const accessToken = await getAccessToken(calendarKey);
    if (!accessToken) continue;

    const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
    url.searchParams.set('timeMin', bufferedStart.toISOString());
    url.searchParams.set('timeMax', bufferedEnd.toISOString());
    url.searchParams.set('singleEvents', 'true');

    try {
      const res = await fetch(url, {
        headers: { 'Authorization': `Bearer ${accessToken}` }
      });
      const data = await res.json();

      for (const event of data.items || []) {
        if (event.status === 'cancelled') continue;
        if (event.transparency === 'transparent') continue;
        
        conflicts.push({
          calendar: config.name,
          calendarId: config.id,
          event: {
            id: event.id,
            summary: event.summary,
            start: event.start.dateTime || event.start.date,
            end: event.end.dateTime || event.end.date
          }
        });
      }
    } catch (err) {
      console.error(`Error checking conflicts on ${config.name}:`, err.message);
    }
  }

  return {
    available: conflicts.length === 0,
    conflicts
  };
}

/**
 * Create calendar event on primary calendar with sync to others
 */
async function createMeeting(meeting) {
  // Find primary calendar that's connected
  let targetCalendar = 'primary';
  let accessToken = await getAccessToken('primary');
  
  // Fallback to secondary if primary not connected
  if (!accessToken) {
    accessToken = await getAccessToken('secondary');
    targetCalendar = 'secondary';
  }
  
  if (!accessToken) {
    return { success: false, error: 'No calendar connected' };
  }

  // Parse meeting time using timezone-safe method
  const startDateTime = tz.parseLocalDate(meeting.meetingDate, meeting.meetingTime || '09:00');
  const duration = meeting.duration || 60; // default 1 hour
  const endDateTime = new Date(startDateTime.getTime() + duration * 60 * 1000);
  
  console.log(`📅 Creating meeting: ${meeting.meetingWith || meeting.title}`);
  console.log(`   Start: ${tz.formatForDisplay(startDateTime)}`);
  console.log(`   End: ${tz.formatForDisplay(endDateTime)}`);

  // Check for conflicts
  const { available, conflicts } = await checkConflicts(startDateTime, endDateTime);
  if (!available) {
    return {
      success: false,
      error: 'Time slot has conflicts',
      conflicts
    };
  }

  // Create the event with explicit timezone
  const event = {
    summary: meeting.meetingWith ? `Meeting: ${meeting.meetingWith}` : meeting.title,
    location: meeting.meetingVenue || '',
    description: meeting.notes || '',
    start: {
      dateTime: startDateTime.toISOString(),
      timeZone: tz.USER_TIMEZONE
    },
    end: {
      dateTime: endDateTime.toISOString(),
      timeZone: tz.USER_TIMEZONE
    },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: parseInt(meeting.meetingReminder) || 30 }
      ]
    }
  };

  const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(event)
  });

  const result = await res.json();

  if (result.id) {
    console.log(`✅ Calendar event created on ${CALENDARS[targetCalendar].name}: ${result.htmlLink}`);
    
    // Create blocking events on other calendars
    const syncResults = await createBlockingEvents(result, targetCalendar);
    
    return {
      success: true,
      eventId: result.id,
      link: result.htmlLink,
      calendar: CALENDARS[targetCalendar].name,
      syncResults
    };
  } else {
    console.error('❌ Failed to create event:', result);
    return { success: false, error: result.error?.message || 'Unknown error' };
  }
}

/**
 * Create blocking events on other calendars
 */
async function createBlockingEvents(originalEvent, sourceCalendarKey) {
  const results = [];
  
  for (const [calendarKey, config] of Object.entries(CALENDARS)) {
    if (calendarKey === sourceCalendarKey) continue;
    
    const accessToken = await getAccessToken(calendarKey);
    if (!accessToken) continue;

    const blockingEvent = {
      summary: `🔒 Blocked: ${originalEvent.summary}`,
      description: `Auto-blocked from ${CALENDARS[sourceCalendarKey].name}.\nOriginal event ID: ${originalEvent.id}`,
      start: originalEvent.start,
      end: originalEvent.end,
      transparency: 'opaque',
      visibility: 'private'
    };

    try {
      const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(blockingEvent)
      });

      const result = await res.json();
      if (result.id) {
        results.push({ calendar: config.name, success: true, eventId: result.id });
        console.log(`🔄 Blocked time on ${config.name}`);
      } else {
        results.push({ calendar: config.name, success: false, error: result.error?.message });
      }
    } catch (err) {
      results.push({ calendar: config.name, success: false, error: err.message });
    }
  }

  return results;
}

/**
 * Delete calendar event
 */
async function deleteMeeting(eventId, calendarKey = 'secondary') {
  const accessToken = await getAccessToken(calendarKey);
  if (!accessToken) return { success: false, error: 'Calendar not connected' };

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
    {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${accessToken}` }
    }
  );

  return { success: res.status === 204 };
}

/**
 * Sync calendar meetings to tasks.json
 * Adds calendar meetings as "meeting" category tasks
 */
async function syncCalendarToTasks() {
  console.log('🔄 Syncing calendar to tasks...');
  
  // Fetch all calendar meetings
  const calendarMeetings = await fetchAllMeetings(30);
  
  // Load current tasks
  let tasksData;
  try {
    tasksData = JSON.parse(fs.readFileSync(TASKS_JSON, 'utf8'));
  } catch {
    tasksData = { version: 1, tasks: [] };
  }

  // Get existing meeting tasks with calendar IDs
  const existingCalendarIds = new Set(
    tasksData.tasks
      .filter(t => t.category === 'meeting' && t.calendarEventId)
      .map(t => t.calendarEventId)
  );

  let added = 0;
  let updated = 0;

  for (const meeting of calendarMeetings) {
    // Parse calendar datetime (already timezone-aware from Google)
    const startDate = tz.parseCalendarDateTime(meeting.start);
    // Convert to user's timezone for storage
    const parts = tz.getLocalDateParts(startDate);
    const meetingDate = parts.dateStr; // YYYY-MM-DD in user's timezone
    const meetingTime = parts.timeStr; // HH:MM in user's timezone
    
    // Extract meeting person from summary
    let meetingWith = meeting.summary;
    if (meetingWith?.startsWith('Meeting:')) {
      meetingWith = meetingWith.replace('Meeting:', '').trim();
    } else if (meetingWith?.startsWith('Meeting with')) {
      meetingWith = meetingWith.replace('Meeting with', '').trim();
    }

    // Check if already exists - by calendarEventId OR by date+time+title (handles synced calendars)
    const normalizedTitle = meetingWith?.toLowerCase().replace(/[^a-z0-9]/g, '') || '';
    
    const existingIdx = tasksData.tasks.findIndex(t => {
      // Match by exact calendar event ID
      if (t.calendarEventId === meeting.calendarEventId) return true;
      
      // Match by date + time + similar title (for synced calendar duplicates)
      if (t.category === 'meeting' && 
          t.meetingDate === meetingDate && 
          t.meetingTime === meetingTime) {
        const existingTitle = t.meetingWith?.toLowerCase().replace(/[^a-z0-9]/g, '') || '';
        // Titles match if one contains the other or they're very similar
        if (existingTitle === normalizedTitle ||
            existingTitle.includes(normalizedTitle) ||
            normalizedTitle.includes(existingTitle)) {
          return true;
        }
      }
      return false;
    });

    if (existingIdx >= 0) {
      // Update existing (only if date/time changed - i.e., meeting was rescheduled)
      const existing = tasksData.tasks[existingIdx];
      if (existing.meetingDate !== meetingDate || existing.meetingTime !== meetingTime) {
        tasksData.tasks[existingIdx] = {
          ...existing,
          meetingDate,
          meetingTime,
          meetingVenue: meeting.location || existing.meetingVenue,
          calendarLink: meeting.htmlLink
        };
        updated++;
        console.log(`📅 Updated meeting: ${meetingWith} → ${meetingDate} ${meetingTime}`);
      }
    } else {
      // Add new
      const newTask = {
        id: `cal-${meeting.calendarEventId}`,
        title: `Meeting: ${meetingWith}`,
        category: 'meeting',
        meetingWith,
        meetingDate,
        meetingTime,
        meetingVenue: meeting.location || '',
        meetingReminder: '30',
        time: 'week',
        priority: 'important',
        done: false,
        calendarEventId: meeting.calendarEventId,
        calendarLink: meeting.htmlLink,
        calendarSource: meeting.calendarName,
        created: new Date().toISOString(),
        syncedFromCalendar: true
      };
      
      tasksData.tasks.push(newTask);
      added++;
    }
  }

  // Save if changes made
  if (added > 0 || updated > 0) {
    tasksData.lastModified = new Date().toISOString();
    tasksData.lastModifiedBy = 'calendar-sync';
    fs.writeFileSync(TASKS_JSON, JSON.stringify(tasksData, null, 2));
    console.log(`✅ Calendar sync: ${added} added, ${updated} updated`);
  } else {
    console.log('✅ Calendar sync: No changes');
  }

  return { added, updated };
}

// Export for use in sync-server.js
module.exports = {
  getCalendarStatus,
  fetchAllMeetings,
  checkConflicts,
  createMeeting,
  deleteMeeting,
  syncCalendarToTasks,
  CALENDARS
};

// CLI interface
if (require.main === module) {
  const command = process.argv[2];
  
  (async () => {
    switch (command) {
      case 'status':
        console.log('\n📅 Calendar Connection Status\n');
        const status = await getCalendarStatus();
        for (const [key, s] of Object.entries(status)) {
          const icon = s.connected ? '✅' : '❌';
          console.log(`${icon} ${s.name} (${s.id})`);
          if (s.error) console.log(`   Error: ${s.error}`);
        }
        break;

      case 'meetings':
        console.log('\n📅 Upcoming Meetings (next 30 days)\n');
        const meetings = await fetchAllMeetings(30);
        if (meetings.length === 0) {
          console.log('No upcoming meetings');
        } else {
          meetings.forEach(m => {
            const start = new Date(m.start);
            console.log(`[${m.calendarName}] ${start.toLocaleDateString()} ${start.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})} - ${m.summary}`);
            if (m.location) console.log(`   📍 ${m.location}`);
          });
        }
        break;

      case 'sync':
        await syncCalendarToTasks();
        break;

      case 'check':
        const start = process.argv[3];
        const end = process.argv[4];
        if (!start || !end) {
          console.log('Usage: node calendar-integration.js check "2026-02-12T10:00:00" "2026-02-12T11:00:00"');
          break;
        }
        const result = await checkConflicts(start, end);
        console.log(result.available ? '✅ Time slot available' : '❌ Conflicts found:');
        result.conflicts.forEach(c => console.log(`  - ${c.calendar}: ${c.event.summary}`));
        break;

      default:
        console.log(`
Calendar Integration

Usage:
  node calendar-integration.js status    Show connection status
  node calendar-integration.js meetings  List upcoming meetings
  node calendar-integration.js sync      Sync calendar to tasks
  node calendar-integration.js check START END  Check for conflicts
`);
    }
  })();
}
