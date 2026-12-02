"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LogoutButton } from "@/components/logout-button";
import { AppIcon, cn } from "@/components/ui";
import type { MobileDestination, MobileNavigationModel } from "@/lib/mobile-navigation";

function isCurrent(pathname: string, item: MobileDestination) {
  if (item.href === "/") return pathname === "/";
  return item.activePrefixes.some((prefix) => pathname.startsWith(prefix));
}

function DestinationLink({ item, pathname, onClick }: {
  item: MobileDestination;
  pathname: string;
  onClick?: () => void;
}) {
  const current = isCurrent(pathname, item);
  return (
    <Link
      aria-current={current ? "page" : undefined}
      className={cn("seller-mobile-navigation__item", current && "is-current")}
      href={item.href}
      onClick={onClick}
    >
      <AppIcon className="h-5 w-5" name={item.icon} />
      <span>{item.label}</span>
    </Link>
  );
}

export function SellerMobileNavigation({ navigation }: { navigation: MobileNavigationModel }) {
  const pathname = usePathname();
  const [quickOpen, setQuickOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const closeMenus = () => { setQuickOpen(false); setMoreOpen(false); };

  useEffect(() => {
    if (!quickOpen && !moreOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenus();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [moreOpen, quickOpen]);

  const leading = navigation.primary.slice(0, 2);
  const trailing = navigation.primary.slice(2, 3);

  return (
    <nav aria-label="Navegación móvil" className="seller-mobile-navigation lg:hidden">
      {quickOpen || moreOpen ? (
        <button aria-label="Cerrar menú" className="seller-mobile-navigation__backdrop" onClick={closeMenus} type="button" />
      ) : null}

      {quickOpen ? (
        <section aria-label="Acciones rápidas" className="seller-mobile-navigation__quick-menu">
          <div className="mb-3">
            <strong className="block text-base text-[#0f172a]">Nueva gestión</strong>
            <span className="text-xs font-semibold text-[#64748b]">Elegí qué querés cargar</span>
          </div>
          <div className="grid gap-2">
            <button className="seller-mobile-navigation__quick-action text-left" onClick={() => { closeMenus(); window.dispatchEvent(new CustomEvent("starlim:calendar-open")); }} type="button">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#eaf2ff] text-[#075ac7]"><AppIcon className="h-5 w-5" name="clock" /></span>
              <span className="min-w-0"><strong className="block text-sm text-[#0f172a]">Agendar</strong><span className="block text-xs font-medium text-[#64748b]">Recordatorio o tarea</span></span>
            </button>
            {navigation.quickActions.map((action) => (
              <Link className="seller-mobile-navigation__quick-action" href={action.href} key={action.href} onClick={closeMenus}>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#eaf2ff] text-[#075ac7]"><AppIcon className="h-5 w-5" name={action.icon} /></span>
                <span className="min-w-0"><strong className="block text-sm text-[#0f172a]">{action.label}</strong><span className="block text-xs font-medium text-[#64748b]">{action.description}</span></span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {moreOpen ? (
        <section aria-label="Más módulos" className="seller-mobile-navigation__quick-menu">
          <div className="mb-3">
            <strong className="block text-base text-[#0f172a]">Más herramientas</strong>
            <span className="text-xs font-semibold text-[#64748b]">Accesos habilitados para tu usuario</span>
          </div>
          <div className="grid gap-2">
            {navigation.more.map((item) => (
              <Link className="seller-mobile-navigation__quick-action" href={item.href} key={item.href} onClick={closeMenus}>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#eaf2ff] text-[#075ac7]"><AppIcon className="h-5 w-5" name={item.icon} /></span>
                <strong className="text-sm text-[#0f172a]">{item.label}</strong>
              </Link>
            ))}
            <LogoutButton className="mt-1 w-full" />
          </div>
        </section>
      ) : null}

      {leading.map((item) => <DestinationLink item={item} key={item.href} pathname={pathname} onClick={closeMenus} />)}
      {leading.length < 2 ? <span aria-hidden="true" /> : null}

      <span className="seller-mobile-navigation__create-slot">
        <button
          aria-expanded={quickOpen}
          aria-label="Crear gestión o agendar recordatorio"
          className={cn("seller-mobile-navigation__create", quickOpen && "is-open")}
          onClick={() => { setMoreOpen(false); setQuickOpen((value) => !value); }}
          type="button"
        >+</button>
      </span>

      {trailing.length ? <DestinationLink item={trailing[0]} pathname={pathname} onClick={closeMenus} /> : <span aria-hidden="true" />}

      <button
        aria-expanded={moreOpen}
        className={cn("seller-mobile-navigation__item", moreOpen && "is-current")}
        onClick={() => { setQuickOpen(false); setMoreOpen((value) => !value); }}
        type="button"
      >
        <AppIcon className="h-5 w-5" name="package" />
        <span>Más</span>
      </button>
    </nav>
  );
}
