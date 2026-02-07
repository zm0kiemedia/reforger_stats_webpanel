# Arma Reforger Stats WebPanel 📊

Real-time statistics dashboard for Arma Reforger game servers. Tracks player connections, kills, deaths, and other game events with live WebSocket updates.

## Features

- **Real-time Event Feed** - Live updates via WebSocket
- **Player Statistics** - Track kills, deaths, weapons, distances
- **Modern UI** - Glassmorphism design with Material Icons
- **REST API** - RESTful API for event ingestion
- **SQLite Database** - Persistent storage of all events

## Tech Stack

- **Backend**: Node.js, Express, Socket.IO, SQLite3
- **Frontend**: Vanilla JavaScript, CSS3 (Glassmorphism)
- **Icons**: Google Material Icons
- **Font**: Inter (Google Fonts)

## Quick Start

See [INSTRUCTIONS.md](./INSTRUCTIONS.md) for detailed installation and deployment instructions.

```bash
# Install dependencies
npm install

# Start server
npm start

# Access dashboard
http://localhost:3000/dashboard.html
```

## Game Server Integration

Configure your Arma Reforger mod to send HTTP POST requests to:
```
POST http://your-server.com/api/events
Content-Type: application/json

{
  "type": "ENTITY_KILL",
  "victimType": "AI",
  "victimName": "Rifleman",
  "killerName": "Player1",
  "weapon": "M16A2",
  "distance": "150.5"
}
```

## API Endpoints

- `POST /api/events` - Receive game events
- `GET /api/events/recent` - Get recent events (limit=50)
- `GET /api/stats/players` - Get player statistics
- `GET /dashboard.html` - Gamemaster Dashboard
- `GET /` - Live Events Monitor

## License

MIT

## Author

zm0kie
