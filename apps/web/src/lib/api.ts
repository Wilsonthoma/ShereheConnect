/**
 * ShereheConnect — API Client
 * Centralized HTTP client with single-flight token refresh on 401.
 */

import {
  getApiBaseUrl,
  isTokenExpired,
  refreshAccessToken,
  clearAuth,
  getRefreshToken,
} from './auth';

export interface ApiError {
  message: string;
  statusCode: number;
  error?: string;
}

export class ApiException extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'ApiException';
    this.statusCode = statusCode;
  }
}

export interface RequestOptions extends RequestInit {
  /** Skip automatic redirect on 401 (useful for background polls like NotificationBell). */
  skipAuthRedirect?: boolean;
}

function formatErrorMessage(data: unknown, fallback: string): string {
  if (typeof data === 'object' && data !== null) {
    const record = data as { message?: string | string[]; error?: string };
    if (Array.isArray(record.message)) return record.message.join(', ');
    if (typeof record.message === 'string' && record.message) return record.message;
    if (typeof record.error === 'string' && record.error) return record.error;
  }
  return fallback;
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
  token?: string | null,
  isRetry = false,
): Promise<T> {
  const { skipAuthRedirect = false, ...fetchOptions } = options;
  let effectiveToken = token ?? null;

  if (
    effectiveToken &&
    !isRetry &&
    isTokenExpired(effectiveToken) &&
    getRefreshToken()
  ) {
    const fresh = await refreshAccessToken();
    if (fresh) effectiveToken = fresh;
  }

  const headers: Record<string, string> = {
    ...(fetchOptions.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(fetchOptions.headers as Record<string, string> | undefined),
  };

  if (effectiveToken) {
    headers['Authorization'] = `Bearer ${effectiveToken}`;
  }

  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}${path}`, {
      ...fetchOptions,
      headers,
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiException(
      err instanceof Error ? err.message : 'Network error — please check your connection.',
      0,
    );
  }

  if (response.status === 401 && !isRetry && getRefreshToken()) {
    const fresh = await refreshAccessToken();
    if (fresh) {
      return request<T>(path, options, fresh, true);
    }
    handleSessionExpired(skipAuthRedirect);
    throw new ApiException('Your session expired. Please log in again.', 401);
  }

  const data = await response.json().catch(() => ({}));

  if (response.status === 401) {
    if (token) {
      handleSessionExpired(skipAuthRedirect);
    }
    throw new ApiException(
      formatErrorMessage(data, 'Unauthorized'),
      401,
    );
  }

  if (!response.ok) {
    throw new ApiException(
      formatErrorMessage(data, `Request failed with status ${response.status}`),
      response.status,
    );
  }

  return data as T;
}

function handleSessionExpired(skipRedirect: boolean) {
  if (typeof window === 'undefined') return;
  clearAuth();
  window.dispatchEvent(new Event('sherehe:auth-expired'));

  if (skipRedirect) return;
  const path = window.location.pathname;
  if (!path.startsWith('/login') && !path.startsWith('/register')) {
    window.location.href = `/login?expired=1&next=${encodeURIComponent(path)}`;
  }
}

export const api = {
  get: <T>(path: string, token?: string | null, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'GET' }, token),

  post: <T>(
    path: string,
    body: unknown,
    token?: string | null,
    options?: RequestOptions,
  ) =>
    request<T>(
      path,
      { ...options, method: 'POST', body: JSON.stringify(body) },
      token,
    ),

  patch: <T>(
    path: string,
    body: unknown,
    token?: string | null,
    options?: RequestOptions,
  ) =>
    request<T>(
      path,
      { ...options, method: 'PATCH', body: JSON.stringify(body) },
      token,
    ),

  put: <T>(
    path: string,
    body: unknown,
    token?: string | null,
    options?: RequestOptions,
  ) =>
    request<T>(
      path,
      { ...options, method: 'PUT', body: JSON.stringify(body) },
      token,
    ),

  delete: <T>(path: string, token?: string | null, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'DELETE' }, token),
};

export interface AuthUserResponse {
  id: string;
  email: string;
  phone: string;
  fullName: string;
  role: 'ATTENDEE' | 'ORGANIZER' | 'ADMIN';
  status: 'ACTIVE' | 'SUSPENDED' | 'DELETED';
  emailVerified?: boolean;
}

export interface LoginResponse {
  user: AuthUserResponse;
  accessToken: string | null;
  refreshToken?: string | null;
}

export interface RegisterResponse {
  user: Pick<AuthUserResponse, 'id' | 'email' | 'phone' | 'fullName' | 'role'>;
  message: string;
  requiresVerification: boolean;
}

export const authApi = {
  login: (email: string, password: string) =>
    api.post<LoginResponse>('/auth/login', { email, password }),

  register: (data: {
    email: string;
    phone: string;
    password: string;
    fullName: string;
    role?: 'ATTENDEE' | 'ORGANIZER';
  }) => api.post<RegisterResponse>('/auth/register', data),

  me: (token: string) => api.get<AuthUserResponse>('/auth/me', token),

  refresh: (refreshToken: string) =>
    api.post<{ accessToken: string; refreshToken?: string }>(
      '/auth/refresh',
      { refreshToken },
    ),
};

export const extendedAuthApi = {
  verifyEmail: (token: string) =>
    api.post<{ message: string }>('/auth/verify-email', { token }),

  resendVerification: (email: string) =>
    api.post<{ message: string }>('/auth/resend-verification', { email }),

  forgotPassword: (email: string) =>
    api.post<{ message: string }>('/auth/forgot-password', { email }),

  resetPassword: (token: string, password: string) =>
    api.post<{ message: string }>('/auth/reset-password', { token, password }),

  changePassword: (
    currentPassword: string,
    newPassword: string,
    token: string,
  ) =>
    api.post<{ message: string }>(
      '/auth/change-password',
      { currentPassword, newPassword },
      token,
    ),
};

export const otpApi = {
  verifyOtp: (email: string, otp: string) =>
    api.post<{
      message: string;
      verified?: boolean;
      alreadyVerified?: boolean;
    }>('/auth/verify-otp', { email, otp }),

  resendOtp: (email: string) =>
    api.post<{ message: string; alreadyVerified?: boolean }>(
      '/auth/resend-otp',
      { email },
    ),
};

export const profileApi = {
  update: (
    data: { fullName?: string; phone?: string },
    token: string,
  ) =>
    api.patch<{
      message: string;
      user: {
        id: string;
        email: string;
        phone: string;
        fullName: string;
        role: string;
        status: string;
        emailVerified: boolean;
      };
    }>('/auth/profile', data, token),
};