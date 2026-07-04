const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  transports: ['websocket', 'polling'],
  pingTimeout: 60000,
  pingInterval: 25000
});

// Security & middleware
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Constants ──────────────────────────────────────────────────────────────
const ADMIN_CODE = 'admin123';
const MAX_COMMENTS = 10;

// ── In-memory store ────────────────────────────────────────────────────────
const rooms = {}; 
// Room structure:
// {
//   id: string,
//   adminSocketId: string | null,
//   videoUrl: string,
//   videoState: { playing, currentTime, lastUpdated },
//   comments: [],
//   commentsLocked: false,
//   viewers: Map<socketId, { id, name, isAdmin }>
// }

function createRoom(roomId) {
  rooms[roomId] = {
    id: roomId,
    adminSocketId: null,
    videoUrl: '',
    videoState: {
      playing: false,
      currentTime: 0,
      lastUpdated: Date.now()
    },
    comments: [],
    commentsLocked: false,
    viewers: new Map()
  };
  return rooms[roomId];
}

function getRoomInfo(room) {
  return {
    id: room.id,
    videoUrl: room.videoUrl,
    videoState: room.videoState,
    comments: room.comments,
    commentsLocked: room.commentsLocked,
    viewerCount: room.viewers.size,
    hasAdmin: room.adminSocketId !== null
  };
}

// ── REST endpoints ─────────────────────────────────────────────────────────

// Verify admin code
app.post('/api/verify-admin', (req, res) => {
  const { code } = req.body;
  if (code === ADMIN_CODE) {
    res.json({ success: true });
  } else {
    res.status(401).json({ success: false, message: 'Yanlış kod' });
  }
});

// Create room (admin only)
app.post('/api/rooms', (req, res) => {
  const { code } = req.body;
  if (code !== ADMIN_CODE) {
    return res.status(401).json({ success: false, message: 'İcazəsiz' });
  }
  const roomId = uuidv4().substring(0, 8).toUpperCase();
  createRoom(roomId);
  console.log(`[Room] Created: ${roomId}`);
  res.json({ success: true, roomId });
});

// Check room exists
app.get('/api/rooms/:roomId', (req, res) => {
  const { roomId } = req.params;
  const room = rooms[roomId.toUpperCase()];
  if (room) {
    res.json({ exists: true, info: getRoomInfo(room) });
  } else {
    res.status(404).json({ exists: false });
  }
});

// Serve frontend (fallback for SPA)
app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ── Socket.IO ──────────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  console.log(`[Socket] Connected: ${socket.id}`);
  let currentRoom = null;
  let isAdmin = false;

  // ── JOIN ROOM ──────────────────────────────────────────────────────────
  socket.on('join-room', ({ roomId, isAdminJoin, name }, callback) => {
    const rid = (roomId || '').toUpperCase();
    const room = rooms[rid];

    if (!room) {
      return callback({ success: false, message: 'Otaq tapılmadı' });
    }

    // If admin join, verify
    if (isAdminJoin) {
      // Admin re-claiming control
      if (room.adminSocketId && room.adminSocketId !== socket.id) {
        // Old admin disconnected or new take-over
        const oldAdmin = room.viewers.get(room.adminSocketId);
        if (oldAdmin) {
          oldAdmin.isAdmin = false;
          io.to(room.adminSocketId).emit('admin-revoked');
        }
      }
      room.adminSocketId = socket.id;
      isAdmin = true;
    }

    currentRoom = rid;
    socket.join(rid);

    const viewerName = name || (isAdminJoin ? 'Admin' : `İzləyici`);
    room.viewers.set(socket.id, { id: socket.id, name: viewerName, isAdmin });

    console.log(`[Room ${rid}] ${viewerName} joined. Total: ${room.viewers.size}`);

    // Send current state to the joining socket
    callback({
      success: true,
      roomInfo: getRoomInfo(room),
      isAdmin,
      viewerCount: room.viewers.size
    });

    // Notify others
    socket.to(rid).emit('viewer-joined', {
      viewerCount: room.viewers.size,
      name: viewerName
    });

    // Broadcast updated viewer count
    io.to(rid).emit('viewer-count', room.viewers.size);
  });

  // ── SET VIDEO URL (admin) ──────────────────────────────────────────────
  socket.on('set-video-url', ({ url }, callback) => {
    if (!currentRoom || !isAdmin) return callback?.({ success: false });
    const room = rooms[currentRoom];
    if (!room) return callback?.({ success: false });

    room.videoUrl = url;
    room.videoState = { playing: false, currentTime: 0, lastUpdated: Date.now() };

    console.log(`[Room ${currentRoom}] Video URL set: ${url}`);

    // Broadcast to ALL in room including admin
    io.to(currentRoom).emit('video-url-changed', { url });
    callback?.({ success: true });
  });

  // ── VIDEO STATE SYNC (admin) ───────────────────────────────────────────
  socket.on('video-state', ({ playing, currentTime }) => {
    if (!currentRoom || !isAdmin) return;
    const room = rooms[currentRoom];
    if (!room) return;

    const now = Date.now();
    room.videoState = { playing, currentTime, lastUpdated: now };

    // Broadcast to all viewers (not admin)
    socket.to(currentRoom).emit('sync-video', { playing, currentTime, ts: now });
  });

  // ── PLAY (admin) ──────────────────────────────────────────────────────
  socket.on('admin-play', ({ currentTime }) => {
    if (!currentRoom || !isAdmin) return;
    const room = rooms[currentRoom];
    if (!room) return;

    room.videoState = { playing: true, currentTime, lastUpdated: Date.now() };
    socket.to(currentRoom).emit('sync-video', { playing: true, currentTime, ts: Date.now() });
    console.log(`[Room ${currentRoom}] Admin PLAY at ${currentTime}s`);
  });

  // ── PAUSE (admin) ────────────────────────────────────────────────────
  socket.on('admin-pause', ({ currentTime }) => {
    if (!currentRoom || !isAdmin) return;
    const room = rooms[currentRoom];
    if (!room) return;

    room.videoState = { playing: false, currentTime, lastUpdated: Date.now() };
    socket.to(currentRoom).emit('sync-video', { playing: false, currentTime, ts: Date.now() });
    console.log(`[Room ${currentRoom}] Admin PAUSE at ${currentTime}s`);
  });

  // ── SEEK (admin) ─────────────────────────────────────────────────────
  socket.on('admin-seek', ({ currentTime }) => {
    if (!currentRoom || !isAdmin) return;
    const room = rooms[currentRoom];
    if (!room) return;

    room.videoState.currentTime = currentTime;
    room.videoState.lastUpdated = Date.now();
    socket.to(currentRoom).emit('sync-video', {
      playing: room.videoState.playing,
      currentTime,
      ts: Date.now()
    });
    console.log(`[Room ${currentRoom}] Admin SEEK to ${currentTime}s`);
  });

  // ── VOLUME SYNC (admin) ──────────────────────────────────────────────
  socket.on('admin-volume', ({ volume, muted }) => {
    if (!currentRoom || !isAdmin) return;
    socket.to(currentRoom).emit('sync-volume', { volume, muted });
  });

  // ── REQUEST SYNC (viewer asks for current state) ──────────────────────
  socket.on('request-sync', (callback) => {
    if (!currentRoom) return;
    const room = rooms[currentRoom];
    if (!room) return;

    // Calculate adjusted currentTime based on elapsed time
    let adjustedTime = room.videoState.currentTime;
    if (room.videoState.playing) {
      const elapsed = (Date.now() - room.videoState.lastUpdated) / 1000;
      adjustedTime = room.videoState.currentTime + elapsed;
    }

    callback?.({
      videoUrl: room.videoUrl,
      playing: room.videoState.playing,
      currentTime: adjustedTime,
      ts: Date.now()
    });
  });

  // ── SEND COMMENT ──────────────────────────────────────────────────────
  socket.on('send-comment', ({ text, name }, callback) => {
    if (!currentRoom) return callback?.({ success: false, message: 'Otaqda deyilsiniz' });
    const room = rooms[currentRoom];
    if (!room) return callback?.({ success: false });

    if (room.commentsLocked && !isAdmin) {
      return callback?.({ success: false, message: 'Şərhlər bağlıdır' });
    }

    const trimmed = (text || '').trim().substring(0, 500);
    if (!trimmed) return callback?.({ success: false, message: 'Boş mesaj' });

    const comment = {
      id: uuidv4(),
      name: (name || 'Anonim').substring(0, 30),
      text: trimmed,
      time: Date.now(),
      isAdmin
    };

    room.comments.push(comment);

    // Keep only last MAX_COMMENTS
    if (room.comments.length > MAX_COMMENTS) {
      room.comments.splice(0, room.comments.length - MAX_COMMENTS);
    }

    // Broadcast to ALL in room
    io.to(currentRoom).emit('new-comment', comment);
    io.to(currentRoom).emit('comments-list', room.comments);

    callback?.({ success: true });
  });

  // ── TOGGLE COMMENTS LOCK (admin) ─────────────────────────────────────
  socket.on('toggle-comments-lock', (callback) => {
    if (!currentRoom || !isAdmin) return callback?.({ success: false });
    const room = rooms[currentRoom];
    if (!room) return;

    room.commentsLocked = !room.commentsLocked;
    io.to(currentRoom).emit('comments-lock-changed', room.commentsLocked);
    console.log(`[Room ${currentRoom}] Comments ${room.commentsLocked ? 'locked' : 'unlocked'}`);
    callback?.({ success: true, locked: room.commentsLocked });
  });

  // ── DISCONNECT ────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    if (!currentRoom) return;
    const room = rooms[currentRoom];
    if (!room) return;

    room.viewers.delete(socket.id);

    if (room.adminSocketId === socket.id) {
      room.adminSocketId = null;
      // Pause video for all
      room.videoState.playing = false;
      io.to(currentRoom).emit('sync-video', {
        playing: false,
        currentTime: room.videoState.currentTime,
        ts: Date.now()
      });
      io.to(currentRoom).emit('admin-disconnected');
      console.log(`[Room ${currentRoom}] Admin disconnected`);
    }

    io.to(currentRoom).emit('viewer-count', room.viewers.size);
    console.log(`[Room ${currentRoom}] Socket ${socket.id} left. Total: ${room.viewers.size}`);
  });
});

// ── Start server ───────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ SyncWatch server running on port ${PORT}`);
});

// Handle unhandled errors gracefully
process.on('uncaughtException', (err) => {
  console.error('[ERROR] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[ERROR] Unhandled Rejection:', reason);
});
