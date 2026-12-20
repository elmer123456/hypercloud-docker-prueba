import axios from 'axios';
import { clearFastReadCache } from '../lib/fastReadCache';

const baseURL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';
export const api = axios.create({ baseURL });
export const publicApi = axios.create({ baseURL });

// Render's free API can take around a minute to wake after inactivity. Keep
// vault reads pending and retry transient startup failures instead of showing
// a false vault error after a short timeout. This runs only for user-triggered
// reads; it is not a background keepalive.
const STARTUP_READ_DEADLINE_MS = 75_000;
const STARTUP_READ_ATTEMPT_TIMEOUT_MS = 20_000;

export async function getWithStartupRetry<T = unknown>(url: string, signal?: AbortSignal) {
  const deadline = Date.now() + STARTUP_READ_DEADLINE_MS;
  let attempt = 0;

  while (true) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('API_STARTUP_TIMEOUT');

    try {
      return await api.get<T>(url, {
        timeout: Math.min(STARTUP_READ_ATTEMPT_TIMEOUT_MS, remaining),
        signal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      const transient = axios.isAxiosError(error) &&
        (!status || status === 408 || status === 429 || status >= 500);
      const timeLeft = deadline - Date.now();
      if (!transient || timeLeft <= 0) throw error;

      const delay = Math.min(1_000 * (2 ** Math.min(attempt, 3)), 8_000, timeLeft);
      await new Promise(resolve => window.setTimeout(resolve, delay));
      attempt += 1;
    }
  }
}

api.interceptors.request.use(config => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  const pinToken = sessionStorage.getItem('hypercloud-pin-token');
  if (pinToken) config.headers['X-HyperCloud-Pin'] = pinToken;
  return config;
});

api.interceptors.response.use(
  response => response,
  error => {
    const url = String(error.config?.url || '');
    if (error.response?.status === 423) {
      window.dispatchEvent(new Event('hypercloud-pin-required'));
    }
    if (error.response?.status === 401 && !url.startsWith('/auth') && !url.startsWith('/security/pin')) {
      localStorage.removeItem('token');
      sessionStorage.removeItem('hypercloud-pin-token');
      clearFastReadCache();
      location.replace('/');
    }
    return Promise.reject(error);
  },
);