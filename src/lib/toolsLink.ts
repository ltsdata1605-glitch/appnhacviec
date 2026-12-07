// Giao việc cho app Tools (máy kho): gọi các Cloud Function quản lý trong functions/src/toolsLink.ts.
import { api } from './backend';

export interface ToolsTask {
  id: string;
  storeCode: string;
  title: string;
  note?: string;
  dueAt: number;
  priority: 'normal' | 'important' | 'urgent';
  department?: string | null;
  status: 'open' | 'done' | 'cancelled';
  createdBy: string;
  createdByName: string;
  createdAt: number;
  updatedAt: number;
  doneAt?: number | null;
  doneByName?: string | null;
}

export interface ToolsDevice {
  id: string;
  storeCode: string;
  deviceName?: string;
  pairedByName?: string;
  createdAt: number;
  lastSeen?: number;
}

export const issueToolsPairCode = () => api().call<{ code: string; expiresAt: number }>('toolsIssuePairCode');

export const createToolsTask = (input: { title: string; note: string; dueAt: number; priority: string; department: string }) =>
  api().call<{ id: string }>('toolsCreateTask', input);

export const cancelToolsTask = (id: string) => api().call<{ ok: boolean }>('toolsCancelTask', { id });

export const revokeToolsDevice = (id: string) => api().call<{ ok: boolean }>('toolsRevokeDevice', { id });

export const PRIORITY_NAME: Record<ToolsTask['priority'], string> = { normal: 'Thường', important: 'Quan trọng', urgent: 'Khẩn' };

