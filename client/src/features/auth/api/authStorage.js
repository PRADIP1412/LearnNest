export const TOKEN_STORAGE_KEY = 'learnnest-token';

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures in restricted modes.
  }
}

export function clearStoredToken() {
  setStoredToken('');
}

export const ROLE_HOME_PATHS = {
  admin: '/admin',
  teacher: '/teacher',
  student: '/student',
  parent: '/parent',
  accountant: '/accountant',
};

export function getRoleHomePath(role) {
  return ROLE_HOME_PATHS[role] || '/login';
}
