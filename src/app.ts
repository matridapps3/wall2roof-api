import cors from '@fastify/cors';
import Fastify, { type FastifyServerOptions } from 'fastify';

import { config } from './config.js';
import type { Db } from './db/client.js';
import { HttpError, readAuth, sendError } from './http.js';
import { ImageStore } from './lib/images.js';
import { defaultMailer, type Mailer } from './lib/mailer.js';
import { defaultPushSender, type PushSender } from './lib/push.js';
import { VoiceStore } from './lib/voice.js';
import { isTestLogin } from './lib/otp-sender.js';
import { getSettings } from './lib/settings.js';
import { accountRoutes } from './routes/account.js';
import { authRoutes } from './routes/auth.js';
import { cartRoutes } from './routes/cart.js';
import { catalogRoutes } from './routes/catalog.js';
import { geoRoutes } from './routes/geo.js';
import { googleGeocoder, type Geocoder } from './lib/google-geocode.js';
import { imageRoutes } from './routes/images.js';
import { integrationRoutes } from './routes/integration.js';
import { orderRoutes } from './routes/orders.js';
import { pageRoutes } from './routes/pages.js';
import { reviewRoutes } from './routes/reviews.js';
import { shareRoutes } from './routes/share.js';
import { staffRoutes } from './routes/staff.js';
import { trackRoutes } from './routes/track.js';
import { voiceRoutes } from './routes/voice.js';

export type AppDeps = {
  /** Wall2Roof admin integration key; defaults to WALL2ROOF_ADMIN_KEY. */
  integrationKey?: string | null;
  /** The server's own image copies; defaults to IMAGES_DIR / the Railway volume. */
  images?: ImageStore;
  /** Recorded delivery instructions; defaults to the voice folder on the Railway volume. */
  voice?: VoiceStore;
  /** Staff email alerts; defaults to Resend or the Wall2Roof mail relay when set up with ALERT_EMAIL_TO (none in tests). */
  mailer?: Mailer | null;
  /** "New order" pushes to the admin app; defaults to Expo's push service (none in tests). */
  push?: PushSender | null;
  /** Google Maps addresses (Geocoding API); defaults to GOOGLE_MAPS_SERVER_KEY. */
  geocoder?: Geocoder;
};

export async function buildApp(db: Db, opts: FastifyServerOptions = {}, deps: AppDeps = {}) {
  const app = Fastify({
    logger: config.isTest
      ? false
      : {
          level: config.isProd ? 'info' : 'debug',
          // Never log credentials, tokens or integration keys.
          redact: [
            'req.headers.authorization',
            'req.body.password',
            'req.body.currentPassword',
            'req.body.newPassword',
            'req.body.refreshToken',
            'req.body.code',
          ],
        },
    trustProxy: true,
    bodyLimit: 256 * 1024,
    ...opts,
  });

  // Native apps don't use CORS; browsers (web preview, admin panel) do.
  await app.register(cors, {
    origin: config.CORS_ORIGINS === '*' ? true : config.CORS_ORIGINS.split(','),
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });

  app.decorateRequest('auth', null);
  app.addHook('onRequest', readAuth);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return sendError(reply, err);
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: { code: 'bad_request', message: 'The request was not valid.' } });
    }
    req.log.error(err);
    return reply.status(500).send({ error: { code: 'server_error', message: 'Something went wrong. Please try again.' } });
  });

  // `images`: whether copies are kept on a lasting disk and outside images are being copied.
  // `login`: `sms` with a real SMS provider, `test` while codes are shown in the app instead.
  app.get('/health', async () => {
    const testLogin = await getSettings(db).then((s) => s.testLogin, () => false);
    return {
      ok: true,
      images: { persistent: config.imagesPersistent, copying: config.imageImport },
      login: isTestLogin(testLogin) ? 'test' : 'sms',
    };
  });

  await imageRoutes(app, { store: deps.images ?? new ImageStore(config.imagesDir) });
  await catalogRoutes(app, { db });
  await authRoutes(app, { db });
  await cartRoutes(app, { db });
  const voice = deps.voice ?? new VoiceStore(config.voiceDir);
  await voiceRoutes(app, { store: voice });
  const mailer = 'mailer' in deps ? deps.mailer : defaultMailer();
  const push = 'push' in deps ? deps.push : defaultPushSender();
  await orderRoutes(app, { db, voice, mailer, push });
  await accountRoutes(app, { db, voice, mailer });
  await pageRoutes(app, { db });
  await trackRoutes(app, { db });
  await shareRoutes(app, { db });
  await reviewRoutes(app, { db });
  await geoRoutes(app, { geocoder: deps.geocoder ?? googleGeocoder(config.GOOGLE_MAPS_SERVER_KEY) });
  await staffRoutes(app, { db, push });
  await integrationRoutes(app, { db, push, key: 'integrationKey' in deps ? deps.integrationKey : config.WALL2ROOF_ADMIN_KEY });

  return app;
}
