import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { readFastReadCache, writeFastReadCache } from '../lib/fastReadCache';

const refresh = (queryClient: any) => {
  for (const ms of [0, 3000, 6000, 10000, 15000]) {
    setTimeout(() => {
      queryClient.invalidateQueries({ queryKey: ['files'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['account-capacity'] });
    }, ms);
  }
};

export const useAccounts = () => {
  const cached = readFastReadCache<any[]>('accounts');
  return useQuery({
    queryKey: ['accounts'],
    initialData: cached?.data,
    initialDataUpdatedAt: cached?.savedAt,
    queryFn: async () => {
      const data = (await api.get('/accounts')).data;
      writeFastReadCache('accounts', data);
      return data;
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
};

export const useAddAccount = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; apiToken: string }) => (await api.post('/accounts', input)).data,
    onSuccess: () => refresh(queryClient),
  });
};

export const useSyncNow = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post('/accounts/sync')).data,
    onSuccess: () => refresh(queryClient),
  });
};

export const useAccountAction = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; action: 'unblock' | 'delete' | 'rename'; name?: string }) =>
      input.action === 'delete' ? api.delete(`/accounts/${input.id}`)
        : input.action === 'rename' ? api.patch(`/accounts/${input.id}`, { name: input.name })
          : api.post(`/accounts/${input.id}/unblock`),
    onSuccess: () => refresh(queryClient),
  });
};
