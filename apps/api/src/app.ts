import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requireOriginCheck } from './middleware/auth.js';
import { ipRateLimit } from './lib/rateLimit.js';
import { healthRouter } from './modules/health/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { accountsRouter } from './modules/accounts/routes.js';
import { transfersRouter } from './modules/transfers/routes.js';
import { adminRouter } from './modules/admin/routes.js';
import { buildOpenApiDocument } from './docs/openapi.js';

export function createApp(): express.Express {
  const app = express();

  app.set('trust proxy', 1);
  app.use(requestIdMiddleware);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
        },
      },
    }),
  );
  app.use(
    cors({
      origin: env.WEB_ORIGIN,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));

  app.use(healthRouter);

  const openApiDoc = buildOpenApiDocument();
  app.get('/docs/openapi.json', (_req, res) => {
    res.json(openApiDoc);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiDoc));

  app.use(ipRateLimit('general', 100, 60));
  app.use(requireOriginCheck);

  app.use(authRouter);
  app.use(accountsRouter);
  app.use(transfersRouter);
  app.use(adminRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
