import axios from 'axios';
import {
  clearStoredToken,
  getStoredToken,
} from '../features/auth/api/authStorage.js';

const baseURL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';

export class ApiError extends Error {
  constructor({ message, code = 'REQUEST_FAILED', status = 0, fields = null }) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fields = fields;
  }
}

let unauthorizedHandler = null;
let handlingUnauthorized = false;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

export function resetUnauthorizedFlag() {
  handlingUnauthorized = false;
}

export const apiClient = axios.create({
  baseURL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const serverPayload = error.response?.data?.error;
    const status = error.response?.status || 0;
    const requestUrl = String(error.config?.url || '');
    const hadAuthHeader = Boolean(error.config?.headers?.Authorization);

    // Handle expired/revoked tokens exactly once without redirect loops.
    const isAuthCredentialEndpoint =
      requestUrl.includes('/auth/login') ||
      requestUrl.includes('/auth/forgot-password') ||
      requestUrl.includes('/auth/reset-password');

    if (status === 401 && hadAuthHeader && !isAuthCredentialEndpoint && !handlingUnauthorized) {
      handlingUnauthorized = true;
      clearStoredToken();
      unauthorizedHandler?.();
      setTimeout(() => {
        handlingUnauthorized = false;
      }, 1500);
    }

    if (serverPayload) {
      return Promise.reject(
        new ApiError({
          message: serverPayload.message || 'Request failed',
          code: serverPayload.code || 'API_ERROR',
          status,
          fields: serverPayload.fields || null,
        })
      );
    }

    if (error.code === 'ECONNABORTED') {
      return Promise.reject(
        new ApiError({
          message: 'The request timed out. Please try again.',
          code: 'TIMEOUT',
          status,
        })
      );
    }

    return Promise.reject(
      new ApiError({
        message: 'Unable to reach the server. Check your connection and try again.',
        code: 'NETWORK_ERROR',
        status,
      })
    );
  }
);
