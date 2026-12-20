import {useEffect,useRef,useState} from 'react';
import {AlertCircle,Camera,CheckCircle2,Loader2,Mic,MonitorUp,Pause,Play,Radio,ShieldCheck,Square} from 'lucide-react';
import {useUpload} from '../hooks/useUpload';

type Mode='audio'|'camera'|'screen';
type Phase='idle'|'starting'|'recording'|'paused'|'finalizing'|'uploading';
type AudioContextWindow=Window&typeof globalThis&{webkitAudioContext?:typeof AudioContext};

const HD_AUDIO:MediaTrackConstraints={channelCount:{ideal:2},sampleRate:{ideal:48000},sampleSize:{ideal:24},echoCancellation:false,noiseSuppression:false,autoGainControl:false};
const VIDEO_1080:MediaTrackConstraints={width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30,max:60}};
const VIDEO_MOBILE:MediaTrackConstraints={width:{ideal:1280,max:1280},height:{ideal:720,max:720},frameRate:{ideal:24,max:30}};
const MODES:{id:Mode;title:string;description:string;Icon:typeof Mic}[]=[
 {id:'audio',title:'Audio HD',description:'Micrófono estéreo · 48 kHz · hasta 256 kb/s',Icon:Mic},
 {id:'camera',title:'Cámara',description:'Video 1080p · 30 fps · con audio',Icon:Camera},
 {id:'screen',title:'Pantalla',description:'Captura de pantalla · hasta 60 fps',Icon:MonitorUp},
];

function chooseMime(mode:Mode){const options=mode==='audio'?['audio/webm;codecs=opus','audio/mp4','audio/webm']:['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/mp4;codecs=h264,aac','video/mp4'];if(typeof MediaRecorder==='undefined')return '';return options.find(x=>{try{return MediaRecorder.isTypeSupported(x);}catch{return false;}})||'';}
function fileExtension(mime:string,mode:Mode){const base=mime.split(';')[0].toLowerCase();if(base.includes('mp4'))return mode==='audio'?'m4a':'mp4';if(base.includes('ogg'))return 'ogg';return mode==='audio'?'webm':'webm';}
function fileStamp(){return new Date().toISOString().replace(/[:.]/g,'-').replace('T','_').replace('Z','');}
function clock(total:number){const h=Math.floor(total/3600),m=Math.floor(total%3600/60),s=total%60;return [h,m,s].map(x=>String(x).padStart(2,'0')).join(':');}
function friendlyError(e:any){if(e?.name==='NotAllowedError'||e?.name==='PermissionDeniedError')return 'No se concedió el permiso. En Android abre Ajustes > Aplicaciones > Hypercloud > Permisos y habilita Cámara y Micrófono; después vuelve a intentarlo.';if(e?.name==='NotFoundError'||e?.name==='DevicesNotFoundError')return 'No se encontró una cámara o un micrófono disponible.';if(e?.name==='NotReadableError')return 'El dispositivo está ocupado por otra aplicación.';return e?.message||'No se pudo iniciar la grabación en este navegador.';}

export function RecorderPage(){
 const upload=useUpload(),previewRef=useRef<HTMLVideoElement>(null),recorderRef=useRef<MediaRecorder|null>(null),streamsRef=useRef<MediaStream[]>([]),audioContextRef=useRef<AudioContext|null>(null),chunksRef=useRef<Blob[]>([]),startedAtRef=useRef(0),pausedAtRef=useRef(0),pausedTotalRef=useRef(0);
 const [mode,setMode]=useState<Mode>('audio'),[phase,setPhase]=useState<Phase>('idle'),[elapsed,setElapsed]=useState(0),[preview,setPreview]=useState<MediaStream|null>(null),[cameraFacing,setCameraFacing]=useState<'user'|'environment'>('user'),[includeMic,setIncludeMic]=useState(true),[includeSystemAudio,setIncludeSystemAudio]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
 const canCapture=typeof navigator!=='undefined'&&!!navigator.mediaDevices?.getUserMedia;
 const mobileCapture=typeof navigator!=='undefined'&&(/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)||/Android/i.test(navigator.platform));
 const canScreen=typeof navigator!=='undefined'&&!!navigator.mediaDevices?.getDisplayMedia;
 const secure=typeof window!=='undefined'&&window.isSecureContext;
 const busy=phase!=='idle';
 const selected=MODES.find(x=>x.id===mode)!;

 useEffect(()=>{if(!previewRef.current)return;previewRef.current.srcObject=preview;if(preview)previewRef.current.play().catch(()=>{});return()=>{if(previewRef.current)previewRef.current.srcObject=null;};},[preview]);
 useEffect(()=>{if(phase!=='recording')return;const timer=window.setInterval(()=>setElapsed(Math.max(0,Math.floor((Date.now()-startedAtRef.current-pausedTotalRef.current)/1000))),250);return()=>window.clearInterval(timer);},[phase]);
 useEffect(()=>()=>{const rec=recorderRef.current;if(rec&&rec.state!=='inactive')try{rec.stop();}catch{};for(const stream of streamsRef.current)for(const track of stream.getTracks())track.stop();const ctx=audioContextRef.current;if(ctx)ctx.close().catch(()=>{});},[]);

 const releaseResources=()=>{for(const stream of streamsRef.current)for(const track of stream.getTracks())track.stop();streamsRef.current=[];const ctx=audioContextRef.current;audioContextRef.current=null;if(ctx)ctx.close().catch(()=>{});setPreview(null);};
 const getMicrophone=async()=>{try{return await navigator.mediaDevices.getUserMedia({audio:HD_AUDIO});}catch(e:any){if(e?.name==='OverconstrainedError'||e?.name==='ConstraintNotSatisfiedError')return navigator.mediaDevices.getUserMedia({audio:true});throw e;}};
 const makeStream=async(currentMode:Mode)=>{
  let source:MediaStream,videoTracks:MediaStreamTrack[]=[],audioTracks:MediaStreamTrack[]=[];
  if(currentMode==='audio'){source=await getMicrophone();streamsRef.current.push(source);audioTracks=source.getAudioTracks();}
  else if(currentMode==='camera'){
   source=await navigator.mediaDevices.getUserMedia({video:{...(mobileCapture?VIDEO_MOBILE:VIDEO_1080),facingMode:{ideal:cameraFacing}},audio:false});streamsRef.current.push(source);videoTracks=source.getVideoTracks();
   if(includeMic)try{const mic=await getMicrophone();streamsRef.current.push(mic);audioTracks=mic.getAudioTracks();}catch{setMessage('La grabación de cámara continuará sin micrófono.');}
  }else{
   try{source=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:30,max:60}},audio:includeSystemAudio});}catch(e:any){if(!includeSystemAudio||!['TypeError','NotSupportedError','OverconstrainedError'].includes(e?.name))throw e;setMessage('Este navegador no admite audio del sistema; se intentará capturar la pantalla sin esa pista.');source=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:30,max:60}},audio:false});}
   streamsRef.current.push(source);videoTracks=source.getVideoTracks();audioTracks=source.getAudioTracks();
   if(includeMic)try{const mic=await getMicrophone();streamsRef.current.push(mic);audioTracks=[...audioTracks,...mic.getAudioTracks()];}catch{setMessage('No se concedió el micrófono; se usará el audio de pantalla si está disponible.');}
  }
  let audioTrack:MediaStreamTrack|undefined;
  if(audioTracks.length<=1)audioTrack=audioTracks[0];
  else{
   const Ctor=(window as AudioContextWindow).AudioContext||(window as AudioContextWindow).webkitAudioContext;
   if(Ctor)try{const context=new Ctor();audioContextRef.current=context;await context.resume();const destination=context.createMediaStreamDestination();for(const track of audioTracks)context.createMediaStreamSource(new MediaStream([track])).connect(destination);audioTrack=destination.stream.getAudioTracks()[0];streamsRef.current.push(destination.stream);}catch{audioTrack=audioTracks[0];setMessage('Se grabará una de las fuentes de audio disponibles.');}
   else{audioTrack=audioTracks[0];setMessage('Se grabará una de las fuentes de audio disponibles.');}
  }
  const combined=new MediaStream([...videoTracks,...(audioTrack?[audioTrack]:[])]);streamsRef.current.push(combined);return combined;
 };

 const start=async()=>{
  setError('');setMessage('');
  if(!secure){setError('La grabación requiere una conexión segura HTTPS.');return;}
  if(!canCapture){setError('Este navegador no ofrece acceso a cámara y micrófono.');return;}
  if(mode==='screen'&&!canScreen){setError('Este navegador no permite capturar la pantalla desde una página web. Prueba otro navegador compatible o usa la grabadora del sistema.');return;}
  if(typeof MediaRecorder==='undefined'){setError('Este navegador no incluye la función de grabación multimedia.');return;}
  setPhase('starting');
  try{
   const currentMode=mode,stream=await makeStream(currentMode);chunksRef.current=[];
   if(currentMode!=='audio')setPreview(stream);
   const mime=chooseMime(currentMode),options:MediaRecorderOptions={audioBitsPerSecond:192000,...(currentMode==='audio'?{}:{videoBitsPerSecond:currentMode==='camera'?(mobileCapture?2500000:8000000):6000000}),...(mime?{mimeType:mime}:{})};
   let recorder:MediaRecorder;try{recorder=new MediaRecorder(stream,options);}catch{recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);}
   recorderRef.current=recorder;
   recorder.ondataavailable=e=>{if(e.data?.size)chunksRef.current.push(e.data);};
   recorder.onerror=()=>{setError('El navegador interrumpió la grabación. Si el archivo está completo, espera a que termine de procesarse.');};
   recorder.onstop=async()=>{
    const blob=new Blob(chunksRef.current,{type:recorder.mimeType||mime||(currentMode==='audio'?'audio/webm':'video/webm')});chunksRef.current=[];recorderRef.current=null;releaseResources();
    if(!blob.size){setPhase('idle');setError('La grabación quedó vacía; revisa los permisos e inténtalo otra vez.');return;}
    const actualMime=blob.type||mime||(currentMode==='audio'?'audio/webm':'video/webm'),ext=fileExtension(actualMime,currentMode),labels:Record<Mode,string>={audio:'audio',camera:'camara',screen:'pantalla'},file=new File([blob],`hyper-cloud_${labels[currentMode]}_${fileStamp()}.${ext}`,{type:actualMime});
    setPhase('uploading');setMessage('Grabación lista. Subiendo en modo automático…');
    const result=await upload([file],'/',null);
    setPhase('idle');setMessage(result?.[0]?'Grabación subida; Hypercloud eligió la cuenta según tus reglas.':'La grabación no se pudo subir. Revisa el panel «Subidas» para ver el error.');
   };
   if(currentMode==='screen')for(const track of stream.getVideoTracks())track.addEventListener('ended',()=>{const rec=recorderRef.current;if(rec&&rec.state!=='inactive')rec.stop();},{once:true});
   startedAtRef.current=Date.now();pausedTotalRef.current=0;pausedAtRef.current=0;setElapsed(0);recorder.start(2000);setPhase('recording');
  }catch(e:any){releaseResources();recorderRef.current=null;setPhase('idle');setError(friendlyError(e));}
 };
 const pause=()=>{const recorder=recorderRef.current;if(!recorder||recorder.state!=='recording')return;pausedAtRef.current=Date.now();recorder.pause();setPhase('paused');};
 const resume=()=>{const recorder=recorderRef.current;if(!recorder||recorder.state!=='paused')return;pausedTotalRef.current+=Date.now()-pausedAtRef.current;pausedAtRef.current=0;recorder.resume();setPhase('recording');};
 const stop=()=>{const recorder=recorderRef.current;if(!recorder||recorder.state==='inactive')return;if(recorder.state==='paused')pausedTotalRef.current+=Date.now()-pausedAtRef.current;setPhase('finalizing');try{recorder.stop();}catch(e:any){releaseResources();recorderRef.current=null;setPhase('idle');setError(friendlyError(e));}};
 const formatSupported=typeof MediaRecorder!=='undefined';

 return <div className="mx-auto max-w-5xl space-y-6">
  <div><h1 className="text-2xl font-bold">Grabadora</h1><p className="mt-1 text-sm text-vault-muted">Graba audio en alta definición, usa la cámara o captura tu pantalla desde el navegador.</p></div>
  <div className="glass flex items-start gap-3 rounded-2xl p-4"><ShieldCheck size={20} className="mt-0.5 shrink-0 text-vault-primary"/><div><b className="text-sm">Subida automática activada</b><p className="mt-1 text-sm text-vault-muted">Al detener, la grabación se sube como un archivo nuevo usando el modo automático: Hypercloud elige la cuenta según tus reglas, aunque tengas un destino manual seleccionado en el menú Subir.</p></div></div>
  <div className="grid gap-3 md:grid-cols-3">{MODES.map(({id,title,description,Icon})=><button key={id} disabled={busy} onClick={()=>{setMode(id);setError('');setMessage('');}} className={`rounded-2xl border p-4 text-left transition ${mode===id?'border-vault-primary bg-vault-primary/10 shadow-neon':'border-white/10 bg-white/[.02] hover:border-vault-primary/40'} disabled:opacity-60`}><div className="flex items-center gap-3"><span className={`grid h-11 w-11 place-items-center rounded-xl ${mode===id?'bg-vault-primary text-black':'bg-white/5 text-vault-primary'}`}><Icon size={21}/></span><b>{title}</b></div><p className="mt-3 text-xs text-vault-muted">{description}</p></button>)}</div>
  <section className="glass overflow-hidden rounded-2xl">
   <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4"><div className="flex items-center gap-2"><selected.Icon size={19} className="text-vault-primary"/><div><h2 className="font-semibold">{selected.title}</h2><p className="text-xs text-vault-muted">{mode==='audio'?'Captura de micrófono con calidad alta':mode==='camera'?'Cámara y audio del micrófono':'Captura de pantalla y audio disponible'}</p></div></div><div className="rounded-full border border-white/10 px-3 py-1 font-mono text-sm tabular-nums">{clock(elapsed)}</div></div>
   <div className="grid gap-5 p-4 md:grid-cols-[1.3fr_1fr]">
    <div className="relative grid min-h-64 place-items-center overflow-hidden rounded-xl border border-white/10 bg-gradient-to-br from-vault-primary/10 via-black to-black">
     {mode!=='audio'&&preview?<video ref={previewRef} autoPlay muted playsInline className="absolute inset-0 h-full w-full object-contain bg-black"/>:<div className="flex flex-col items-center gap-3 text-center">{mode==='audio'?<Mic size={48} className={phase==='recording'?'animate-pulse text-vault-primary':'text-vault-primary/60'}/>:mode==='camera'?<Camera size={48} className="text-vault-primary/60"/>:<MonitorUp size={48} className="text-vault-primary/60"/>}<p className="max-w-sm px-4 text-sm text-vault-muted">{phase==='recording'?'Grabando…':phase==='paused'?'Grabación en pausa':mode==='audio'?'Audio de alta definición listo para grabar':mode==='camera'?'La vista de cámara aparecerá aquí al iniciar':'Elige una ventana o pantalla al iniciar'}</p></div>}
     {phase==='recording'&&<span className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-red-600/90 px-3 py-1 text-xs font-bold"><Radio size={14} className="animate-pulse"/>REC</span>}
     {phase==='paused'&&<span className="absolute left-3 top-3 rounded-full bg-yellow-500/90 px-3 py-1 text-xs font-bold text-black">EN PAUSA</span>}
    </div>
    <div className="space-y-4">
     {mode==='camera'&&<label className="block text-sm">Cámara<select disabled={busy} value={cameraFacing} onChange={e=>setCameraFacing(e.target.value as 'user'|'environment')} className="focus-neon mt-1 w-full rounded-xl border border-white/10 bg-black p-3"><option value="user">Frontal</option><option value="environment">Trasera</option></select></label>}
     {mode==='camera'&&<label className="flex items-center gap-3 rounded-xl bg-white/5 p-3 text-sm"><input type="checkbox" checked={includeMic} disabled={busy} onChange={e=>setIncludeMic(e.target.checked)} className="accent-[#39ff14]"/>Grabar audio del micrófono</label>}
     {mode==='screen'&&<div className="space-y-2"><label className="flex items-center gap-3 rounded-xl bg-white/5 p-3 text-sm"><input type="checkbox" checked={includeSystemAudio} disabled={busy} onChange={e=>setIncludeSystemAudio(e.target.checked)} className="accent-[#39ff14]"/>Incluir audio del sistema si el navegador lo permite</label><label className="flex items-center gap-3 rounded-xl bg-white/5 p-3 text-sm"><input type="checkbox" checked={includeMic} disabled={busy} onChange={e=>setIncludeMic(e.target.checked)} className="accent-[#39ff14]"/>Incluir micrófono</label></div>}
     {mode==='audio'&&<div className="rounded-xl bg-white/5 p-3 text-sm text-vault-muted">Se solicitan hasta 48 kHz, 24 bits y 2 canales, con procesamiento automático de audio desactivado cuando el dispositivo lo permite.</div>}
     {mode==='screen'&&!canScreen&&<div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-3 text-sm text-yellow-200">La captura de pantalla web depende del navegador. Si no está disponible en tu celular, usa la grabadora de pantalla del sistema; audio y cámara siguen disponibles aquí.</div>}
     {!formatSupported&&<div className="rounded-xl border border-vault-error/30 p-3 text-sm text-vault-error">Este navegador no admite grabación multimedia.</div>}
     {!secure&&<div className="rounded-xl border border-vault-error/30 p-3 text-sm text-vault-error">Se requiere HTTPS para pedir acceso a cámara, micrófono o pantalla.</div>}
     {error&&<div role="alert" className="flex items-start gap-2 rounded-xl border border-vault-error/30 bg-vault-error/5 p-3 text-sm text-vault-error"><AlertCircle size={17} className="mt-0.5 shrink-0"/>{error}</div>}
     {message&&<div role="status" className="flex items-start gap-2 rounded-xl border border-vault-primary/20 bg-vault-primary/5 p-3 text-sm text-vault-primary"><CheckCircle2 size={17} className="mt-0.5 shrink-0"/>{message}</div>}
     <div className="flex flex-wrap gap-2">
      {phase==='idle'&&<button disabled={!formatSupported||!secure||!canCapture||(mode==='screen'&&!canScreen)} onClick={start} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-vault-primary px-4 py-3 font-bold text-black hover:shadow-neon disabled:cursor-not-allowed disabled:opacity-40"><Radio size={18}/>Iniciar grabación</button>}
      {phase==='starting'&&<button disabled className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-vault-primary px-4 py-3 font-bold text-black opacity-60"><Loader2 size={18} className="animate-spin"/>Solicitando permiso…</button>}
      {phase==='recording'&&<><button onClick={pause} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-white/15 px-4 py-3"><Pause size={18}/>Pausar</button><button onClick={stop} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-3 font-bold text-white"><Square size={16} fill="currentColor"/>Detener y subir</button></>}
      {phase==='paused'&&<><button onClick={resume} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-vault-primary/40 px-4 py-3 text-vault-primary"><Play size={18}/>Reanudar</button><button onClick={stop} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-3 font-bold text-white"><Square size={16} fill="currentColor"/>Detener y subir</button></>}
      {(phase==='finalizing'||phase==='uploading')&&<button disabled className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-vault-primary px-4 py-3 font-bold text-black opacity-70"><Loader2 size={18} className="animate-spin"/>{phase==='finalizing'?'Preparando archivo…':'Subiendo a Hypercloud…'}</button>}
     </div>
    </div>
   </div>
  </section>
  <p className="text-xs text-vault-muted">En celulares se usa una resolución y tasa de bits moderadas para reducir bloqueos en equipos antiguos. Cámara, micrófono y captura de pantalla deben iniciarse en el dispositivo por permisos del sistema; Hypercloud sube el archivo al detener. El navegador puede pausar audio o cámara al bloquear la pantalla, y la grabación de pantalla en Android depende de la compatibilidad de la app/navegador.</p>
 </div>;
}