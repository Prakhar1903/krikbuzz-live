import type { AuthResponse, PublicUser } from '@krikbuzz/shared';
import { apiRequest } from './api';

export interface SignupPayload {
  name: string;
  email: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export function signupRequest(payload: SignupPayload): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: {
      name: payload.name,
      email: payload.email,
      password: payload.password,
    },
    authContext: 'login',
  });
}

export function loginRequest(payload: LoginPayload): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: {
      email: payload.email,
      password: payload.password,
    },
    authContext: 'login',
  });
}

export function getMeRequest(token: string, signal?: AbortSignal): Promise<{ user: PublicUser }> {
  return apiRequest<{ user: PublicUser }>('/api/auth/me', {
    method: 'GET',
    token,
    signal,
    authContext: 'session',
  });
}
