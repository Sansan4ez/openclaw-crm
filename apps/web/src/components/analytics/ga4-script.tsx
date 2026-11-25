"use client";

import { useEffect, useState } from "react";

export const marketingConsentKey = "marketing-analytics-consent-v1";

export function GA4Script({ id }: { id: string }) {
  const [hasConsent, setHasConsent] = useState(false);
  useEffect(() => {
    const sync = () => setHasConsent(localStorage.getItem(marketingConsentKey) === "accepted");
    sync();
    window.addEventListener("cookie-consent-update", sync);
    return () => window.removeEventListener("cookie-consent-update", sync);
  }, []);
  if (!hasConsent || !/^G-[A-Z0-9]+$/.test(id)) return null;
  // Isolate third-party code from the top-level origin, including during client navigation.
  const srcDoc = `<meta name="referrer" content="no-referrer">
    <script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script>
    <script>window.dataLayer=[];function gtag(){dataLayer.push(arguments);}
    gtag('js',new Date());gtag('config','${id}',{send_page_view:false,allow_google_signals:false});
    gtag('event','page_view',{page_title:'OpenClaw CRM',page_location:'/'});</script>`;
  return <iframe title="Optional marketing analytics" hidden sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={srcDoc} />;
}
