import { ExchangeRateResult, fetchExchangeRate } from './ExchangeRateService';

type Request = { from: string; to: string; signal: AbortSignal };
export type ConversionQuote = Request & (
  | { status: 'loading' | 'failed' }
  | { status: 'ready'; result: ExchangeRateResult }
);

/** One selection per mounted picker. A retry of the same pair is a different request. */
export class ConversionSelection {
  private active?: { from: string; to: string; controller: AbortController };

  clear() {
    this.active?.controller.abort();
    this.active = undefined;
  }

  async select(from: string, to: string, publish: (quote: ConversionQuote) => void) {
    this.clear();
    const controller = new AbortController();
    this.active = { from, to, controller };
    const request = { from, to, signal: controller.signal };
    publish({ ...request, status: 'loading' });
    try {
      const result = await fetchExchangeRate(from, to, request.signal);
      if (!this.isCurrent(request, from)) return;
      if (result.from === from && result.to === to && Number.isFinite(result.rate) && result.rate > 0) {
        publish({ ...request, status: 'ready', result });
        return;
      }
    } catch {
      // The picker offers localized manual entry for a failed or inconsistent quote.
    }
    if (this.isCurrent(request, from)) publish({ ...request, status: 'failed' });
  }

  isCurrent(request: Request, from: string) {
    return this.active?.controller.signal === request.signal && !request.signal.aborted &&
      this.active.from === from && request.from === from && this.active.to === request.to &&
      request.from !== request.to;
  }

  rateFor(quote: ConversionQuote, from: string, manualInput: string | null): number | null {
    if (!this.isCurrent(quote, from) || quote.status === 'loading') return null;
    if (manualInput !== null) {
      const input = manualInput.trim().replace(',', '.');
      if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(input)) return null;
      const rate = Number(input);
      return Number.isFinite(rate) && rate > 0 ? rate : null;
    }
    if (quote.status !== 'ready') return null;
    const result = quote.result;
    return result.from === quote.from && result.to === quote.to &&
      Number.isFinite(result.rate) && result.rate > 0 ? result.rate : null;
  }
}
