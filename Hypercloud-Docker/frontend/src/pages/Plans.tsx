import { ArrowLeft, ArrowUpRight, Check, Cloud, CreditCard, Sparkles } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BrandMark } from '../components/BrandMark';
import { api } from '../services/api';

const premiumUrl = String(import.meta.env.VITE_MP_PREMIUM_URL || 'https://mpago.la/27XFyhf').trim();
const atlosMerchantId = 'DDDZ46ELBA';

function openAtlosCheckout(planName: string, amount: number) {
  const widget = (window as Window & { atlos?: any }).atlos;
  if (!widget?.Pay) {
    window.alert('El checkout de ATLOS aún está cargando. Inténtalo de nuevo en unos segundos.');
    return;
  }
  widget.Pay({
    merchantId: atlosMerchantId,
    orderId: `hypercloud-${planName.toLowerCase()}-${crypto.randomUUID()}`,
    orderAmount: amount,
    orderCurrency: 'USD',
    captureEmail: true,
    recurrence: widget.RECURRENCE_MONTH,
    language: 'es',
    theme: 'dark',
    onSuccess: () => window.alert('ATLOS confirmó el pago. Hypercloud verificará manualmente la activación del plan; conserva el correo de confirmación.'),
  });
}

const plans = [
  {
    name: 'Trial',
    price: 'Gratis',
    cadence: 'por 1 día',
    limit: 'Hasta 5 cuentas de nube',
    description: 'Prueba Hypercloud durante un día antes de elegir un plan.',
    features: [
      'Explora tus nubes desde un solo espacio',
      'Organiza y encuentra tus archivos',
      'Prueba las funciones disponibles de Hypercloud',
    ],
    href: '',
    action: 'Crear cuenta',
    featured: false,
  },
  {
    name: 'Premium',
    price: '$4.99',
    cadence: 'por mes',
    limit: 'Hasta 25 cuentas de nube',
    description: 'Para organizar más cuentas de nube en un mismo espacio.',
    features: [
      'Incluye las funciones de Hypercloud',
      'Organiza proyectos y archivos',
      'Accesos protegidos y códigos 2FA',
    ],
    href: premiumUrl,
    action: 'Pagar con Mercado Pago',
    featured: true,
  },
  {
    name: 'Enterprise',
    price: 'Fase beta',
    cadence: 'acceso por solicitud',
    limit: 'Hasta 100 cuentas · sujeto a aprobación',
    description: 'Estamos validando Enterprise. Consulta disponibilidad, condiciones y soporte técnico con nuestro equipo.',
    features: [
      'Incluye los beneficios de Premium',
      'Hasta 100 cuentas de nube, sujeto a aprobación',
      'Atención de ventas y soporte técnico durante la beta',
    ],
    href: 'mailto:hcloud.support@gmail.com?subject=Hypercloud%20Enterprise%20Beta&body=Hola%2C%20quisiera%20consultar%20el%20acceso%20beta%20de%20Enterprise.',
    action: 'Contactar ventas y soporte',
    featured: false,
    beta: true,
  },
];

function PlanAction({ href, action, trial, planName, amount }: { href: string; action: string; trial: boolean; planName: string; amount: number }) {
  if (trial) {
    return (
      <Link to="/signup" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 font-bold text-slate-950 hover:bg-slate-200">
        {action}<ArrowUpRight size={17} aria-hidden="true"/>
      </Link>
    );
  }

  if (planName === 'Enterprise') {
    return (
      <a href={href} aria-label="Contactar a ventas y soporte técnico de Hypercloud Enterprise" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-sky-300/30 bg-sky-300/10 px-4 py-3 text-center font-bold text-sky-100 hover:bg-sky-300/20">
        {action}<ArrowUpRight size={17} aria-hidden="true"/>
      </a>
    );
  }

  return (
    <div className="grid w-full gap-2">
      <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-300 px-4 py-3 font-bold text-slate-950 hover:bg-emerald-200">
        <CreditCard size={17} aria-hidden="true"/>{action}<ArrowUpRight size={17} aria-hidden="true"/>
      </a>
      <button type="button" onClick={() => openAtlosCheckout(planName, amount)} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-sky-300/30 bg-sky-300/10 px-4 py-3 font-bold text-sky-100 hover:bg-sky-300/20" aria-label={`Pagar ${planName} con ATLOS en cripto`}>
        Pagar con ATLOS · Cripto
      </button>
    </div>
  );
}
export function PlansPage() {
const registrationComplete = new URLSearchParams(useLocation().search).get('registro') === '1';
const hasSession = Boolean(localStorage.getItem('token'));
const currentPlan = useQuery({
  queryKey: ['account-capacity'],
  queryFn: async () => (await api.get('/accounts/capacity')).data as {
    plan: 'trial' | 'premium' | 'enterprise' | 'custom' | 'legacy';
    connected: number;
    limit: number | null;
    remaining: number | null;
  },
  enabled: hasSession,
  staleTime: 30_000,
});
const planLabels = {
  trial: 'Trial',
  premium: 'Premium',
  enterprise: 'Enterprise',
  custom: 'Personalizado',
  legacy: 'Legado',
} as const;
return (
    <main className="min-h-screen bg-[#07090d] px-4 py-6 text-white sm:px-6 sm:py-10">
      <div className="mx-auto max-w-6xl">
        <header className="flex items-center justify-between gap-4">
          <Link to="/" aria-label="Hypercloud, inicio" className="flex items-center gap-3">
            <BrandMark className="h-10 w-10 rounded-xl ring-1 ring-white/10"/>
            <span className="text-sm font-black tracking-[.12em] sm:text-base">HYPERCLOUD</span>
          </Link>
          <Link to={localStorage.getItem('token') ? '/files' : '/'} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm text-white/70 hover:bg-white/10 hover:text-white">
            <ArrowLeft size={16} aria-hidden="true"/>Volver
          </Link>
         </header>

{registrationComplete && (
<div role="status" className="mx-auto mt-6 max-w-3xl rounded-xl border border-emerald-300/30 bg-emerald-300/10 p-4 text-center text-sm text-emerald-100">
Cuenta creada. Elige una suscripción para continuar.
</div>
)}

{hasSession && (
<section aria-label="Tu plan actual" className="mx-auto mt-8 flex max-w-4xl flex-col gap-3 rounded-2xl border border-emerald-300/25 bg-emerald-300/[.06] p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
  <div>
    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-200">Plan asignado a tu cuenta</p>
    {currentPlan.isLoading ? (
      <p className="mt-2 text-sm text-white/65" role="status">Consultando tu plan…</p>
    ) : currentPlan.isError ? (
      <p className="mt-2 text-sm text-amber-200" role="alert">No se pudo consultar el plan. Actualiza la página para volver a intentarlo.</p>
    ) : currentPlan.data ? (
      <>
        <h2 className="mt-1 text-2xl font-black">{planLabels[currentPlan.data.plan] ?? 'Plan asignado'}</h2>
        <p className="mt-1 text-sm text-white/70">
          {currentPlan.data.limit === null
            ? `${currentPlan.data.connected} cuentas conectadas · límite heredado sin máximo registrado`
            : `${currentPlan.data.connected} de ${currentPlan.data.limit} cuentas conectadas · ${currentPlan.data.remaining} disponibles`}
        </p>
        {currentPlan.data.plan === 'legacy' && <p className="mt-1 text-xs text-white/55">Tus cuentas conservan el acceso actual; el administrador puede asignarte un plan.</p>}
      </>
    ) : null}
  </div>
  <Link to="/files" className="inline-flex min-h-10 items-center justify-center rounded-lg border border-white/15 px-4 py-2 text-sm font-semibold text-white/80 hover:bg-white/10">Ver mis cuentas</Link>
</section>
)}

<section className="mx-auto mt-12 max-w-3xl text-center sm:mt-16">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1.5 text-xs font-semibold text-emerald-200">
            <Sparkles size={14} aria-hidden="true"/>Planes de Hypercloud
          </span>
          <h1 className="mt-5 text-3xl font-black tracking-tight sm:text-5xl">Unifica tus cuentas de almacenamiento</h1>
          <p className="mx-auto mt-4 max-w-2xl text-sm leading-6 text-white/65 sm:text-base">
            Conecta y organiza tus nubes desde un solo lugar. La capacidad real depende de las cuotas y condiciones de cada proveedor.
          </p>
        </section>

        <section aria-label="Planes disponibles" className="mt-9 grid gap-4 lg:mt-12 lg:grid-cols-3">
          {plans.map(plan => (
            <article key={plan.name} className={`flex flex-col rounded-2xl border p-5 sm:p-6 ${plan.featured ? 'border-emerald-300/50 bg-emerald-300/[.07] shadow-[0_0_36px_rgba(110,231,183,.08)]' : 'border-white/10 bg-white/[.035]'}`}>
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xl font-bold">{plan.name}</h2>
                {plan.featured ? <span className="rounded-full bg-emerald-300/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-200">Popular</span> : plan.beta && <span className="rounded-full bg-sky-300/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-sky-200">Fase beta</span>}
              </div>
              <p className="mt-4 flex items-baseline gap-2">
                <span className="text-3xl font-black tracking-tight">{plan.price}</span>
                <span className="text-sm text-white/55">{plan.cadence}</span>
              </p>
              <p className="mt-2 text-sm font-semibold text-emerald-200">{plan.limit}</p>
              <p className="mt-3 min-h-12 text-sm leading-6 text-white/60">{plan.description}</p>
              <div className="my-5 h-px bg-white/10"/>
              <ul className="mb-6 flex-1 space-y-3">
                {plan.features.map(feature => (
                  <li key={feature} className="flex gap-2.5 text-sm leading-5 text-white/75">
                    <Check size={17} className="mt-0.5 shrink-0 text-emerald-300" aria-hidden="true"/>{feature}
                  </li>
                ))}
              </ul>
              <PlanAction href={plan.href} action={plan.action} trial={plan.name === 'Trial'} planName={plan.name} amount={plan.name === 'Premium' ? 4.99 : 8.99}/>
            </article>
          ))}
        </section>

        <aside className="mx-auto mt-6 max-w-4xl rounded-xl border border-white/10 bg-white/[.03] p-4 text-xs leading-5 text-white/60 sm:p-5 sm:text-sm">
          <p className="flex gap-2"><Cloud size={17} className="mt-0.5 shrink-0 text-emerald-200" aria-hidden="true"/>
            Mercado Pago y ATLOS están disponibles para Premium; los pagos y la asignación del plan se verifican manualmente. Enterprise está en fase beta y no tiene checkout automático: el botón abre un correo a hcloud.support@gmail.com para solicitar acceso y consultar con ventas y soporte técnico. Las cuotas de cada proveedor siguen aplicando; el espacio se agrega solo dentro de tu cuenta, no se comparte entre usuarios.
          </p>
        </aside>
      </div>
    </main>
  );
}