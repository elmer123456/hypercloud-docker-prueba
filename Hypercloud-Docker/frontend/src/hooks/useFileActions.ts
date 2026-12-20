import {useMutation,useQueryClient} from '@tanstack/react-query';import {api} from '../services/api';import {errorMessage} from '../lib/format';
export function useFileActions(){const q=useQueryClient();const done=()=>{q.invalidateQueries({queryKey:['files']});q.invalidateQueries({queryKey:['accounts']});};
 const fail=(e:any)=>alert(errorMessage(e));
 return{
  rename:useMutation({mutationFn:async(x:{id:string;name:string})=>api.patch(`/files/${x.id}`,{name:x.name}),onSuccess:done,onError:fail}),
  remove:useMutation({mutationFn:async(id:string)=>api.delete(`/files/${id}`),onSuccess:done,onError:fail}),
  removeMany:useMutation({mutationFn:async(ids:string[])=>{const failedIds:string[]=[];for(const id of ids){try{await api.delete(`/files/${id}`);}catch{failedIds.push(id);}}return{removed:ids.length-failedIds.length,failedIds};},onSettled:done,onSuccess:result=>{if(result.failedIds.length)alert(`${result.removed} elemento(s) enviados a la papelera; ${result.failedIds.length} no se pudieron eliminar.`);},onError:fail}),
  mkdir:useMutation({mutationFn:async(x:{name:string;path:string})=>api.post('/files/folders',x),onSuccess:done,onError:fail}),
 };}
