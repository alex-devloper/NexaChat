import { useEffect } from "react";
import { isPaid } from "../lib/plan";

/**
 * Ad box for content pages (Welcome, Terms, Privacy, Refund).
 *
 * Ads only load when both values are set in frontend/.env (or the Vercel
 * project settings):
 *   VITE_ADSENSE_CLIENT=ca-pub-XXXXXXXXXXXXXXXX
 *   VITE_ADSENSE_SLOT=1234567890
 * Without them nothing is shown, so the app keeps working before the ad
 * account is approved.
 *
 * Do not place this on navigation, login, chat or call screens. AdSense does
 * not allow ads on screens without publisher content.
 */
const CLIENT = String(import.meta.env.VITE_ADSENSE_CLIENT || "").trim();
const SLOT = String(import.meta.env.VITE_ADSENSE_SLOT || "").trim();
const READY = Boolean(CLIENT && SLOT);

const SCRIPT_ID = "adsbygoogle-js";

export default function AdSlot() {
  // Pro and Business users do not see ads.
  const paid = isPaid();

  useEffect(() => {
    if (!READY || paid) return;

    if (!document.getElementById(SCRIPT_ID)) {
      const script = document.createElement("script");
      script.id = SCRIPT_ID;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${CLIENT}`;
      document.head.appendChild(script);
    }

    try {
      const w = window as unknown as { adsbygoogle?: unknown[] };
      w.adsbygoogle = w.adsbygoogle || [];
      w.adsbygoogle.push({});
    } catch {
      // A blocked or failed ad must never break the page.
    }
  }, [paid]);

  if (paid) return null;

  if (!READY) {
    // Nothing for real users until the ad account is set up.
    if (!import.meta.env.DEV) return null;
    return (
      <div className="ad-slot ad-slot-content ad-slot-empty" title="Set VITE_ADSENSE_CLIENT and VITE_ADSENSE_SLOT">
        Ad space
      </div>
    );
  }

  return (
    <div className="ad-slot ad-slot-content">
      <ins
        className="adsbygoogle"
        style={{ display: "block", width: "100%", height: "100%" }}
        data-ad-client={CLIENT}
        data-ad-slot={SLOT}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </div>
  );
}
