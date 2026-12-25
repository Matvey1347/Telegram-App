import { financeBrandIcon } from "@finance-web/lib/finance-brand-icon";

export function GroshlyLoadingScreen() {
  const icon = financeBrandIcon("light");
  return (
    <main className="groshly-page-loading" aria-busy="true" data-testid="groshly-loading">
      <header>
        <span className="groshly-loading-brand"><img src={icon} alt="" />Groshly<span>.</span></span>
      </header>
      <div className="groshly-loading-content" role="status" aria-live="polite">
        <span>Завантаження…</span>
        <div className="groshly-loading-placeholder" aria-hidden="true" />
        <div className="groshly-loading-placeholder" aria-hidden="true" />
      </div>
    </main>
  );
}
