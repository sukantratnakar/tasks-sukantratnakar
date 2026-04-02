#!/bin/bash
# Task Sync Server Launcher

cd "$(dirname "$0")"

# Kill any existing server
pkill -f "node.*sync-server.js" 2>/dev/null

echo "Starting Task Sync Server..."
node server/sync-server.js
