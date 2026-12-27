import React, { useState } from 'react';
import { Trophy, ExternalLink, Copy, Check, Share2, Search, Filter, Timer } from 'lucide-react';
import {
  OFFICIAL_RESULTS_URL,
  OFFICIAL_RESULTS_HOST,
  getResultsWhatsAppShareUrl,
} from '../lib/results';

export const ResultsTopBanner: React.FC = () => {
  return (
    <div
      role="region"
      aria-label="Aviso de resultados oficiais"
      className="bg-[#0B1320] text-white border-b border-orange-500/30"
    >
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs sm:text-sm">
        <div className="flex items-center gap-2 text-center sm:text-left">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold uppercase tracking-wider shrink-0">
            <Trophy className="w-3 h-3" />
            <span>Publicado</span>
          </span>
          <p className="font-sans text-slate-200 font-medium">
            Os <strong className="text-white">resultados oficiais e tempos de chip</strong> da 5ª Corrida de Emancipação já estão disponíveis.
          </p>
        </div>

        <a
          href={OFFICIAL_RESULTS_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Ver resultados oficiais da 5ª Corrida de Emancipação (abre em nova aba)"
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs uppercase tracking-wider transition shadow-sm shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
        >
          <span>Ver Resultados</span>
          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
};

export const ResultsSection: React.FC = () => {
  const [copied, setCopied] = useState(false);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(OFFICIAL_RESULTS_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section
      id="resultados"
      aria-labelledby="resultados-heading"
      className="relative py-12 sm:py-16 bg-slate-950 text-white border-b border-slate-800 overflow-hidden"
    >
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute -top-24 right-0 w-96 h-96 bg-orange-600/10 rounded-full blur-[120px]" />
        <div className="absolute -bottom-24 left-0 w-96 h-96 bg-emerald-500/10 rounded-full blur-[120px]" />
      </div>

      <div className="relative z-10 max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Left: Headline & Primary Actions */}
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-bold uppercase tracking-wider">
              <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Cronometragem Eletrônica Oficial</span>
            </div>

            <div>
              <h2
                id="resultados-heading"
                className="font-condensed font-extrabold text-3xl sm:text-5xl uppercase tracking-tight leading-[0.98] text-white"
              >
                Resultados Oficiais da{' '}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-orange-400 to-amber-400">
                  5ª Corrida
                </span>
              </h2>
              <p className="mt-3 font-sans text-sm sm:text-base text-slate-300 max-w-2xl leading-relaxed">
                Confira sua classificação geral, posição na categoria, tempo bruto, tempo líquido e ritmo médio (pace) no portal oficial de cronometragem.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-1">
              <a
                href={OFFICIAL_RESULTS_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Acessar Resultados Oficiais no portal externo resultadoingresso84.com.br (abre em nova aba)"
                className="px-7 py-4 font-sans font-bold text-sm sm:text-base text-white bg-gradient-to-r from-orange-600 via-orange-500 to-amber-600 hover:from-orange-500 hover:to-orange-600 rounded-xl transition transform hover:-translate-y-0.5 flex items-center justify-center gap-2 uppercase tracking-wide shadow-lg shadow-orange-600/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
              >
                <Trophy className="w-5 h-5" aria-hidden="true" />
                <span>Acessar Resultados Oficiais</span>
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
              </a>

              <button
                type="button"
                onClick={handleCopyLink}
                className="px-5 py-4 font-sans font-semibold text-sm text-slate-100 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl transition flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                    <span className="text-emerald-300">Link copiado!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 text-orange-400" aria-hidden="true" />
                    <span>Copiar Link</span>
                  </>
                )}
              </button>

              <a
                href={getResultsWhatsAppShareUrl()}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Compartilhar link dos resultados no WhatsApp (abre em nova aba)"
                className="px-5 py-4 font-sans font-semibold text-sm text-[#25D366] bg-[#25D366]/10 hover:bg-[#25D366]/20 border border-[#25D366]/35 rounded-xl transition flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <Share2 className="w-4 h-4" aria-hidden="true" />
                <span>Compartilhar no WhatsApp</span>
              </a>
            </div>

            <p className="font-sans text-xs text-slate-400 flex items-center gap-1.5">
              <ExternalLink className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <span>
                Abre em nova aba no portal externo <strong className="text-slate-300">{OFFICIAL_RESULTS_HOST}</strong>.
              </span>
            </p>
          </div>

          {/* Right: 3-Step Visual Guide */}
          <div className="lg:col-span-5 bg-white/5 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4">
            <h3 className="font-condensed font-bold text-lg uppercase tracking-wider text-orange-400">
              Como consultar seu resultado
            </h3>

            <ol className="space-y-3.5 font-sans text-sm">
              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg bg-orange-600/20 border border-orange-500/40 text-orange-300 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-semibold text-white">1. Busque por nome ou número de peito</p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Use a barra de pesquisa da apuração para localizar rapidamente seu registro.
                  </p>
                </div>
              </li>

              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg bg-orange-600/20 border border-orange-500/40 text-orange-300 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                  <Filter className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-semibold text-white">2. Filtre por categoria (Geral, Casa ou Visitante)</p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Alterne entre classificação geral, faixa etária e categoria local/visitante.
                  </p>
                </div>
              </li>

              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                  <Timer className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-semibold text-white">3. Confira tempo líquido, ritmo (pace) e colocação</p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Visualize seu tempo oficial de chip e compartilhe com sua equipe.
                  </p>
                </div>
              </li>
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
};
