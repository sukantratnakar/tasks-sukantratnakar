#!/usr/bin/env node
/**
 * Overdue Task Checker
 * Moves tasks from "today" to "overdue" if they weren't completed
 * Run daily (e.g., at midnight or early morning)
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const TASKS_JSON = path.join(DATA_DIR, 'tasks.json');

function loadTasks() {
  try {
    return JSON.parse(fs.readFileSync(TASKS_JSON, 'utf8'));
  } catch {
    return { tasks: [] };
  }
}

function saveTasks(data) {
  data.lastModified = new Date().toISOString();
  data.lastModifiedBy = 'overdue-check';
  fs.writeFileSync(TASKS_JSON, JSON.stringify(data, null, 2));
}

function checkOverdue() {
  const data = loadTasks();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  
  let movedCount = 0;
  
  for (const task of data.tasks) {
    // Skip completed tasks, grocery, and meetings
    if (task.done) continue;
    if (task.category === 'grocery') continue;
    if (task.category === 'meeting') continue;
    
    // Check if task is marked "today" but wasn't completed
    if (task.time === 'today') {
      // If task has a date, check if it's past
      if (task.date) {
        const taskDate = new Date(task.date + 'T23:59:59');
        if (taskDate < now) {
          task.time = 'overdue';
          task.overdueDate = task.date;
          movedCount++;
          console.log(`  → Moved to overdue: "${task.title}" (was due ${task.date})`);
        }
      } else if (task.created) {
        // Has created date - check if it's before today
        const createdDate = new Date(task.created);
        createdDate.setHours(0, 0, 0, 0);
        if (createdDate < today) {
          task.time = 'overdue';
          task.overdueDate = createdDate.toISOString().split('T')[0];
          movedCount++;
          console.log(`  → Moved to overdue: "${task.title}" (created ${task.overdueDate})`);
        }
      } else {
        // No date or created field - old task, assume from Feb 6 2026
        // (when the task system was set up)
        const assumedDate = '2026-02-06';
        task.time = 'overdue';
        task.overdueDate = assumedDate;
        movedCount++;
        console.log(`  → Moved to overdue: "${task.title}" (no date, assumed from ${assumedDate})`);
      }
    }
    
    // Also check "week" tasks if we're past Sunday
    // (optional - uncomment if you want weekly tasks to become overdue too)
    /*
    if (task.time === 'week') {
      const dayOfWeek = now.getDay();
      // If it's Monday (0) and task is from previous week
      if (dayOfWeek === 1 && task.created) {
        const createdDate = new Date(task.created);
        const weekAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
        if (createdDate < weekAgo) {
          task.time = 'overdue';
          task.overdueDate = createdDate.toISOString().split('T')[0];
          movedCount++;
        }
      }
    }
    */
  }
  
  if (movedCount > 0) {
    saveTasks(data);
    console.log(`\n✅ Moved ${movedCount} task(s) to overdue`);
  } else {
    console.log('\n✅ No tasks to move to overdue');
  }
  
  return movedCount;
}

// Run if called directly
if (require.main === module) {
  console.log('🔍 Checking for overdue tasks...');
  console.log(`   Date: ${new Date().toLocaleDateString()}\n`);
  checkOverdue();
}

module.exports = { checkOverdue };
