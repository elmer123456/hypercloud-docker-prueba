import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { fastReadCacheKey, readFastReadCache, writeFastReadCache } from '../lib/fastReadCache';

export type FileFilters = {
  mode?: 'explorer' | 'flat'; path?: string; accountId?: string; type?: string;
  tagId?: string; q?: string; dateFrom?: string; dateTo?: string; sort?: string;
  minSizeMb?: number; maxSizeMb?: number;
};

function cachedPage(page: any) {
  const stripLinks = (file: any) => {
    const { contentUrl, downloadLink, thumbUrl, thumbnailUrl, ...safe } = file;
    return { ...safe, cachedOnly: true };
  };
  return {
    ...page,
    folders: (page.folders || []).slice(0, 80).map(stripLinks),
    items: (page.items || []).slice(0, 40).map(stripLinks),
  };
}

export const useFiles = (filters: FileFilters) => {
  const cacheId = `files-${fastReadCacheKey(filters)}`;
  const cached = readFastReadCache<any>(cacheId);
  return useInfiniteQuery({
    queryKey: ['files', filters],
    initialPageParam: '',
    initialData: cached ? { pages: [{ ...cachedPage(cached.data), cacheSnapshot: true }], pageParams: [''] } : undefined,
    initialDataUpdatedAt: cached?.savedAt,
    queryFn: async ({ pageParam }) => {
      const page = (await api.get('/files', { params: { ...filters, cursor: pageParam || undefined } })).data;
      writeFastReadCache(cacheId, cachedPage(page));
      return page;
    },
    getNextPageParam: (page: any) => page.nextCursor || undefined,
    // Reuse fresh query data during navigation instead of forcing a network request on every mount.
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
  });
};
