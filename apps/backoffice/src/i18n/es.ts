/**
 * Centralized Spanish UI messages for the business shell and shared patterns.
 * Kept as plain typed constants to allow future i18n integration without an extra dependency.
 */
export const es = {
  brand: {
    name: "APOLLO",
    detail: "Backoffice",
    environment: "Entorno local",
    skipToContent: "Saltar al contenido",
    footer: "Plataforma en desarrollo · Entorno local · No apto para datos reales",
  },
  auth: {
    checking: "Verificando sesión y membresía…",
    redirectingToAccess: "Redirigiendo al punto de acceso…",
    bootstrapErrorTitle: "No se pudo verificar el acceso",
    bootstrapError:
      "No se pudo conectar con el servidor para validar la sesión. Reintenta sin recargar ni perder tu ruta.",
    membershipRequired: "Selecciona una membresía activa para continuar.",
    sessionExpired: "Tu sesión venció o fue cerrada. Inicia sesión nuevamente.",
    membershipLost: "La membresía activa dejó de estar disponible.",
    switchMembershipLabel: "Membresía activa",
    switchMembershipHelp: "Al cambiar de membresía se limpia la caché local de consultas.",
    switchMembershipTransientError:
      "No se pudo cambiar de membresía por un problema de conexión. Sigues en el perfil anterior.",
    logout: "Cerrar sesión",
    loggingOut: "Cerrando sesión…",
    logoutFailedTitle: "No se pudo confirmar el cierre de sesión",
    logoutFailed:
      "La sesión podría seguir abierta en el servidor. Comprueba tu conexión y reintenta cerrar sesión.",
    returnToWork: "Volver al trabajo",
    manageAccess: "Gestionar acceso y MFA",
    openBusinessShell: "Abrir espacio de negocio",
    allOperator: "Todo el operador",
    assignedScopeOnly: "Solo tus registros asignados",
    profileScopeDefault: "Según el perfil",
  },
  shell: {
    navigationLabel: "Navegación de negocio",
    toggleSidebarOpen: "Mostrar navegación lateral",
    toggleSidebarClose: "Ocultar navegación lateral",
    sidebarTitle: "Módulos",
    noVisibleSections: "Este perfil no tiene secciones de negocio habilitadas.",
    operatorLabel: "Operador",
    branchLabel: "Sucursal",
    profileLabel: "Perfil",
  },
  routes: {
    titleSuffix: "Apollo Backoffice",
    home: {
      title: "Inicio",
      eyebrow: "ESPACIO DE NEGOCIO",
      heading: "Inicio operativo",
      subtitle:
        "Contexto verificado de la sesión actual. Las métricas de negocio aparecerán cuando cada módulo esté integrado.",
      contextCardTitle: "Contexto de membresía activo",
      modulesTitle: "Secciones disponibles",
      inPreparationBadge: "En preparación",
      switchNotice: "Cambiaste de membresía: se vació la caché para aislar cada contexto.",
    },
    catalog: {
      title: "Catálogo",
      eyebrow: "CONFIGURACIÓN / CATÁLOGO",
      heading: "Catálogo",
      unavailableTitle: "Sección aún no disponible",
      unavailableDescription:
        "El módulo de catálogo y tarifas todavía está en construcción sobre su contrato de servidor.",
    },
    reservations: {
      title: "Reservaciones",
      eyebrow: "VENTA Y RESERVA / RESERVACIONES",
      heading: "Reservaciones",
      unavailableTitle: "Sección aún no disponible",
      unavailableDescription:
        "El módulo de reservaciones de traslados y excursiones todavía no está habilitado en esta interfaz.",
    },
    operations: {
      title: "Operaciones",
      eyebrow: "EJECUCIÓN / OPERACIONES",
      heading: "Operaciones",
      unavailableTitle: "Sección aún no disponible",
      unavailableDescription:
        "El tablero operativo de servicios, misiones y asignaciones todavía no está habilitado en esta interfaz.",
    },
    forbidden: {
      title: "Acceso denegado",
      heading: "Sin permiso para esta sección",
      description:
        "Tu membresía activa no incluye la capacidad necesaria para abrir esta vista. Los permisos siempre se validan en el servidor.",
      backHome: "Volver al inicio",
    },
    notFound: {
      title: "Página no encontrada",
      heading: "Ruta no disponible",
      description: "La ruta solicitada no existe en el espacio de negocio.",
      backHome: "Volver al inicio",
    },
  },
  patterns: {
    table: {
      defaultLoading: "Cargando registros…",
      defaultError: "No se pudo cargar el listado.",
      scrollRegionDefault: "Tabla de registros desplazable",
      previousPage: "Página anterior",
      nextPage: "Página siguiente",
      pageLabel: (page: number) => `Página ${page}`,
      totalLabel: (total: number, itemLabel: string) => `${total} ${itemLabel}`,
    },
    filters: {
      searchLabel: "Buscar",
      searchPlaceholder: "Buscar por código o nombre",
      apply: "Aplicar filtros",
      clear: "Limpiar filtros",
      activeSummary: (count: number) =>
        count === 1 ? "1 filtro activo en la URL" : `${count} filtros activos en la URL`,
    },
    form: {
      submit: "Guardar cambios",
      submitting: "Guardando…",
      validationSummary: "Revisa los errores señalados junto a cada campo.",
      uncertainTitle: "Resultado incierto en el envío anterior",
      uncertainDescription:
        "No pudimos confirmar si el servidor guardó la operación anterior. Reintenta exactamente el mismo envío o descarta el intento solo después de verificar si se guardó.",
      uncertainBlockedEdit:
        "Editaste los datos después de un envío con resultado incierto. No se envió el cambio nuevo para evitar duplicados: reintenta el envío original o descarta el intento anterior tras comprobar si se guardó.",
      uncertainRetryOriginal: "Reintentar envío original",
      uncertainDiscard: "Descartar intento anterior",
      savedNotice: "Cambios guardados correctamente.",
    },
    conflict: {
      title: "Conflicto de revisión (409)",
      description:
        "Otro usuario o proceso actualizó este registro mientras lo editabas. Tus cambios siguen en el formulario para que no pierdas lo escrito.",
      revisionDetail: (expected: number, current?: number) =>
        current !== undefined
          ? `Tu edición partía de la revisión ${expected}; la versión vigente en el servidor es ${current}.`
          : `Tu edición partía de la revisión ${expected}.`,
      reloadAction: "Cargar versión actual",
      dismissAction: "Seguir editando",
    },
    dialog: {
      defaultConfirm: "Confirmar",
      defaultCancel: "Cancelar",
      defaultPending: "Procesando…",
    },
  },
} as const;
