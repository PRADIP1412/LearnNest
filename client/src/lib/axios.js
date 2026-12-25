import axios from 'axios';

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

export const apiClient = axios.create({
  baseURL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const serverPayload = error.response?.data?.error;
    const status = error.response?.status || 0;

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
