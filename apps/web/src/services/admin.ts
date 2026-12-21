import { apiRequest } from './api';

export interface AdminStatusResponse {
  status: string;
  service: string;
  environment: string;
  database: 'connected' | 'unavailable';
  uptimeSeconds: number;
  nodeVersion: string;
}

export function fetchAdminStatus(
  token: string,
  signal?: AbortSignal,
): Promise<AdminStatusResponse> {
  return apiRequest<AdminStatusResponse>('/api/admin/status', {
    method: 'GET',
    token,
    signal,
    authContext: 'session',
  });
}
