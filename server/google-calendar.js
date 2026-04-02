#!/usr/bin/env node
/**
 * Google Calendar Integration
 * Creates events and manages calendar sync
 */

const fs = require('fs');
const path = require('path');

const CREDS_FILE = path.join(__dirname, '../../.google-credentials.json');
const TOKEN_FILE = path.join(__dirname, '../../.google-token.json');

let credentials, tokens;

function loadCredentials() {
  credentials = JSON.parse(fs.readFileSync(CREDS_FILE)).installed;
  tokens = JSON.parse(fs.readFileSync(TOKEN_FILE));
}

async function refreshToken() {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: credentials.client_id,
      client_secret: credentials.client_secret,
      refresh_token: tokens.refresh_token,
      grant_type: 'refresh_token'
    })
  });
  
  const newTokens = await res.json();
  if (newTokens.access_token) {
    tokens.access_token = newTokens.access_token;
    tokens.expires_in = newTokens.expires_in;
    fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens, null, 2));
  }
  return tokens.access_token;
}

async function getAccessToken() {
  loadCredentials();
  // Always refresh to ensure valid token
  return await refreshToken();
}

async function createCalendarEvent(meeting) {
  const accessToken = await getAccessToken();
  
  // Parse meeting date and time
  const startDateTime = new Date(`${meeting.meetingDate}T${meeting.meetingTime || '09:00'}:00`);
  const endDateTime = new Date(startDateTime.getTime() + 60 * 60 * 1000); // 1 hour default
  
  const event = {
    summary: `Meeting: ${meeting.meetingWith}`,
    location: meeting.meetingVenue || '',
    description: meeting.notes || `Meeting with ${meeting.meetingWith}`,
    start: {
      dateTime: startDateTime.toISOString(),
      timeZone: 'America/Regina'
    },
    end: {
      dateTime: endDateTime.toISOString(),
      timeZone: 'America/Regina'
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
    console.log(`✅ Calendar event created: ${result.htmlLink}`);
    return { success: true, eventId: result.id, link: result.htmlLink };
  } else {
    console.error('❌ Failed to create event:', result);
    return { success: false, error: result };
  }
}

async function deleteCalendarEvent(eventId) {
  const accessToken = await getAccessToken();
  
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${accessToken}`
    }
  });
  
  return res.status === 204;
}

// Export for use in sync server
module.exports = { createCalendarEvent, deleteCalendarEvent, getAccessToken };

// CLI test
if (require.main === module) {
  const testMeeting = {
    meetingWith: 'Test Person',
    meetingDate: new Date().toISOString().split('T')[0],
    meetingTime: '14:00',
    meetingVenue: 'Virtual',
    meetingReminder: '30',
    notes: 'Test meeting'
  };
  
  createCalendarEvent(testMeeting).then(result => {
    console.log('Result:', result);
  });
}
