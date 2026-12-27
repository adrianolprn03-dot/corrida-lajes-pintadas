export const OFFICIAL_RESULTS_URL =
  'https://www.resultadoingresso84.com.br/g-live.html?f=eventos/2026/LAJESPINTADAS.clax';

export const OFFICIAL_RESULTS_HOST = 'resultadoingresso84.com.br';

export const OFFICIAL_RESULTS_LABEL = 'Resultados Oficiais';

export function getResultsWhatsAppShareUrl(): string {
  const message =
    'Saiu o resultado oficial da 5ª Corrida de Emancipação Política de Lajes Pintadas/RN! Confira sua classificação, tempo líquido e pace: ' +
    OFFICIAL_RESULTS_URL;
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
