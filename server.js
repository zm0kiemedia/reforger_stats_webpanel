const express = require('express');
const bodyParser = require('body-parser');
const mysql = require('mysql2/promise');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const passport = require('passport');
const SteamStrategy = require('passport-steam').Strategy;
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : "*",
        methods: ["GET", "POST"]
    }
});
const port = process.env.PORT || 3010;

// Database Connection Config
const dbOptions = {
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    namedPlaceholders: true
};
const pool = mysql.createPool(dbOptions);

// Session Store
const sessionStore = new MySQLStore({}, pool);

app.use(session({
    key: 'reforger_session',
    secret: process.env.SESSION_SECRET,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
        maxAge: 1000 * 60 * 60 * 24 * 7 // 7 days
    }
}));

// Passport Setup
passport.serializeUser((user, done) => {
    done(null, user);
});

passport.deserializeUser((obj, done) => {
    done(null, obj);
});

passport.use(new SteamStrategy({
    returnURL: process.env.STEAM_RETURN_URL,
    realm: process.env.STEAM_REALM,
    apiKey: process.env.STEAM_API_KEY
},
    async function (identifier, profile, done) {
        try {
            // Check if user exists
            const [rows] = await pool.query('SELECT * FROM users WHERE steamId = ?', [profile.id]);

            if (rows.length > 0) {
                // User exists, update info and return
                const user = rows[0];
                await pool.query('UPDATE users SET displayName = ?, avatar = ? WHERE steamId = ?',
                    [profile.displayName, profile.photos[2].value, profile.id]);
                return done(null, { ...user, displayName: profile.displayName, avatar: profile.photos[2].value });
            } else {
                // User does NOT exist. 
                // We return a "temporary" user object to redirect to setup page
                return done(null, {
                    steamId: profile.id,
                    displayName: profile.displayName,
                    avatar: profile.photos[2].value,
                    isNew: true
                });
            }
        } catch (err) {
            return done(err);
        }
    }
));

app.use(passport.initialize());
app.use(passport.session());

// Body Parsers - ORDER MATTERS
app.use(bodyParser.json());
app.use(bodyParser.text({ type: 'text/plain' }));
app.use(bodyParser.text({ type: 'application/x-www-form-urlencoded' }));
app.use(express.static('public'));

// Global Mission State
let currentMissionId = null;

// Deduplication Cache for Kills
const recentKills = new Map(); // Key: killerId-victimName, Value: timestamp

async function loadActiveMission() {
    const [rows] = await pool.query('SELECT id FROM missions WHERE status = "active" ORDER BY startTime DESC LIMIT 1');
    if (rows.length > 0) {
        currentMissionId = rows[0].id;
        console.log(`✅ Loaded active mission ID: ${currentMissionId}`);
    } else {
        console.log('ℹ️ No active mission found.');
    }
}
loadActiveMission();

// Middleware: Check Auth
function isAuthenticated(req, res, next) {
    if (req.isAuthenticated() && !req.user.isNew) {
        return next();
    }
    res.status(401).json({ error: 'Unauthorized' });
}

function hasRole(roles) {
    return function (req, res, next) {
        if (!req.isAuthenticated() || req.user.isNew) return res.status(401).json({ error: 'Unauthorized' });
        if (roles.includes(req.user.role)) return next();
        res.status(403).json({ error: 'Forbidden' });
    }
}

// Routes

// Auth Routes
app.get('/auth/steam', passport.authenticate('steam', { failureRedirect: '/' }), function (req, res) {
    res.redirect('/');
});

app.get('/auth/steam/return', passport.authenticate('steam', { failureRedirect: '/' }), function (req, res) {
    if (req.user.isNew) {
        res.redirect('/setup.html');
    } else {
        res.redirect('/');
    }
});

app.get('/logout', (req, res) => {
    req.logout(() => {
        res.redirect('/');
    });
});

app.get('/api/auth/me', (req, res) => {
    if (req.isAuthenticated()) {
        res.json({ authenticated: true, user: req.user });
    } else {
        res.json({ authenticated: false });
    }
});

app.post('/api/auth/setup', async (req, res) => {
    console.log('Setup Request Body:', req.body);
    if (!req.isAuthenticated() || !req.user.isNew) {
        return res.status(400).json({ error: 'Invalid request' });
    }

    let body = req.body;
    if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) { }
    }
    const { inviteCode } = body;
    console.log('Invite Code Received:', inviteCode);

    // Special backdoor for first user (if no users exist)
    const [userCount] = await pool.query('SELECT COUNT(*) as count FROM users');
    if (userCount[0].count === 0) {
        // First user becomes Admin automatically
        const newUser = {
            steamId: req.user.steamId,
            displayName: req.user.displayName,
            avatar: req.user.avatar,
            role: 'admin'
        };
        await pool.query('INSERT INTO users (steamId, displayName, avatar, role) VALUES (?, ?, ?, ?)',
            [newUser.steamId, newUser.displayName, newUser.avatar, newUser.role]);

        // Update session
        req.user.role = 'admin';
        delete req.user.isNew;
        req.login(req.user, (err) => {
            if (err) return res.status(500).json({ error: 'Login failed' });
            return res.json({ success: true, user: req.user });
        });
        return;
    }

    // Check Invite Code
    const [invites] = await pool.query('SELECT * FROM invites WHERE code = ? AND isUsed = FALSE', [inviteCode]);
    if (invites.length === 0) {
        return res.status(400).json({ error: 'Invalid or used invite code' });
    }

    const invite = invites[0];

    // Create User
    const newUser = {
        steamId: req.user.steamId,
        displayName: req.user.displayName,
        avatar: req.user.avatar,
        role: invite.role
    };

    try {
        await pool.query('INSERT INTO users (steamId, displayName, avatar, role) VALUES (?, ?, ?, ?)',
            [newUser.steamId, newUser.displayName, newUser.avatar, newUser.role]);

        await pool.query('UPDATE invites SET isUsed = TRUE, usedBy = ? WHERE code = ?',
            [newUser.steamId, inviteCode]);

        // Update session
        req.user.role = newUser.role;
        delete req.user.isNew;

        req.login(req.user, (err) => {
            if (err) return res.status(500).json({ error: 'Login failed' });
            res.json({ success: true, user: req.user });
        });
    } catch (e) {
        res.status(500).json({ error: 'Database error' });
    }
});

// Mission Routes
app.post('/api/missions/start', hasRole(['admin', 'gamemaster']), async (req, res) => {
    if (currentMissionId) {
        return res.status(400).json({ error: 'Mission already active' });
    }

    const { name } = req.body;
    try {
        const [result] = await pool.query('INSERT INTO missions (name, createdBy) VALUES (?, ?)',
            [name || 'New Mission', req.user.steamId]);

        currentMissionId = result.insertId;

        io.emit('missionState', { status: 'active', missionId: currentMissionId });
        res.json({ success: true, missionId: currentMissionId });
    } catch (e) {
        res.status(500).json({ error: 'Database error' });
    }
});

app.post('/api/missions/end', hasRole(['admin', 'gamemaster']), async (req, res) => {
    if (!currentMissionId) {
        return res.status(400).json({ error: 'No active mission' });
    }

    try {
        await pool.query('UPDATE missions SET status = "ended", endTime = CURRENT_TIMESTAMP WHERE id = ?', [currentMissionId]);
        currentMissionId = null;

        io.emit('missionState', { status: 'ended' });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: 'Database error' });
    }
});

app.get('/api/missions/current', (req, res) => {
    res.json({
        active: !!currentMissionId,
        missionId: currentMissionId
    });
});

// Mission History
app.get('/api/missions/history', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM missions WHERE status = "ended" ORDER BY endTime DESC LIMIT 20');
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: 'Database error' });
    }
});

// --- Admin API Routes ---

// List all users
app.get('/api/admin/users', hasRole(['admin']), async (req, res) => {
    try {
        const [users] = await pool.query('SELECT steamId, displayName, avatar, role, createdAt FROM users ORDER BY createdAt DESC');
        res.json(users);
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

// Update user role
app.post('/api/admin/users/:steamId/role', hasRole(['admin']), async (req, res) => {
    const { steamId } = req.params;
    const { role } = req.body;

    if (!['admin', 'gamemaster', 'player'].includes(role)) {
        return res.status(400).json({ error: 'Invalid role' });
    }

    // Prevent removing own admin access (basic safety)
    if (steamId === req.user.steamId && role !== 'admin') {
        return res.status(400).json({ error: 'Cannot remove your own admin status' });
    }

    try {
        await pool.query('UPDATE users SET role = ? WHERE steamId = ?', [role, steamId]);
        res.json({ success: true, role });
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

// List invites
app.get('/api/admin/invites', hasRole(['admin']), async (req, res) => {
    try {
        const [invites] = await pool.query('SELECT * FROM invites ORDER BY createdAt DESC');
        res.json(invites);
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

// Create invite
app.post('/api/admin/invites', hasRole(['admin']), async (req, res) => {
    const { role } = req.body;
    const code = uuidv4().substring(0, 8).toUpperCase(); // Simple 8-char code

    try {
        await pool.query('INSERT INTO invites (code, role, createdBy) VALUES (?, ?, ?)', [code, role || 'player', req.user.steamId]);
        res.json({ success: true, code });
    } catch (e) {
        res.status(500).json({ error: 'Database error' });
    }
});

// Online Players
app.get('/api/players/online', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM online_players ORDER BY connectedAt ASC');
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: 'Database error' });
    }
});

// Event Receiver (Public - from Game Server)
app.post('/api/events', async (req, res) => {
    let rawBody = req.body;
    if (typeof rawBody === 'object') rawBody = JSON.stringify(rawBody); // Handle JSON body parser if used

    let eventData;
    try {
        eventData = JSON.parse(rawBody);
    } catch (e) {
        return res.status(400).json({ error: 'Invalid JSON' });
    }

    if (!eventData || !eventData.type) {
        return res.status(400).json({ error: 'Invalid event data' });
    }

    // Deduplication logic for ENTITY_KILL
    if (eventData.type === 'ENTITY_KILL') {
        const key = `${eventData.killerPlayerId || 'npc'}-${eventData.victimName}-${eventData.killerName}`;
        const now = Date.now();
        if (recentKills.has(key) && (now - recentKills.get(key) < 2000)) {
            console.log(`[DEDUPE] Ignored duplicate kill event: ${key}`);
            return res.status(200).json({ status: 'ignored', reason: 'duplicate' });
        }
        recentKills.set(key, now);

        // Simple cleanup for small memory footprint
        if (recentKills.size > 200) {
            for (const [k, v] of recentKills) {
                if (now - v > 10000) recentKills.delete(k);
            }
        }
    }

    try {
        const [result] = await pool.query(
            'INSERT INTO events (type, payload, missionId) VALUES (?, ?, ?)',
            [eventData.type, JSON.stringify(eventData), currentMissionId]
        );

        const eventToSend = {
            id: result.insertId,
            type: eventData.type,
            payload: eventData,
            timestamp: new Date().toISOString(),
            missionId: currentMissionId
        };

        // Broadcast to everyone (frontend decides visibility)
        io.emit('newEvent', eventToSend);

        await processEvent(eventData, currentMissionId);
        res.status(200).json({ status: 'success', id: result.insertId });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Database error' });
    }
});

// Recent Events (Filtered by Mission if active)
app.get('/api/events/recent', async (req, res) => {
    const limit = parseInt(req.query.limit) || 50;
    try {
        let query = 'SELECT * FROM events ';
        const params = [];

        if (currentMissionId) {
            query += 'WHERE missionId = ? ';
            params.push(currentMissionId);
        }

        query += 'ORDER BY timestamp DESC LIMIT ?';
        params.push(limit);

        const [rows] = await pool.query(query, params);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: 'Database error' });
    }
});

// Clear all events (admin only, only if no mission is active)
app.post('/api/admin/events/clear', hasRole(['admin']), async (req, res) => {
    if (currentMissionId) {
        return res.status(400).json({ error: 'Cannot clear events while a mission is active.' });
    }

    try {
        await pool.query('DELETE FROM events');
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Database error' });
    }
});

// Stats Endpoints
app.get('/api/stats/mission', async (req, res) => {
    // Stats for specific mission OR Current/Last mission
    let targetMissionId = req.query.missionId || currentMissionId;

    if (!targetMissionId) {
        const [lastMission] = await pool.query('SELECT id FROM missions WHERE status = "ended" ORDER BY endTime DESC LIMIT 1');
        if (lastMission.length > 0) targetMissionId = lastMission[0].id;
    }

    if (!targetMissionId) return res.json([]);

    // Calculate stats from events for this mission
    // This is a simplified calculation. Ideally, we'd have a separate 'mission_stats' table or complex query.
    // For now, let's just query events because it's simpler.
    // Note: Parsing JSON in SQL is slow. A dedicated stats table is better.
    // However, we have `players` table for lifetime.
    // We need mission-specific stats.

    // Let's use the events table and filter by missionId to count kills/deaths on the fly
    // Optimized: Fetch all KILL events for this mission and aggregate in JS (easier than complex SQL with JSON)

    try {
        const [killEvents] = await pool.query('SELECT payload FROM events WHERE type = "ENTITY_KILL" AND missionId = ?', [targetMissionId]);

        const stats = {};

        killEvents.forEach(row => {
            const data = JSON.parse(row.payload);
            const killer = data.killerName || 'Unknown';
            const victim = data.victimName || 'Unknown';

            // If killer is player
            if (data.killerPlayerId) {
                if (!stats[data.killerPlayerId]) stats[data.killerPlayerId] = { name: killer, kills: 0, deaths: 0 };
                stats[data.killerPlayerId].kills++;
                stats[data.killerPlayerId].name = killer; // Update name
            }

            // If victim is player
            // Note: victimType might be 'PLAYER'
            if (data.victimType === 'PLAYER') {
                // We don't have victim ID in simplified payload sometimes? 
                // Reforger usually sends victim ID in payload if available.
                // Assuming we can identify victim by name if ID missing, but let's hope for ID.
                // If the Reforger mod sends victimPlayerId, we use it.
                // Checking previous payloads: "victimName":"[NTF] Paul | zm0kie"
                // The mod should send ids.
            }
        });

        res.json(Object.values(stats));
    } catch (e) {
        res.json([]);
    }
});

// Helper: Process events
async function processEvent(data, missionId) {
    if (data.type === 'ENTITY_KILL') {
        const icon = data.victimType === 'PLAYER' ? '💀' : (data.victimType === 'AI' ? '🤖' : '💥');
        console.log(`[GAMEPLAY] ${icon} KILL: ${data.killerName} -> ${data.victimName}`);

        // Update Online Players Last Seen
        if (data.killerPlayerId) {
            await pool.query('UPDATE online_players SET lastSeen = CURRENT_TIMESTAMP WHERE playerId = ?', [data.killerPlayerId]);
        }

        // Update Lifetime Stats
        if (data.killerPlayerId) {
            await pool.query('UPDATE players SET kills = kills + 1, lastSeen = CURRENT_TIMESTAMP WHERE steamId = ?', [data.killerPlayerId]);
        }
    } else if (data.type === 'PLAYER_CONNECT') {
        console.log(`[PLAYER] 🟢 Connect: ${data.playerName}`);
        await pool.query(`INSERT INTO online_players (playerId, playerName) VALUES (?, ?) ON DUPLICATE KEY UPDATE playerName = VALUES(playerName), lastSeen = CURRENT_TIMESTAMP`, [data.playerId, data.playerName]);
        await pool.query(`INSERT INTO players (steamId, name, lastSeen) VALUES (?, ?, CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE name = VALUES(name), lastSeen = CURRENT_TIMESTAMP`, [data.playerId, data.playerName]);
        broadcastPlayerList();
    } else if (data.type === 'PLAYER_DISCONNECT') {
        console.log(`[PLAYER] 🔴 Disconnect: ${data.playerName}`);
        await pool.query('DELETE FROM online_players WHERE playerId = ?', [data.playerId]);
        broadcastPlayerList();
    }
}

async function broadcastPlayerList() {
    const [rows] = await pool.query('SELECT * FROM online_players ORDER BY connectedAt ASC');
    io.emit('playersUpdate', rows);
}

// Start Server
server.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`);
});
