import { AnimatePresence, motion } from 'framer-motion';
import {
  HardDrive, Cloud, Mic, Clock, Image, Video, Music, FileText, Tag,
  BarChart3, Share2, Settings, KeyRound, FolderKanban, Braces, ShieldCheck, Activity, CreditCard,
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useEffect, useRef } from 'react';
import { useUI } from '../store';
import { detectTvDisplay } from '../lib/displayMode';

function VibeXMark({ className = '' }: { className?: string }) {
  return (
    <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border border-current ${className}`}>
      <Braces size={13} strokeWidth={2}/>
    </span>
  );
}

const groups = [
  {
    title: 'Nube y archivos',
    items: [
      [HardDrive, 'Todos', 'Explora tus archivos', '/files'],
      [Cloud, 'Cuentas', 'Gestiona tus nubes', '/accounts'],
      [Mic, 'Grabadora', 'Captura ideas y audio', '/record'],
      [Activity, 'Estado', 'Salud y actividad de tus cuentas', '/status'],
      [Clock, 'Recientes', 'Vuelve a lo último', '/recent'],
      [Image, 'Imágenes', 'Revisa tus imágenes', '/images'],
      [Video, 'Videos', 'Encuentra tus videos', '/videos'],
      [Music, 'Audio', 'Organiza tus audios', '/audio'],
      [FileText, 'Documentos', 'Abre tus documentos', '/documents'],
      [Tag, 'Etiquetas', 'Clasifica contenido', '/tags'],
      [Share2, 'Compartidos', 'Administra tus enlaces', '/shares'],
      [BarChart3, 'Estadísticas', 'Consulta uso y tendencias', '/stats'],
    ],
  },
  {
    title: 'day-to-day',
    items: [
      [KeyRound, 'Accesos + 2FA', 'Credenciales y códigos seguros', '/accesses'],
      [VibeXMark, 'VibeX', 'Abre perfiles de trabajo', '/vibex'],
      [FolderKanban, 'Proyectos', 'Ideas, avances y próximos pasos', '/projects'],
      [CreditCard, 'Planes', 'Ver membresías y pagos', '/planes'],
      [Settings, 'Configuración', 'Personaliza Hypercloud', '/settings'],
    ],
  },
] as const;

export function Sidebar() {
  const open = useUI(s => s.sidebar);
  const toggle = useUI(s => s.toggleSidebar);
  const tv = detectTvDisplay();
  const panel = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!tv || !open) return;
    const frame = window.requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('a[href],button:not(:disabled)')?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [tv, open]);

  return (
    <AnimatePresence initial={false}>
      {open && <>
        <motion.div
          key="shade"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={toggle}
          className={`fixed inset-0 top-16 z-30 bg-black/60 ${tv ? '' : 'md:hidden'}`}
        />
        <motion.aside
          key="side"
          initial={{ x: -260, opacity: 0.8 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: -260, opacity: 0.8 }}
          transition={{ type: 'spring', stiffness: 340, damping: 34 }}
          ref={panel as any}
          className={`fixed bottom-0 left-0 top-16 z-40 overflow-y-auto border-r border-vault-primary/15 bg-black/95 ${tv ? 'tv-nav-panel' : 'w-[248px]'}`}
        >
          <nav className="space-y-4 p-3">
            {groups.map(group => (
              <section key={group.title} aria-label={group.title}>
                <h2 className="px-3 pb-1.5 pt-1 text-[10px] font-bold uppercase tracking-[.18em] text-vault-muted/70">
                  {group.title}
                </h2>
                {group.items.map(([Icon, label, description, to]) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={to === '/files'}
                    onClick={() => { if (tv || window.innerWidth < 768) toggle(); }}
                    className={({ isActive }) =>
                      `mb-1 flex w-full items-start gap-3 rounded-xl px-3 py-2.5 transition duration-200 ${tv ? 'tv-nav-card' : ''} ${
                        isActive
                          ? 'bg-vault-primary/15 text-vault-primary shadow-neon'
                          : 'text-vault-muted hover:bg-vault-primary/10 hover:text-vault-primary'
                      }`
                    }
                  >
                    <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0"/>
                    <span className="min-w-0">
                      <span className={`block whitespace-nowrap text-[13px] font-medium ${tv ? 'tv-nav-label' : ''}`}>
                        {label}
                        {label === 'VibeX' && <span className="ml-2 rounded-full border border-amber-300/40 bg-amber-300/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-amber-200">Beta</span>}
                      </span>
                      <span className={`mt-0.5 block whitespace-nowrap text-[10px] leading-4 text-vault-muted/75 ${tv ? 'tv-nav-description' : ''}`}>
                        {description}
                      </span>
                    </span>
                  </NavLink>
                ))}
              </section>
            ))}
          </nav>
        </motion.aside>
      </>}
    </AnimatePresence>
  );
}