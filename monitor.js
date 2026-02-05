#!/usr/bin/env node

/**
 * OpenClaw Health Monitor Service
 * Monitors OpenClaw system health and provides status via API
 */

const http = require('http');
const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// Configuration
const CONFIG = {
    checkInterval: 30000, // 30 seconds
    crashThreshold: 3, // Failures before crash declared
    cooldownMinutes: 30,
    logFile: path.join(__dirname, 'logs', 'monitor.log'),
    dataFile: path.join(__dirname, 'data', 'status.json')
};

// State
let state = {
    status: 'unknown', // unknown, healthy, degraded, crashed, recovering
    checks: {
        gateway: { lastCheck: null, status: 'unknown', failures: 0 },
        cpu: { lastCheck: null, usage: 0, status: 'unknown' },
        memory: { lastCheck: null, usage: 0, status: 'unknown' }
    },
    lastRecovery: null,
    recoveryHistory: [],
    lastBackup: null,
    uptime: 0
};

// Ensure directories exist
['logs', 'data'].forEach(dir => {
    const dirPath = path.join(__dirname, dir);
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
});

// Logger
function log(message, type = 'INFO') {
    const timestamp = new Date().toISOString();
    const entry = `[${timestamp}] [${type}] ${message}\n`;
    fs.appendFileSync(CONFIG.logFile, entry);
    console.log(entry.trim());
}

// Check if OpenClaw gateway is responding
function checkGateway() {
    try {
        const result = execSync('openclaw gateway status --json 2>&1', { 
            encoding: 'utf8', 
            timeout: 5000 
        });
        
        if (result.includes('running') || result.includes('alive')) {
            return { success: true, message: 'Gateway responding' };
        }
        return { success: false, message: 'Gateway not running' };
    } catch (error) {
        return { success: false, message: error.message.split('\n')[0] };
    }
}

// Get CPU usage
function getCpuUsage() {
    try {
        const result = execSync('ps -A -o %cpu | awk "{s+=$1} END {print s}"', { 
            encoding: 'utf8',
            timeout: 5000
        });
        return parseFloat(result.trim()) || 0;
    } catch {
        return 0;
    }
}

// Get Memory usage
function getMemoryUsage() {
    try {
        const result = execSync('ps -A -o %mem | awk "{s+=$1} END {print s}"', { 
            encoding: 'utf8',
            timeout: 5000
        });
        return parseFloat(result.trim()) || 0;
    } catch {
        return 0;
    }
}

// Get OpenClaw uptime
function getUptime() {
    try {
        const result = execSync('openclaw gateway status 2>&1', { 
            encoding: 'utf8',
            timeout: 5000
        });
        // Extract uptime from output
        const uptimeMatch = result.match(/uptime[:\s]+(\d+)/i);
        if (uptimeMatch) {
            return parseInt(uptimeMatch[1]);
        }
        return 0;
    } catch {
        return 0;
    }
}

// Perform health check
function performHealthCheck() {
    log('Performing health check...');
    
    const now = Date.now();
    
    // Check gateway
    const gatewayResult = checkGateway();
    state.checks.gateway.lastCheck = now;
    
    if (gatewayResult.success) {
        state.checks.gateway.status = 'healthy';
        state.checks.gateway.failures = 0;
    } else {
        state.checks.gateway.failures++;
        state.checks.gateway.status = state.checks.gateway.failures >= CONFIG.crashThreshold 
            ? 'crashed' : 'degraded';
    }
    
    // Check resources
    state.checks.cpu.usage = getCpuUsage();
    state.checks.cpu.lastCheck = now;
    state.checks.cpu.status = state.checks.cpu.usage > 90 ? 'critical' : 
                             state.checks.cpu.usage > 70 ? 'warning' : 'healthy';
    
    state.checks.memory.usage = getMemoryUsage();
    state.checks.memory.lastCheck = now;
    state.checks.memory.status = state.checks.memory.usage > 80 ? 'critical' : 
                                state.checks.memory.usage > 60 ? 'warning' : 'healthy';
    
    // Determine overall status
    if (state.checks.gateway.status === 'crashed') {
        state.status = 'crashed';
    } else if (state.checks.gateway.status === 'degraded' || 
               state.checks.cpu.status === 'critical' || 
               state.checks.memory.status === 'critical') {
        state.status = 'degraded';
    } else {
        state.status = 'healthy';
    }
    
    state.uptime = getUptime();
    
    // Save state
    saveState();
    
    log(`Health check complete: ${state.status}`);
    return state;
}

// Save state to file
function saveState() {
    fs.writeFileSync(CONFIG.dataFile, JSON.stringify(state, null, 2));
}

// Load state from file
function loadState() {
    if (fs.existsSync(CONFIG.dataFile)) {
        try {
            const data = JSON.parse(fs.readFileSync(CONFIG.dataFile, 'utf8'));
            Object.assign(state, data);
            log('State loaded from file');
        } catch (e) {
            log('Failed to load state', 'ERROR');
        }
    }
}

// Recovery actions
async function performRecovery(level = 1) {
    log(`Starting recovery level ${level}...`);
    state.status = 'recovering';
    saveState();
    
    const action = {
        level,
        timestamp: new Date().toISOString(),
        success: false,
        details: []
    };
    
    try {
        switch (level) {
            case 1: // Restart gateway
                log('Attempting gateway restart...');
                execSync('openclaw gateway restart', { timeout: 30000 });
                action.details.push('Gateway restarted');
                break;
                
            case 2: // Reinstall OpenClaw
                log('Reinstalling OpenClaw...');
                execSync('npm install -g openclaw --force', { timeout: 120000 });
                action.details.push('OpenClaw reinstalled');
                break;
                
            case 3: // Restore from AIH backup
                log('Restoring from AIH backup...');
                try {
                    execSync('node aih-backup.js restore latest', { timeout: 60000 });
                    action.details.push('Restored from AIH backup');
                } catch (e) {
                    action.details.push('AIH restore failed - may need manual intervention');
                }
                break;
                
            case 4: // Nuclear reset
                log('Nuclear reset requested - manual intervention needed');
                action.details.push('Nuclear reset required - manual intervention needed');
                break;
        }
        
        action.success = true;
        log(`Recovery level ${level} completed`);
    } catch (error) {
        action.success = false;
        action.details.push(`Error: ${error.message}`);
        log(`Recovery level ${level} failed: ${error.message}`, 'ERROR');
    }
    
    state.lastRecovery = {
        ...action,
        timestamp: new Date().toISOString()
    };
    
    state.recoveryHistory.unshift(action);
    state.recoveryHistory = state.recoveryHistory.slice(0, 50); // Keep last 50
    
    // Check if recovery worked
    setTimeout(() => {
        performHealthCheck();
        if (state.status === 'healthy') {
            log('Recovery successful!');
        }
    }, 10000);
    
    saveState();
    return action;
}

// HTTP Server
function startServer() {
    const server = http.createServer((req, res) => {
        // CORS headers
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        
        if (req.method === 'OPTIONS') {
            res.writeHead(200);
            res.end();
            return;
        }
        
        // API Routes
        if (req.url === '/api/status' && req.method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(state));
            return;
        }
        
        if (req.url === '/api/health' && req.method === 'POST') {
            performHealthCheck();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(state));
            return;
        }
        
        if (req.url === '/api/recover' && req.method === 'POST') {
            let body = '';
            req.on('data', chunk => body += chunk);
            req.on('end', async () => {
                const { level } = JSON.parse(body || '{}');
                const result = await performRecovery(level || 1);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(result));
            });
            return;
        }
        
        if (req.url === '/api/logs' && req.method === 'GET') {
            if (fs.existsSync(CONFIG.logFile)) {
                const logs = fs.readFileSync(CONFIG.logFile, 'utf8')
                    .split('\n')
                    .slice(-100)
                    .join('\n');
                res.writeHead(200, { 'Content-Type': 'text/plain' });
                res.end(logs);
            } else {
                res.writeHead(200, { 'Content-Type': 'text/plain' });
                res.end('No logs yet');
            }
            return;
        }
        
        if (req.url === '/' || req.url === '/index.html') {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(generateDashboard());
            return;
        }
        
        // 404
        res.writeHead(404);
        res.end('Not Found');
    });
    
    const PORT = process.env.PORT || 3000;
    server.listen(PORT, () => {
        log(`Monitor server running on port ${PORT}`);
        console.log(`\n🦝 OpenClaw Monitor running at http://localhost:${PORT}`);
    });
}

// Generate dashboard HTML
function generateDashboard() {
    const statusColor = {
        healthy: '#22c55e',
        degraded: '#eab308',
        crashed: '#ef4444',
        recovering: '#3b82f6',
        unknown: '#6b7280'
    };
    
    const cpuBars = '█'.repeat(Math.round(state.checks.cpu.usage / 5)) + 
                   '░'.repeat(20 - Math.round(state.checks.cpu.usage / 5));
    const memBars = '█'.repeat(Math.round(state.checks.memory.usage / 5)) + 
                   '░'.repeat(20 - Math.round(state.checks.memory.usage / 5));
    
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>🦝 OpenClaw Monitor</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { 
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
            min-height: 100vh;
            color: #e2e8f0;
            padding: 20px;
        }
        .container { max-width: 900px; margin: 0 auto; }
        h1 { text-align: center; margin-bottom: 30px; font-size: 2rem; }
        
        .status-card {
            background: rgba(255,255,255,0.05);
            border-radius: 16px;
            padding: 30px;
            text-align: center;
            margin-bottom: 20px;
            border: 1px solid rgba(255,255,255,0.1);
        }
        .status-indicator {
            display: inline-block;
            width: 20px;
            height: 20px;
            border-radius: 50%;
            margin-right: 10px;
            animation: pulse 2s infinite;
        }
        @keyframes pulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.5; }
        }
        .status-text { font-size: 2rem; font-weight: bold; text-transform: uppercase; }
        
        .metrics-grid {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 20px;
            margin-bottom: 20px;
        }
        .metric-card {
            background: rgba(255,255,255,0.05);
            border-radius: 12px;
            padding: 20px;
            border: 1px solid rgba(255,255,255,0.1);
        }
        .metric-title { font-size: 0.875rem; color: #94a3b8; margin-bottom: 10px; }
        .metric-value { font-size: 1.5rem; font-weight: bold; }
        .metric-bar { 
            background: #374151; 
            border-radius: 10px; 
            height: 10px; 
            margin-top: 10px;
            overflow: hidden;
        }
        .metric-fill {
            height: 100%;
            border-radius: 10px;
            transition: width 0.5s ease;
        }
        
        .actions { margin-bottom: 20px; }
        .btn {
            display: inline-block;
            padding: 12px 24px;
            border-radius: 8px;
            border: none;
            font-size: 1rem;
            cursor: pointer;
            margin: 5px;
            transition: transform 0.2s, opacity 0.2s;
        }
        .btn:hover { transform: scale(1.05); opacity: 0.9; }
        .btn-check { background: #3b82f6; color: white; }
        .btn-recover { background: #ef4444; color: white; }
        
        .recovery-history {
            background: rgba(255,255,255,0.05);
            border-radius: 12px;
            padding: 20px;
            border: 1px solid rgba(255,255,255,0.1);
            max-height: 300px;
            overflow-y: auto;
        }
        .history-item {
            padding: 10px;
            border-bottom: 1px solid rgba(255,255,255,0.1);
            font-size: 0.875rem;
        }
        .history-item:last-child { border-bottom: none; }
        .history-success { color: #22c55e; }
        .history-failed { color: #ef4444; }
        
        .backup-info {
            background: rgba(255,255,255,0.05);
            border-radius: 12px;
            padding: 20px;
            margin-top: 20px;
            border: 1px solid rgba(255,255,255,0.1);
        }
    </style>
</head>
<body>
    <div class="container">
        <h1>🦝 OpenClaw Monitor</h1>
        
        <div class="status-card">
            <span class="status-indicator" style="background: ${statusColor[state.status] || '#6b7280'}"></span>
            <span class="status-text" style="color: ${statusColor[state.status] || '#6b7280'}">${state.status}</span>
        </div>
        
        <div class="metrics-grid">
            <div class="metric-card">
                <div class="metric-title">CPU Usage</div>
                <div class="metric-value">${state.checks.cpu.usage.toFixed(1)}%</div>
                <div class="metric-bar">
                    <div class="metric-fill" style="width: ${state.checks.cpu.usage}%; background: ${state.checks.cpu.status === 'healthy' ? '#22c55e' : '#ef4444'}"></div>
                </div>
            </div>
            <div class="metric-card">
                <div class="metric-title">Memory Usage</div>
                <div class="metric-value">${state.checks.memory.usage.toFixed(1)}%</div>
                <div class="metric-bar">
                    <div class="metric-fill" style="width: ${state.checks.memory.usage}%; background: ${state.checks.memory.status === 'healthy' ? '#22c55e' : '#ef4444'}"></div>
                </div>
            </div>
        </div>
        
        <div class="actions">
            <button class="btn btn-check" onclick="checkHealth()">🏥 Check Health</button>
            <button class="btn btn-recover" onclick="recover()">🔄 Recovery Level 1</button>
        </div>
        
        <div class="recovery-history">
            <h3>Recovery History</h3>
            <div id="history"></div>
        </div>
        
        <div class="backup-info">
            <h3>💾 AIH Backup Status</h3>
            <p>Last Backup: ${state.lastBackup || 'Unknown'}</p>
        </div>
    </div>
    
    <script>
        async function fetchStatus() {
            try {
                const res = await fetch('/api/status');
                const data = await res.json();
                updateUI(data);
            } catch (e) {
                console.error('Failed to fetch status:', e);
            }
        }
        
        function updateUI(data) {
            const statusColors = {
                healthy: '#22c55e',
                degraded: '#eab308',
                crashed: '#ef4444',
                recovering: '#3b82f6',
                unknown: '#6b7280'
            };
            
            document.querySelector('.status-text').textContent = data.status;
            document.querySelector('.status-text').style.color = statusColors[data.status] || '#6b7280';
            document.querySelector('.status-indicator').style.background = statusColors[data.status] || '#6b7280';
            
            // Update metrics
            document.querySelectorAll('.metric-value')[0].textContent = data.checks.cpu.usage.toFixed(1) + '%';
            document.querySelectorAll('.metric-value')[1].textContent = data.checks.memory.usage.toFixed(1) + '%';
            
            // Update history
            const historyHtml = data.recoveryHistory.map(item => {
                const time = new Date(item.timestamp).toLocaleString();
                const status = item.success ? '✅' : '❌';
                return \`<div class="history-item">\${status} Level \${item.level} - \${time}</div>\`;
            }).join('');
            document.getElementById('history').innerHTML = historyHtml || '<div class="history-item">No recovery actions yet</div>';
        }
        
        async function checkHealth() {
            const btn = document.querySelector('.btn-check');
            btn.textContent = 'Checking...';
            await fetch('/api/health', { method: 'POST' });
            await fetchStatus();
            btn.textContent = '🏥 Check Health';
        }
        
        async function recover(level = 1) {
            if (!confirm('Perform recovery level ' + level + '?')) return;
            await fetch('/api/recover', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ level })
            });
            setTimeout(fetchStatus, 2000);
        }
        
        // Initial load and refresh
        fetchStatus();
        setInterval(fetchStatus, 30000);
    </script>
</body>
</html>`;
}

// Main
function main() {
    loadState();
    startServer();
    performHealthCheck();
    
    // Periodic health checks
    setInterval(performHealthCheck, CONFIG.checkInterval);
    
    log('OpenClaw Monitor started');
}

main();
