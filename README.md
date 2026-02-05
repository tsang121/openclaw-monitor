# OpenClaw Monitor

Self-healing OpenClaw monitoring system with dashboard.

## Features

- 🟢 System health monitoring (gateway, CPU, memory)
- 📊 Real-time dashboard with status indicators
- 🔄 Auto-recovery at multiple levels
- 📜 Recovery history logging
- 💾 AIH backup status integration
- 🌐 Web-based dashboard (accessible from anywhere)

## Quick Start

```bash
cd openclaw-monitor
npm start
```

Access at: http://localhost:3000

## Deployment to Railway

### 1. Push to GitHub

```bash
cd openclaw-monitor
git init
git add .
git commit -m "Initial commit - OpenClaw Monitor"
gh repo create openclaw-monitor --public --source=. --push
```

### 2. Deploy to Railway

1. Go to https://railway.app
2. Sign in with GitHub
3. Click "New Project" → "Deploy from GitHub repo"
4. Select `openclaw-monitor`
5. Railway auto-detects Node.js app
6. Click "Deploy"

### 3. Configure

After deployment, Railway provides a URL like:
```
https://openclaw-monitor-production.up.railway.app
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/` | GET | Dashboard HTML |
| `/api/status` | GET | Current status |
| `/api/health` | POST | Trigger health check |
| `/api/recover` | POST | Trigger recovery |
| `/api/logs` | GET | View logs |

## Recovery Levels

| Level | Action |
|-------|--------|
| 1 | Restart gateway |
| 2 | Reinstall OpenClaw |
| 3 | Restore from AIH backup |
| 4 | Manual intervention |

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| PORT | Server port | 3000 |

## Local Development

```bash
npm install
npm start
```

Monitor runs at http://localhost:3000
