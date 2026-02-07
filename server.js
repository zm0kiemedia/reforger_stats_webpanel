const express = require('express');
const bodyParser = require('body-parser');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",  // Configure this with your domain in production
        methods: ["GET", "POST"]
    }
});
const port = process.env.PORT || 3000;

// Middleware
app.use(bodyParser.text({ type: '*/*' }));
app.use(express.static('public'));

// Log all incoming requests
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    console.log('Headers:', req.headers);
    next();
});

// Database Setup
const db = new sqlite3.Database('./stats.db', (err) => {
    if (err) {
        console.error('Error opening database', err.message);
    } else {
        console.log('Connected to the SQLite database.');
        initializeDatabase();
    }
});

function initializeDatabase() {
    db.serialize(() => {
        // Events table to store raw game events
        db.run(`CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT,
            payload TEXT,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        // Players table (persistent stats)
        db.run(`CREATE TABLE IF NOT EXISTS players (
            steamId TEXT PRIMARY KEY,
            name TEXT,
            kills INTEGER DEFAULT 0,
            deaths INTEGER DEFAULT 0,
            playtime INTEGER DEFAULT 0,
            lastSeen DATETIME
        )`);

        // Online players table (active connections)
        db.run(`CREATE TABLE IF NOT EXISTS online_players (
            playerId TEXT PRIMARY KEY,
            playerName TEXT,
            connectedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
            lastSeen DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        console.log('Database tables initialized.');
    });
}

// WebSocket Connection
io.on('connection', (socket) => {
    console.log('🔌 Client connected to WebSocket');

    socket.on('disconnect', () => {
        console.log('🔌 Client disconnected from WebSocket');
    });
});

// Routes

// 1. Receive Event from Arma Reforger
app.post('/api/events', (req, res) => {
    const rawBody = req.body;
    console.log('[DEBUG] Raw Body Received:', rawBody);

    let eventData;
    try {
        eventData = JSON.parse(rawBody);
    } catch (e) {
        console.error('[ERROR] Failed to parse JSON:', e.message);
        return res.status(400).json({ error: 'Invalid JSON', details: e.message, raw: rawBody });
    }

    if (!eventData || !eventData.type) {
        return res.status(400).json({ error: 'Invalid event data' });
    }

    console.log(`[EVENT RECEIVED] Type: ${eventData.type}`, eventData);

    // Store raw event
    const stmt = db.prepare('INSERT INTO events (type, payload) VALUES (?, ?)');
    stmt.run(eventData.type, JSON.stringify(eventData), function (err) {
        if (err) {
            console.error('Error saving event:', err.message);
            return res.status(500).json({ error: 'Database error' });
        }

        // Broadcast event to all connected WebSocket clients
        const eventToSend = {
            id: this.lastID,
            type: eventData.type,
            payload: eventData,
            timestamp: new Date().toISOString()
        };

        console.log(`📡 Broadcasting event to ${io.engine.clientsCount} clients:`, eventToSend.type);
        io.emit('newEvent', eventToSend);

        res.status(200).json({ status: 'success', id: this.lastID });
    });
    stmt.finalize();

    // Process event for aggregated stats
    processEvent(eventData);
});

// 2. Get Recent Events
app.get('/api/events/recent', (req, res) => {
    const limit = parseInt(req.query.limit) || 50;
    db.all(`SELECT * FROM events ORDER BY timestamp DESC LIMIT ?`, [limit], (err, rows) => {
        if (err) {
            console.error('Error fetching events:', err.message);
            return res.status(500).json({ error: 'Database error' });
        }
        res.json(rows);
    });
});

// 3. Get Online Players
app.get('/api/players/online', (req, res) => {
    db.all(`SELECT * FROM online_players ORDER BY connectedAt ASC`, (err, rows) => {
        if (err) {
            console.error('Error fetching online players:', err.message);
            return res.status(500).json({ error: 'Database error' });
        }
        res.json(rows);
    });
});

// Helper: Process events to update aggregate stats
function processEvent(data) {
    if (data.type === 'ENTITY_KILL') {
        const icon = data.victimType === 'PLAYER' ? '💀' : (data.victimType === 'AI' ? '🤖' : '💥');
        console.log(`[GAMEPLAY] ${icon} KILL: ${data.killerName} -> ${data.victimName} (${data.victimType}) with ${data.weapon || 'Unknown'} (${data.distance || '0'}m)`);

        // Update lastSeen for killer
        if (data.killerPlayerId) {
            db.run(`UPDATE online_players SET lastSeen = CURRENT_TIMESTAMP WHERE playerId = ?`, [data.killerPlayerId]);
        }
    } else if (data.type === 'PLAYER_CONNECT') {
        console.log(`[PLAYER] 🟢 Player connected: ${data.playerName} (ID: ${data.playerId})`);

        // Add to persistent players table
        db.run(`INSERT INTO players (steamId, name, lastSeen) 
                VALUES (?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(steamId) DO UPDATE SET 
                name = excluded.name,
                lastSeen = CURRENT_TIMESTAMP`,
            [data.playerId, data.playerName]);

        // Add to online players table
        db.run(`INSERT INTO online_players (playerId, playerName, connectedAt, lastSeen)
                VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                ON CONFLICT(playerId) DO UPDATE SET
                playerName = excluded.playerName,
                lastSeen = CURRENT_TIMESTAMP`,
            [data.playerId, data.playerName], function (err) {
                if (!err) {
                    // Broadcast updated player list
                    broadcastPlayerList();
                }
            });
    } else if (data.type === 'PLAYER_DISCONNECT') {
        console.log(`[PLAYER] 🔴 Player disconnected: ${data.playerName} (ID: ${data.playerId})`);

        // Remove from online players
        db.run(`DELETE FROM online_players WHERE playerId = ?`, [data.playerId], function (err) {
            if (!err) {
                // Broadcast updated player list
                broadcastPlayerList();
            }
        });
    } else if (data.type === 'PLAYER_UNCONSCIOUS') {
        console.log(`[GAMEPLAY] Player ${data.playerName} (ID: ${data.playerId}) is now ${data.state ? 'UNCONSCIOUS' : 'CONSCIOUS'}`);

        // Update lastSeen
        if (data.playerId) {
            db.run(`UPDATE online_players SET lastSeen = CURRENT_TIMESTAMP WHERE playerId = ?`, [data.playerId]);
        }
    }
}

// Helper: Broadcast current player list to all connected clients
function broadcastPlayerList() {
    db.all(`SELECT * FROM online_players ORDER BY connectedAt ASC`, (err, rows) => {
        if (!err) {
            io.emit('playersUpdate', rows);
            console.log(`📡 Broadcasting player list: ${rows.length} online`);
        }
    });
}

// Start Server
server.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`);
    console.log(`WebSocket server ready`);
});
