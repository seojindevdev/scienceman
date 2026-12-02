const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const Sessions = require('./game/sessions');

function createServer() {
  const app = express(), server = http.createServer(app), io = new Server(server);
  const sessions = new Sessions(io);
  app.use(express.static(path.join(__dirname, 'public')));
  io.on('connection', socket => sessions.connect(socket));
  let previous = process.hrtime.bigint(), accumulator = 0, broadcast = 0;
  const timer = setInterval(() => {
    const now = process.hrtime.bigint(); accumulator += Math.min(Number(now - previous) / 1e9, 0.1); previous = now;
    while (accumulator >= 1 / 60) { sessions.update(1 / 60); accumulator -= 1 / 60; broadcast += 1 / 60; }
    if (broadcast >= 1 / 30) { broadcast = 0; sessions.broadcast(); }
  }, 16);
  server.on('close', () => clearInterval(timer));
  return { server, io, sessions };
}

if (require.main === module) {
  const { server } = createServer();
  const port = process.env.PORT || 3000;
  server.listen(port, '0.0.0.0', () => console.log(`Fortress server: http://0.0.0.0:${port}`));
}

module.exports = { createServer };
