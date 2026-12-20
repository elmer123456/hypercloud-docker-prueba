import { motion } from 'framer-motion';
import {
  ArrowRight,
  Cloud,
  Download,
  FolderKanban,
  HardDrive,
  KeyRound,
  MonitorPlay,
  ShieldCheck,
  Share2,
  Upload,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';

const features = [
  {
    icon: Cloud,
    title: 'Tus nubes, juntas',
    description: 'Explora y organiza Drime, Google Drive, MEGA y pCloud desde un mismo espacio.',
  },
  {
    icon: Upload,
    title: 'Subidas que siguen',
    description: 'Cola visible y reanudable para que cambiar de pantalla no te haga empezar de nuevo.',
  },
  {
    icon: Share2,
    title: 'Archivos bajo control',
    description: 'Encuentra, filtra, comparte y revisa tus archivos sin saltar entre servicios.',
  },
  {
    icon: FolderKanban,
    title: 'Proyectos e ideas',
    description: 'Reúne objetivos, enlaces y avances en espacios protegidos por tu PIN.',
  },
  {
    icon: KeyRound,
    title: 'Accesos y 2FA',
    description: 'Consulta tus credenciales y códigos de autenticación con una capa extra de seguridad.',
  },
  {
    icon: MonitorPlay,
    title: 'Del móvil al televisor',
    description: 'Una interfaz adaptable a celular, tablet, escritorio y Android TV con navegación por control remoto.',
  },
];

const asciiPreview = String.raw`┌─ HYPERCLOUD / NUBE UNIFICADA ───────────────┐
│  ▣  MIS ARCHIVOS                 3 cuentas  │
│  ├─ Proyectos / campaña-final                │
│  ├─ Imágenes       24 elementos              │
│  └─ Compartidos     Todo en orden            │
│                                               │
│  SUBIDA SEGURA     ███████████░░  82%        │
└─ archivos · proyectos · accesos · 2FA ───────┘`;

export function LandingPage() {
  return (
    <div className="landing-page min-h-screen overflow-hidden">
      <header className="landing-header mx-auto flex max-w-7xl items-center justify-between px-5 py-4 sm:px-8">
        <Link to="/" aria-label="Hypercloud, inicio" className="flex items-center gap-3">
          <BrandMark className="h-10 w-10 rounded-xl ring-1 ring-white/10" />
          <span className="text-lg font-black tracking-[.12em] text-white">HYPERCLOUD</span>
        </Link>
        <nav aria-label="Acceso a la cuenta" className="flex items-center gap-2 sm:gap-3">
          <Link to="/planes" className="landing-nav-link min-h-11 rounded-xl px-3 py-2.5 text-sm font-semibold sm:px-4">
            Planes
          </Link>
          <Link to="/login" className="landing-nav-link min-h-11 rounded-xl px-3 py-2.5 text-sm font-semibold sm:px-4">
            Iniciar sesión
          </Link>
          <Link to="/signup" className="landing-nav-cta min-h-11 rounded-xl px-4 py-2.5 text-sm font-bold">
            Crear cuenta
          </Link>
        </nav>
      </header>

      <main>
        <section className="landing-hero mx-auto grid max-w-7xl items-center gap-8 px-5 pb-16 pt-10 sm:px-8 sm:pb-24 sm:pt-16 lg:grid-cols-[1.02fr_.98fr] lg:gap-12">
          <div className="relative z-10">
            <div className="landing-eyebrow mb-5 inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs font-bold uppercase tracking-[.16em]">
              <span className="landing-status-dot" aria-hidden="true" />
              Todo tu espacio digital, conectado
            </div>
            <h1 className="max-w-3xl text-4xl font-black leading-[1.04] tracking-[-.04em] text-white sm:text-5xl lg:text-6xl">
              Tus nubes.
              <span className="landing-title-accent block">Tus proyectos.</span>
              Todo en orden.
            </h1>
            <p className="mt-6 max-w-xl text-base leading-7 text-white/70 sm:text-lg sm:leading-8">
              Hypercloud reúne archivos, cuentas de almacenamiento, proyectos y accesos seguros en una experiencia clara que se adapta a tu pantalla.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link to="/signup" className="landing-primary-action inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 py-3 font-bold">
                Crear mi cuenta <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <Link to="/login" className="landing-secondary-action inline-flex min-h-12 items-center justify-center rounded-xl px-5 py-3 font-semibold">
                Ya tengo cuenta
              </Link>
              <a href="https://github.com/elmer123456/hypercloud/releases/download/android-apk-latest/app-release.apk" className="landing-secondary-action inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 py-3 font-semibold">
                <Download size={17} aria-hidden="true" /> Descargar APK Android
              </a>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-xs text-white/55 sm:text-sm">
              <span className="inline-flex items-center gap-2"><ShieldCheck size={16} className="text-emerald-300" /> PIN y 2FA</span>
              <span className="inline-flex items-center gap-2"><HardDrive size={16} className="text-cyan-300" /> Tus nubes conectadas</span>
              <span className="inline-flex items-center gap-2"><MonitorPlay size={16} className="text-violet-300" /> Móvil, web y TV</span>
            </div>
          </div>

          <div role="img" className="landing-visual relative mx-auto flex w-full max-w-2xl items-center justify-center" aria-label="Ilustración de Hypercloud con nube unificada y progreso de subida">
            <div className="landing-liquid" aria-hidden="true" />
            <div className="landing-orbit landing-orbit-a" aria-hidden="true" />
            <div className="landing-orbit landing-orbit-b" aria-hidden="true" />
            <motion.div
              className="landing-terminal relative z-10 w-full"
              initial={{ opacity: 0, y: 18, rotateX: 7, rotateY: -8 }}
              animate={{ opacity: 1, y: 0, rotateX: 4, rotateY: -6 }}
              transition={{ duration: 0.8, ease: 'easeOut' }}
              style={{ transformStyle: 'preserve-3d' }}
            >
              <div className="landing-terminal-top flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-5">
                <div className="flex items-center gap-2">
                  <BrandMark className="h-7 w-7 rounded-lg" />
                  <span className="text-xs font-bold tracking-wide text-white/80">HYPERCLOUD / ESPACIO PERSONAL</span>
                </div>
                <span className="landing-live-pill rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider">En línea</span>
              </div>
              <div className="grid gap-4 p-4 sm:grid-cols-[1fr_auto] sm:p-6">
                <div className="min-w-0">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-sm font-bold text-white">Vista unificada</span>
                    <span className="text-[11px] text-white/45">Actualizado ahora</span>
                  </div>
                  <pre className="landing-ascii overflow-hidden rounded-xl p-4 text-[10px] leading-[1.8] text-emerald-100/90 sm:text-xs" aria-label="Vista ASCII ilustrativa de archivos y progreso de subida">
                    {asciiPreview}
                  </pre>
                </div>
                <div className="landing-orbital-status flex gap-3 sm:w-28 sm:flex-col">
                  <div className="landing-mini-card flex flex-1 items-center gap-2 rounded-xl p-3 sm:flex-col sm:items-start">
                    <Cloud size={18} className="text-cyan-200" />
                    <span><b className="block text-sm text-white">3</b><small className="text-[10px] text-white/55">nubes</small></span>
                  </div>
                  <div className="landing-mini-card flex flex-1 items-center gap-2 rounded-xl p-3 sm:flex-col sm:items-start">
                    <ShieldCheck size={18} className="text-emerald-200" />
                    <span><b className="block text-sm text-white">Seguro</b><small className="text-[10px] text-white/55">PIN + 2FA</small></span>
                  </div>
                </div>
              </div>
            </motion.div>
            <div className="landing-float-card landing-float-one" aria-hidden="true"><Cloud size={17} /> Nubes conectadas</div>
            <div className="landing-float-card landing-float-two" aria-hidden="true"><Upload size={17} /> Subida protegida</div>
          </div>
        </section>

        <section className="landing-features mx-auto max-w-7xl px-5 py-14 sm:px-8 sm:py-20">
          <div className="max-w-2xl">
            <p className="landing-kicker text-xs font-bold uppercase tracking-[.18em]">Un lugar para cada cosa</p>
            <h2 className="mt-3 text-3xl font-black tracking-tight text-white sm:text-4xl">Menos saltos. Más claridad.</h2>
            <p className="mt-4 text-base leading-7 text-white/65">
              Accede a lo que usas a diario con navegación consistente, estados de carga claros y controles cómodos en cualquier dispositivo.
            </p>
          </div>
          <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(({ icon: Icon, title, description }, index) => (
              <motion.article
                key={title}
                className="landing-feature-card rounded-2xl p-5 sm:p-6"
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.35, delay: index * 0.04 }}
              >
                <span className="landing-feature-icon grid h-11 w-11 place-items-center rounded-xl" aria-hidden="true"><Icon size={21} /></span>
                <h3 className="mt-4 text-lg font-bold text-white">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-white/65">{description}</p>
              </motion.article>
            ))}
          </div>
        </section>

        <section className="landing-bottom-cta mx-auto max-w-7xl px-5 pb-16 sm:px-8 sm:pb-24">
          <div className="relative overflow-hidden rounded-3xl p-6 sm:p-10 lg:flex lg:items-center lg:justify-between lg:gap-8">
            <div className="landing-bottom-glow" aria-hidden="true" />
            <div className="relative z-10 max-w-2xl">
              <p className="landing-kicker text-xs font-bold uppercase tracking-[.18em]">Hecho para acompañarte</p>
              <h2 className="mt-3 text-2xl font-black text-white sm:text-3xl">Tu espacio digital, más simple de usar.</h2>
              <p className="mt-3 text-sm leading-6 text-white/65 sm:text-base">Empieza en la web y continúa en tu teléfono, tablet o televisor Android.</p>
            </div>
            <Link to="/signup" className="landing-primary-action relative z-10 mt-6 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 py-3 font-bold lg:mt-0">
              Crear cuenta <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="landing-footer mx-auto flex max-w-7xl flex-col gap-3 border-t border-white/10 px-5 py-6 text-xs text-white/50 sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <span>© Hypercloud · Tus servicios, en un solo lugar.</span>
        <nav aria-label="Información legal" className="flex gap-5">
          <Link to="/privacy" className="hover:text-white">Privacidad</Link>
          <Link to="/terms" className="hover:text-white">Términos</Link>
        </nav>
      </footer>
    </div>
  );
}