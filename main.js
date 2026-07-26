import * as THREE from 'three';
import nipplejs from 'nipplejs';

// --- Retro look: render at a low internal resolution, then let CSS scale it up
// blocky (see image-rendering: pixelated in index.html). Lower = chunkier pixels.
const PIXEL_SCALE = 3;

const GROUND_SIZE = 24;
const MOVE_SPEED = 6; // world units per second

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1a2e);

// Classic 2:1 isometric-style orthographic camera.
const frustumSize = 12;
const aspect = window.innerWidth / window.innerHeight;
const camera = new THREE.OrthographicCamera(
  (-frustumSize * aspect) / 2,
  (frustumSize * aspect) / 2,
  frustumSize / 2,
  -frustumSize / 2,
  0.1,
  100
);
const isoOffset = new THREE.Vector3(10, 10, 10);

const renderer = new THREE.WebGLRenderer({ antialias: false });
document.body.appendChild(renderer.domElement);

// --- Lighting: flat/simple, no shadows.
scene.add(new THREE.AmbientLight(0xffffff, 0.7));
const sun = new THREE.DirectionalLight(0xffffff, 0.8);
sun.position.set(5, 10, 7);
scene.add(sun);

// --- Ground
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE),
  new THREE.MeshLambertMaterial({ color: 0x3a7d44 })
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const grid = new THREE.GridHelper(GROUND_SIZE, GROUND_SIZE, 0x2a5a33, 0x2a5a33);
grid.position.y = 0.01;
scene.add(grid);

// --- Character: simple capsule body + sphere head, flat colors.
function createCharacter(bodyColor) {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.4, 0.6, 4, 8),
    new THREE.MeshLambertMaterial({ color: bodyColor })
  );
  body.position.y = 0.7;
  group.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 12, 8),
    new THREE.MeshLambertMaterial({ color: 0xffd7a8 })
  );
  head.position.y = 1.35;
  group.add(head);

  return group;
}

// --- Nameplates: HTML overlays positioned each frame by projecting a
// character's 3D position to screen space. Plain WebGL canvas text at this
// small on-screen size gets destroyed by the browser's pixelated upscaling
// (see index.html's `image-rendering: pixelated`), so real DOM text is used instead.
const nameplateProjection = new THREE.Vector3();

function createNameplate(text) {
  const el = document.createElement('div');
  el.textContent = text;
  el.style.cssText =
    'position:fixed;transform:translate(-50%,-100%);color:#fff;font:bold 13px monospace;' +
    'text-shadow:1px 1px 0 #000,-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000;' +
    'pointer-events:none;white-space:nowrap;z-index:4;';
  document.body.appendChild(el);
  return el;
}

function updateNameplatePosition(el, position) {
  nameplateProjection.set(position.x, position.y + 2.1, position.z).project(camera);
  el.style.left = `${(nameplateProjection.x * 0.5 + 0.5) * window.innerWidth}px`;
  el.style.top = `${(-nameplateProjection.y * 0.5 + 0.5) * window.innerHeight}px`;
}

const character = createCharacter(0x4d7cfe);
character.position.set(0, 0, 0);
scene.add(character);

// --- Speech bubbles: HTML overlays positioned each frame by projecting a
// character's 3D position to screen space. Shown for BUBBLE_DURATION_MS then hidden.
const BUBBLE_DURATION_MS = 10000;
const bubbleProjection = new THREE.Vector3();

function createBubble() {
  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;transform:translate(-50%,-100%);background:#fff;color:#111;' +
    'font:12px monospace;padding:6px 10px;border-radius:10px;max-width:220px;' +
    'white-space:pre-wrap;word-break:break-word;pointer-events:none;display:none;' +
    'z-index:7;box-shadow:0 2px 6px rgba(0,0,0,0.3);';
  document.body.appendChild(el);
  return { el, hideTimer: null };
}

function showBubble(bubble, text) {
  bubble.el.textContent = text;
  bubble.el.style.display = 'block';
  clearTimeout(bubble.hideTimer);
  bubble.hideTimer = setTimeout(() => {
    bubble.el.style.display = 'none';
  }, BUBBLE_DURATION_MS);
}

function updateBubblePosition(bubble, position) {
  if (bubble.el.style.display === 'none') return;
  bubbleProjection.set(position.x, position.y + 3.2, position.z).project(camera);
  bubble.el.style.left = `${(bubbleProjection.x * 0.5 + 0.5) * window.innerWidth}px`;
  bubble.el.style.top = `${(-bubbleProjection.y * 0.5 + 0.5) * window.innerHeight}px`;
}

const localBubble = createBubble();

// --- Remote players (other people in the room), keyed by server-assigned player number.
const remotePlayers = new Map();

// Players otherwise all spawn at the exact same (0,0,0), which visually
// overlaps their characters and nameplates until someone moves. Spread them out.
function spawnOffsetFor(num) {
  return (num - 1) * 4 - 2;
}

function addRemotePlayer(num, username) {
  if (remotePlayers.has(num) || num === myPlayerNumber) return;
  const group = createCharacter(0xe74c3c);
  const spawnX = spawnOffsetFor(num);
  group.position.x = spawnX;
  scene.add(group);
  const nameplate = createNameplate(username || `Player ${num}`);
  const bubble = createBubble();
  remotePlayers.set(num, { group, username, nameplate, bubble, target: { x: spawnX, z: 0, rotY: 0 } });
  updateRoomStatus();
}

function removeRemotePlayer(num) {
  const rp = remotePlayers.get(num);
  if (!rp) return;
  scene.remove(rp.group);
  rp.nameplate.remove();
  clearTimeout(rp.bubble.hideTimer);
  rp.bubble.el.remove();
  remotePlayers.delete(num);
  updateRoomStatus();
}

// --- Input
const keys = { w: false, a: false, s: false, d: false };
function isTypingInField() {
  const tag = document.activeElement && document.activeElement.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA';
}
window.addEventListener('keydown', (e) => {
  if (isTypingInField()) return;
  const k = e.key.toLowerCase();
  if (k in keys) keys[k] = true;
});
window.addEventListener('keyup', (e) => {
  if (isTypingInField()) return;
  const k = e.key.toLowerCase();
  if (k in keys) keys[k] = false;
});

// --- Touch controls: a draggable joystick (nipplejs) feeding the same
// screen-relative movement as WASD, shown only on touch devices.
const analogInput = { x: 0, y: 0 };
const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

if (isTouchDevice) {
  const zone = document.getElementById('joystick-zone');
  zone.style.display = 'block';

  const manager = nipplejs.create({
    zone,
    mode: 'static',
    position: { right: '150px', bottom: '150px' },
    color: { back: 'rgba(255,255,255,0.35)', front: 'rgba(255,255,255,0.9)' },
    size: 280,
  });

  manager.on('move', (evt) => {
    const data = evt.data;
    const force = Math.min(data.force, 1);
    analogInput.x = Math.cos(data.angle.radian) * force;
    analogInput.y = Math.sin(data.angle.radian) * force;
  });

  manager.on('end', () => {
    analogInput.x = 0;
    analogInput.y = 0;
  });

  document.getElementById('hint').textContent = 'Drag to move';
}

// --- Camera-relative basis for screen-relative WASD movement.
const camForward = new THREE.Vector3();
const camRight = new THREE.Vector3();
function updateCameraBasis() {
  camera.getWorldDirection(camForward);
  camForward.y = 0;
  camForward.normalize();
  camRight.crossVectors(camForward, THREE.Object3D.DEFAULT_UP).normalize();
}

function updateCamera() {
  camera.position.copy(character.position).add(isoOffset);
  camera.lookAt(character.position);
}

const bound = GROUND_SIZE / 2 - 0.5;
const moveDir = new THREE.Vector3();
const clock = new THREE.Clock();

function animate() {
  const dt = Math.min(clock.getDelta(), 0.1);

  updateCameraBasis();

  moveDir.set(0, 0, 0);
  if (onboardingComplete) {
    if (keys.w) moveDir.add(camForward);
    if (keys.s) moveDir.sub(camForward);
    if (keys.d) moveDir.add(camRight);
    if (keys.a) moveDir.sub(camRight);
    moveDir.addScaledVector(camForward, analogInput.y);
    moveDir.addScaledVector(camRight, analogInput.x);
  }

  if (moveDir.lengthSq() > 0) {
    if (moveDir.length() > 1) moveDir.normalize();
    character.position.addScaledVector(moveDir, MOVE_SPEED * dt);
    character.position.x = Math.max(-bound, Math.min(bound, character.position.x));
    character.position.z = Math.max(-bound, Math.min(bound, character.position.z));

    const targetAngle = Math.atan2(moveDir.x, moveDir.z);
    character.rotation.y += (targetAngle - character.rotation.y) * Math.min(1, dt * 10);
  }

  for (const rp of remotePlayers.values()) {
    const smoothing = Math.min(1, dt * 10);
    rp.group.position.x += (rp.target.x - rp.group.position.x) * smoothing;
    rp.group.position.z += (rp.target.z - rp.group.position.z) * smoothing;
    rp.group.rotation.y += (rp.target.rotY - rp.group.rotation.y) * smoothing;
  }

  maybeSendPosition();

  updateCamera();
  renderer.render(scene, camera);

  if (localNameplate) updateNameplatePosition(localNameplate, character.position);
  updateBubblePosition(localBubble, character.position);
  for (const rp of remotePlayers.values()) {
    updateNameplatePosition(rp.nameplate, rp.group.position);
    updateBubblePosition(rp.bubble, rp.group.position);
  }

  requestAnimationFrame(animate);
}

function resize() {
  const w = Math.max(1, Math.floor(window.innerWidth / PIXEL_SCALE));
  const h = Math.max(1, Math.floor(window.innerHeight / PIXEL_SCALE));
  renderer.setSize(w, h, false);

  const a = window.innerWidth / window.innerHeight;
  camera.left = (-frustumSize * a) / 2;
  camera.right = (frustumSize * a) / 2;
  camera.top = frustumSize / 2;
  camera.bottom = -frustumSize / 2;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// --- Room: read the code from the URL, or create one and stamp it into the URL so it's shareable.
function generateRoomCode(length = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

const params = new URLSearchParams(window.location.search);
let roomCode = params.get('room');
if (!roomCode) {
  roomCode = generateRoomCode();
  params.set('room', roomCode);
  window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
}

const linkInput = document.getElementById('room-link');
const copyBtn = document.getElementById('room-copy');
const statusEl = document.getElementById('room-status');

linkInput.value = window.location.href;
copyBtn.addEventListener('click', () => {
  navigator.clipboard.writeText(linkInput.value);
  copyBtn.textContent = 'Copied!';
  setTimeout(() => (copyBtn.textContent = 'Copy link'), 1500);
});

// --- Chat: log panel + send wiring. Bubbles are shown via showBubble() above.
const chatLogEl = document.getElementById('chat-log');
const chatLogToggle = document.getElementById('chat-log-toggle');
const chatInput = document.getElementById('chat-input');
const chatSendBtn = document.getElementById('chat-send');

chatLogToggle.addEventListener('click', () => {
  chatLogEl.style.display = chatLogEl.style.display === 'none' ? 'block' : 'none';
});

function addChatLogEntry(playerLabel, text) {
  const div = document.createElement('div');
  div.style.marginBottom = '4px';
  div.textContent = `${playerLabel}: ${text}`;
  chatLogEl.appendChild(div);
  chatLogEl.scrollTop = chatLogEl.scrollHeight;
}

function sendChatMessage() {
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = '';
  addChatLogEntry(myUsername, text);
  showBubble(localBubble, text);
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'chat', text }));
  }
}

chatSendBtn.addEventListener('click', sendChatMessage);
chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendChatMessage();
});

let myUsername = '';
let onboardingComplete = false;
let myPlayerNumber = null;
let localNameplate = null;

function updateRoomStatus() {
  const count = 1 + remotePlayers.size;
  statusEl.textContent = myPlayerNumber
    ? `Room ${roomCode} · you're ${myUsername} · ${count}/2 connected`
    : `Room ${roomCode} · connecting…`;
}
updateRoomStatus();

// --- Networking: relay position/rotation through the WebSocket server, ~15x/sec.
let socket = null;
let lastSent = 0;
const SEND_INTERVAL_MS = 66;

function maybeSendPosition() {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const now = performance.now();
  if (now - lastSent < SEND_INTERVAL_MS) return;
  lastSent = now;
  socket.send(JSON.stringify({
    type: 'move',
    x: character.position.x,
    z: character.position.z,
    rotY: character.rotation.y,
  }));
}

function connect() {
  const proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
  socket = new WebSocket(proto + window.location.host);

  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ type: 'join', room: roomCode, username: myUsername }));
  });

  socket.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    switch (msg.type) {
      case 'joined':
        myPlayerNumber = msg.playerNumber;
        character.position.x = spawnOffsetFor(myPlayerNumber);
        msg.others.forEach((o) => addRemotePlayer(o.playerNumber, o.username));
        updateRoomStatus();
        break;
      case 'player_joined':
        addRemotePlayer(msg.playerNumber, msg.username);
        break;
      case 'player_left':
        removeRemotePlayer(msg.playerNumber);
        break;
      case 'move': {
        const rp = remotePlayers.get(msg.playerNumber);
        if (rp) {
          rp.target.x = msg.x;
          rp.target.z = msg.z;
          rp.target.rotY = msg.rotY;
        }
        break;
      }
      case 'room_full':
        statusEl.textContent = `Room ${roomCode} is full (2 players max)`;
        break;
      case 'chat': {
        const rp = remotePlayers.get(msg.playerNumber);
        addChatLogEntry((rp && rp.username) || `Player ${msg.playerNumber}`, msg.text);
        if (rp) showBubble(rp.bubble, msg.text);
        break;
      }
    }
  });

  socket.addEventListener('close', () => {
    statusEl.textContent = `Room ${roomCode} · disconnected`;
  });
}

// --- Onboarding: title screen shown over the already-running scene. Movement
// and the multiplayer connection are both held off until the player submits a name.
const onboardingEl = document.getElementById('onboarding');
const usernameInput = document.getElementById('username-input');
const playButton = document.getElementById('play-button');

usernameInput.value = localStorage.getItem('test-game-username') || '';
usernameInput.focus();

function startGame() {
  const name = usernameInput.value.trim();
  if (!name) {
    usernameInput.focus();
    return;
  }
  myUsername = name;
  localStorage.setItem('test-game-username', name);
  localNameplate = createNameplate(myUsername);
  onboardingEl.style.display = 'none';
  onboardingComplete = true;
  connect();
}

playButton.addEventListener('click', startGame);
usernameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') startGame();
});

resize();
updateCamera();
animate();
