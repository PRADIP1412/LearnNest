import { Server } from 'socket.io';

let ioInstance = null;

export function initSocket(httpServer, { clientUrl }) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin: clientUrl,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  ioInstance.on('connection', (socket) => {
    socket.on('disconnect', () => {
      // Room cleanup and auth-gated events will be added in Section 4.
    });
  });

  return ioInstance;
}

export function getIO() {
  return ioInstance;
}
