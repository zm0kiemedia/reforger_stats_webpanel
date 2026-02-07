# Arma Reforger Stats WebPanel - Deployment Instructions

## Table of Contents
1. [Prerequisites](#prerequisites)
2. [Initial Setup](#initial-setup)
3. [Installation Steps](#installation-steps)
4. [Configuration](#configuration)
5. [Running with PM2](#running-with-pm2)
6. [Nginx Reverse Proxy](#nginx-reverse-proxy)
7. [Connecting Game Servers](#connecting-game-servers)
8. [Troubleshooting](#troubleshooting)
9. [Maintenance](#maintenance)

---

## Prerequisites

- **OS**: Ubuntu 20.04+ / Debian 11+ (recommended) or any Linux distribution
- **Node.js**: v18.x or v20.x LTS
- **PM2**: For process management
- **Nginx**: For reverse proxy (optional but recommended)
- **Git**: For repository cloning
- **Firewall**: Port 3000 (or custom) accessible

---

## Initial Setup

### 1. Install Node.js

```bash
# Using NodeSource repository (Ubuntu/Debian)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Verify installation
node --version
npm --version
```

### 2. Install PM2

```bash
sudo npm install -g pm2

# Configure PM2 to start on system boot
pm2 startup
# Follow the instruction PM2 prints out (copy-paste the command)
```

### 3. Install Nginx (Optional but Recommended)

```bash
sudo apt update
sudo apt install -y nginx

# Enable and start Nginx
sudo systemctl enable nginx
sudo systemctl start nginx
```

---

## Installation Steps

### Step 1: Clone Repository

```bash
# Navigate to your web server directory
cd /var/www

# Clone the repository
sudo git clone https://github.com/zm0kiemedia/reforger_stats_webpanel.git
cd reforger_stats_webpanel

# Set permissions
sudo chown -R $USER:$USER /var/www/reforger_stats_webpanel
```

### Step 2: Install Dependencies

```bash
npm install
```

### Step 3: Create Environment Configuration

```bash
# Create .env file
nano .env
```

Add the following configuration:

```env
# Server Configuration
PORT=3000
NODE_ENV=production

# Database
DB_PATH=./stats.db

# CORS Configuration (replace with your domain)
ALLOWED_ORIGINS=https://yourdomain.com,http://your-game-server-ip:2001

# Optional: Basic Auth for Dashboard (recommended)
# DASHBOARD_USER=admin
# DASHBOARD_PASSWORD=your_secure_password
```

Save and exit (`Ctrl+X`, then `Y`, then `Enter`).

### Step 4: Initialize Database

```bash
# The database will be created automatically on first run
# Optionally, you can start the server once to initialize:
npm start

# Wait for "Server running at http://localhost:3000"
# Then stop with Ctrl+C
```

---

## Configuration

### Configure CORS

Edit `server.js` to update CORS origins if you didn't use environment variables:

```javascript
const io = new Server(server, {
    cors: {
        origin: ["https://yourdomain.com", "http://your-game-server-ip:2001"],
        methods: ["GET", "POST"]
    }
});
```

---

## Running with PM2

### Create PM2 Ecosystem File

```bash
nano ecosystem.config.js
```

Add the following content:

```javascript
module.exports = {
  apps: [{
    name: 'reforger-stats',
    script: './server.js',
    instances: 1,
    exec_mode: 'fork',
    watch: false,
    max_memory_restart: '500M',
    env: {
      NODE_ENV: 'production',
      PORT: 3000
    },
    error_file: './logs/err.log',
    out_file: './logs/out.log',
    log_file: './logs/combined.log',
    time: true,
    autorestart: true,
    max_restarts: 10,
    min_uptime: '10s'
  }]
};
```

### Start Application with PM2

```bash
# Create logs directory
mkdir -p logs

# Start the application
pm2 start ecosystem.config.js

# Save PM2 process list
pm2 save

# Check status
pm2 status

# View logs
pm2 logs reforger-stats

# Monitor
pm2 monit
```

### PM2 Commands Reference

```bash
# Restart application
pm2 restart reforger-stats

# Stop application
pm2 stop reforger-stats

# Delete from PM2
pm2 delete reforger-stats

# View logs (last 200 lines)
pm2 logs reforger-stats --lines 200

# Flush logs
pm2 flush
```

---

## Nginx Reverse Proxy

### Configure Nginx

```bash
sudo nano /etc/nginx/sites-available/reforger-stats
```

Add the following configuration:

```nginx
server {
    listen 80;
    server_name stats.yourdomain.com;  # Replace with your domain

    # Redirect HTTP to HTTPS (after SSL setup)
    # return 301 https://$server_name$request_uri;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # WebSocket Support for Socket.IO
    location /socket.io/ {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

### Enable Site and Restart Nginx

```bash
# Enable the site
sudo ln -s /etc/nginx/sites-available/reforger-stats /etc/nginx/sites-enabled/

# Test configuration
sudo nginx -t

# Restart Nginx
sudo systemctl restart nginx
```

### Setup SSL with Let's Encrypt (Recommended)

```bash
# Install Certbot
sudo apt install -y certbot python3-certbot-nginx

# Obtain certificate
sudo certbot --nginx -d stats.yourdomain.com

# Certificate will auto-renew
sudo certbot renew --dry-run
```

---

## Connecting Game Servers

### Arma Reforger Mod Configuration

In your Enfusion script (`zm0kie_StatsManagerComponent.c`), configure the HTTP service with your production URL:

```c
// Replace with your actual domain
m_HttpService = new zm0kie_HttpService("https://stats.yourdomain.com");
```

### Firewall Configuration

If using a firewall, allow HTTP/HTTPS traffic:

```bash
# UFW (Ubuntu)
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 3000/tcp  # Only if NOT using Nginx reverse proxy

# Reload firewall
sudo ufw reload
```

### Test Connection from Game Server

```bash
# Test POST endpoint
curl -X POST https://stats.yourdomain.com/api/events \
  -H "Content-Type: application/json" \
  -d '{"type":"TEST","message":"Connection test"}'

# Expected response:
# {"status":"success","id":1}
```

---

## Troubleshooting

### Check Application Status

```bash
# PM2 status
pm2 status

# View recent logs
pm2 logs reforger-stats --lines 50

# Check for errors
pm2 logs reforger-stats --err
```

### Database Issues

```bash
# Check if database file exists
ls -lh stats.db

# Database permissions
chmod 664 stats.db
```

### Port Already in Use

```bash
# Find process using port 3000
sudo lsof -i :3000

# Kill process if needed
sudo kill -9 <PID>
```

### WebSocket Connection Issues

1. **Check CORS configuration** in `server.js`
2. **Verify Nginx proxy** is passing WebSocket headers correctly
3. **Clear browser cache** `Ctrl+Shift+R`
4. **Check browser console** for connection errors

### Nginx Issues

```bash
# Check Nginx status
sudo systemctl status nginx

# View error logs
sudo tail -f /var/log/nginx/error.log

# Test configuration
sudo nginx -t

# Restart Nginx
sudo systemctl restart nginx
```

---

## Maintenance

### Update Application

```bash
cd /var/www/reforger_stats_webpanel

# Pull latest changes
git pull origin main

# Install any new dependencies
npm install

# Restart application
pm2 restart reforger-stats
```

### Backup Database

```bash
# Create backups directory
mkdir -p /var/backups/reforger-stats

# Backup database
cp stats.db /var/backups/reforger-stats/stats_$(date +%Y%m%d_%H%M%S).db

# Automated daily backup (add to crontab)
crontab -e

# Add this line:
# 0 2 * * * cp /var/www/reforger_stats_webpanel/stats.db /var/backups/reforger-stats/stats_$(date +\%Y\%m\%d_\%H\%M\%S).db
```

### Monitor Logs

```bash
# Real-time logs
pm2 logs reforger-stats

# Specific log file
tail -f logs/combined.log

# Search logs for errors
grep  "ERROR" logs/combined.log
```

### Database Maintenance

```bash
# Check database size
du -h stats.db

# Vacuum database (compact)
sqlite3 stats.db "VACUUM;"

# View event count
sqlite3 stats.db "SELECT COUNT(*) FROM events;"
```

---

## Health Checks

### Application Health

```bash
# Check if server is responding
curl http://localhost:3000/api/events/recent

# Expected: JSON array of events
```

### PM2 Monitoring

```bash
# View resource usage
pm2 monit

# Process information
pm2 info reforger-stats
```

---

## Security Recommendations

1. **Use HTTPS**: Always use SSL certificates in production
2. **Firewall**: Only expose necessary ports
3. **Regular Updates**: Keep Node.js and dependencies updated
4. **Database Backups**: Schedule automated backups
5. **Log Rotation**: Configure log rotation to prevent disk fill
6. **Strong Passwords**: If using dashboard authentication
7. **Rate Limiting**: Consider adding rate limiting for API endpoints

---

## Performance Tuning

### For High-Traffic Servers

1. **Increase PM2 instances** (if using cluster mode):
   ```javascript
   instances: 'max', // Use all CPU cores
   exec_mode: 'cluster'
   ```

2. **Enable Nginx caching** for static files

3. **Database optimization**:
   - Add indexes for frequently queried columns
   - Archive old events periodically

4. **Implement log rotation**:
   ```bash
   pm2 install pm2-logrotate
   pm2 set pm2-logrotate:max_size 10M
   pm2 set pm2-logrotate:retain 7
   ```

---

## Support

For issues or questions:
- GitHub Issues: https://github.com/zm0kiemedia/reforger_stats_webpanel/issues
- Check logs: `pm2 logs reforger-stats`
- Review Nginx logs: `/var/log/nginx/error.log`

---

**Deployment Complete!** 🚀

Access your dashboard at: `https://stats.yourdomain.com/dashboard.html`
