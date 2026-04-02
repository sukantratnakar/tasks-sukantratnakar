# Task Sync System Documentation

*Created: February 6, 2026*

---

## Overview

Bidirectional task synchronization between:
- **PWA App** (mobile/web interface)
- **tasks.md** (human-readable markdown file)
- **ClawdBot** (voice/text commands)

## Architecture

```
┌─────────────┐     ┌──────────────┐     ┌───────────────┐
│   PWA App   │◄───►│  Sync Server │◄───►│   tasks.md    │
│  (browser)  │     │  (Node.js)   │     │   (file)      │
└─────────────┘     └──────────────┘     └───────────────┘
                           ▲
                           │
                    ┌──────┴──────┐
                    │  ClawdBot   │
                    │  commands   │
                    └─────────────┘
```

## Folder Structure

```
Tasks/
├── app/                  # PWA frontend
│   ├── index.html        # Main app
│   ├── manifest.json     # PWA manifest
│   └── icon-*.png        # App icons
├── data/                 # Data files
│   ├── tasks.json        # Source of truth (JSON)
│   └── tasks.md          # Human-readable sync
├── server/               # Backend
│   └── sync-server.js    # Node.js sync server
├── docs/                 # Documentation
│   └── SYSTEM.md         # This file
├── logs/                 # Sync logs
│   └── task-sync-log.jsonl
└── start.sh              # Server launcher
```

## Core Principles

### 1. Sequential Queue Processing
- All sync operations go through a FIFO queue
- Only ONE operation processes at a time
- Prevents conflicts mathematically

### 2. Event-Driven Only
- NO scheduled/periodic syncs
- Sync only when changes detected
- Zero edits = zero messages used

### 3. Three Edit Sources
| Source | Detection | Flow |
|--------|-----------|------|
| App | API call | App → Server → tasks.json → tasks.md |
| Manual | File watcher | tasks.md → Server → tasks.json → App |
| ClawdBot | Direct edit | tasks.json → tasks.md + App refresh |

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/tasks | List all tasks |
| POST | /api/tasks | Add new task |
| PUT | /api/tasks/:id | Update task |
| DELETE | /api/tasks/:id | Delete task |
| POST | /api/sync | Force sync (ClawdBot) |

## Logging

Every sync operation logs to `logs/task-sync-log.jsonl`:

```json
{
  "timestamp": "2026-02-06T07:55:00.000Z",
  "operationType": "App Edit",
  "messagesUsed": 1,
  "action": "add",
  "taskId": "1738838100000"
}
```

### Operation Types
- **App Edit** - User changed task in PWA
- **Manual Edit** - User edited tasks.md directly
- **ClawdBot Edit** - ClawdBot command executed

## Starting the Server

```bash
cd ~/clawd/Tasks
./start.sh
```

Or manually:
```bash
node server/sync-server.js
```

Server runs on **http://localhost:8080**

## App Access

- **Local:** http://localhost:8080
- **Network:** http://Sukants-Mac-mini.local:8080

### Install on iPhone
1. Open URL in Safari
2. Tap Share → "Add to Home Screen"

## Task Data Model

```json
{
  "id": "1738838100000",
  "title": "Task title",
  "notes": "Optional notes",
  "category": "personal|crm|projects",
  "project": "custodian|lead-the-ship|ryan|dr-sudhir|other",
  "time": "today|week|month|someday",
  "priority": "super-urgent|important|low",
  "date": "2026-02-06",
  "done": false,
  "created": "2026-02-06T07:55:00.000Z"
}
```

## Projects

Current active projects:
- **Custodian** (Denise)
- **Lead the Ship** (3-Year Project)
- **Ryan** (Book)
- **Dr Sudhir**
- **Other** (misc projects)

---

*System designed for zero conflicts and optimized credit usage.*
