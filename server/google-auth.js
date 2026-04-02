#!/usr/bin/env node
/**
 * Google OAuth Setup Script
 * Run once to authorize and save refresh token
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const CREDS_FILE = path.join(__dirname, '../../.google-credentials.json');
const TOKEN_FILE = path.join(__dirname, '../../.google-token.json');
const SCOPES = ['https://www.googleapis.com/auth/calendar.events'];

const creds = JSON.parse(fs.readFileSync(CREDS_FILE)).installed;

const authUrl = `https://accounts.google.com/o/oauth2/auth?` +
  `client_id=${creds.client_id}&` +
  `redirect_uri=http://localhost:3000/callback&` +
  `response_type=code&` +
  `scope=${encodeURIComponent(SCOPES.join(' '))}&` +
  `access_type=offline&` +
  `prompt=consent`;

console.log('\n🔐 Google Calendar Authorization\n');
console.log('Open this URL in your browser:\n');
console.log(authUrl);
console.log('\n⏳ Waiting for authorization...\n');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:3000');
  
  if (url.pathname === '/callback') {
    const code = url.searchParams.get('code');
    
    if (code) {
      // Exchange code for tokens
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: creds.client_id,
          client_secret: creds.client_secret,
          redirect_uri: 'http://localhost:3000/callback',
          grant_type: 'authorization_code'
        })
      });
      
      const tokens = await tokenRes.json();
      
      if (tokens.refresh_token) {
        fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens, null, 2));
        console.log('✅ Authorization successful! Token saved.');
        
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<h1>✅ Success!</h1><p>You can close this window. Google Calendar is now connected.</p>');
        
        setTimeout(() => process.exit(0), 1000);
      } else {
        console.error('❌ Error:', tokens);
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end('<h1>❌ Error</h1><p>Failed to get tokens. Check console.</p>');
      }
    } else {
      res.writeHead(400, { 'Content-Type': 'text/html' });
      res.end('<h1>❌ No code received</h1>');
    }
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(3000, () => {
  console.log('Server listening on port 3000...');
});
