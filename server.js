import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8123;

const CONTENT_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
};

const server = http.createServer((req, res) => {
  const urlPath = req.url.split('?')[0];
  const filePath = path.join(__dirname, urlPath === '/' ? '/index.html' : urlPath);

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// room code -> Map<ws, { playerNumber, username }>
const rooms = new Map();

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg, exclude) {
  for (const client of room.keys()) {
    if (client !== exclude) send(client, msg);
  }
}

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  let room = null;
  let playerNumber = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === 'join') {
      const code = String(msg.room || '').slice(0, 20);
      if (!code) return;

      let players = rooms.get(code);
      if (!players) {
        players = new Map();
        rooms.set(code, players);
      }

      if (players.size >= 2) {
        send(ws, { type: 'room_full' });
        ws.close();
        return;
      }

      const username = String(msg.username || '').slice(0, 16).trim() || 'Player';

      playerNumber = players.size === 0 ? 1 : 2;
      room = players;
      const others = [...players.values()];
      players.set(ws, { playerNumber, username });

      send(ws, { type: 'joined', playerNumber, others });
      broadcast(room, { type: 'player_joined', playerNumber, username }, ws);
      return;
    }

    if (msg.type === 'move' && room) {
      broadcast(room, { type: 'move', playerNumber, x: msg.x, z: msg.z, rotY: msg.rotY }, ws);
    }

    if (msg.type === 'chat' && room) {
      const text = String(msg.text || '').slice(0, 200).trim();
      if (!text) return;
      broadcast(room, { type: 'chat', playerNumber, text }, ws);
    }
  });

  ws.on('close', () => {
    if (room && playerNumber) {
      room.delete(ws);
      broadcast(room, { type: 'player_left', playerNumber });
      if (room.size === 0) {
        for (const [code, players] of rooms.entries()) {
          if (players === room) rooms.delete(code);
        }
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Listening on http://localhost:${PORT}`);
});
