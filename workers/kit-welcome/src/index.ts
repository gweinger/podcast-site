import { EmailMessage } from 'cloudflare:email';
// @ts-ignore: plain JS module, tested with `node --test`
import { kitClient, run } from './welcome.js';

interface Env {
  KIT_API_KEY: string;
  SEND_EMAIL: SendEmail;
  SIGNUP_TAG_ID: string;
  PENDING_TAG_ID: string;
  WELCOMED_TAG_ID: string;
  SEQUENCE_ID: string;
  START_AT: string;
  TEST_TAG_ID?: string;
  DRY_RUN?: string;
}

function cfg(env: Env, test = false) {
  return {
    signupTagId: env.SIGNUP_TAG_ID,
    pendingTagId: env.PENDING_TAG_ID,
    welcomedTagId: env.WELCOMED_TAG_ID,
    sequenceId: env.SEQUENCE_ID,
    startAt: env.START_AT,
    targetTagId: test ? env.TEST_TAG_ID : undefined,
    dryRun: env.DRY_RUN === 'true',
  };
}

// Failures email Greg through the same Email Routing binding as the contact form.
async function alert(env: Env, err: unknown) {
  const body = `The Kit masterclass-welcome worker failed:\n\n${String(err)}\n\nNothing else was sent. Check \`wrangler tail\` in workers/kit-welcome.`;
  const raw = [
    'From: "gweinger.com kit-welcome" <contact@gweinger.com>',
    'To: gweinger@gmail.com',
    'Subject: Kit welcome worker failed',
    `Message-ID: <${crypto.randomUUID()}@gweinger.com>`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    body,
  ].join('\r\n');
  await env.SEND_EMAIL.send(new EmailMessage('contact@gweinger.com', 'gweinger@gmail.com', raw));
}

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      run(kitClient(env.KIT_API_KEY), cfg(env))
        .then((r: unknown) => console.log(JSON.stringify(r)))
        .catch(async (e: unknown) => {
          console.error(String(e));
          await alert(env, e);
        }),
    );
  },
  // No public route. Under `wrangler dev`, GET /__test sends the current M1 to the
  // test tag (TEST_TAG_ID): the way to check the email before going live.
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url);
    if (url.pathname === '/__test' && env.TEST_TAG_ID) {
      const r = await run(kitClient(env.KIT_API_KEY), cfg(env, true));
      return Response.json(r);
    }
    return new Response('Not found', { status: 404 });
  },
};
