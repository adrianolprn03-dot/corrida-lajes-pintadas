import React, { useState, useEffect } from 'react';
import { ArrowRight, Ticket, Zap, Trophy, ExternalLink } from 'lucide-react';
import { EventSettings } from '../types';
import { formatCentsToBRL, getActiveBatchLabel, getActiveBasePriceCents } from '../lib/pricing';
import { OFFICIAL_RESULTS_URL } from '../lib/results';

interface StickyBarProps {
  settings: EventSettings;
  onOpenRegister: () => void;
  onOpenLookup: () => void;
}

export const StickyBar: React.FC<StickyBarProps> = ({
  settings,
  onOpenRegister,
  onOpenLookup,
}) => {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      if (window.scrollY > 400) {
        setIsVisible(true);
      } else {
        setIsVisible(false);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  if (!isVisible) return null;

  return (
    <aside
      aria-label="Barra de ação rápida"
      className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 py-3 px-4 sm:px-6 shadow-[0_-4px_20px_rgba(0,0,0,0.08)] animate-in slide-in-from-bottom-3 duration-200 text-slate-900"
    >
      <div className="max-w-[1280px] mx-auto flex items-center justify-between gap-4">
        {/* Left: Quick Event Details */}
        <div className="flex items-center gap-3">
          <img
            src="/assets/brasao_lajes.webp"
            alt="Brasão"
            className="w-7 h-7 object-contain hidden sm:block filter drop-shadow-sm"
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-condensed font-extrabold text-sm uppercase text-slate-900 leading-none">
                5ª Corrida de Emancipação
              </span>
              <span className="hidden md:inline font-sans text-xs text-orange-600 font-semibold">
                • 5 KM • 26/12 • 17:00h
              </span>
            </div>
            <p className="font-sans text-[11px] text-slate-500 hidden xs:block mt-0.5">
              {getActiveBatchLabel(settings)}: <strong className="text-slate-900">{formatCentsToBRL(getActiveBasePriceCents(settings))}</strong> (+ 10% taxa) com Camisa e Medalha
            </p>
          </div>
        </div>

        {/* Right: Quick Actions */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <button
            onClick={onOpenLookup}
            className="px-3 py-1.5 font-sans font-medium text-xs text-slate-700 hover:text-slate-950 border border-slate-300 bg-slate-50 hover:bg-slate-100 rounded transition flex items-center gap-1.5 whitespace-nowrap"
          >
            <Ticket className="w-3.5 h-3.5 text-orange-600" />
            <span className="hidden sm:inline">Minha</span> Inscrição
          </button>

          {settings.status === 'OPEN' ? (
            <>
              <a
                href={OFFICIAL_RESULTS_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Resultados Oficiais (abre em nova aba)"
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 font-sans font-semibold text-xs text-emerald-700 hover:text-emerald-800 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded transition whitespace-nowrap"
              >
                <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Resultados</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
              <button
                onClick={onOpenRegister}
                className="px-4 sm:px-5 py-2 font-sans font-bold text-xs sm:text-sm text-white bg-orange-600 hover:bg-orange-500 active:bg-orange-700 rounded transition flex items-center gap-1.5 uppercase tracking-wide shadow-sm whitespace-nowrap"
              >
                <Zap className="w-3.5 h-3.5 fill-current" />
                <span>Inscrever-se</span>
                <ArrowRight className="w-4 h-4 hidden sm:inline" />
              </button>
            </>
          ) : (
            <a
              href={OFFICIAL_RESULTS_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Ver Resultados Oficiais (abre em nova aba)"
              className="px-4 sm:px-5 py-2 font-sans font-bold text-xs sm:text-sm text-white bg-orange-600 hover:bg-orange-500 active:bg-orange-700 rounded transition flex items-center gap-1.5 uppercase tracking-wide shadow-sm whitespace-nowrap"
            >
              <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ver Resultados</span>
              <ExternalLink className="w-3.5 h-3.5 hidden sm:inline" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </aside>
  );
};
