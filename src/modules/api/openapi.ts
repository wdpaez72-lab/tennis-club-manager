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
    {
      name: 'Miembros',
      description: 'Perfiles de miembros y acudientes (alcance propio o del club)',
    },
    { name: 'Invitaciones', description: 'Invitaciones a miembros, acudientes y personal' },
    { name: 'Usuarios', description: 'Usuarios del club y asignación de roles' },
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
    '/api/v1/members': {
      get: {
        tags: ['Miembros'],
        operationId: 'listMembers',
        summary: 'Lista, busca y filtra miembros dentro del alcance del usuario',
        description:
          'El personal con alcance de club ve todos los miembros de la organización; un miembro solo ve su propio perfil y los menores a su cargo.',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          {
            name: 'q',
            in: 'query',
            schema: { type: 'string' },
            description: 'Busca por nombre, correo, documento o teléfono',
          },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['active', 'inactive'] } },
          { name: 'category', in: 'query', schema: { type: 'string', enum: ['adult', 'junior'] } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
        ],
        responses: {
          '200': {
            description: 'Página de miembros',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/MemberListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Miembros'],
        operationId: 'createMember',
        summary: 'Crea un miembro (requiere members:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/MemberInput' } } },
        },
        responses: {
          '201': {
            description: 'Miembro creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/MemberResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '422': {
            description: 'Validación fallida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/members/{id}': {
      get: {
        tags: ['Miembros'],
        operationId: 'getMember',
        summary: 'Detalle de un miembro dentro del alcance del usuario',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Miembro',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/MemberResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'No encontrado o fuera de alcance',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
      patch: {
        tags: ['Miembros'],
        operationId: 'updateMember',
        summary: 'Actualiza un miembro (requiere members:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/MemberInput' } } },
        },
        responses: {
          '200': {
            description: 'Miembro actualizado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/MemberResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'No encontrado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '422': {
            description: 'Validación fallida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/members/{id}/guardians': {
      get: {
        tags: ['Miembros'],
        operationId: 'listMemberGuardians',
        summary: 'Acudientes vinculados o pendientes de un miembro',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Acudientes',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/GuardianListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'No encontrado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
      post: {
        tags: ['Miembros'],
        operationId: 'linkGuardian',
        summary: 'Vincula un acudiente adulto a un miembro menor de edad',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['relationship'],
                properties: {
                  guardianUserId: {
                    type: 'string',
                    description: 'Usuario adulto del club (excluyente con guardianEmail)',
                  },
                  guardianEmail: {
                    type: 'string',
                    format: 'email',
                    description: 'Correo de un acudiente pendiente de invitación',
                  },
                  relationship: { type: 'string', examples: ['Madre', 'Padre', 'Acudiente legal'] },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Vínculo creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/GuardianResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'No encontrado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '409': {
            description: 'Conflicto',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '422': {
            description: 'Validación fallida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/members/{id}/guardians/{guardianId}': {
      delete: {
        tags: ['Miembros'],
        operationId: 'unlinkGuardian',
        summary: 'Desvincula un acudiente de un miembro',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          {
            name: 'guardianId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': {
            description: 'Vínculo eliminado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/GuardianResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'No encontrado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/invitations': {
      get: {
        tags: ['Invitaciones'],
        operationId: 'listInvitations',
        summary:
          'Lista invitaciones (los roles sin invitaciones de personal no ven las de personal)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['pending', 'accepted', 'revoked', 'expired'] },
          },
          {
            name: 'kind',
            in: 'query',
            schema: { type: 'string', enum: ['member', 'guardian', 'staff'] },
          },
          { name: 'q', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'Invitaciones',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/InvitationListResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Invitaciones'],
        operationId: 'createInvitation',
        summary: 'Crea una invitación de miembro, acudiente o personal',
        description:
          'El enlace con el token en claro solo se devuelve en esta respuesta (inviteUrl). kind=guardian y kind=member requieren invitations:invite_members; kind=staff requiere invitations:invite_staff; el rol admin requiere además roles:assign.',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                oneOf: [
                  {
                    type: 'object',
                    required: ['kind', 'memberId'],
                    properties: {
                      kind: { const: 'member' },
                      memberId: { type: 'string', format: 'uuid' },
                      email: { type: 'string', format: 'email' },
                    },
                  },
                  {
                    type: 'object',
                    required: ['kind', 'memberId', 'email', 'relationship'],
                    properties: {
                      kind: { const: 'guardian' },
                      memberId: { type: 'string', format: 'uuid' },
                      email: { type: 'string', format: 'email' },
                      relationship: { type: 'string' },
                    },
                  },
                  {
                    type: 'object',
                    required: ['kind', 'email', 'roleKey'],
                    properties: {
                      kind: { const: 'staff' },
                      email: { type: 'string', format: 'email' },
                      roleKey: {
                        type: 'string',
                        enum: ['admin', 'club_manager', 'front_desk', 'finance', 'coach'],
                      },
                    },
                  },
                ],
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Invitación creada',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/InvitationCreatedResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': {
            description: 'Conflicto (invitación vigente o cuenta existente)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '422': {
            description: 'Validación fallida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/invitations/{id}/revoke': {
      post: {
        tags: ['Invitaciones'],
        operationId: 'revokeInvitation',
        summary: 'Revoca una invitación pendiente',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Invitación revocada',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/InvitationResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'No encontrada',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '409': {
            description: 'Ya fue aceptada',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/invitations/{id}/resend': {
      post: {
        tags: ['Invitaciones'],
        operationId: 'resendInvitation',
        summary: 'Reenvía una invitación con un token y vencimiento nuevos',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'Invitación reenviada',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/InvitationCreatedResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'No encontrada',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '409': {
            description: 'Aceptada o revocada',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/invitations/accept': {
      post: {
        tags: ['Invitaciones'],
        operationId: 'acceptInvitation',
        summary: 'Acepta una invitación: crea la cuenta, asigna el rol y vincula el perfil',
        description:
          'Endpoint público (sin sesión). El token es de un solo uso y vence a los 7 días.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['token', 'name', 'password'],
                properties: {
                  token: { type: 'string' },
                  name: { type: 'string', minLength: 2 },
                  password: { type: 'string', minLength: 8 },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Cuenta creada',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AcceptInvitationResponse' },
              },
            },
          },
          '404': {
            description: 'Token inválido',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '409': {
            description: 'Invitación usada o correo ya registrado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '410': {
            description: 'Invitación vencida o revocada',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '422': {
            description: 'Validación fallida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/users': {
      get: {
        tags: ['Usuarios'],
        operationId: 'listUsers',
        summary: 'Usuarios con roles en el club (requiere users:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Usuarios y sus roles',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/api/v1/users/{id}/roles': {
      post: {
        tags: ['Usuarios'],
        operationId: 'assignUserRole',
        summary: 'Asigna un rol del club a un usuario (requiere roles:assign)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['roleKey'],
                properties: {
                  roleKey: {
                    type: 'string',
                    enum: ['admin', 'club_manager', 'front_desk', 'finance', 'coach', 'member'],
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Rol asignado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserRolesResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'Usuario no encontrado en el club',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
      delete: {
        tags: ['Usuarios'],
        operationId: 'removeUserRole',
        summary: 'Quita un rol del club a un usuario (protege al último administrador)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          {
            name: 'roleKey',
            in: 'query',
            schema: {
              type: 'string',
              enum: ['admin', 'club_manager', 'front_desk', 'finance', 'coach', 'member'],
            },
          },
        ],
        responses: {
          '200': {
            description: 'Rol retirado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserRolesResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'Usuario o rol no encontrado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '409': {
            description: 'No se puede quitar el último administrador (details.reason = LAST_ADMIN)',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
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
            required: ['user', 'roles', 'permissions', 'organization', 'accessibleMembers'],
            properties: {
              accessibleMembers: { $ref: '#/components/schemas/AccessibleMembers' },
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
      AccessibleMember: {
        type: 'object',
        required: [
          'id',
          'firstName',
          'lastName',
          'fullName',
          'birthDate',
          'category',
          'age',
          'status',
          'hasAccount',
        ],
        properties: {
          id: { type: 'string', format: 'uuid' },
          firstName: { type: 'string' },
          lastName: { type: 'string' },
          fullName: { type: 'string' },
          birthDate: { type: 'string', format: 'date' },
          category: { type: 'string', enum: ['adult', 'junior'] },
          age: { type: 'integer' },
          status: { type: 'string', enum: ['active', 'inactive'] },
          relationship: { type: ['string', 'null'] },
          hasAccount: { type: 'boolean' },
        },
      },
      AccessibleMembers: {
        type: 'object',
        required: ['self', 'juniors'],
        properties: {
          self: { oneOf: [{ $ref: '#/components/schemas/AccessibleMember' }, { type: 'null' }] },
          juniors: { type: 'array', items: { $ref: '#/components/schemas/AccessibleMember' } },
        },
      },
      Member: {
        type: 'object',
        required: [
          'id',
          'firstName',
          'lastName',
          'fullName',
          'birthDate',
          'category',
          'age',
          'status',
          'joinedAt',
          'hasMedicalNotes',
        ],
        properties: {
          id: { type: 'string', format: 'uuid' },
          userId: { type: ['string', 'null'] },
          firstName: { type: 'string' },
          lastName: { type: 'string' },
          fullName: { type: 'string' },
          birthDate: { type: 'string', format: 'date' },
          category: { type: 'string', enum: ['adult', 'junior'] },
          age: { type: 'integer' },
          documentType: { type: ['string', 'null'] },
          documentNumber: { type: ['string', 'null'] },
          email: { type: ['string', 'null'] },
          phone: { type: ['string', 'null'] },
          address: { type: ['string', 'null'] },
          emergencyContactName: { type: ['string', 'null'] },
          emergencyContactPhone: { type: ['string', 'null'] },
          medicalNotes: {
            type: ['string', 'null'],
            description: 'Solo presente con members:view_medical',
          },
          notes: {
            type: ['string', 'null'],
            description: 'Solo presente para personal con alcance de club',
          },
          hasMedicalNotes: { type: 'boolean' },
          status: { type: 'string', enum: ['active', 'inactive'] },
          joinedAt: { type: 'string', format: 'date' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      MemberInput: {
        type: 'object',
        properties: {
          firstName: { type: 'string' },
          lastName: { type: 'string' },
          birthDate: { type: 'string', format: 'date' },
          documentType: { type: ['string', 'null'] },
          documentNumber: { type: ['string', 'null'] },
          email: { type: ['string', 'null'], format: 'email' },
          phone: { type: ['string', 'null'] },
          address: { type: ['string', 'null'] },
          emergencyContactName: { type: ['string', 'null'] },
          emergencyContactPhone: { type: ['string', 'null'] },
          medicalNotes: { type: ['string', 'null'] },
          notes: { type: ['string', 'null'] },
          status: { type: 'string', enum: ['active', 'inactive'] },
          joinedAt: { type: 'string', format: 'date' },
        },
      },
      MemberResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['member'],
            properties: { member: { $ref: '#/components/schemas/Member' } },
          },
        },
      },
      MemberListResponse: {
        type: 'object',
        required: ['data', 'meta'],
        properties: {
          data: {
            type: 'object',
            required: ['items'],
            properties: {
              items: { type: 'array', items: { $ref: '#/components/schemas/Member' } },
            },
          },
          meta: {
            type: 'object',
            properties: {
              page: { type: 'integer' },
              pageSize: { type: 'integer' },
              total: { type: 'integer' },
              totalPages: { type: 'integer' },
              hasNextPage: { type: 'boolean' },
              hasPreviousPage: { type: 'boolean' },
            },
          },
        },
      },
      Guardian: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          memberId: { type: 'string', format: 'uuid' },
          guardianUserId: { type: ['string', 'null'] },
          guardianName: { type: ['string', 'null'] },
          guardianEmail: { type: ['string', 'null'] },
          relationship: { type: 'string' },
          status: { type: 'string', enum: ['linked', 'pending'] },
        },
      },
      GuardianResponse: {
        type: 'object',
        required: ['data'],
        properties: { data: { type: 'object' } },
      },
      GuardianListResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['guardians'],
            properties: {
              guardians: { type: 'array', items: { $ref: '#/components/schemas/Guardian' } },
            },
          },
        },
      },
      Invitation: {
        type: 'object',
        required: ['id', 'email', 'kind', 'intendedRole', 'status', 'expiresAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          email: { type: 'string', format: 'email' },
          kind: { type: 'string', enum: ['member', 'guardian', 'staff'] },
          intendedRole: { type: 'string' },
          memberId: { type: ['string', 'null'], format: 'uuid' },
          relationship: { type: ['string', 'null'] },
          status: { type: 'string', enum: ['pending', 'accepted', 'revoked', 'expired'] },
          expiresAt: { type: 'string', format: 'date-time' },
          acceptedAt: { type: ['string', 'null'], format: 'date-time' },
          revokedAt: { type: ['string', 'null'], format: 'date-time' },
          invitedByName: { type: ['string', 'null'] },
          memberName: { type: ['string', 'null'] },
        },
      },
      InvitationResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['invitation'],
            properties: { invitation: { $ref: '#/components/schemas/Invitation' } },
          },
        },
      },
      InvitationCreatedResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['invitation', 'inviteUrl'],
            properties: {
              invitation: { $ref: '#/components/schemas/Invitation' },
              inviteUrl: { type: 'string', format: 'uri' },
            },
          },
        },
      },
      InvitationListResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['invitations'],
            properties: {
              invitations: { type: 'array', items: { $ref: '#/components/schemas/Invitation' } },
            },
          },
        },
      },
      AcceptInvitationResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['user', 'kind', 'roleKey'],
            properties: {
              user: {
                type: 'object',
                properties: { id: { type: 'string' }, email: { type: 'string', format: 'email' } },
              },
              kind: { type: 'string', enum: ['member', 'guardian', 'staff'] },
              roleKey: { type: 'string' },
              memberId: { type: ['string', 'null'], format: 'uuid' },
            },
          },
        },
      },
      OrganizationUser: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          locale: { type: 'string' },
          roles: { type: 'array', items: { type: 'string' } },
          memberId: { type: ['string', 'null'], format: 'uuid' },
          isSelf: { type: 'boolean' },
        },
      },
      UserListResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['users'],
            properties: {
              users: { type: 'array', items: { $ref: '#/components/schemas/OrganizationUser' } },
            },
          },
        },
      },
      UserRolesResponse: {
        type: 'object',
        required: ['data'],
        properties: {
          data: {
            type: 'object',
            required: ['userId', 'roleKey', 'roles'],
            properties: {
              userId: { type: 'string' },
              roleKey: { type: 'string' },
              assigned: { type: 'boolean' },
              removed: { type: 'boolean' },
              roles: { type: 'array', items: { type: 'string' } },
            },
          },
        },
      },
    },
  },
} as const;
