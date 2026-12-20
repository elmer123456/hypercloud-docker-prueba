import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';

export const useNotifications = () => useQuery({
  queryKey: ['notifications'],
  queryFn: async () => (await api.get('/dashboard/notifications')).data as { items: any[]; unread: number },
  staleTime: 30_000,
  refetchInterval: 60_000,
  refetchIntervalInBackground: false,
});

export const useMarkRead = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => api.post('/dashboard/notifications/read'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });
};
