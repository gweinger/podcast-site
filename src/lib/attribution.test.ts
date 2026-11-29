import { describe, it, expect } from 'vitest';
import { touchFromVisit, nextTouch, signupFields, DIRECT, TOUCH_TTL_MS, type Touch } from './attribution';

const SITE = 'gweinger.com';
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);

describe('touchFromVisit', () => {
  it('reads UTM parameters from the landing URL', () => {
    const t = touchFromVisit(
      'https://gweinger.com/masterclass/?utm_source=podcast&utm_medium=shownotes&utm_campaign=rss&utm_content=masterclass',
      '',
      SITE,
      NOW,
    );
    expect(t).toEqual({
      source: 'podcast',
      medium: 'shownotes',
      campaign: 'rss',
      content: 'masterclass',
      landing: '/masterclass/',
      at: NOW,
    });
  });

  it('uses an external referrer host when there are no UTMs', () => {
    const t = touchFromVisit('https://gweinger.com/podcast/x/', 'https://chatgpt.com/c/abc', SITE, NOW);
    expect(t).toMatchObject({ source: 'chatgpt.com', medium: 'referral', campaign: '', content: '', landing: '/podcast/x/' });
  });

  it('labels search engines as organic', () => {
    const t = touchFromVisit('https://gweinger.com/', 'https://www.google.com/', SITE, NOW);
    expect(t).toMatchObject({ source: 'google', medium: 'organic' });
  });

  it('ignores navigation within the site, including www', () => {
    expect(touchFromVisit('https://gweinger.com/masterclass/', 'https://gweinger.com/', SITE, NOW)).toBeNull();
    expect(touchFromVisit('https://gweinger.com/masterclass/', 'https://www.gweinger.com/about/', SITE, NOW)).toBeNull();
  });

  it('ignores the Kit form round trip', () => {
    expect(touchFromVisit('https://gweinger.com/masterclass/watch/', 'https://app.kit.com/', SITE, NOW)).toBeNull();
  });

  it('returns null for a direct visit with no UTMs', () => {
    expect(touchFromVisit('https://gweinger.com/', '', SITE, NOW)).toBeNull();
  });

  it('trims and caps long values', () => {
    const long = 'x'.repeat(300);
    const t = touchFromVisit(`https://gweinger.com/?utm_source=${long}`, '', SITE, NOW)!;
    expect(t.source.length).toBe(100);
  });
});

describe('nextTouch', () => {
  const old: Touch = { source: 'google', medium: 'organic', campaign: '', content: '', landing: '/', at: NOW - 1000 };
  const fresh: Touch = { source: 'podcast', medium: 'shownotes', campaign: 'rss', content: 'masterclass', landing: '/masterclass/', at: NOW };

  it('lets the newest non-direct touch win', () => {
    expect(nextTouch(old, fresh, NOW)).toEqual(fresh);
  });

  it('keeps the stored touch on a direct or internal visit', () => {
    expect(nextTouch(old, null, NOW)).toEqual(old);
  });

  it('drops a stored touch older than the TTL', () => {
    const stale = { ...old, at: NOW - TOUCH_TTL_MS - 1 };
    expect(nextTouch(stale, null, NOW)).toBeNull();
  });

  it('survives a corrupt stored value', () => {
    expect(nextTouch({ foo: 1 } as unknown as Touch, null, NOW)).toBeNull();
  });
});

describe('signupFields', () => {
  it('maps a touch onto Kit custom field names', () => {
    const t: Touch = { source: 'youtube', medium: 'description', campaign: 'episode-cta', content: 'masterclass', landing: '/masterclass/', at: NOW };
    expect(signupFields(t)).toEqual({
      'fields[signup_source]': 'youtube',
      'fields[signup_medium]': 'description',
      'fields[signup_campaign]': 'episode-cta',
      'fields[signup_content]': 'masterclass',
      'fields[signup_landing]': '/masterclass/',
    });
  });

  it('reports a visitor with no touch as direct', () => {
    expect(signupFields(null)['fields[signup_source]']).toBe(DIRECT);
    expect(signupFields(null)['fields[signup_medium]']).toBe('(none)');
  });
});
