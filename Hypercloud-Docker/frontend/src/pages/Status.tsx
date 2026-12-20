import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, CheckCircle2, Clock3, Cloud, LoaderCircle, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { motion } from 'framer-motion';
import { api } from '../services/api';

type AccountStatus = {
  id: string;
  name: string;
  provider: string;
  username: string;
  active: boolean;
  blocked: boolean;
  keepaliveEnabled: boolean;
  lastSyncedAt: string | null;
  lastActivityAt: string | null;
  lastKeepaliveAttemptAt: string | null;
  lastLoginAt: string | null;
  lastError: string | null;
  keepaliveDueAt: string | null;
  heartbeatName: string;
};

const date = (value?: string | null) => value
  ? new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  : 'Aún no registrado';

function status(a: AccountStatus) {
  if (!a.active) return { title: a.blocked ? 'Bloqueada' : 'Pausada', tone: 'text-amber-200', Icon: AlertTriangle };
  if (a.lastError) return { title: 'Revisar conexión', tone: 'text-amber-200', Icon: AlertTriangle };
  if (!a.keepaliveEnabled) return { title: 'Activa · mantenimiento apagado', tone: 'text-sky-200', Icon: ShieldCheck };
  const recentAttempt = a.lastKeepaliveAttemptAt && Date.now() - new Date(a.lastKeepaliveAttemptAt).getTime() < 120_000;
  if (recentAttempt) return { title: 'Enviando keepalive', tone: 'text-vault-primary', Icon: LoaderCircle };
  return { title: 'Conectada', tone: 'text-vault-primary', Icon: CheckCircle2 };
}

export function StatusPage() {
  const query = useQuery({
    queryKey: ['account-status'],
    queryFn: async () => (await api.get<AccountStatus[]>('/accounts/status')).data,
    refetchInterval: 15_000,
  });
  const accounts = query.data || [];

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black"><Activity className="text-vault-primary"/>Estado</h1>
          <p className="mt-1 max-w-2xl text-sm text-vault-muted">Salud de las cuentas que vinculaste, sincronización y mantenimiento automático. Solo muestra datos de tus propias cuentas; no incluye configuraciones internas.</p>
        </div>
        <button onClick={() => void query.refetch()} className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm hover:border-vault-primary/40"><RefreshCw size={15}/>Actualizar</button>
      </header>

      {query.isLoading && <div className="glass rounded-2xl p-5 text-sm text-vault-muted"><LoaderCircle className="mr-2 inline animate-spin"/>Consultando el estado…</div>}
      {query.isError && <div role="alert" className="rounded-2xl border border-red-300/20 bg-red-300/5 p-4 text-sm text-red-100">No se pudo cargar el estado. Comprueba tu conexión e inténtalo de nuevo.</div>}
      {!query.isLoading && !query.isError && accounts.length === 0 && (
        <div className="glass rounded-2xl p-8 text-center"><Cloud className="mx-auto mb-3 text-vault-primary" size={34}/><h2 className="font-bold">Todavía no hay cuentas vinculadas</h2><p className="mt-1 text-sm text-vault-muted">Cuando conectes una nube, aquí verás su estado de sincronización y mantenimiento.</p></div>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        {accounts.map((a, i) => {
          const s = status(a);
          const Icon = s.Icon;
          return (
            <motion.article key={a.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.04, 0.24) }} className="glass rounded-2xl p-4">
              <div className="flex items-start gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-vault-primary/10 text-vault-primary"><Cloud size={21}/></span>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-bold">{a.name}</h2>
                  <p className="truncate text-xs text-vault-muted">{a.provider} · {a.username}</p>
                </div>
                <span className={`flex shrink-0 items-center gap-1.5 text-xs font-semibold ${s.tone}`}><Icon size={15} className={s.title === 'Enviando keepalive' ? 'animate-spin' : ''}/>{s.title}</span>
              </div>
              <div className="mt-4 grid gap-3 border-t border-white/10 pt-3 text-xs sm:grid-cols-2">
                <div><span className="block text-vault-muted">Última sincronización</span><b>{date(a.lastSyncedAt)}</b></div>
                <div><span className="block text-vault-muted">Último archivo keepalive</span><b>{date(a.lastActivityAt)}</b></div>
                <div><span className="block text-vault-muted">Último intento de envío</span><b>{date(a.lastKeepaliveAttemptAt)}</b></div>
                <div><span className="block text-vault-muted">Último inicio automático</span><b>{date(a.lastLoginAt)}</b></div>
              </div>
              <div className="mt-3 flex items-start gap-2 rounded-xl bg-white/[.035] p-3 text-xs text-vault-muted">
                {a.lastError ? <XCircle className="mt-0.5 shrink-0 text-amber-200" size={15}/> : <Clock3 className="mt-0.5 shrink-0 text-vault-primary" size={15}/>}
                <span>{a.lastError ? `Último error: ${a.lastError}` : a.keepaliveEnabled ? `Hypercloud intenta mantener la cuenta activa mediante ${a.heartbeatName}. Próximo control estimado: ${date(a.keepaliveDueAt)}.` : 'El mantenimiento automático está desactivado para esta cuenta.'}</span>
              </div>
            </motion.article>
          );
        })}
      </div>
      <p className="text-xs text-vault-muted">Actualización automática cada 15 segundos. La fecha de próximo control es estimada; depende de que la cuenta externa responda.</p>
    </div>
  );
}