import { useEffect, useRef, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { ArrowLeft, ArrowRight, House } from "lucide-react";
import {
  useLocation,
  useNavigate,
  useNavigationType,
} from "react-router-dom";

export function NavigationControls() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const historyIndex =
    typeof window === "undefined"
      ? 0
      : Number(window.history.state?.idx ?? 0);
  const [maxHistoryIndex, setMaxHistoryIndex] = useState(historyIndex);
  const navigationRef = useRef({
    navigate,
    historyIndex,
    pathname: location.pathname,
  });

  navigationRef.current = {
    navigate,
    historyIndex,
    pathname: location.pathname,
  };

  useEffect(() => {
    if (navigationType === "PUSH" || navigationType === "REPLACE") {
      setMaxHistoryIndex(historyIndex);
    } else {
      setMaxHistoryIndex((current) => Math.max(current, historyIndex));
    }
  }, [historyIndex, location.key, navigationType]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let disposed = false;
    let listener:
      | Awaited<ReturnType<typeof CapacitorApp.addListener>>
      | undefined;

    void CapacitorApp.addListener("backButton", () => {
      const current = navigationRef.current;
      if (current.pathname === "/") return;
      if (current.historyIndex > 0) {
        current.navigate(-1);
      } else {
        current.navigate("/", { replace: true });
      }
      // Stay on the home view rather than closing the app accidentally.
    })
      .then((registered) => {
        if (disposed) {
          void registered.remove();
        } else {
          listener = registered;
        }
      })
      .catch(() => {
        // The web build may not have a native listener bridge available.
      });

    return () => {
      disposed = true;
      void listener?.remove();
    };
  }, []);

  const canGoBack = historyIndex > 0 || location.pathname !== "/";
  const canGoForward = historyIndex < maxHistoryIndex;
  const buttonClass =
    "grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 text-vault-muted transition hover:border-vault-primary/50 hover:text-vault-primary disabled:cursor-not-allowed disabled:opacity-35";

  return (
    <nav
      aria-label="Navegación de Hypercloud"
      className="flex shrink-0 items-center gap-1"
    >
      <button
        type="button"
        aria-label="Volver al apartado anterior"
        title="Atrás"
        disabled={!canGoBack}
        onClick={() => {
          if (historyIndex > 0) navigate(-1);
          else if (location.pathname !== "/") navigate("/", { replace: true });
        }}
        className={buttonClass}
      >
        <ArrowLeft size={18} />
      </button>
      <button
        type="button"
        aria-label="Avanzar al apartado siguiente"
        title="Adelante"
        disabled={!canGoForward}
        onClick={() => navigate(1)}
        className={buttonClass}
      >
        <ArrowRight size={18} />
      </button>
      <button
        type="button"
        aria-label="Inicio"
        title="Inicio"
        onClick={() => navigate("/")}
        className={buttonClass}
      >
        <House size={18} />
      </button>
    </nav>
  );
}