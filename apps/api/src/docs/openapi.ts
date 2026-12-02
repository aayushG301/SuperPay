import {
  OpenAPIRegistry,
  OpenApiGeneratorV3,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { env } from '../config/env.js';

extendZodWithOpenApi(z);

export const openApiRegistry = new OpenAPIRegistry();

openApiRegistry.registerComponent('securitySchemes', 'sessionCookie', {
  type: 'apiKey',
  in: 'cookie',
  name: env.SESSION_COOKIE_NAME,
});

openApiRegistry.registerComponent('securitySchemes', 'merchantApiKey', {
  type: 'http',
  scheme: 'bearer',
});

const healthResponseSchema = z.object({
  status: z.string(),
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/health',
  tags: ['Ops'],
  summary: 'Liveness probe',
  responses: {
    200: {
      description: 'API process is alive',
      content: {
        'application/json': {
          schema: healthResponseSchema,
        },
      },
    },
  },
});

openApiRegistry.registerPath({
  method: 'get',
  path: '/ready',
  tags: ['Ops'],
  summary: 'Readiness probe checking PostgreSQL and Redis',
  responses: {
    200: {
      description: 'Dependencies are healthy',
      content: {
        'application/json': {
          schema: z.object({
            status: z.literal('ready'),
            checks: z.object({
              postgres: z.enum(['ok', 'error']),
              redis: z.enum(['ok', 'error']),
            }),
          }),
        },
      },
    },
    503: {
      description: 'One or more dependencies are unavailable',
    },
  },
});

export function buildOpenApiDocument(): ReturnType<OpenApiGeneratorV3['generateDocument']> {
  const generator = new OpenApiGeneratorV3(openApiRegistry.definitions);
  return generator.generateDocument({
    openapi: '3.0.3',
    info: {
      title: 'SuperPay API',
      version: '0.1.0',
      description: 'Simulated digital payments core and merchant API.',
    },
    servers: [{ url: env.API_PUBLIC_URL }],
  });
}

