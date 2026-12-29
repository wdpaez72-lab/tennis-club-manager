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
    { name: 'Membresías', description: 'Planes, suscripciones y descuentos del club' },
    { name: 'Facturación', description: 'Cargos, facturas, pagos y estados de cuenta' },
    {
      name: 'Agenda',
      description:
        'Instalaciones, programas, sesiones, inscripciones, lista de espera, reservas y calendario',
    },
    {
      name: 'Finanzas',
      description: 'Gastos del club, reportes financieros, exportaciones y panel por rol',
    },
    {
      name: 'Notificaciones',
      description:
        'Bandeja de notificaciones, preferencias de canales, anuncios del personal y registro de entregas',
    },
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
    '/api/v1/membership-plans': {
      get: {
        tags: ['Membresías'],
        operationId: 'listMembershipPlans',
        summary: 'Lista planes de membresía',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
          { name: 'q', in: 'query', schema: { type: 'string' } },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['active', 'archived', 'all'] },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/MembershipPlanListResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Membresías'],
        operationId: 'createMembershipPlan',
        summary: 'Crea un plan (plans:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/MembershipPlanInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/MembershipPlanResponse' },
              },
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
    '/api/v1/membership-plans/{id}': {
      get: {
        tags: ['Membresías'],
        operationId: 'getMembershipPlan',
        summary: 'Detalle de un plan',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/MembershipPlanResponse' },
              },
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
        tags: ['Membresías'],
        operationId: 'updateMembershipPlan',
        summary: 'Actualiza o archiva un plan (plans:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/MembershipPlanInput' } },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/MembershipPlanResponse' },
              },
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
          '422': {
            description: 'Validación fallida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
      delete: {
        tags: ['Membresías'],
        operationId: 'archiveMembershipPlan',
        summary: 'Archiva un plan sin borrar historial',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/MembershipPlanResponse' },
              },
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
    },
    '/api/v1/discounts': {
      get: {
        tags: ['Membresías'],
        operationId: 'listDiscounts',
        summary: 'Lista descuentos (discounts:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
          { name: 'q', in: 'query', schema: { type: 'string' } },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['active', 'archived', 'all'] },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/DiscountListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Membresías'],
        operationId: 'createDiscount',
        summary: 'Crea un descuento (discounts:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/DiscountInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/DiscountResponse' } },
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
    '/api/v1/discounts/{id}': {
      get: {
        tags: ['Membresías'],
        operationId: 'getDiscount',
        summary: 'Detalle de un descuento',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/DiscountResponse' } },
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
        tags: ['Membresías'],
        operationId: 'updateDiscount',
        summary: 'Actualiza un descuento',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/DiscountInput' } },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/DiscountResponse' } },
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
      delete: {
        tags: ['Membresías'],
        operationId: 'archiveDiscount',
        summary: 'Archiva un descuento',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/DiscountResponse' } },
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
    },
    '/api/v1/subscriptions': {
      get: {
        tags: ['Membresías'],
        operationId: 'listSubscriptions',
        summary: 'Lista suscripciones dentro del alcance del usuario',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
          { name: 'memberId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SubscriptionListResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Membresías'],
        operationId: 'createSubscription',
        summary: 'Asigna un plan a un miembro (subscriptions:assign)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/SubscriptionInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SubscriptionResponse' } },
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
    '/api/v1/subscriptions/{id}': {
      get: {
        tags: ['Membresías'],
        operationId: 'getSubscription',
        summary: 'Detalle de una suscripción',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SubscriptionResponse' } },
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
        tags: ['Membresías'],
        operationId: 'updateSubscription',
        summary: 'Actualiza una suscripción (subscriptions:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/SubscriptionUpdateInput' },
            },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SubscriptionResponse' } },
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
    },
    '/api/v1/subscriptions/{id}/discounts': {
      post: {
        tags: ['Membresías'],
        operationId: 'attachSubscriptionDiscount',
        summary: 'Aplica un descuento a la suscripción (discounts:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/AttachDiscountInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SubscriptionResponse' } },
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
    },
    '/api/v1/subscriptions/{id}/discounts/{discountId}': {
      delete: {
        tags: ['Membresías'],
        operationId: 'removeSubscriptionDiscount',
        summary: 'Quita un descuento de la suscripción',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          {
            name: 'discountId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SubscriptionResponse' } },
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
    },
    '/api/v1/charges': {
      get: {
        tags: ['Facturación'],
        operationId: 'listCharges',
        summary: 'Lista cargos (charges:view)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
          { name: 'memberId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['open', 'invoiced', 'cancelled'] },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ChargeListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Facturación'],
        operationId: 'createCharge',
        summary: 'Crea un cargo manual (charges:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ChargeInput' } } },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ChargeResponse' } },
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
    '/api/v1/charges/{id}/cancel': {
      post: {
        tags: ['Facturación'],
        operationId: 'cancelCharge',
        summary: 'Cancela un cargo abierto (charges:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ChargeResponse' } },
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
          '409': {
            description: 'Cargo ya facturado o cancelado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/invoices': {
      get: {
        tags: ['Facturación'],
        operationId: 'listInvoices',
        summary: 'Lista facturas dentro del alcance del usuario',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'memberId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'q', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/InvoiceListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Facturación'],
        operationId: 'createInvoice',
        summary: 'Crea una factura a partir de cargos abiertos (invoices:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/InvoiceInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/InvoiceResponse' } },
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
    '/api/v1/invoices/{id}': {
      get: {
        tags: ['Facturación'],
        operationId: 'getInvoice',
        summary: 'Factura con líneas y pagos',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/InvoiceResponse' } },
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
    },
    '/api/v1/invoices/{id}/issue': {
      post: {
        tags: ['Facturación'],
        operationId: 'issueInvoice',
        summary: 'Emite una factura en borrador (invoices:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/InvoiceResponse' } },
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
    },
    '/api/v1/invoices/{id}/void': {
      post: {
        tags: ['Facturación'],
        operationId: 'voidInvoice',
        summary: 'Anula una factura sin pagos aplicados (invoices:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/VoidInput' } } },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/InvoiceResponse' } },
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
          '409': {
            description: 'Factura con pagos aplicados',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/invoices/{id}/payments': {
      get: {
        tags: ['Facturación'],
        operationId: 'listInvoicePayments',
        summary: 'Lista pagos de una factura',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PaymentListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Facturación'],
        operationId: 'recordInvoicePayment',
        summary: 'Registra un pago en efectivo o transferencia (payments:record)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/PaymentInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PaymentResponse' } },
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
          '422': {
            description: 'Validación fallida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/members/{id}/statement': {
      get: {
        tags: ['Facturación'],
        operationId: 'getMemberStatement',
        summary: 'Estado de cuenta del miembro (alcance propio o members:view_billing)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/StatementResponse' } },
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
    },
    '/api/v1/payments': {
      get: {
        tags: ['Facturación'],
        operationId: 'listPayments',
        summary: 'Lista pagos dentro del alcance del usuario',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'method', in: 'query', schema: { type: 'string' } },
          { name: 'memberId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'q', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PaymentListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Facturación'],
        operationId: 'recordPayment',
        summary: 'Registra un pago (payments:record)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/PaymentInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PaymentResponse' } },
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
    '/api/v1/payments/{id}': {
      get: {
        tags: ['Facturación'],
        operationId: 'getPayment',
        summary: 'Detalle de un pago con sus aplicaciones',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PaymentResponse' } },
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
    },
    '/api/v1/payments/{id}/confirm': {
      post: {
        tags: ['Facturación'],
        operationId: 'confirmPayment',
        summary: 'Confirma una transferencia pendiente (payments:reconcile)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PaymentResponse' } },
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
    },
    '/api/v1/payments/{id}/void': {
      post: {
        tags: ['Facturación'],
        operationId: 'voidPayment',
        summary: 'Anula un pago y revierte sus aplicaciones (payments:reconcile)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/VoidPaymentInput' } },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PaymentResponse' } },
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
    },
    '/api/v1/billing/run': {
      post: {
        tags: ['Facturación'],
        operationId: 'runBilling',
        summary: 'Ejecuta la cobranza manualmente (invoices:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/BillingRunInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/BillingRunResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/api/v1/billing/preview': {
      get: {
        tags: ['Facturación'],
        operationId: 'getBillingPreview',
        summary: 'Vista previa de la cobranza (invoices:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ name: 'asOfDate', in: 'query', schema: { type: 'string', format: 'date' } }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/BillingPreviewResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/api/v1/billing/runs': {
      get: {
        tags: ['Facturación'],
        operationId: 'listBillingRuns',
        summary: 'Ejecuciones recientes de cobranza (invoices:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/BillingRunListResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/api/v1/billing/subscription-status': {
      post: {
        tags: ['Facturación'],
        operationId: 'syncSubscriptionStatuses',
        summary: 'Actualiza estados de suscripciones por mora (invoices:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/BillingRunInput' } },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SubscriptionStatusResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/api/v1/facilities': {
      get: {
        tags: ['Agenda'],
        operationId: 'listFacilities',
        summary: 'Lista instalaciones (miembros solo activas)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string' } },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['active', 'archived', 'all'] },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/FacilityListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Agenda'],
        operationId: 'createFacility',
        summary: 'Crea una instalación (bookings:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/FacilityInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/FacilityResponse' } },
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
    '/api/v1/facilities/{id}': {
      get: {
        tags: ['Agenda'],
        operationId: 'getFacility',
        summary: 'Detalle de una instalación',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/FacilityResponse' } },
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
        tags: ['Agenda'],
        operationId: 'updateFacility',
        summary: 'Actualiza una instalación (bookings:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/FacilityInput' } },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/FacilityResponse' } },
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
      delete: {
        tags: ['Agenda'],
        operationId: 'archiveFacility',
        summary: 'Archiva una instalación',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/FacilityResponse' } },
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
    },
    '/api/v1/programs': {
      get: {
        tags: ['Agenda'],
        operationId: 'listPrograms',
        summary: 'Lista programas (staff o los del entrenador)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string' } },
          { name: 'kind', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ProgramListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Agenda'],
        operationId: 'createProgram',
        summary: 'Crea un programa y materializa sus sesiones (classes:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ProgramInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ProgramResponse' } },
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
    '/api/v1/programs/{id}': {
      get: {
        tags: ['Agenda'],
        operationId: 'getProgram',
        summary: 'Detalle de un programa',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ProgramResponse' } },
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
        tags: ['Agenda'],
        operationId: 'updateProgram',
        summary: 'Actualiza un programa (classes:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ProgramInput' } },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ProgramResponse' } },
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
      delete: {
        tags: ['Agenda'],
        operationId: 'archiveProgram',
        summary: 'Archiva un programa',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ProgramResponse' } },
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
    },
    '/api/v1/programs/{id}/sessions': {
      get: {
        tags: ['Agenda'],
        operationId: 'listProgramSessions',
        summary: 'Sesiones materializadas del programa',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SessionListResponse' } },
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
    },
    '/api/v1/programs/{id}/enrollments': {
      get: {
        tags: ['Agenda'],
        operationId: 'listProgramEnrollments',
        summary: 'Roster activo del programa',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/EnrollmentListResponse' },
              },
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
      post: {
        tags: ['Agenda'],
        operationId: 'enrollMember',
        summary: 'Inscribe un miembro (enrollments:manage o alcance propio)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/EnrollInput' } } },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/EnrollmentResponse' } },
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
          '409': {
            description: 'Cupo lleno o conflicto de horario',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/programs/{id}/waitlist': {
      get: {
        tags: ['Agenda'],
        operationId: 'listProgramWaitlist',
        summary: 'Lista de espera ordenada del programa',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/WaitlistListResponse' } },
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
      post: {
        tags: ['Agenda'],
        operationId: 'joinWaitlist',
        summary: 'Únete a la lista de espera de un programa lleno',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/WaitlistJoinInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/WaitlistEntryResponse' },
              },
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
          '409': {
            description: 'Programa con cupos o solicitud duplicada',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/enrollments/{id}/cancel': {
      post: {
        tags: ['Agenda'],
        operationId: 'cancelEnrollment',
        summary: 'Cancela una inscripción y libera el cupo',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CancelInput' } } },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/EnrollmentResponse' } },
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
    },
    '/api/v1/waitlist-entries/{id}/accept': {
      post: {
        tags: ['Agenda'],
        operationId: 'acceptWaitlistOffer',
        summary: 'Acepta una oferta de cupo y crea la inscripción',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/EnrollmentResponse' } },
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
          '409': {
            description: 'Oferta vencida o conflicto',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/waitlist-entries/{id}/cancel': {
      post: {
        tags: ['Agenda'],
        operationId: 'cancelWaitlistEntry',
        summary: 'Sale de la lista de espera o rechaza una oferta',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/WaitlistEntryResponse' },
              },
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
    },
    '/api/v1/bookings': {
      get: {
        tags: ['Agenda'],
        operationId: 'listBookings',
        summary: 'Lista reservas dentro del alcance del usuario',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'memberId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'facilityId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/BookingListResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Agenda'],
        operationId: 'createBooking',
        summary: 'Reserva una cancha o clase privada (bookings:self o book_for_members)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/BookingInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/BookingResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': {
            description: 'Conflicto de horario o regla de horizonte',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/bookings/{id}': {
      get: {
        tags: ['Agenda'],
        operationId: 'getBooking',
        summary: 'Detalle de una reserva',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/BookingResponse' } },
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
    },
    '/api/v1/bookings/{id}/cancel': {
      post: {
        tags: ['Agenda'],
        operationId: 'cancelBooking',
        summary: 'Cancela una reserva y libera la ocupación',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CancelInput' } } },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/BookingResponse' } },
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
    },
    '/api/v1/staff-blocks': {
      get: {
        tags: ['Agenda'],
        operationId: 'listStaffBlocks',
        summary: 'Lista bloqueos de instalaciones y entrenadores',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/StaffBlockListResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Agenda'],
        operationId: 'createStaffBlock',
        summary: 'Bloquea una instalación o entrenador (bookings:block)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/StaffBlockInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/StaffBlockResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '409': {
            description: 'Solapamiento con otro evento',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/staff-blocks/{id}': {
      delete: {
        tags: ['Agenda'],
        operationId: 'cancelStaffBlock',
        summary: 'Cancela un bloqueo y libera la ocupación',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/CancelResponse' } },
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
    },
    '/api/v1/calendar': {
      get: {
        tags: ['Agenda'],
        operationId: 'getCalendar',
        summary: 'Eventos del calendario (sesiones, reservas y bloqueos) filtrados por alcance',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'facilityId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'coachUserId', in: 'query', schema: { type: 'string' } },
          { name: 'memberId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'programId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          {
            name: 'kind',
            in: 'query',
            schema: { type: 'string', enum: ['session', 'booking', 'staff_block'] },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/CalendarResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/api/v1/sessions/{id}/attendance': {
      get: {
        tags: ['Agenda'],
        operationId: 'listSessionAttendance',
        summary: 'Registros de asistencia de una sesión',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AttendanceListResponse' },
              },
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
      post: {
        tags: ['Agenda'],
        operationId: 'markAttendance',
        summary:
          'Marca o actualiza la asistencia de un miembro (entrenador de la sesión o classes:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/AttendanceInput' } },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/AttendanceResponse' } },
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
    },
    '/api/v1/invoices/{id}/checkout': {
      post: {
        tags: ['Facturación'],
        operationId: 'startInvoiceCheckout',
        summary: 'Inicia un pago en línea por el saldo total de la factura (invoices:pay)',
        description:
          'Devuelve la URL firmada del checkout de Wompi y registra una transacción en estado created. Si la pasarela no está configurada responde 503.',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '201': {
            description: 'Checkout creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/CheckoutResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
          '404': {
            description: 'Factura no encontrada o fuera de alcance',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '409': {
            description: 'La factura no admite pago en línea',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
          '503': {
            description: 'Pasarela de pagos no configurada',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/expenses': {
      get: {
        tags: ['Finanzas'],
        operationId: 'listExpenses',
        summary: 'Lista gastos del club con filtros y paginación (expenses:view)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
          {
            name: 'category',
            in: 'query',
            schema: {
              type: 'string',
              enum: [
                'facilities',
                'maintenance',
                'utilities',
                'equipment',
                'coaching',
                'marketing',
                'administration',
                'events',
                'other',
              ],
            },
          },
          {
            name: 'paymentMethod',
            in: 'query',
            schema: { type: 'string', enum: ['cash', 'bank_transfer', 'card', 'other'] },
          },
          { name: 'q', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ExpenseListResponse' } },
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
      post: {
        tags: ['Finanzas'],
        operationId: 'createExpense',
        summary: 'Registra un gasto del club (expenses:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ExpenseInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ExpenseResponse' } },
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
    '/api/v1/expenses/{id}': {
      get: {
        tags: ['Finanzas'],
        operationId: 'getExpense',
        summary: 'Detalle de un gasto (expenses:view)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ExpenseResponse' } },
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
        tags: ['Finanzas'],
        operationId: 'updateExpense',
        summary: 'Actualiza un gasto (expenses:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ExpenseInput' } },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ExpenseResponse' } },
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
          '422': {
            description: 'Validación fallida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
      delete: {
        tags: ['Finanzas'],
        operationId: 'deleteExpense',
        summary: 'Elimina un gasto y su comprobante (expenses:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ExpenseDeleteResponse' },
              },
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
    },
    '/api/v1/reports/summary': {
      get: {
        tags: ['Finanzas'],
        operationId: 'getFinancialSummary',
        summary:
          'Resumen financiero: facturado, recaudado, gastos, flujo neto y cartera (reports:view)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ReportSummaryResponse' },
              },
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
    '/api/v1/reports/income': {
      get: {
        tags: ['Finanzas'],
        operationId: 'getIncomeReport',
        summary: 'Ingresos por período, tipo de cargo y método de pago (finanzas o administración)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
          {
            name: 'groupBy',
            in: 'query',
            schema: { type: 'string', enum: ['day', 'week', 'month'] },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ReportIncomeResponse' } },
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
    '/api/v1/reports/receivables': {
      get: {
        tags: ['Finanzas'],
        operationId: 'getReceivablesReport',
        summary: 'Cartera pendiente con tramos de antigüedad (finanzas o administración)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [{ name: 'asOf', in: 'query', schema: { type: 'string', format: 'date' } }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ReportReceivablesResponse' },
              },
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
    '/api/v1/reports/expenses': {
      get: {
        tags: ['Finanzas'],
        operationId: 'getExpensesReport',
        summary: 'Gastos por categoría, método de pago y período (finanzas o administración)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
          {
            name: 'groupBy',
            in: 'query',
            schema: { type: 'string', enum: ['day', 'week', 'month'] },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ReportExpensesResponse' },
              },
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
    '/api/v1/reports/export': {
      get: {
        tags: ['Finanzas'],
        operationId: 'exportReportCsv',
        summary:
          'Exporta facturas, pagos, gastos o cartera en CSV UTF-8 (finanzas o administración)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          {
            name: 'type',
            in: 'query',
            required: true,
            schema: { type: 'string', enum: ['invoices', 'payments', 'expenses', 'receivables'] },
          },
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'asOf', in: 'query', schema: { type: 'string', format: 'date' } },
        ],
        responses: {
          '200': {
            description: 'Archivo CSV con BOM UTF-8',
            content: { 'text/csv': { schema: { type: 'string' } } },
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
    '/api/v1/reports/summary.pdf': {
      get: {
        tags: ['Finanzas'],
        operationId: 'exportSummaryPdf',
        summary: 'Reporte financiero resumido en PDF (finanzas o administración)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
        ],
        responses: {
          '200': {
            description: 'Documento PDF',
            content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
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
    '/api/v1/dashboard': {
      get: {
        tags: ['Finanzas'],
        operationId: 'getDashboard',
        summary: 'Resumen del panel adaptado a los roles y permisos del usuario',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/DashboardResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/api/v1/system/status': {
      get: {
        tags: ['Sistema'],
        operationId: 'getSystemStatus',
        summary:
          'Estado operativo para administradores: cola de trabajos y fallidos recientes, entregas, webhooks de Wompi, proveedores e infraestructura (settings:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SystemStatusResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
    },
    '/api/v1/notifications': {
      get: {
        tags: ['Notificaciones'],
        operationId: 'listNotifications',
        summary:
          'Bandeja del usuario autenticado (más recientes primero) con contador de no leídas',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
          {
            name: 'unread',
            in: 'query',
            schema: { type: 'string', enum: ['1', 'true'] },
            description: 'Solo notificaciones sin leer',
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/NotificationListResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/api/v1/notifications/unread-count': {
      get: {
        tags: ['Notificaciones'],
        operationId: 'getUnreadNotificationCount',
        summary: 'Contador de notificaciones sin leer (para la campana)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UnreadCountResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/api/v1/notifications/read-all': {
      post: {
        tags: ['Notificaciones'],
        operationId: 'markAllNotificationsRead',
        summary: 'Marca todas las notificaciones del usuario como leídas',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ReadAllResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
        },
      },
    },
    '/api/v1/notifications/{id}/read': {
      post: {
        tags: ['Notificaciones'],
        operationId: 'markNotificationRead',
        summary: 'Marca una notificación propia como leída (idempotente)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/NotificationResponse' } },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '404': {
            description: 'No encontrado o fuera de alcance',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApiErrorResponse' } },
            },
          },
        },
      },
    },
    '/api/v1/notification-preferences': {
      get: {
        tags: ['Notificaciones'],
        operationId: 'getNotificationPreferences',
        summary: 'Matriz efectiva de preferencias del usuario (notifications:manage_own)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/NotificationPreferencesResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      put: {
        tags: ['Notificaciones'],
        operationId: 'updateNotificationPreferences',
        summary:
          'Actualiza preferencias/consentimiento del usuario (canales no esenciales y opt-in WhatsApp/SMS)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/NotificationPreferencesInput' },
            },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/NotificationPreferencesResponse' },
              },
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
    '/api/v1/announcements': {
      get: {
        tags: ['Notificaciones'],
        operationId: 'listAnnouncements',
        summary: 'Historial de anuncios del club (announcements:send)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AnnouncementListResponse' },
              },
            },
          },
          '401': { $ref: '#/components/responses/Unauthorized' },
          '403': { $ref: '#/components/responses/Forbidden' },
        },
      },
      post: {
        tags: ['Notificaciones'],
        operationId: 'createAnnouncement',
        summary: 'Crea un borrador de anuncio (announcements:send)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/AnnouncementInput' } },
          },
        },
        responses: {
          '201': {
            description: 'Creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/AnnouncementResponse' } },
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
    '/api/v1/announcements/preview': {
      post: {
        tags: ['Notificaciones'],
        operationId: 'previewAnnouncementAudience',
        summary: 'Resuelve una audiencia a cantidad de destinatarios y nombres de ejemplo',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/AnnouncementAudienceInput' },
            },
          },
        },
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AnnouncementPreviewResponse' },
              },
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
    '/api/v1/announcements/{id}/send': {
      post: {
        tags: ['Notificaciones'],
        operationId: 'sendAnnouncement',
        summary:
          'Envía un borrador: crea notificaciones y entregas por destinatario y audita el envío',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AnnouncementSendResponse' },
              },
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
          '409': {
            description: 'Conflicto con el estado actual del recurso',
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
    '/api/v1/notification-deliveries': {
      get: {
        tags: ['Notificaciones'],
        operationId: 'listNotificationDeliveries',
        summary:
          'Registro de entregas por canal/estado con contadores y estado de proveedores (settings:manage)',
        security: [{ cookieAuth: [] }, { bearerAuth: [] }],
        parameters: [
          ...[
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 100 },
            },
          ],
          {
            name: 'channel',
            in: 'query',
            schema: { type: 'string', enum: ['in_app', 'email', 'whatsapp', 'sms'] },
          },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['queued', 'sent', 'failed', 'skipped', 'dead'] },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/NotificationDeliveryLogResponse' },
              },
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
      MembershipPlan: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          name: {
            type: 'string',
          },
          priceCents: {
            type: 'integer',
          },
          currency: {
            type: 'string',
          },
          billingPeriod: {
            type: 'string',
            enum: ['monthly', 'annual'],
          },
          joiningFeeCents: {
            type: 'integer',
          },
          gracePeriodDays: {
            type: ['integer', 'null'],
          },
          active: {
            type: 'boolean',
          },
        },
      },
      MembershipPlanInput: {
        type: 'object',
        required: ['name', 'priceCents'],
        properties: {
          name: {
            type: 'string',
          },
          description: {
            type: ['string', 'null'],
          },
          priceCents: {
            type: 'integer',
            minimum: 0,
          },
          billingPeriod: {
            type: 'string',
            enum: ['monthly', 'annual'],
          },
          joiningFeeCents: {
            type: 'integer',
            minimum: 0,
          },
          gracePeriodDays: {
            type: ['integer', 'null'],
            minimum: 0,
            maximum: 90,
          },
          active: {
            type: 'boolean',
          },
        },
      },
      MembershipPlanResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              plan: {
                $ref: '#/components/schemas/MembershipPlan',
              },
            },
          },
        },
      },
      MembershipPlanListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/MembershipPlan',
                },
              },
            },
          },
          meta: {
            type: 'object',
          },
        },
      },
      Discount: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          name: {
            type: 'string',
          },
          reason: {
            type: 'string',
          },
          type: {
            type: 'string',
            enum: ['percentage', 'fixed'],
          },
          value: {
            type: 'integer',
          },
          scope: {
            type: 'string',
            enum: ['membership_plan', 'program', 'one_off'],
          },
          planId: {
            type: ['string', 'null'],
            format: 'uuid',
          },
          category: {
            type: 'string',
            enum: ['promo', 'scholarship', 'other'],
          },
          active: {
            type: 'boolean',
          },
        },
      },
      DiscountInput: {
        type: 'object',
        required: ['name', 'reason', 'type', 'value'],
        properties: {
          name: {
            type: 'string',
          },
          reason: {
            type: 'string',
          },
          type: {
            type: 'string',
            enum: ['percentage', 'fixed'],
          },
          value: {
            type: 'integer',
            description: 'Basis points (100 = 1 %) for percentage; minor units for fixed',
          },
          scope: {
            type: 'string',
            enum: ['membership_plan', 'program', 'one_off'],
          },
          planId: {
            type: ['string', 'null'],
            format: 'uuid',
          },
          category: {
            type: 'string',
            enum: ['promo', 'scholarship', 'other'],
          },
          active: {
            type: 'boolean',
          },
        },
      },
      DiscountResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              discount: {
                $ref: '#/components/schemas/Discount',
              },
            },
          },
        },
      },
      DiscountListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Discount',
                },
              },
            },
          },
        },
      },
      Subscription: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          planId: {
            type: 'string',
            format: 'uuid',
          },
          startDate: {
            type: 'string',
            format: 'date',
          },
          endDate: {
            type: ['string', 'null'],
            format: 'date',
          },
          billingDay: {
            type: 'integer',
          },
          status: {
            type: 'string',
            enum: ['pending', 'active', 'grace', 'suspended', 'cancelled', 'expired'],
          },
          nextInvoiceDate: {
            type: 'string',
            format: 'date',
          },
          discounts: {
            type: 'array',
            items: {
              type: 'object',
            },
          },
        },
      },
      SubscriptionInput: {
        type: 'object',
        required: ['memberId', 'planId', 'startDate'],
        properties: {
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          planId: {
            type: 'string',
            format: 'uuid',
          },
          startDate: {
            type: 'string',
            format: 'date',
          },
          endDate: {
            type: ['string', 'null'],
            format: 'date',
          },
          billingDay: {
            type: 'integer',
            minimum: 1,
            maximum: 31,
          },
          nextInvoiceDate: {
            type: 'string',
            format: 'date',
          },
        },
      },
      SubscriptionUpdateInput: {
        type: 'object',
        properties: {
          planId: {
            type: 'string',
            format: 'uuid',
          },
          startDate: {
            type: 'string',
            format: 'date',
          },
          endDate: {
            type: ['string', 'null'],
            format: 'date',
          },
          billingDay: {
            type: 'integer',
            minimum: 1,
            maximum: 31,
          },
          status: {
            type: 'string',
          },
          nextInvoiceDate: {
            type: 'string',
            format: 'date',
          },
        },
      },
      AttachDiscountInput: {
        type: 'object',
        required: ['discountId'],
        properties: {
          discountId: {
            type: 'string',
            format: 'uuid',
          },
        },
      },
      SubscriptionResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              subscription: {
                $ref: '#/components/schemas/Subscription',
              },
            },
          },
        },
      },
      SubscriptionListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Subscription',
                },
              },
            },
          },
          meta: {
            type: 'object',
          },
        },
      },
      Charge: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          type: {
            type: 'string',
          },
          description: {
            type: 'string',
          },
          amountCents: {
            type: 'integer',
          },
          discountCents: {
            type: 'integer',
          },
          dueDate: {
            type: 'string',
            format: 'date',
          },
          status: {
            type: 'string',
            enum: ['open', 'invoiced', 'cancelled'],
          },
          dedupeKey: {
            type: ['string', 'null'],
          },
        },
      },
      ChargeInput: {
        type: 'object',
        required: ['memberId', 'type', 'description', 'amountCents', 'dueDate'],
        properties: {
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          type: {
            type: 'string',
            enum: [
              'membership',
              'class_tuition',
              'private_lesson',
              'facility_fee',
              'one_off',
              'registration',
            ],
          },
          description: {
            type: 'string',
          },
          amountCents: {
            type: 'integer',
            minimum: 1,
          },
          discountCents: {
            type: 'integer',
            minimum: 0,
          },
          dueDate: {
            type: 'string',
            format: 'date',
          },
          sourceType: {
            type: ['string', 'null'],
          },
          sourceId: {
            type: ['string', 'null'],
            format: 'uuid',
          },
          dedupeKey: {
            type: ['string', 'null'],
          },
        },
      },
      ChargeResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              charge: {
                $ref: '#/components/schemas/Charge',
              },
            },
          },
        },
      },
      ChargeListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Charge',
                },
              },
            },
          },
          meta: {
            type: 'object',
          },
        },
      },
      Invoice: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          number: {
            type: 'string',
          },
          issueDate: {
            type: 'string',
            format: 'date',
          },
          dueDate: {
            type: 'string',
            format: 'date',
          },
          status: {
            type: 'string',
            enum: ['draft', 'issued', 'partially_paid', 'paid', 'overdue', 'void'],
          },
          subtotalCents: {
            type: 'integer',
          },
          discountCents: {
            type: 'integer',
          },
          totalCents: {
            type: 'integer',
          },
          balanceCents: {
            type: 'integer',
          },
          lines: {
            type: 'array',
            items: {
              type: 'object',
            },
          },
          payments: {
            type: 'array',
            items: {
              type: 'object',
            },
          },
        },
      },
      InvoiceInput: {
        type: 'object',
        required: ['memberId'],
        properties: {
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          chargeIds: {
            type: 'array',
            items: {
              type: 'string',
              format: 'uuid',
            },
          },
          issueDate: {
            type: 'string',
            format: 'date',
          },
          dueDate: {
            type: 'string',
            format: 'date',
          },
          asDraft: {
            type: 'boolean',
          },
        },
      },
      InvoiceResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              invoice: {
                $ref: '#/components/schemas/Invoice',
              },
            },
          },
        },
      },
      InvoiceListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Invoice',
                },
              },
            },
          },
          meta: {
            type: 'object',
          },
        },
      },
      VoidInput: {
        type: 'object',
        required: ['reason'],
        properties: {
          reason: {
            type: 'string',
            minLength: 2,
            maxLength: 300,
          },
        },
      },
      VoidPaymentInput: {
        type: 'object',
        properties: {
          reason: {
            type: ['string', 'null'],
            maxLength: 300,
          },
        },
      },
      Payment: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          invoiceId: {
            type: ['string', 'null'],
            format: 'uuid',
          },
          method: {
            type: 'string',
            enum: ['cash', 'bank_transfer', 'wompi'],
          },
          status: {
            type: 'string',
            enum: ['pending', 'confirmed', 'failed', 'void'],
          },
          amountCents: {
            type: 'integer',
          },
          receiptNumber: {
            type: ['string', 'null'],
          },
          reference: {
            type: ['string', 'null'],
          },
          allocations: {
            type: 'array',
            items: {
              type: 'object',
            },
          },
          creditCents: {
            type: 'integer',
          },
        },
      },
      PaymentInput: {
        type: 'object',
        required: ['amountCents', 'method'],
        properties: {
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          invoiceId: {
            type: 'string',
            format: 'uuid',
          },
          amountCents: {
            type: 'integer',
            minimum: 1,
          },
          method: {
            type: 'string',
            enum: ['cash', 'bank_transfer'],
          },
          reference: {
            type: ['string', 'null'],
          },
          notes: {
            type: ['string', 'null'],
          },
        },
      },
      PaymentResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              payment: {
                $ref: '#/components/schemas/Payment',
              },
            },
          },
        },
      },
      PaymentListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Payment',
                },
              },
            },
          },
          meta: {
            type: 'object',
          },
        },
      },
      StatementResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              statement: {
                type: 'object',
              },
            },
          },
        },
      },
      BillingRunInput: {
        type: 'object',
        properties: {
          asOfDate: {
            type: 'string',
            format: 'date',
          },
        },
      },
      BillingRun: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          trigger: {
            type: 'string',
            enum: ['manual', 'scheduled'],
          },
          status: {
            type: 'string',
            enum: ['completed', 'failed'],
          },
          asOfDate: {
            type: 'string',
            format: 'date',
          },
          invoicesCreatedCount: {
            type: 'integer',
          },
          totalBilledCents: {
            type: 'integer',
          },
          result: {
            type: ['object', 'null'],
          },
        },
      },
      BillingRunResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              run: {
                $ref: '#/components/schemas/BillingRun',
              },
            },
          },
        },
      },
      BillingRunListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/BillingRun',
                },
              },
            },
          },
        },
      },
      BillingPreviewResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              preview: {
                type: 'object',
              },
            },
          },
        },
      },
      SubscriptionStatusResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              result: {
                type: 'object',
              },
            },
          },
        },
      },
      Facility: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          name: {
            type: 'string',
          },
          sportKey: {
            type: 'string',
          },
          facilityType: {
            type: 'string',
          },
          surface: {
            type: ['string', 'null'],
          },
          indoor: {
            type: 'boolean',
          },
          hourlyFeeCents: {
            type: 'integer',
          },
          active: {
            type: 'boolean',
          },
        },
      },
      FacilityInput: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
          },
          facilityType: {
            type: 'string',
            enum: ['court', 'field', 'track', 'room', 'other'],
          },
          surface: {
            type: ['string', 'null'],
          },
          indoor: {
            type: 'boolean',
          },
          hourlyFeeCents: {
            type: 'integer',
            minimum: 0,
          },
          active: {
            type: 'boolean',
          },
          notes: {
            type: ['string', 'null'],
          },
        },
      },
      FacilityResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              facility: {
                $ref: '#/components/schemas/Facility',
              },
            },
          },
        },
      },
      FacilityListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Facility',
                },
              },
            },
          },
        },
      },
      Program: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          kind: {
            type: 'string',
            enum: [
              'group_class',
              'clinic',
              'camp',
              'event',
              'private_lesson',
              'facility_reservation',
            ],
          },
          name: {
            type: 'string',
          },
          capacity: {
            type: ['integer', 'null'],
          },
          priceCents: {
            type: 'integer',
          },
          billingCadence: {
            type: 'string',
            enum: ['one_time', 'monthly', 'term', 'package'],
          },
          startDate: {
            type: 'string',
            format: 'date',
          },
          endDate: {
            type: ['string', 'null'],
            format: 'date',
          },
          active: {
            type: 'boolean',
          },
        },
      },
      ProgramInput: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
          },
          name: {
            type: 'string',
          },
          description: {
            type: ['string', 'null'],
          },
          facilityId: {
            type: ['string', 'null'],
            format: 'uuid',
          },
          coachUserId: {
            type: ['string', 'null'],
          },
          capacity: {
            type: ['integer', 'null'],
          },
          priceCents: {
            type: 'integer',
            minimum: 0,
          },
          billingCadence: {
            type: 'string',
          },
          startDate: {
            type: 'string',
            format: 'date',
          },
          endDate: {
            type: ['string', 'null'],
            format: 'date',
          },
          recurrenceWeekday: {
            type: ['integer', 'null'],
            minimum: 0,
            maximum: 6,
          },
          startTime: {
            type: ['string', 'null'],
          },
          endTime: {
            type: ['string', 'null'],
          },
          waitlistEnabled: {
            type: 'boolean',
          },
          active: {
            type: 'boolean',
          },
        },
      },
      ProgramResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              program: {
                $ref: '#/components/schemas/Program',
              },
            },
          },
        },
      },
      ProgramListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Program',
                },
              },
            },
          },
          meta: {
            type: 'object',
          },
        },
      },
      Session: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          programId: {
            type: 'string',
            format: 'uuid',
          },
          startsAt: {
            type: 'string',
            format: 'date-time',
          },
          endsAt: {
            type: 'string',
            format: 'date-time',
          },
          status: {
            type: 'string',
            enum: ['scheduled', 'cancelled', 'completed'],
          },
        },
      },
      SessionListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Session',
                },
              },
            },
          },
        },
      },
      Enrollment: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          programId: {
            type: 'string',
            format: 'uuid',
          },
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          status: {
            type: 'string',
            enum: ['active', 'cancelled', 'completed'],
          },
          priceCents: {
            type: 'integer',
          },
        },
      },
      EnrollInput: {
        type: 'object',
        properties: {
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          overrideReason: {
            type: ['string', 'null'],
          },
        },
      },
      EnrollmentResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              enrollment: {
                $ref: '#/components/schemas/Enrollment',
              },
            },
          },
        },
      },
      EnrollmentListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Enrollment',
                },
              },
            },
          },
        },
      },
      WaitlistEntry: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          programId: {
            type: 'string',
            format: 'uuid',
          },
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          position: {
            type: 'integer',
          },
          status: {
            type: 'string',
            enum: ['waiting', 'offered', 'accepted', 'expired', 'cancelled'],
          },
          offerExpiresAt: {
            type: ['string', 'null'],
            format: 'date-time',
          },
        },
      },
      WaitlistJoinInput: {
        type: 'object',
        properties: {
          memberId: {
            type: 'string',
            format: 'uuid',
          },
        },
      },
      WaitlistEntryResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              entry: {
                $ref: '#/components/schemas/WaitlistEntry',
              },
            },
          },
        },
      },
      WaitlistListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/WaitlistEntry',
                },
              },
            },
          },
        },
      },
      CancelInput: {
        type: 'object',
        properties: {
          reason: {
            type: ['string', 'null'],
          },
          overrideReason: {
            type: ['string', 'null'],
          },
        },
      },
      Booking: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          kind: {
            type: 'string',
            enum: ['private_lesson', 'facility_reservation'],
          },
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          facilityId: {
            type: 'string',
            format: 'uuid',
          },
          startsAt: {
            type: 'string',
            format: 'date-time',
          },
          endsAt: {
            type: 'string',
            format: 'date-time',
          },
          status: {
            type: 'string',
            enum: ['scheduled', 'cancelled', 'completed', 'no_show'],
          },
          priceCents: {
            type: 'integer',
          },
          lateCancellation: {
            type: 'boolean',
          },
        },
      },
      BookingInput: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['private_lesson', 'facility_reservation'],
          },
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          programId: {
            type: 'string',
            format: 'uuid',
          },
          facilityId: {
            type: 'string',
            format: 'uuid',
          },
          coachUserId: {
            type: ['string', 'null'],
          },
          startsAt: {
            type: 'string',
            format: 'date-time',
          },
          durationMinutes: {
            type: 'integer',
            minimum: 15,
            maximum: 480,
          },
          notes: {
            type: ['string', 'null'],
          },
          overrideReason: {
            type: ['string', 'null'],
          },
        },
      },
      BookingResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              booking: {
                $ref: '#/components/schemas/Booking',
              },
            },
          },
        },
      },
      BookingListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/Booking',
                },
              },
            },
          },
          meta: {
            type: 'object',
          },
        },
      },
      StaffBlock: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid',
          },
          resourceType: {
            type: 'string',
            enum: ['facility', 'coach'],
          },
          resourceId: {
            type: 'string',
          },
          startsAt: {
            type: 'string',
            format: 'date-time',
          },
          endsAt: {
            type: 'string',
            format: 'date-time',
          },
          reason: {
            type: 'string',
          },
        },
      },
      StaffBlockInput: {
        type: 'object',
        properties: {
          resourceType: {
            type: 'string',
            enum: ['facility', 'coach'],
          },
          resourceId: {
            type: 'string',
          },
          startsAt: {
            type: 'string',
            format: 'date-time',
          },
          endsAt: {
            type: 'string',
            format: 'date-time',
          },
          reason: {
            type: 'string',
          },
        },
      },
      StaffBlockResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              block: {
                $ref: '#/components/schemas/StaffBlock',
              },
            },
          },
        },
      },
      StaffBlockListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  $ref: '#/components/schemas/StaffBlock',
                },
              },
            },
          },
        },
      },
      CancelResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              cancelled: {
                type: 'boolean',
              },
            },
          },
        },
      },
      CalendarResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              from: {
                type: 'string',
                format: 'date',
              },
              to: {
                type: 'string',
                format: 'date',
              },
              events: {
                type: 'array',
                items: {
                  type: 'object',
                },
              },
            },
          },
        },
      },
      AttendanceInput: {
        type: 'object',
        properties: {
          memberId: {
            type: 'string',
            format: 'uuid',
          },
          status: {
            type: 'string',
            enum: ['present', 'absent', 'late'],
          },
        },
      },
      AttendanceResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              attendance: {
                type: 'object',
              },
            },
          },
        },
      },
      AttendanceListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                },
              },
            },
          },
        },
      },
      CheckoutResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              checkoutUrl: { type: 'string', format: 'uri' },
              transaction: { type: 'object' },
            },
          },
        },
      },
      Expense: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          category: { type: 'string' },
          vendor: { type: 'string' },
          description: { type: 'string' },
          amountCents: { type: 'integer' },
          currency: { type: 'string' },
          expenseDate: { type: 'string', format: 'date' },
          paymentMethod: { type: 'string' },
          reference: { type: ['string', 'null'] },
          notes: { type: ['string', 'null'] },
          attachmentId: { type: ['string', 'null'], format: 'uuid' },
          attachmentFileName: { type: ['string', 'null'] },
          createdByName: { type: ['string', 'null'] },
          createdByUserId: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      ExpenseInput: {
        type: 'object',
        required: ['vendor', 'description', 'amountCents', 'expenseDate'],
        properties: {
          category: {
            type: 'string',
            enum: [
              'facilities',
              'maintenance',
              'utilities',
              'equipment',
              'coaching',
              'marketing',
              'administration',
              'events',
              'other',
            ],
          },
          vendor: { type: 'string', maxLength: 120 },
          description: { type: 'string', maxLength: 300 },
          amountCents: { type: 'integer', minimum: 1 },
          expenseDate: { type: 'string', format: 'date' },
          paymentMethod: { type: 'string', enum: ['cash', 'bank_transfer', 'card', 'other'] },
          reference: { type: ['string', 'null'], maxLength: 120 },
          notes: { type: ['string', 'null'], maxLength: 600 },
          attachmentId: { type: ['string', 'null'], format: 'uuid' },
        },
      },
      ExpenseResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: { expense: { $ref: '#/components/schemas/Expense' } },
          },
        },
      },
      ExpenseListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: { type: 'array', items: { $ref: '#/components/schemas/Expense' } },
            },
          },
          meta: { type: 'object' },
        },
      },
      ExpenseDeleteResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              deleted: { type: 'boolean' },
              expenseId: { type: 'string', format: 'uuid' },
            },
          },
        },
      },
      ReportSummaryResponse: {
        type: 'object',
        properties: { data: { type: 'object', properties: { summary: { type: 'object' } } } },
      },
      ReportIncomeResponse: {
        type: 'object',
        properties: { data: { type: 'object', properties: { report: { type: 'object' } } } },
      },
      ReportReceivablesResponse: {
        type: 'object',
        properties: { data: { type: 'object', properties: { report: { type: 'object' } } } },
      },
      ReportExpensesResponse: {
        type: 'object',
        properties: { data: { type: 'object', properties: { report: { type: 'object' } } } },
      },
      DashboardResponse: {
        type: 'object',
        properties: { data: { type: 'object', properties: { dashboard: { type: 'object' } } } },
      },
      SystemStatusResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              status: {
                type: 'object',
                properties: {
                  generatedAt: { type: 'string', format: 'date-time' },
                  jobs: {
                    type: 'object',
                    properties: {
                      total: { type: 'integer' },
                      counts: { type: 'object' },
                      oldestQueuedAt: { type: ['string', 'null'], format: 'date-time' },
                      recentFailed: { type: 'array', items: { type: 'object' } },
                    },
                  },
                  deliveries: { type: 'object' },
                  webhooks: { type: 'object' },
                  providers: { type: 'object' },
                  infrastructure: { type: 'object' },
                },
              },
            },
          },
        },
      },
      Notification: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          userId: { type: 'string' },
          eventKey: { type: 'string' },
          category: {
            type: 'string',
            enum: ['account', 'billing', 'scheduling', 'waitlist', 'announcements'],
          },
          title: { type: 'string' },
          body: { type: 'string' },
          data: { type: 'object' },
          readAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      NotificationResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: { notification: { $ref: '#/components/schemas/Notification' } },
          },
        },
      },
      NotificationListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: { type: 'array', items: { $ref: '#/components/schemas/Notification' } },
              unreadCount: { type: 'integer' },
            },
          },
          meta: { type: 'object' },
        },
      },
      UnreadCountResponse: {
        type: 'object',
        properties: { data: { type: 'object', properties: { unreadCount: { type: 'integer' } } } },
      },
      ReadAllResponse: {
        type: 'object',
        properties: { data: { type: 'object', properties: { updated: { type: 'integer' } } } },
      },
      NotificationPreferenceEntry: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          channel: { type: 'string', enum: ['in_app', 'email', 'whatsapp', 'sms'] },
          enabled: { type: 'boolean' },
          editable: { type: 'boolean' },
        },
      },
      NotificationPreferencesResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              preferences: {
                type: 'array',
                items: { $ref: '#/components/schemas/NotificationPreferenceEntry' },
              },
            },
          },
        },
      },
      NotificationPreferencesInput: {
        type: 'object',
        required: ['preferences'],
        properties: {
          preferences: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              required: ['category', 'channel', 'enabled'],
              properties: {
                category: { type: 'string' },
                channel: { type: 'string', enum: ['in_app', 'email', 'whatsapp', 'sms'] },
                enabled: { type: 'boolean' },
              },
            },
          },
        },
      },
      AnnouncementAudience: {
        type: 'object',
        description:
          'Selectores OR-ed: todo el club, roles, programas (inscritos activos) o miembros específicos (con acudientes).',
        properties: {
          all: { type: 'boolean' },
          roles: { type: 'array', items: { type: 'string' } },
          programIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
          memberIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
        },
      },
      AnnouncementAudienceInput: {
        type: 'object',
        required: ['audience'],
        properties: { audience: { $ref: '#/components/schemas/AnnouncementAudience' } },
      },
      AnnouncementInput: {
        type: 'object',
        required: ['title', 'body', 'audience'],
        properties: {
          title: { type: 'string', minLength: 3, maxLength: 120 },
          body: { type: 'string', minLength: 3, maxLength: 2000 },
          audience: { $ref: '#/components/schemas/AnnouncementAudience' },
        },
      },
      Announcement: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizationId: { type: 'string', format: 'uuid' },
          title: { type: 'string' },
          body: { type: 'string' },
          audience: { $ref: '#/components/schemas/AnnouncementAudience' },
          status: { type: 'string', enum: ['draft', 'sending', 'sent'] },
          recipientCount: { type: 'integer' },
          createdByUserId: { type: ['string', 'null'] },
          createdByName: { type: ['string', 'null'] },
          sentAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      AnnouncementResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: { announcement: { $ref: '#/components/schemas/Announcement' } },
          },
        },
      },
      AnnouncementListResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: { type: 'array', items: { $ref: '#/components/schemas/Announcement' } },
            },
          },
          meta: { type: 'object' },
        },
      },
      AnnouncementPreviewResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              preview: {
                type: 'object',
                properties: {
                  recipientCount: { type: 'integer' },
                  sampleNames: { type: 'array', items: { type: 'string' } },
                },
              },
            },
          },
        },
      },
      AnnouncementSendResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              announcement: { $ref: '#/components/schemas/Announcement' },
              notify: { type: 'object' },
            },
          },
        },
      },
      NotificationDelivery: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          notificationId: { type: ['string', 'null'], format: 'uuid' },
          userId: { type: ['string', 'null'] },
          recipientName: { type: ['string', 'null'] },
          channel: { type: 'string', enum: ['in_app', 'email', 'whatsapp', 'sms'] },
          recipient: { type: 'string' },
          templateKey: { type: 'string' },
          locale: { type: 'string' },
          status: { type: 'string', enum: ['queued', 'sent', 'failed', 'skipped', 'dead'] },
          attempts: { type: 'integer' },
          maxAttempts: { type: 'integer' },
          lastError: { type: ['string', 'null'] },
          providerMessageId: { type: ['string', 'null'] },
          scheduledAt: { type: 'string', format: 'date-time' },
          sentAt: { type: ['string', 'null'], format: 'date-time' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      NotificationDeliveryLogResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: { $ref: '#/components/schemas/NotificationDelivery' },
              },
              counts: { type: 'object' },
              providers: { type: 'object' },
            },
          },
          meta: { type: 'object' },
        },
      },
    },
  },
} as const;
