import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';import {api} from '../services/api';import {readFastReadCache,writeFastReadCache} from '../lib/fastReadCache';
export const useTags=()=>{const cached=readFastReadCache<{id:string;name:string;color:string;count:number}[]>('tags');return useQuery({queryKey:['tags'],initialData:cached?.data,initialDataUpdatedAt:cached?.savedAt,queryFn:async()=>{const data=(await api.get('/tags')).data as {id:string;name:string;color:string;count:number}[];writeFastReadCache('tags',data);return data;},refetchOnMount:'always',refetchInterval:60_000,refetchIntervalInBackground:false});};
export const useTagMutations=()=>{const q=useQueryClient();const done=()=>{q.invalidateQueries({queryKey:['tags']});q.invalidateQueries({queryKey:['files']});q.invalidateQueries({queryKey:['file']});};
 return{create:useMutation({mutationFn:async(x:{name:string;color:string})=>(await api.post('/tags',x)).data,onSuccess:done}),
  remove:useMutation({mutationFn:async(id:string)=>api.delete(`/tags/${id}`),onSuccess:done}),
  update:useMutation({mutationFn:async(x:{id:string;name?:string;color?:string})=>api.patch(`/tags/${x.id}`,{name:x.name,color:x.color}),onSuccess:done}),
  attach:useMutation({mutationFn:async(x:{tagId:string;fileId:string})=>api.post(`/tags/${x.tagId}/files/${x.fileId}`),onSuccess:done}),
  detach:useMutation({mutationFn:async(x:{tagId:string;fileId:string})=>api.delete(`/tags/${x.tagId}/files/${x.fileId}`),onSuccess:done})};};
