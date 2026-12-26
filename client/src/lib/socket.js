import { io } from 'socket.io-client';
import { getStoredToken } from '../features/auth/api/authStorage.js';

const socketURL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

let socketInstance = null;

export function getSocket() {
  if (!socketInstance) {
    socketInstance = io(socketURL, {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      auth: (cb) => {
        cb({ token: getStoredToken() || '' });
      },
    });
  }
  return socketInstance;
}

export function connectSocket() {
  const s = getSocket();
  const token = getStoredToken() || '';
  s.auth = { token };
  if (!s.connected && token) {
    s.connect();
  }
  return s;
}

export function disconnectSocket() {
  if (socketInstance && socketInstance.connected) {
    socketInstance.disconnect();
  }
}
