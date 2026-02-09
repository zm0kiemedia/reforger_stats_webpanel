// WebSocket Connection
const socket = io();

let playerCount = 0;
let killCount = 0;
let eventCount = 0;
const connectedPlayers = new Set();
const eventHistory = [];

let currentUser = null;
let currentMission = null;

// Auth & Initialization
document.addEventListener('DOMContentLoaded', async () => {
    await checkAuth();
    loadInitialState();

    // Check Cookie Consent moved to checkAuth
});

function checkCookieConsent() {
    // Only show if logged in (usually) or general policy. 
    // User requested: "when logged in... remain logged in... cookie banner".
    // So we show it if the user IS logged in, or just generally to inform about the session cookie.
    // Since we only use cookies for the session (which is essential), it's visible for everyone using the feature.
    // Let's show it once for everyone, but mainly it makes sense if they are logged in.

    // Check localStorage
    if (!localStorage.getItem('cookieConsent')) {
        showCookieBanner();
    }
}

function showCookieBanner() {
    const banner = document.createElement('div');
    banner.className = 'cookie-banner';
    banner.innerHTML = `
        <div class="cookie-content">
            <span class="material-icons cookie-icon">security</span>
            <div class="cookie-text">
                <h4>Session Persistence</h4>
                <p>We use encrypted cookies to keep you logged in securely for up to 7 days. By continuing, you acknowledge this essential functionality.</p>
            </div>
        </div>
        <div class="cookie-actions">
            <button class="btn-cookie accept" onclick="acceptCookies(this)">Acknowledge</button>
        </div>
    `;
    document.body.appendChild(banner);
}

window.acceptCookies = function (btn) {
    localStorage.setItem('cookieConsent', 'true');
    const banner = btn.closest('.cookie-banner');
    banner.style.opacity = '0';
    setTimeout(() => banner.remove(), 300);
};

async function checkAuth() {
    try {
        const res = await fetch('/api/auth/me');
        const data = await res.json();

        const authSection = document.getElementById('authSection');

        if (data.authenticated) {
            currentUser = data.user;
            authSection.innerHTML = `
                <div class="user-profile">
                    <img src="${currentUser.avatar}" alt="Avatar" class="user-avatar">
                    <div class="user-info">
                        <div class="user-name">${escapeHtml(currentUser.displayName)}</div>
                        <div class="user-role">${currentUser.role.toUpperCase()}</div>
                    </div>
                    <a href="/logout" class="btn-logout">LOGOUT</a>
                </div>
            `;
            if (['admin', 'gamemaster'].includes(currentUser.role)) {
                document.getElementById('missionControl').style.display = 'block';
            }

            // Check Cookie Consent
            checkCookieConsent();
            // Show Feed for logged in users
            document.getElementById('feedSection').style.display = 'block';

            // Show Mission Control for Admin/GM
            if (['admin', 'gamemaster'].includes(currentUser.role)) {
                document.getElementById('missionControl').style.display = 'block';
            }

            // Show Admin Tabs if Admin
            if (currentUser.role === 'admin') {
                document.getElementById('mainTabs').style.display = 'flex';
            }
        } else {
            // Guest View
            document.getElementById('feedSection').style.display = 'none';
            document.getElementById('missionControl').style.display = 'none';
        }
    } catch (e) {
        console.error('Auth check failed', e);
    }
}

async function loadInitialState() {
    // Check Mission Status
    try {
        const res = await fetch('/api/missions/current');
        const data = await res.json();
        updateMissionUI(data.active);
    } catch (e) {
        console.error('Failed to load mission state');
    }

    fetchInitialEvents();
    fetchMissionHistory(); // Load history on start
}

// Mission UI Logic
const startMissionBtn = document.getElementById('startMissionBtn');
const endMissionBtn = document.getElementById('endMissionBtn');
const activeControls = document.getElementById('activeMissionControls');
const inactiveControls = document.getElementById('inactiveMissionControls');
const scoreboardSection = document.getElementById('scoreboardSection');

if (startMissionBtn) {
    startMissionBtn.addEventListener('click', async () => {
        const name = document.getElementById('missionName').value;
        const res = await fetch('/api/missions/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
        });
        if (res.ok) {
            // UI update handled by socket event
        }
    });
}

if (endMissionBtn) {
    endMissionBtn.addEventListener('click', async () => {
        const res = await fetch('/api/missions/end', { method: 'POST' });
        // UI update handled by socket event
    });
}

function updateMissionUI(isActive) {
    if (isActive) {
        activeControls.style.display = (currentUser && ['admin', 'gamemaster'].includes(currentUser.role)) ? 'flex' : 'none';
        inactiveControls.style.display = 'none';
        document.getElementById('historySection').style.display = 'none';

        // Guests/Players see the current (live) scoreboard during active mission
        if (!currentUser || currentUser.role === 'player') {
            fetchScoreboard();
        } else {
            // Admins/GMs see feed, maybe they don't need the scoreboard block taking space
            scoreboardSection.style.display = 'none';
        }
    } else {
        activeControls.style.display = 'none';
        inactiveControls.style.display = (currentUser && ['admin', 'gamemaster'].includes(currentUser.role)) ? 'flex' : 'none';

        // Show History for everyone when no mission active
        document.getElementById('historySection').style.display = 'block';

        // Show last ended scoreboard
        fetchScoreboard();
    }
}

async function fetchScoreboard(missionId = null) {
    try {
        const url = missionId ? `/api/stats/mission?missionId=${missionId}` : '/api/stats/mission';
        const res = await fetch(url);
        const stats = await res.json();

        if (stats.length > 0) {
            renderScoreboard(stats);
            scoreboardSection.style.display = 'block';
        } else {
            scoreboardSection.style.display = 'none';
        }
    } catch (e) {
        console.error('Failed to fetch scoreboard', e);
    }
}

function renderScoreboard(stats) {
    const tbody = document.getElementById('scoreboardBody');
    tbody.innerHTML = stats
        .sort((a, b) => b.kills - a.kills) // Sort by kills
        .map(p => {
            const kd = p.deaths > 0 ? (p.kills / p.deaths).toFixed(2) : p.kills;
            return `
                <tr>
                    <td>${escapeHtml(p.name)}</td>
                    <td>${p.kills}</td>
                    <td>${p.deaths}</td>
                    <td>${kd}</td>
                </tr>
            `;
        }).join('');
}


// WebSocket Event Listeners
socket.on('connect', () => {
    console.log('✅ Connected to WebSocket server');
});

socket.on('missionState', (data) => {
    console.log('Mission State Changed:', data);
    updateMissionUI(data.status === 'active');

    if (data.status === 'active') {
        resetLocalFeed();
    } else {
        fetchMissionHistory(); // Refresh history when mission ends
    }
});

socket.on('newEvent', (event) => {
    // Only show events if logged in
    if (currentUser) {
        addEventToFeed(event);
    }
});

socket.on('playersUpdate', (players) => {
    renderPlayersList(players);
});

// Fetch initial events on page load
async function fetchInitialEvents() {
    // Only fetch if logged in
    // note: We can't easily check currentUser here if it's async race condition?
    // actually fetchInitialEvents is called after checkAuth await.

    if (!currentUser) return;

    try {
        const response = await fetch('/api/events/recent');
        const events = await response.json();

        // Reset state
        killCount = 0;
        connectedPlayers.clear();
        eventHistory.length = 0;

        const feed = document.getElementById('eventFeed');
        feed.innerHTML = '';

        if (events.length === 0) {
            showEmptyState();
            // return; // Keep going to update stats
        }

        // Process events (newest first)
        events.reverse().forEach(event => {
            addEventToFeed(event, false);
        });

        updateStats();
    } catch (error) {
        console.error('Error fetching initial events:', error);
    }

    // Fetch online players - visible to everyone
    fetchOnlinePlayers();
}

// Fetch Online Players
async function fetchOnlinePlayers() {
    try {
        const response = await fetch('/api/players/online');
        const players = await response.json();
        renderPlayersList(players);
    } catch (error) {
        console.error('Error fetching online players:', error);
    }
}

// Render Players List
function renderPlayersList(players) {
    const playersList = document.getElementById('playersList');
    const onlineCount = document.getElementById('onlineCount');
    const playerCountStat = document.getElementById('playerCount');

    // Update counts
    onlineCount.textContent = players.length;
    playerCountStat.textContent = players.length;

    if (players.length === 0) {
        playersList.innerHTML = `
            <div class="empty-state">
                <span class="material-icons empty-icon">person_off</span>
                <p>No players online</p>
            </div>
        `;
        return;
    }

    // Render player items
    playersList.innerHTML = players.map(player => {
        const connectedTime = getTimeSince(player.connectedAt);
        return `
            <div class="player-item">
                <div class="player-info">
                    <div class="player-status-dot"></div>
                    <div class="player-name">${escapeHtml(player.playerName)}</div>
                </div>
                <div class="player-meta">
                    <div class="player-time">
                        <span class="material-icons">schedule</span>
                        <span>${connectedTime}</span>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

// Helper: Calculate time since connection
function getTimeSince(timestamp) {
    const now = new Date();
    const then = new Date(timestamp);
    const seconds = Math.floor((now - then) / 1000);

    if (seconds < 60) return `${seconds}s ago`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}

function addEventToFeed(event, animate = true) {
    let eventData = event.payload;

    // Parse payload if it's a string
    if (typeof eventData === 'string') {
        try {
            eventData = JSON.parse(eventData);
        } catch (e) {
            console.error('Failed to parse event payload:', e);
            return;
        }
    }

    // Update counters
    if (eventData.type === 'ENTITY_KILL') killCount++;
    if (eventData.type === 'PLAYER_CONNECT') connectedPlayers.add(eventData.playerId || eventData.steamId); // fallback
    if (eventData.type === 'PLAYER_DISCONNECT') connectedPlayers.delete(eventData.playerId || eventData.steamId);

    eventHistory.push(event);
    eventCount = eventHistory.length;

    // Remove empty state if present
    const feed = document.getElementById('eventFeed');
    const emptyState = feed.querySelector('.empty-state');
    if (emptyState) {
        emptyState.remove();
    }

    // Create and add event element
    const eventEl = createEventElement(eventData, event.timestamp);

    if (!animate) {
        eventEl.style.animation = 'none';
    }

    feed.insertBefore(eventEl, feed.firstChild);

    // Update stats
    playerCount = connectedPlayers.size;
    updateStats();
}

function createEventElement(data, timestamp) {
    const div = document.createElement('div');
    div.className = 'event-item';

    const time = new Date(timestamp).toLocaleTimeString('de-DE');

    let iconName = '';
    let eventType = '';
    let message = '';
    let details = '';
    let typeClass = '';

    switch (data.type) {
        case 'ENTITY_KILL':
            const victimIcon = getVictimIconName(data.victimType);
            iconName = victimIcon;
            eventType = 'KILL';
            typeClass = 'kill';

            const victimName = cleanName(data.victimName);
            const killerName = data.killerName || 'Unknown';
            const weaponName = data.weapon || 'Unknown';
            const distance = parseFloat(data.distance || 0).toFixed(1);

            const victimTag = getVictimTag(data.victimType, victimName);

            message = `<span class="player-tag">${killerName}</span> killed ${victimTag}`;
            details = `
                <div class="event-detail">
                    <span class="material-icons">gps_fixed</span>
                    ${distance}m
                </div>
                <div class="event-detail">
                    <span class="weapon-tag">${weaponName}</span>
                </div>
            `;
            break;

        case 'PLAYER_CONNECT':
            iconName = 'login';
            eventType = 'CONNECT';
            typeClass = 'connect';
            message = `<span class="player-tag">${data.playerName}</span> joined the server`;
            break;

        case 'PLAYER_DISCONNECT':
            iconName = 'logout';
            eventType = 'DISCONNECT';
            typeClass = 'disconnect';
            message = `<span class="player-tag">${data.playerName}</span> left the server`;
            break;

        case 'PLAYER_UNCONSCIOUS':
            iconName = data.state ? 'healing' : 'favorite';
            eventType = data.state ? 'UNCONSCIOUS' : 'CONSCIOUS';
            typeClass = 'unconscious';
            message = `<span class="player-tag">${data.playerName}</span> is now ${data.state ? 'unconscious' : 'conscious'}`;
            break;

        default:
            iconName = 'help_outline';
            eventType = 'UNKNOWN';
            message = JSON.stringify(data);
    }

    div.className += ` ${typeClass}`;
    div.innerHTML = `
        <div class="event-header">
            <div class="event-type">
                <span class="material-icons">${iconName}</span>
                ${eventType}
            </div>
            <div class="event-time">${time}</div>
        </div>
        <div class="event-message">${message}</div>
        ${details ? `<div class="event-details">${details}</div>` : ''}
    `;

    return div;
}

function getVictimIconName(victimType) {
    switch (victimType) {
        case 'PLAYER': return 'person_off';
        case 'AI': return 'smart_toy';
        case 'VEHICLE': return 'drive_eta';
        default: return 'help_outline';
    }
}

function getVictimTag(victimType, name) {
    let tagClass = 'victim-tag';

    if (victimType === 'AI') tagClass = 'ai-tag';
    if (victimType === 'VEHICLE') tagClass = 'vehicle-tag';

    return `<span class="player-tag ${tagClass}">${name}</span>`;
}

function cleanName(name) {
    if (name && name.startsWith('#')) {
        const parts = name.split(/[-_]/);
        const lastPart = parts[parts.length - 1];
        return lastPart.replace(/Name$/i, '').trim() || 'Unknown';
    }
    return name || 'Unknown';
}

function updateStats() {
    // Only update these if elements exist (might fail in quick tests if IDs change)
    if (document.getElementById('playerCount')) document.getElementById('playerCount').textContent = playerCount;
    if (document.getElementById('killCount')) document.getElementById('killCount').textContent = killCount;
    if (document.getElementById('eventCount')) document.getElementById('eventCount').textContent = eventCount;
}

function showEmptyState() {
    const feed = document.getElementById('eventFeed');
    feed.innerHTML = `
        <div class="empty-state">
            <span class="material-icons empty-icon">inbox</span>
            <p>No events yet. Start playing!</p>
        </div>
    `;
}

function resetLocalFeed() {
    eventHistory.length = 0;
    eventCount = 0;
    killCount = 0;
    updateStats();
    showEmptyState();
}

async function clearFeed() {
    showModal('Clear Feed', 'Are you sure you want to clear all events permanently from the database?', async () => {
        try {
            const res = await fetch('/api/admin/events/clear', { method: 'POST' });
            if (res.ok) {
                resetLocalFeed();
            } else {
                const err = await res.json();
                showModal('Error', `Failed to clear feed: ${err.error}`, () => { });
            }
        } catch (e) {
            console.error('Failed to clear feed', e);
        }
    });
}

function showModal(title, message, onConfirm) {
    // Create modal elements
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    const modal = document.createElement('div');
    modal.className = 'tactical-modal';

    modal.innerHTML = `
        <div class="modal-header">
            <h3><span class="material-icons">warning</span> ${title}</h3>
        </div>
        <div class="modal-body">
            ${message}
        </div>
        <div class="modal-footer">
            <button class="btn-modal cancel">Cancel</button>
            <button class="btn-modal confirm">Confirm</button>
        </div>
    `;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    // Event Listeners
    const cancelBtn = modal.querySelector('.cancel');
    const confirmBtn = modal.querySelector('.confirm');

    function closeModal() {
        overlay.style.opacity = '0';
        setTimeout(() => overlay.remove(), 200);
    }

    cancelBtn.addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeModal();
    });

    confirmBtn.addEventListener('click', () => {
        onConfirm();
        closeModal();
    });
}

// Helper: Escape HTML
function escapeHtml(text) {
    if (!text) return text;
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

/* --- Admin Panel Logic --- */

let currentTab = 'dashboard';

window.switchTab = function (tabId) {
    currentTab = tabId;

    // Update Tabs
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabId);
    });

    // Update Views
    document.querySelectorAll('.tab-view').forEach(view => {
        view.style.display = 'none';
        view.classList.remove('active');
    });

    // Show selected view
    if (tabId === 'dashboard') {
        document.getElementById('dashboardView').style.display = 'block';
    } else if (tabId === 'admin') {
        document.getElementById('adminView').style.display = 'block';
        loadAdminData();
    }
};

async function loadAdminData() {
    try {
        const [usersRes, invitesRes] = await Promise.all([
            fetch('/api/admin/users'),
            fetch('/api/admin/invites')
        ]);

        if (usersRes.ok) {
            const users = await usersRes.json();
            renderUserTable(users);
        }

        if (invitesRes.ok) {
            const invites = await invitesRes.json();
            renderInviteTable(invites);
        }
    } catch (e) {
        console.error('Failed to load admin data', e);
    }
}

function renderUserTable(users) {
    const tbody = document.getElementById('userTableBody');
    tbody.innerHTML = users.map(u => `
        <tr>
            <td>
                <div style="display:flex;align-items:center;gap:0.5rem;">
                    <img src="${u.avatar}" style="width:24px;height:24px;border-radius:50%;">
                    ${escapeHtml(u.displayName)}
                </div>
            </td>
            <td>${u.role.toUpperCase()}</td>
            <td>
                <select class="role-select" onchange="updateUserRole('${u.steamId}', this.value)" ${u.steamId === currentUser.steamId ? 'disabled' : ''}>
                    <option value="player" ${u.role === 'player' ? 'selected' : ''}>Player</option>
                    <option value="gamemaster" ${u.role === 'gamemaster' ? 'selected' : ''}>Gamemaster</option>
                    <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
                </select>
            </td>
        </tr>
    `).join('');
}

function renderInviteTable(invites) {
    const tbody = document.getElementById('inviteTableBody');
    if (invites.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);">No active invites</td></tr>`;
        return;
    }

    tbody.innerHTML = invites.map(i => `
        <tr>
            <td style="font-family:monospace;letter-spacing:1px;color:var(--accent-orange);">${i.code}</td>
            <td>${i.role.toUpperCase()}</td>
            <td>${i.createdBy}</td>
            <td>
                <button class="btn-icon delete" onclick="deleteInvite('${i.code}')">
                    <span class="material-icons">delete</span>
                </button>
            </td>
        </tr>
    `).join('');
}

window.updateUserRole = async function (steamId, newRole) {
    try {
        const res = await fetch(`/api/admin/users/${steamId}/role`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role: newRole })
        });

        if (res.ok) {
            // Optional: Notify success
            console.log('Role updated');
        } else {
            const err = await res.json();
            showModal('Error', `Failed to update role: ${err.error}`, () => { });
            loadAdminData(); // Revert UI
        }
    } catch (e) {
        showModal('Error', 'Network error', () => { });
    }
};

window.createInvite = async function () {
    const role = document.getElementById('newInviteRole').value;
    try {
        const res = await fetch('/api/admin/invites', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role })
        });

        if (res.ok) {
            loadAdminData();
        }
    } catch (e) {
        console.error(e);
    }
};

window.deleteInvite = async function (code) {
    showModal('Revoke Invite', `Are you sure you want to revoke invite code ${code}?`, async () => {
        try {
            await fetch(`/api/admin/invites/${code}`, { method: 'DELETE' });
            loadAdminData();
        } catch (e) {
            console.error(e);
        }
    });
};

async function fetchMissionHistory() {
    try {
        const res = await fetch('/api/missions/history');
        const history = await res.json();
        renderMissionHistory(history);
    } catch (e) {
        console.error('Failed to fetch mission history', e);
    }
}

function renderMissionHistory(history) {
    const list = document.getElementById('historyList');
    if (!list) return;

    if (history.length === 0) {
        list.innerHTML = '<div class="empty-state"><p>No past missions found.</p></div>';
        return;
    }

    list.innerHTML = history.map(mission => `
        <div class="history-item" onclick="fetchScoreboard('${mission.id}'); highlightHistoryItem(this);">
            <div class="history-item-header">
                <span class="history-item-name">${mission.name || 'Unnamed Operation'}</span>
                <span class="history-item-date">${new Date(mission.endTime).toLocaleDateString()}</span>
            </div>
            <div class="history-item-footer">
                <div class="history-item-stat">
                    <span class="material-icons">query_builder</span>
                    <span>${calculateDuration(mission.startTime, mission.endTime)}</span>
                </div>
            </div>
        </div>
    `).join('');
}

function highlightHistoryItem(el) {
    document.querySelectorAll('.history-item').forEach(item => item.classList.remove('active'));
    el.classList.add('active');
}

function calculateDuration(start, end) {
    const duration = new Date(end) - new Date(start);
    const mins = Math.floor(duration / 60000);
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
}
