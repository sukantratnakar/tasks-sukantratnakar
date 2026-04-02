#!/usr/bin/env node
/**
 * Task Sync Server
 * Provides REST API for tasks and handles bidirectional sync
 * between tasks.json (source of truth) and tasks.md (human readable)
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

// Google Calendar integration
let googleCalendar;
try {
  googleCalendar = require('./google-calendar');
} catch (e) {
  console.log('Google Calendar module not loaded:', e.message);
}

// Full calendar integration (bi-directional sync)
let calendarIntegration;
try {
  calendarIntegration = require('./calendar-integration');
} catch (e) {
  console.log('Calendar integration module not loaded:', e.message);
}

// CRM Integration (Notion)
const CRM_CONFIG_FILE = '/Users/sukantclawdbot/.config/notion/crm_config.json';
const NOTION_KEY_FILE = '/Users/sukantclawdbot/.config/notion/api_key';
let crmConfig = {};
let notionApiKey = '';
try {
  crmConfig = JSON.parse(fs.readFileSync(CRM_CONFIG_FILE, 'utf8'));
  notionApiKey = fs.readFileSync(NOTION_KEY_FILE, 'utf8').trim();
  console.log('✓ CRM config loaded for task linking');
} catch (e) {
  console.log('CRM config not loaded:', e.message);
}

function fetchNotionContacts(dbId) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify({ 
      sorts: [{ property: 'Name', direction: 'ascending' }],
      page_size: 100
    });
    const options = {
      hostname: 'api.notion.com',
      path: '/v1/databases/' + dbId + '/query',
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + notionApiKey,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          const contacts = (result.results || []).map(p => ({
            id: p.id,
            name: p.properties.Name?.title?.[0]?.plain_text || 'Unknown',
            company: p.properties.Company?.rich_text?.[0]?.plain_text || ''
          }));
          resolve(contacts);
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

const DATA_DIR = path.join(__dirname, '..', 'data');
const LOGS_DIR = path.join(__dirname, '..', 'logs');
const APP_DIR = path.join(__dirname, '..', 'app');
const TASKS_JSON = path.join(DATA_DIR, 'tasks.json');
const TASKS_MD = path.join(DATA_DIR, 'tasks.md');
const SYNC_LOG = path.join(LOGS_DIR, 'task-sync-log.jsonl');
const ACCESS_CODE_FILE = '/Users/sukantclawdbot/clawd/config/access-code.json';

const PORT = 8080;

// Load access code from central config
function getAccessCode() {
  try {
    const config = JSON.parse(fs.readFileSync(ACCESS_CODE_FILE, 'utf8'));
    return config.code;
  } catch (err) {
    console.error('Failed to load access code, using default');
    return '8887';
  }
}

// FIFO Queue for sequential processing
const syncQueue = [];
let isProcessing = false;

// Project display names
const PROJECT_NAMES = {
  'custodian': 'Custodian',
  'lead-the-ship': 'Lead the Ship',
  'ryan': 'Ryan',
  'dr-sudhir': 'Dr Sudhir',
  'other': 'Other'
};

// ============ LOGGING ============
function logSync(operationType, details = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    operationType,
    messagesUsed: 1,
    ...details
  };
  fs.appendFileSync(SYNC_LOG, JSON.stringify(entry) + '\n');
  console.log(`[SYNC] ${operationType}:`, details);
}

// ============ QUEUE PROCESSING ============
async function processQueue() {
  if (isProcessing || syncQueue.length === 0) return;
  
  isProcessing = true;
  const task = syncQueue.shift();
  
  try {
    await task.fn();
    logSync(task.type, task.details);
  } catch (err) {
    console.error('Queue processing error:', err);
  }
  
  isProcessing = false;
  processQueue(); // Process next item
}

function enqueue(type, fn, details = {}) {
  syncQueue.push({ type, fn, details });
  processQueue();
}

// ============ DATA OPERATIONS ============
function loadTasks() {
  try {
    return JSON.parse(fs.readFileSync(TASKS_JSON, 'utf8'));
  } catch {
    return { version: 1, lastModified: new Date().toISOString(), lastModifiedBy: 'system', projects: Object.keys(PROJECT_NAMES), tasks: [] };
  }
}

function saveTasks(data, modifiedBy = 'app') {
  data.lastModified = new Date().toISOString();
  data.lastModifiedBy = modifiedBy;
  fs.writeFileSync(TASKS_JSON, JSON.stringify(data, null, 2));
}

// ============ MARKDOWN SYNC ============
function getOverdueDays(overdueDate) {
  if (!overdueDate) return 0;
  const d = new Date(overdueDate);
  const now = new Date();
  return Math.floor((now - d) / (1000 * 60 * 60 * 24));
}

function tasksToMarkdown(data) {
  const lines = [
    '# Tasks — Master List',
    '',
    `*Last updated: ${new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}*`,
    '',
    '---',
    ''
  ];
  
  const priorityEmoji = { 'super-urgent': '🔴', 'important': '🟡', 'low': '🟢' };
  const timeLabels = { today: 'Today', week: 'This Week', month: 'This Month', someday: 'Someday' };
  
  // Separate overdue tasks first, then group by time/category
  const overdueTasks = { personal: [], crm: [], projects: [] };
  const todayTasks = { personal: [], crm: [], projects: [] };
  const weekTasks = { personal: [], crm: [], projects: [] };
  const monthTasks = { personal: [], crm: [], projects: [] };
  const somedayTasks = { personal: [], crm: [], projects: [] };
  const groceryTasks = [];
  const meetingTasks = [];
  
  // Group tasks
  data.tasks.forEach(t => {
    if (t.category === 'grocery') {
      groceryTasks.push(t);
    } else if (t.category === 'meeting') {
      meetingTasks.push(t);
    } else if (t.time === 'overdue') {
      if (overdueTasks[t.category]) overdueTasks[t.category].push(t);
    } else if (t.time === 'today') {
      if (todayTasks[t.category]) todayTasks[t.category].push(t);
    } else if (t.time === 'week') {
      if (weekTasks[t.category]) weekTasks[t.category].push(t);
    } else if (t.time === 'month') {
      if (monthTasks[t.category]) monthTasks[t.category].push(t);
    } else if (t.time === 'someday') {
      if (somedayTasks[t.category]) somedayTasks[t.category].push(t);
    }
  });
  
  // Sort by priority
  const sortByPriority = (a, b) => {
    const prioOrder = ['super-urgent', 'important', 'low'];
    return prioOrder.indexOf(a.priority) - prioOrder.indexOf(b.priority);
  };
  
  // Helper to render task
  const renderTask = (t, showOverdue = false) => {
    const done = t.done ? 'x' : ' ';
    const prio = priorityEmoji[t.priority] || '';
    let suffix = '';
    if (showOverdue && t.overdueDate) {
      const days = getOverdueDays(t.overdueDate);
      suffix = ` *(${days} day${days !== 1 ? 's' : ''} overdue)*`;
    } else if (t.date) {
      suffix = ` (${t.date})`;
    }
    return `- [${done}] ${prio} ${t.title}${suffix}`;
  };
  
  // Helper to check if group has incomplete tasks
  const hasIncompleteTasks = (group) => {
    return Object.values(group).some(arr => arr.some(t => !t.done));
  };
  
  // ========== 🔴 OVERDUE SECTION ==========
  if (hasIncompleteTasks(overdueTasks)) {
    lines.push('## 🔴 OVERDUE', '');
    
    ['personal', 'crm', 'projects'].forEach(cat => {
      const incomplete = overdueTasks[cat].filter(t => !t.done).sort(sortByPriority);
      if (incomplete.length > 0) {
        const catLabel = { personal: '👤 Personal', crm: '💼 CRM', projects: '📁 Projects' }[cat];
        lines.push(`### ${catLabel}`, '');
        incomplete.forEach(t => lines.push(renderTask(t, true)));
        lines.push('');
      }
    });
  }
  
  // ========== 🔥 TODAY SECTION ==========
  if (hasIncompleteTasks(todayTasks)) {
    lines.push('## 🔥 TODAY', '');
    
    ['personal', 'crm', 'projects'].forEach(cat => {
      const incomplete = todayTasks[cat].filter(t => !t.done).sort(sortByPriority);
      if (incomplete.length > 0) {
        const catLabel = { personal: '👤 Personal', crm: '💼 CRM', projects: '📁 Projects' }[cat];
        lines.push(`### ${catLabel}`, '');
        incomplete.forEach(t => lines.push(renderTask(t)));
        lines.push('');
      }
    });
  }
  
  // ========== 📅 THIS WEEK SECTION ==========
  if (hasIncompleteTasks(weekTasks)) {
    lines.push('## 📅 THIS WEEK', '');
    
    ['personal', 'crm', 'projects'].forEach(cat => {
      const incomplete = weekTasks[cat].filter(t => !t.done).sort(sortByPriority);
      if (incomplete.length > 0) {
        const catLabel = { personal: '👤 Personal', crm: '💼 CRM', projects: '📁 Projects' }[cat];
        lines.push(`### ${catLabel}`, '');
        incomplete.forEach(t => lines.push(renderTask(t)));
        lines.push('');
      }
    });
  }
  
  // ========== 📆 THIS MONTH SECTION ==========
  if (hasIncompleteTasks(monthTasks)) {
    lines.push('## 📆 THIS MONTH', '');
    
    ['personal', 'crm', 'projects'].forEach(cat => {
      const incomplete = monthTasks[cat].filter(t => !t.done).sort(sortByPriority);
      if (incomplete.length > 0) {
        const catLabel = { personal: '👤 Personal', crm: '💼 CRM', projects: '📁 Projects' }[cat];
        lines.push(`### ${catLabel}`, '');
        incomplete.forEach(t => lines.push(renderTask(t)));
        lines.push('');
      }
    });
  }
  
  // ========== 💤 SOMEDAY SECTION ==========
  if (hasIncompleteTasks(somedayTasks)) {
    lines.push('## 💤 SOMEDAY', '');
    
    ['personal', 'crm', 'projects'].forEach(cat => {
      const incomplete = somedayTasks[cat].filter(t => !t.done).sort(sortByPriority);
      if (incomplete.length > 0) {
        const catLabel = { personal: '👤 Personal', crm: '💼 CRM', projects: '📁 Projects' }[cat];
        lines.push(`### ${catLabel}`, '');
        incomplete.forEach(t => lines.push(renderTask(t)));
        lines.push('');
      }
    });
  }
  
  // ========== 🛒 GROCERY (separate list) ==========
  const incompleteGrocery = groceryTasks.filter(t => !t.done);
  if (incompleteGrocery.length > 0) {
    lines.push('---', '', '## 🛒 GROCERY', '');
    incompleteGrocery.forEach(t => {
      lines.push(`- [ ] ${t.title}`);
    });
    lines.push('');
  }
  
  // ========== 📅 MEETINGS (separate list) ==========
  const incompleteMeetings = meetingTasks.filter(t => !t.done);
  if (incompleteMeetings.length > 0) {
    lines.push('---', '', '## 📅 MEETINGS', '');
    incompleteMeetings.forEach(t => {
      const dateTime = t.meetingDate ? `${t.meetingDate}${t.meetingTime ? ' ' + t.meetingTime : ''}` : '';
      const venue = t.meetingVenue ? ` @ ${t.meetingVenue}` : '';
      lines.push(`- [ ] ${t.meetingWith || t.title}${dateTime ? ' — ' + dateTime : ''}${venue}`);
    });
    lines.push('');
  }
  
  return lines.join('\n');
}

function syncToMarkdown() {
  const data = loadTasks();
  const md = tasksToMarkdown(data);
  fs.writeFileSync(TASKS_MD, md);
}

// ============ FILE WATCHER ============
let mdLastMtime = 0;

function watchMarkdownFile() {
  setInterval(() => {
    try {
      const stat = fs.statSync(TASKS_MD);
      if (stat.mtimeMs > mdLastMtime) {
        const data = loadTasks();
        // Only trigger if not modified by us recently
        if (Date.now() - new Date(data.lastModified).getTime() > 2000) {
          mdLastMtime = stat.mtimeMs;
          enqueue('Manual Edit', () => {
            // For now, just log - full MD parsing would go here
            console.log('tasks.md was manually edited');
          }, { file: 'tasks.md' });
        }
        mdLastMtime = stat.mtimeMs;
      }
    } catch {}
  }, 2000);
}

// ============ HTTP SERVER ============
function serveStatic(res, filePath) {
  const ext = path.extname(filePath);
  const types = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.json': 'application/json',
    '.css': 'text/css',
    '.png': 'image/png'
  };
  
  try {
    let content = fs.readFileSync(filePath);
    
    // Inject access code into index.html
    if (filePath.endsWith('index.html')) {
      const accessCode = getAccessCode();
      content = content.toString().replace(
        "const PIN_CODE = '8887';",
        `const PIN_CODE = '${accessCode}';`
      );
    }
    
    res.writeHead(200, { 
      'Content-Type': types[ext] || 'text/plain',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

function handleAPI(req, res, body) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  
  const url = req.url;
  
  // GET /api/tasks - list all tasks
  if (req.method === 'GET' && url === '/api/tasks') {
    const data = loadTasks();
    res.writeHead(200);
    res.end(JSON.stringify(data));
    return;
  }
  
  // GET /api/crm-contacts - list contacts from both CRMs for linking
  if (req.method === 'GET' && url === '/api/crm-contacts') {
    (async () => {
      try {
        const [crmContacts, crmLContacts] = await Promise.all([
          crmConfig.crm?.contacts_db ? fetchNotionContacts(crmConfig.crm.contacts_db) : [],
          crmConfig.crm_l?.contacts_db ? fetchNotionContacts(crmConfig.crm_l.contacts_db) : []
        ]);
        const contacts = {
          crm: crmContacts.map(c => ({ ...c, source: 'crm' })),
          crm_l: crmLContacts.map(c => ({ ...c, source: 'crm-l' }))
        };
        res.writeHead(200);
        res.end(JSON.stringify(contacts));
      } catch (err) {
        console.error('Error fetching CRM contacts:', err);
        res.writeHead(500);
        res.end(JSON.stringify({ error: 'Failed to fetch contacts' }));
      }
    })();
    return;
  }
  
  // POST /api/tasks - add task
  if (req.method === 'POST' && url === '/api/tasks') {
    const task = JSON.parse(body);
    task.id = Date.now().toString();
    task.created = new Date().toISOString();
    
    // Auto-set date based on time if not provided
    if (!task.date) {
      const now = new Date();
      if (task.time === 'today') {
        task.date = now.toISOString().split('T')[0];
      } else if (task.time === 'tomorrow') {
        const tomorrow = new Date(now);
        tomorrow.setDate(tomorrow.getDate() + 1);
        task.date = tomorrow.toISOString().split('T')[0];
      }
    }
    
    enqueue('App Edit', async () => {
      const data = loadTasks();
      
      // Create Google Calendar event for meetings (with conflict resolution)
      if (task.category === 'meeting' && task.meetingDate) {
        try {
          // Use full calendar integration if available (handles conflict resolution + blocking events)
          if (calendarIntegration) {
            const calResult = await calendarIntegration.createMeeting(task);
            if (calResult.success) {
              task.calendarEventId = calResult.eventId;
              task.calendarLink = calResult.link;
              task.calendarSource = calResult.calendar;
              console.log('📅 Calendar event created with sync:', calResult.link);
              if (calResult.syncResults) {
                calResult.syncResults.forEach(r => {
                  if (r.success) console.log(`  🔄 Blocked on ${r.calendar}`);
                });
              }
            } else if (calResult.conflicts) {
              console.warn('⚠️ Meeting has conflicts:', calResult.conflicts);
              // Still add the task but note the conflicts
              task.hasConflicts = true;
              task.conflicts = calResult.conflicts;
            }
          } else if (googleCalendar) {
            // Fallback to old single-calendar method
            const calResult = await googleCalendar.createCalendarEvent(task);
            if (calResult.success) {
              task.calendarEventId = calResult.eventId;
              task.calendarLink = calResult.link;
              console.log('📅 Calendar event created:', calResult.link);
            }
          }
        } catch (err) {
          console.error('Calendar sync error:', err);
        }
      }
      
      data.tasks.push(task);
      saveTasks(data, 'app');
      syncToMarkdown();
    }, { action: 'add', taskId: task.id });
    
    res.writeHead(201);
    res.end(JSON.stringify({ ok: true, id: task.id }));
    return;
  }
  
  // PUT /api/tasks/:id - update task
  if (req.method === 'PUT' && url.startsWith('/api/tasks/')) {
    const id = url.split('/')[3];
    const updates = JSON.parse(body);
    
    // Auto-set date if time is changed to today/tomorrow and no date provided
    if (updates.time && !updates.date) {
      const now = new Date();
      if (updates.time === 'today') {
        updates.date = now.toISOString().split('T')[0];
      } else if (updates.time === 'tomorrow') {
        const tomorrow = new Date(now);
        tomorrow.setDate(tomorrow.getDate() + 1);
        updates.date = tomorrow.toISOString().split('T')[0];
      }
    }
    
    enqueue('App Edit', () => {
      const data = loadTasks();
      const idx = data.tasks.findIndex(t => t.id === id);
      if (idx >= 0) {
        data.tasks[idx] = { ...data.tasks[idx], ...updates };
        saveTasks(data, 'app');
        syncToMarkdown();
      }
    }, { action: 'update', taskId: id });
    
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  
  // DELETE /api/tasks/:id - delete task
  if (req.method === 'DELETE' && url.startsWith('/api/tasks/')) {
    const id = url.split('/')[3];
    
    enqueue('App Edit', () => {
      const data = loadTasks();
      data.tasks = data.tasks.filter(t => t.id !== id);
      saveTasks(data, 'app');
      syncToMarkdown();
    }, { action: 'delete', taskId: id });
    
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  
  // POST /api/sync - force sync (for ClawdBot)
  if (req.method === 'POST' && url === '/api/sync') {
    enqueue('ClawdBot Edit', () => {
      syncToMarkdown();
    }, { action: 'force-sync' });
    
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  
  // ============ CALENDAR ENDPOINTS ============
  
  // GET /api/calendar/status - connection status
  if (req.method === 'GET' && url === '/api/calendar/status') {
    if (!calendarIntegration) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: 'Calendar integration not loaded' }));
      return;
    }
    calendarIntegration.getCalendarStatus().then(status => {
      res.writeHead(200);
      res.end(JSON.stringify(status));
    }).catch(err => {
      res.writeHead(500);
      res.end(JSON.stringify({ error: err.message }));
    });
    return;
  }
  
  // GET /api/calendar/meetings - list upcoming meetings from all calendars
  if (req.method === 'GET' && url.startsWith('/api/calendar/meetings')) {
    if (!calendarIntegration) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: 'Calendar integration not loaded' }));
      return;
    }
    const urlParams = new URL(url, 'http://localhost');
    const days = parseInt(urlParams.searchParams.get('days')) || 30;
    
    calendarIntegration.fetchAllMeetings(days).then(meetings => {
      res.writeHead(200);
      res.end(JSON.stringify({ meetings }));
    }).catch(err => {
      res.writeHead(500);
      res.end(JSON.stringify({ error: err.message }));
    });
    return;
  }
  
  // POST /api/calendar/sync - sync calendar to tasks
  if (req.method === 'POST' && url === '/api/calendar/sync') {
    if (!calendarIntegration) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: 'Calendar integration not loaded' }));
      return;
    }
    
    calendarIntegration.syncCalendarToTasks().then(result => {
      // Also sync markdown
      syncToMarkdown();
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, ...result }));
    }).catch(err => {
      res.writeHead(500);
      res.end(JSON.stringify({ error: err.message }));
    });
    return;
  }
  
  // POST /api/calendar/check - check availability
  if (req.method === 'POST' && url === '/api/calendar/check') {
    if (!calendarIntegration) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: 'Calendar integration not loaded' }));
      return;
    }
    
    const { start, end } = JSON.parse(body);
    calendarIntegration.checkConflicts(start, end).then(result => {
      res.writeHead(200);
      res.end(JSON.stringify(result));
    }).catch(err => {
      res.writeHead(500);
      res.end(JSON.stringify({ error: err.message }));
    });
    return;
  }
  
  res.writeHead(404);
  res.end(JSON.stringify({ error: 'Not found' }));
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', () => {
    if (req.url.startsWith('/api/')) {
      handleAPI(req, res, body);
    } else {
      // Serve static files
      let filePath = req.url === '/' ? '/index.html' : req.url;
      serveStatic(res, path.join(APP_DIR, filePath));
    }
  });
});

// ============ DAILY ROLLOVER ============
// Handles date transitions: tomorrow→today, today→overdue, etc.
function runDailyRollover() {
  const data = loadTasks();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const todayStr = today.toISOString().split('T')[0]; // YYYY-MM-DD
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = yesterday.toISOString().split('T')[0];
  
  let changes = 0;
  
  data.tasks.forEach(task => {
    if (task.done) return; // Skip completed tasks
    
    // 1. Tomorrow → Today
    if (task.time === 'tomorrow') {
      task.time = 'today';
      // If task had no date, set it to today
      if (!task.date) {
        task.date = todayStr;
      }
      changes++;
      console.log(`[ROLLOVER] Tomorrow→Today: "${task.title}"`);
    }
    
    // 2. Today → Overdue (if task date is in the past)
    else if (task.time === 'today') {
      // Check if task has a date that's past
      if (task.date) {
        const taskDate = new Date(task.date + 'T00:00:00');
        if (taskDate < today) {
          task.time = 'overdue';
          task.overdueDate = task.date;
          changes++;
          console.log(`[ROLLOVER] Today→Overdue: "${task.title}" (was due ${task.date})`);
        }
      } else {
        // No date - assume it was for yesterday, mark overdue
        task.time = 'overdue';
        task.overdueDate = yesterdayStr;
        changes++;
        console.log(`[ROLLOVER] Today→Overdue: "${task.title}" (no date, assumed yesterday)`);
      }
    }
    
    // 3. This Week tasks with past dates → Overdue
    else if (task.time === 'week' && task.date) {
      const taskDate = new Date(task.date + 'T00:00:00');
      if (taskDate < today) {
        task.time = 'overdue';
        task.overdueDate = task.date;
        changes++;
        console.log(`[ROLLOVER] Week→Overdue: "${task.title}" (was due ${task.date})`);
      }
    }
    
    // 4. This Month tasks with past dates → Overdue
    else if (task.time === 'month' && task.date) {
      const taskDate = new Date(task.date + 'T00:00:00');
      if (taskDate < today) {
        task.time = 'overdue';
        task.overdueDate = task.date;
        changes++;
        console.log(`[ROLLOVER] Month→Overdue: "${task.title}" (was due ${task.date})`);
      }
    }
  });
  
  if (changes > 0) {
    saveTasks(data, 'rollover');
    syncToMarkdown();
    console.log(`[ROLLOVER] Updated ${changes} task(s)`);
    logSync('daily-rollover', { tasksUpdated: changes });
  } else {
    console.log('[ROLLOVER] No tasks needed updating');
  }
  
  return changes;
}

// Schedule next midnight rollover
function scheduleMidnightRollover() {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setDate(midnight.getDate() + 1);
  midnight.setHours(0, 0, 30, 0); // 30 seconds past midnight to be safe
  
  const msUntilMidnight = midnight - now;
  
  console.log(`[ROLLOVER] Next rollover scheduled in ${Math.round(msUntilMidnight / 1000 / 60)} minutes`);
  
  setTimeout(() => {
    console.log('[ROLLOVER] Running midnight rollover...');
    runDailyRollover();
    scheduleMidnightRollover(); // Schedule next one
  }, msUntilMidnight);
}

// ============ CALENDAR SYNC ============
const CALENDAR_SYNC_INTERVAL = 5 * 60 * 1000; // 5 minutes

async function runCalendarSync() {
  if (!calendarIntegration) return;
  
  try {
    const result = await calendarIntegration.syncCalendarToTasks();
    if (result.added > 0 || result.updated > 0) {
      syncToMarkdown();
    }
  } catch (err) {
    console.error('Calendar sync error:', err.message);
  }
}

// ============ STARTUP ============
console.log(`Starting Task Sync Server on port ${PORT}...`);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`✓ Server running at http://localhost:${PORT}`);
  console.log(`✓ API available at http://localhost:${PORT}/api/tasks`);
  
  // Initial sync
  syncToMarkdown();
  mdLastMtime = fs.statSync(TASKS_MD).mtimeMs;
  
  // Start file watcher
  watchMarkdownFile();
  console.log('✓ File watcher started for tasks.md');
  
  // Initial calendar sync
  if (calendarIntegration) {
    console.log('✓ Calendar integration loaded');
    runCalendarSync();
    
    // Periodic calendar sync
    setInterval(runCalendarSync, CALENDAR_SYNC_INTERVAL);
    console.log(`✓ Calendar sync scheduled every ${CALENDAR_SYNC_INTERVAL / 60000} minutes`);
  }
  
  // Run daily rollover on startup (catches up if server was down at midnight)
  console.log('✓ Running startup rollover check...');
  const rolloverChanges = runDailyRollover();
  
  // Schedule midnight rollover
  scheduleMidnightRollover();
  console.log('✓ Midnight rollover scheduled');
});
