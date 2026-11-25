import { CookieConsent } from "./cookie-consent";
import { GA4Script } from "./ga4-script";

/** Mount only on public marketing pages, never inside the CRM/auth layouts. */
export function MarketingAnalytics() {
  const id = process.env.MARKETING_GA4_ID;
  if (!id || !/^G-[A-Z0-9]+$/.test(id)) return null;
  return <><CookieConsent /><GA4Script id={id} /></>;
}
