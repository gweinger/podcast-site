// Sign-up attribution: remembers where a visitor came from so the Kit form can
// record it. Kit itself only stores the referring page (always gweinger.com),
// and GA4 can't tie a session to a subscriber, so without this the weekly
// review can rank sources by visits but never by sign-ups.
//
// Model: last non-direct touch, like GA4's default. A visit with UTMs or an
// external referrer replaces the stored touch; a direct or internal visit
// keeps it. Touches expire after TOUCH_TTL_MS.

export interface Touch {
  source: string;
  medium: string;
  campaign: string;
  content: string;
  landing: string;
  at: number;
}

export const STORAGE_KEY = 'gw_attr';
export const DIRECT = '(direct)';
export const TOUCH_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_LEN = 100;

// Hosts that are part of the sign-up flow, not traffic sources.
const IGNORED_REFERRERS = ['kit.com', 'convertkit.com', 'ck.page', 'kit-mail', 'stripe.com'];

const SEARCH_ENGINES: Record<string, string> = {
  google: 'google',
  bing: 'bing',
  duckduckgo: 'duckduckgo',
  yahoo: 'yahoo',
  ecosia: 'ecosia',
  qwant: 'qwant',
  baidu: 'baidu',
  yandex: 'yandex',
  brave: 'brave',
};

const clip = (v: string | null | undefined) => (v ?? '').trim().slice(0, MAX_LEN);

const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, '');

function isSameSite(host: string, siteHost: string) {
  const h = bareHost(host);
  const s = bareHost(siteHost);
  return h === s || h.endsWith('.' + s);
}

function searchEngine(host: string): string | null {
  const h = bareHost(host);
  const label = h.split('.').find((part) => part in SEARCH_ENGINES);
  // google.com, google.co.uk, search.brave.com — but not docs.google.com etc.
  if (!label) return null;
  if (label === 'google' && !/^google\./.test(h)) return null;
  return SEARCH_ENGINES[label];
}

/** The touch this page view represents, or null for a direct/internal visit. */
export function touchFromVisit(href: string, referrer: string, siteHost: string, now: number): Touch | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const p = url.searchParams;
  const landing = clip(url.pathname);

  if (p.get('utm_source')) {
    return {
      source: clip(p.get('utm_source')),
      medium: clip(p.get('utm_medium')),
      campaign: clip(p.get('utm_campaign')),
      content: clip(p.get('utm_content')),
      landing,
      at: now,
    };
  }

  if (!referrer) return null;
  let ref: URL;
  try {
    ref = new URL(referrer);
  } catch {
    return null;
  }
  const host = ref.hostname;
  if (!host || isSameSite(host, siteHost)) return null;
  if (IGNORED_REFERRERS.some((d) => bareHost(host) === d || bareHost(host).endsWith('.' + d))) return null;

  const engine = searchEngine(host);
  return {
    source: clip(engine ?? bareHost(host)),
    medium: engine ? 'organic' : 'referral',
    campaign: '',
    content: '',
    landing,
    at: now,
  };
}

function isTouch(t: unknown): t is Touch {
  if (!t || typeof t !== 'object') return false;
  const o = t as Record<string, unknown>;
  return typeof o.source === 'string' && o.source !== '' && typeof o.at === 'number';
}

/** Merge this visit into the stored touch: the newest non-direct touch wins. */
export function nextTouch(stored: Touch | null, current: Touch | null, now: number): Touch | null {
  if (current) return current;
  if (!isTouch(stored)) return null;
  if (now - stored.at > TOUCH_TTL_MS) return null;
  return stored;
}

/** Hidden-field values for the Kit form, keyed by the posted field name. */
export function signupFields(t: Touch | null): Record<string, string> {
  return {
    'fields[signup_source]': t ? t.source : DIRECT,
    'fields[signup_medium]': t ? t.medium : '(none)',
    'fields[signup_campaign]': t ? t.campaign : '',
    'fields[signup_content]': t ? t.content : '',
    'fields[signup_landing]': t ? t.landing : '',
  };
}
