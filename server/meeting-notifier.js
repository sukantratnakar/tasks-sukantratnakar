#!/usr/bin/env node
/**
 * Meeting Notifier - Standalone Script
 * Runs via system cron, sends Telegram reminders directly
 * Uses ZERO Claude tokens
 */

const fs = require('fs');
const path = require('path');

// Configuration
const TELEGRAM_BOT_TOKEN = '7982323792:AAGeoHbxN_l6zoqXiuNPULw_d9qiLS1QVGg';
const TELEGRAM_CHAT_ID = '7405639503'; // Sukant's Telegram ID

const TASKS_JSON = path.join(__dirname, '../data/tasks.json');
const REMINDED_FILE = path.join(__dirname, '../data/reminded-meetings.json');
const LOG_FILE = path.join(__dirname, '../logs/reminder-log.txt');

function log(msg) {
  const timestamp = new Date().toISOString();
  const line = `${timestamp} - ${msg}\n`;
  fs.appendFileSync(LOG_FILE, line);
  console.log(msg);
}

function loadTasks() {
  try {
    return JSON.parse(fs.readFileSync(TASKS_JSON)).tasks || [];
  } catch {
    return [];
  }
}

function loadReminded() {
  try {
    return JSON.parse(fs.readFileSync(REMINDED_FILE));
  } catch {
    return {};
  }
}

function saveReminded(reminded) {
  fs.writeFileSync(REMINDED_FILE, JSON.stringify(reminded, null, 2));
}

async function sendTelegram(message) {
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: message,
        parse_mode: 'Markdown'
      })
    });
    
    const result = await res.json();
    if (result.ok) {
      log('✅ Telegram message sent');
      return true;
    } else {
      log(`❌ Telegram error: ${JSON.stringify(result)}`);
      return false;
    }
  } catch (err) {
    log(`❌ Telegram fetch error: ${err.message}`);
    return false;
  }
}

function formatReminder(task, meetingTime) {
  const timeStr = meetingTime.toLocaleTimeString('en-US', { 
    hour: 'numeric', 
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Regina'
  });
  
  let msg = `🔔 *Meeting Reminder*\n\n`;
  msg += `👤 *${task.meetingWith}*\n`;
  msg += `⏰ ${timeStr}\n`;
  if (task.meetingVenue) {
    msg += `📍 ${task.meetingVenue}\n`;
  }
  if (task.notes) {
    msg += `📝 ${task.notes}\n`;
  }
  
  return msg;
}

async function checkAndNotify() {
  const tasks = loadTasks();
  const reminded = loadReminded();
  const now = new Date();
  let sentCount = 0;
  
  for (const task of tasks) {
    if (task.category !== 'meeting' || task.done) continue;
    if (!task.meetingDate || !task.meetingTime) continue;
    
    const meetingTime = new Date(`${task.meetingDate}T${task.meetingTime}:00`);
    const reminderMinutes = parseInt(task.meetingReminder) || 30;
    const reminderTime = new Date(meetingTime.getTime() - reminderMinutes * 60 * 1000);
    
    // Check if it's time to remind (within 3 minutes of reminder time)
    const timeDiff = (reminderTime - now) / 1000 / 60; // in minutes
    
    if (timeDiff >= -3 && timeDiff <= 3) {
      const reminderKey = `${task.id}-${task.meetingDate}-${task.meetingTime}`;
      
      if (!reminded[reminderKey]) {
        log(`Sending reminder for: ${task.meetingWith}`);
        const message = formatReminder(task, meetingTime);
        const sent = await sendTelegram(message);
        
        if (sent) {
          reminded[reminderKey] = Date.now();
          sentCount++;
        }
      }
    }
  }
  
  if (sentCount > 0) {
    saveReminded(reminded);
  }
  
  log(`Check complete. Reminders sent: ${sentCount}`);
}

// Run
checkAndNotify().catch(err => {
  log(`Error: ${err.message}`);
  process.exit(1);
});
