/**
 * OpenAPI 3.1 contract for the versioned `/api/v1` JSON API.
 * Served at `/api/v1/openapi.json`. Future mobile clients and integrations
 * consume the same org-aware services as the web UI. Changes inside v1 are
 * additive; breaking changes require `/api/v2`.
 */
export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'Tennis Club Manager API',
    version: '1.0.0',
    description:
      'API JSON versionada para clientes web y futuras aplicaciones móviles. Todas las respuestas usan el sobre { data, meta? } o { error }. Los recursos con datos de una organización se resuelven desde la sesión autenticada.',
  },
  servers: [{ url: '/', description: 'Mismo origen' }],
  tags: [
    { name: 'Sistema', description: 'Salud del servicio y contrato de la API' },
    { name: 'Cuenta', description: 'Identidad, roles y organización del usuario autenticado' },
  ],
  paths: {
    '/api/health': {
      get: {
        tags: ['Sistema'],
        operationId: 'getHealth',
        summary: 'Estado del servicio y de la base de datos',
        responses: {
          '200': {
            description: 'Servicio operativo',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthResponse' },
              },
            },
          },
          '503': {
            description: 'Base de datos no disponible',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ApiErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/api/v1/me': {
      get: {
        tags: ['Cuenta'],
        operationId: 'getMe',
        summary: 'Usuario, roles, permisos y organización actuales',
        description:
          'Acepta la cookie de sesión httpOnly (web) o un encabezado Authorization: Bearer <token de sesión> (clientes móviles/nativos).',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Contexto del usuario autenticado',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/MeResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'tennis-club.session_token',
        description:
          'Cookie de sesión httpOnly emitida por Better Auth. En producción sobre HTTPS el nombre lleva el prefijo __Secure-.',
      },
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description:
          'Token de sesión de Better Auth enviado como Authorization: Bearer <token>. Reservado para la futura aplicación móvil nativa.',
      },
    },
    responses: {
      Unauthorized: {
        description: 'No autenticado',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
        },
      },
      Forbidden: {
        description: 'Sin permisos o sin rol asignado en la organización',
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
        },
      },
    },
    schemas: {
      ApiError: {
        type: 'object',
        required: ['code', 'message'],
        properties: {
          code: { type: 'string', examples: ['UNAUTHORIZED'] },
          message: { type: 'string' },
          details: {},
          requestId: { type: 'string' },
        },
      },
      ApiErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: { error: { $ref: '#/components/schemas/ApiError' } },
      },
      HealthResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['status', 'database', 'version', 'timestamp'],
            properties: {
              status: { type: 'string', enum: ['ok'] },
              database: { type: 'string', enum: ['up'] },
              version: { type: 'string' },
              timestamp: { type: 'string', format: 'date-time' },
            },
          },
        },
      },
      MeResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['user', 'roles', 'permissions', 'organization'],
            properties: {
              user: {
                type: 'object',
                required: ['id', 'name', 'email', 'locale'],
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  email: { type: 'string', format: 'email' },
                  locale: { type: 'string' },
                },
              },
              roles: {
                type: 'array',
                items: {
                  type: 'string',
                  enum: ['admin', 'club_manager', 'front_desk', 'finance', 'coach', 'member'],
                },
              },
              permissions: { type: 'array', items: { type: 'string' } },
              organization: {
                type: 'object',
                required: ['id', 'name', 'slug', 'settings'],
                properties: {
                  id: { type: 'string', format: 'uuid' },
                  name: { type: 'string' },
                  slug: { type: 'string' },
                  settings: {
                    type: 'object',
                    required: ['locale', 'currency', 'timezone', 'enabledSports'],
                    properties: {
                      locale: { type: 'string' },
                      currency: { type: 'string' },
                      timezone: { type: 'string' },
                      enabledSports: { type: 'array', items: { type: 'string' } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
} as const;
