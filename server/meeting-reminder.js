#!/usr/bin/env node
/**
 * Meeting Reminder Checker
 * Runs periodically to send Telegram reminders for upcoming meetings
 */

const fs = require('fs');
const path = require('path');

const TASKS_JSON = path.join(__dirname, '../data/tasks.json');
const REMINDED_FILE = path.join(__dirname, '../data/reminded-meetings.json');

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

function checkMeetings() {
  const tasks = loadTasks();
  const reminded = loadReminded();
  const now = new Date();
  const reminders = [];
  
  tasks.forEach(task => {
    if (task.category !== 'meeting' || task.done) return;
    if (!task.meetingDate || !task.meetingTime) return;
    
    const meetingTime = new Date(`${task.meetingDate}T${task.meetingTime}:00`);
    const reminderMinutes = parseInt(task.meetingReminder) || 30;
    const reminderTime = new Date(meetingTime.getTime() - reminderMinutes * 60 * 1000);
    
    // Check if it's time to remind (within 2 minutes of reminder time)
    const timeDiff = (reminderTime - now) / 1000 / 60; // in minutes
    
    if (timeDiff >= -2 && timeDiff <= 2) {
      // Check if already reminded
      const reminderKey = `${task.id}-${task.meetingDate}-${task.meetingTime}`;
      if (!reminded[reminderKey]) {
        reminders.push({
          task,
          meetingTime,
          reminderKey
        });
      }
    }
  });
  
  return { reminders, reminded };
}

function formatReminder(task, meetingTime) {
  const timeStr = meetingTime.toLocaleTimeString('en-US', { 
    hour: 'numeric', 
    minute: '2-digit',
    hour12: true 
  });
  
  let msg = `🔔 **Meeting Reminder**\n\n`;
  msg += `📅 **${task.meetingWith}**\n`;
  msg += `⏰ ${timeStr}\n`;
  if (task.meetingVenue) {
    msg += `📍 ${task.meetingVenue}\n`;
  }
  if (task.notes) {
    msg += `📝 ${task.notes}\n`;
  }
  
  return msg;
}

// Export for use elsewhere
module.exports = { checkMeetings, formatReminder, loadReminded, saveReminded };

// CLI mode - output reminders as JSON for ClawdBot to process
if (require.main === module) {
  const { reminders, reminded } = checkMeetings();
  
  if (reminders.length > 0) {
    reminders.forEach(r => {
      console.log(JSON.stringify({
        type: 'meeting_reminder',
        message: formatReminder(r.task, r.meetingTime),
        taskId: r.task.id,
        reminderKey: r.reminderKey
      }));
      
      // Mark as reminded
      reminded[r.reminderKey] = Date.now();
    });
    
    saveReminded(reminded);
  } else {
    console.log(JSON.stringify({ type: 'no_reminders' }));
  }
}
