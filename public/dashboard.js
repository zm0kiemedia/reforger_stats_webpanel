// WebSocket Connection
const socket = io();

let playerCount = 0;
let killCount = 0;
let eventCount = 0;
const connectedPlayers = new Set();
const eventHistory = [];

// WebSocket Event Listeners
socket.on('connect', () => {
    console.log('✅ Connected to WebSocket server');
    console.log('Socket ID:', socket.id);
    fetchInitialEvents();
});

socket.on('disconnect', () => {
    console.log('❌ Disconnected from WebSocket server');
});

socket.on('newEvent', (event) => {
    console.log('📡 New event received:', event);
    addEventToFeed(event);
});

// Fetch initial events on page load
async function fetchInitialEvents() {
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
            return;
        }

        // Process events (newest first)
        events.reverse().forEach(event => {
            addEventToFeed(event, false); // Don't animate initial load
        });

        updateStats();

    } catch (error) {
        console.error('Error fetching events:', error);
    }
}

function addEventToFeed(event, animate = true) {
    const eventData = event.payload;

    // Update counters
    if (eventData.type === 'ENTITY_KILL') killCount++;
    if (eventData.type === 'PLAYER_CONNECT') connectedPlayers.add(eventData.playerId);
    if (eventData.type === 'PLAYER_DISCONNECT') connectedPlayers.delete(eventData.playerId);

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
            const weaponName = data.weapon || 'Unknown'; // Don't clean weapon name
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
    // Remove Arma localization strings like "#AR-Role_Rifleman"
    if (name && name.startsWith('#')) {
        const parts = name.split(/[-_]/);
        const lastPart = parts[parts.length - 1];
        // Remove common suffixes
        return lastPart.replace(/Name$/i, '').trim() || 'Unknown';
    }
    return name || 'Unknown';
}

function updateStats() {
    document.getElementById('playerCount').textContent = playerCount;
    document.getElementById('killCount').textContent = killCount;
    document.getElementById('eventCount').textContent = eventCount;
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

function clearFeed() {
    if (confirm('Clear all events from the feed?')) {
        eventHistory.length = 0;
        eventCount = 0;
        updateStats();
        showEmptyState();
    }
}
