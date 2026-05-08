import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AppointmentCancelRequest,
  AppointmentCreateRequest,
  AppointmentItem,
  AppointmentUpdateRequest,
  AppointmentWarning,
} from '@crm/shared';
import { api } from '../../lib/api';

export type AppointmentListFilter = {
  from: string; // YYYY-MM-DD
  to: string;
  employeeId?: number;
};

export const appointmentsKeys = {
  all: ['appointments'] as const,
  list: (f: AppointmentListFilter) => ['appointments', 'list', f] as const,
  one: (id: number) => ['appointments', 'one', id] as const,
};

export function useAppointmentsList(filter: AppointmentListFilter, enabled = true) {
  return useQuery({
    queryKey: appointmentsKeys.list(filter),
    enabled,
    queryFn: async () => {
      const params: Record<string, string> = {
        from: filter.from,
        to: filter.to,
      };
      if (filter.employeeId !== undefined) params.employeeId = String(filter.employeeId);
      const res = await api.get<AppointmentItem[]>('/appointments', { params });
      return res.data;
    },
    placeholderData: (prev) => prev,
  });
}

export function useAppointmentCreate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: AppointmentCreateRequest) => {
      const res = await api.post<AppointmentItem>('/appointments', input);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: appointmentsKeys.all }),
  });
}

export function useAppointmentUpdate(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: AppointmentUpdateRequest) => {
      const res = await api.patch<AppointmentItem>(`/appointments/${id}`, input);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: appointmentsKeys.all }),
  });
}

export function useAppointmentCancel(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: AppointmentCancelRequest) => {
      const res = await api.post<AppointmentItem>(`/appointments/${id}/cancel`, input);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: appointmentsKeys.all }),
  });
}

export function useAppointmentComplete(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.post<AppointmentItem>(`/appointments/${id}/complete`);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: appointmentsKeys.all }),
  });
}

export function useAppointmentNoShow(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.post<AppointmentItem>(`/appointments/${id}/no-show`);
      return res.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: appointmentsKeys.all }),
  });
}

/**
 * Wyciąga z błędu axios payload `details.warnings` (z 409 wracających przy
 * walidacji biznesowej wizyt). Zwraca pustą listę gdy to inny rodzaj błędu.
 */
export function extractWarnings(err: unknown): AppointmentWarning[] {
  if (typeof err !== 'object' || err === null) return [];
  const axiosErr = err as { response?: { data?: unknown } };
  const data = axiosErr.response?.data;
  if (typeof data !== 'object' || data === null) return [];
  const detail = (data as { error?: { details?: unknown } }).error?.details;
  if (typeof detail !== 'object' || detail === null) return [];
  const warnings = (detail as { warnings?: unknown }).warnings;
  if (!Array.isArray(warnings)) return [];
  return warnings as AppointmentWarning[];
}
