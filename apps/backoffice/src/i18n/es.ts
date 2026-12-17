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
    checking: "Verificando sesión y perfil…",
    redirectingToAccess: "Redirigiendo al punto de acceso…",
    bootstrapErrorTitle: "No se pudo verificar el acceso",
    bootstrapError:
      "No se pudo conectar con el servidor para validar la sesión. Reintenta sin recargar ni perder tu ruta.",
    membershipRequired: "Selecciona un perfil activo para continuar.",
    sessionExpired: "Tu sesión venció o fue cerrada. Inicia sesión nuevamente.",
    membershipLost: "El perfil activo dejó de estar disponible.",
    switchMembershipLabel: "Perfil",
    switchMembershipHelp: "Al cambiar de perfil se limpia la caché local de consultas.",
    switchMembershipTransientError:
      "No se pudo cambiar de perfil por un problema de conexión. Sigues en el perfil anterior.",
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
      contextCardTitle: "Perfil operativo activo",
      modulesTitle: "Secciones disponibles",
      inPreparationBadge: "En preparación",
      switchNotice: "Cambiaste de perfil: se vació la caché para aislar cada contexto.",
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
        "Tu perfil activo no incluye el permiso necesario para abrir esta vista. Los permisos siempre se validan en el servidor.",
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
      ariaLabel: "Filtros del listado",
      searchLabel: "Buscar",
      searchPlaceholder: "Buscar por código o nombre",
      statusLabel: "Estado",
      statusAll: "Todos",
      statusActive: "Activos",
      statusInactive: "Inactivos",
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
      title: "El registro cambió mientras lo editabas",
      description:
        "Otro usuario o proceso actualizó este registro mientras lo editabas. Tus cambios siguen en el formulario; cargar la última versión del servidor descartará lo escrito.",
      revisionDetail: (expected: number, current?: number) =>
        current !== undefined
          ? `Tu edición partía de la revisión ${expected}; la versión vigente en el servidor es ${current}.`
          : `Tu edición partía de la revisión ${expected}.`,
      fieldColumn: "Campo",
      serverColumn: "Última versión del servidor",
      draftColumn: "Tu borrador actual",
      comparisonLoading: "Consultando la versión actual del servidor para comparar…",
      comparisonUnavailable:
        "No se pudo consultar la comparación con el servidor; al recargar se descartará lo escrito.",
      reloadAction: "Descartar lo escrito y cargar última versión",
      dismissAction: "Seguir editando",
    },
    dialog: {
      defaultConfirm: "Confirmar",
      defaultCancel: "Cancelar",
      defaultPending: "Procesando…",
    },
    unsavedChanges: {
      title: "Cambios sin guardar",
      description:
        "Tienes cambios sin guardar en el formulario abierto. Si sales o cambias ahora, se perderán.",
      confirmLeave: "Salir y descartar",
      cancelStay: "Seguir editando",
    },
  },
  catalog: {
    eyebrow: "CONFIGURACIÓN / CATÁLOGO",
    heading: "Catálogo operativo",
    subtitle: "Zonas y lugares operativos para traslados y excursiones.",
    tabsLabel: "Apartados del catálogo",
    readOnlyNotice:
      "Tu perfil tiene acceso de solo lectura al catálogo. Para crear o modificar registros se requiere el permiso de gestión de configuración.",
    tabs: {
      zonas: "Zonas",
      lugares: "Lugares",
    },
    statuses: {
      all: "Todos",
      active: "Activos",
      inactive: "Inactivos",
    },
    actions: {
      createZone: "Nueva zona",
      createPlace: "Nuevo lugar",
      edit: "Editar",
      assignZone: "Asignar zona",
      activate: "Activar",
      deactivate: "Desactivar",
      history: "Historial",
      cancelForm: "Cancelar",
      save: "Guardar",
      saveZoneAssignment: "Guardar asignación de zona",
      closeHistory: "Cerrar historial",
      openExisting: "Abrir registro existente",
      retry: "Reintentar",
      dismiss: "Cerrar",
    },
    filters: {
      searchPlaceholder: "Buscar por nombre o código…",
      typeLabel: "Tipo de lugar",
      zoneLabel: "Zona",
      allTypes: "Todos los tipos",
      allZones: "Todas las zonas",
    },
    zones: {
      tableTitle: "Listado de zonas",
      tableCaption: "Zonas operativas registradas en el catálogo",
      loadingTitle: "Cargando zonas…",
      emptyTitle: "Aún no hay zonas registradas",
      emptyDescription: "Crea la primera zona operativa para poder asignarla luego a lugares.",
      emptyFilteredTitle: "No hay zonas que coincidan con los filtros",
      emptyFilteredDescription: "Prueba cambiando o limpiando el texto o el estado en los filtros.",
      errorTitle: "No se pudieron cargar las zonas",
      createHeading: "Nueva zona",
      statusActive: "Activa",
      statusInactive: "Inactiva",
      editHeading: (name: string) => `Editar zona: ${name}`,
      codeLabel: "Código",
      codeHint: "Mayúsculas, números, guion o guion bajo (máx. 32 caracteres). Ej.: PUJ-NORTE.",
      nameLabel: "Nombre",
      nameHint: "Nombre visible para operaciones y reservaciones.",
      activeLabel: "Estado inicial",
      activeCheckboxLabel: "Zona activa y disponible para asignaciones",
      createdNotice: (name: string) => `Zona "${name}" creada correctamente.`,
      updatedNotice: (name: string) => `Zona "${name}" actualizada correctamente.`,
      reloadedNotice: (name: string) => `Se cargó la última versión de "${name}".`,
      confirmToggleTitle: (active: boolean) =>
        active ? "Desactivar zona operativa" : "Activar zona operativa",
      confirmToggleDescription: (name: string, active: boolean) =>
        active
          ? `¿Confirmas que deseas desactivar "${name}"? No podrá elegirse en nuevas asignaciones de zona mientras permanezca inactiva.`
          : `¿Confirmas que deseas volver a activar "${name}" para nuevas asignaciones?`,
      confirmToggleAction: (active: boolean) => (active ? "Sí, desactivar" : "Sí, activar"),
      fields: {
        code: "Código",
        name: "Nombre",
        active: "Estado",
      },
      columns: {
        code: "Código",
        name: "Nombre",
        status: "Estado",
        actions: "Acciones",
      },
    },
    places: {
      tableTitle: "Listado de lugares",
      tableCaption: "Aeropuertos, puertos, hoteles y puntos de interés del operador",
      loadingTitle: "Cargando lugares…",
      emptyTitle: "Aún no hay lugares registrados",
      emptyDescription: "Registra aeropuertos, puertos, hoteles o puntos de interés.",
      emptyFilteredTitle: "No hay lugares que coincidan con los filtros",
      emptyFilteredDescription: "Prueba cambiando los filtros aplicados.",
      errorTitle: "No se pudieron cargar los lugares",
      hubNoZoneHint:
        "Los aeropuertos y puertos actúan como nodos de llegada/salida y no se asignan a una zona.",
      hubZoneChangeRejected:
        "El servidor no permite cambiar este lugar a aeropuerto o puerto porque ya tiene zonas asignadas; esos tipos no admiten zonas.",
      iataClearedNotice: "Se vació el código IATA porque solo aplica a aeropuertos.",
      zoneHistoryChangeNote:
        "La asignación anterior quedará cerrada hasta el día anterior al nuevo inicio y se conservará en el historial.",
      zoneCorrectSameDateWarning: (startsOn: string) =>
        `La fecha elegida coincide con el inicio (${startsOn}) de la última asignación: al guardar corregirás esa asignación en lugar de crear otra.`,
      zoneEarlierDateError: (startsOn: string) =>
        `No se admite una fecha anterior al inicio (${startsOn}) de la última asignación registrada.`,
      zoneScheduleFutureNote: (startsOn: string) =>
        `Con inicio posterior a hoy quedará programada desde ${startsOn} y la asignación previa se cerrará hasta el día anterior.`,
      zoneInitialNote:
        "Por defecto la asignación entra en vigor hoy (hora de República Dominicana). Selecciona la zona: Apollo no la deduce de la dirección.",
      directoryErrorNotice:
        'No se pudieron cargar los nombres de las zonas; el listado puede mostrar "Zona no cargada".',
      directoryTruncatedNotice:
        'Solo se cargaron las primeras 500 zonas del catálogo; las que superen ese límite se mostrarán como "Zona no cargada".',
      inactiveCurrentZoneNotice: (zoneName: string) =>
        `La zona vigente (${zoneName}) está inactiva. Solo puedes elegir zonas activas para una nueva asignación.`,
      inactiveZoneTag: "Zona inactiva",
      unknownZoneFallback: "Zona no cargada",
      zonePickerSearchLabel: "Buscar zona activa",
      zonePickerSearchPlaceholder: "Filtrar por código o nombre…",
      zonePickerSelectLabel: "Zona operativa activa",
      zonePickerEmptyOption: "Selecciona una zona activa",
      zonePickerNoneSelected: "Sin zona inicial (asignar después)",
      zonePickerLoading: "Buscando zonas activas…",
      zonePickerError: "No se pudieron cargar las zonas activas.",
      zonePickerEmpty: "No hay zonas activas con ese criterio.",
      zonePickerPageInfo: (page: number) => `Página ${page} de zonas activas`,
      zonePickerPrev: "Anteriores",
      zonePickerNext: "Siguientes",
      createHeading: "Nuevo lugar",
      editHeading: (name: string) => `Editar lugar: ${name}`,
      assignZoneHeading: (name: string) => `Asignación de zona: ${name}`,
      statusActive: "Activo",
      statusInactive: "Inactivo",
      noAliases: "Sin alias",
      noZoneAssigned: "Sin zona asignada",
      notApplicableHub: "No aplica (aeropuerto o puerto)",
      currentZoneBadge: "Vigente",
      scheduledZoneBadge: "Programada",
      assignmentFromOnly: (startsOn: string) => `Desde ${startsOn}`,
      assignmentFromUntil: (startsOn: string, lastInclusiveDay: string) =>
        `Desde ${startsOn} hasta el ${lastInclusiveDay}`,
      scheduledCount: (count: number) => (count === 1 ? "1 programada" : `${count} programadas`),
      activeCheckboxLabel: "Lugar activo y disponible en el catálogo",
      typeLabel: "Tipo de lugar",
      nameLabel: "Nombre",
      nameHint: "Nombre visible para operaciones, reservas y conductores (máx. 160 caracteres).",
      iataLabel: "Código IATA",
      iataHint: "Solo para aeropuertos: 3 letras en mayúsculas (ej.: PUJ, SDQ). Opcional.",
      aliasesLabel: "Alias alternativos",
      aliasesHint: "Hasta 5 nombres alternativos separados por coma (máx. 80 caracteres cada uno).",
      instructionsLabel: "Instrucciones de acceso",
      instructionsHint:
        "Punto de encuentro, puerta o indicaciones de acceso (máx. 500 caracteres).",
      startsOnLabel: "Vigente desde (República Dominicana)",
      startsOnRequired: "Indica la fecha de inicio de la asignación.",
      zoneRequiredForAssign: "Selecciona una zona activa antes de guardar la asignación.",
      nameRequired: "El nombre del lugar es obligatorio.",
      iataInvalid: "El código IATA debe tener exactamente 3 letras mayúsculas (ej.: PUJ).",
      aliasesTooMany: "Puedes indicar como máximo 5 alias.",
      aliasTooLong: "Cada alias admite hasta 80 caracteres.",
      createdNotice: (name: string) => `Lugar "${name}" creado correctamente.`,
      updatedNotice: (name: string) => `Datos de "${name}" actualizados correctamente.`,
      zoneAssignedNotice: (name: string) => `Asignación de zona guardada para "${name}".`,
      reloadedNotice: (name: string) => `Se cargó la última versión de "${name}".`,
      confirmToggleTitle: (active: boolean) => (active ? "Desactivar lugar" : "Activar lugar"),
      confirmToggleDescription: (name: string, active: boolean) =>
        active
          ? `¿Confirmas que deseas desactivar "${name}"? Dejará de estar disponible para nuevas selecciones hasta volver a activarlo.`
          : `¿Confirmas que deseas volver a activar "${name}" en el catálogo?`,
      confirmToggleAction: (active: boolean) => (active ? "Sí, desactivar" : "Sí, activar"),
      columns: {
        name: "Nombre",
        type: "Tipo",
        zone: "Zona",
        status: "Estado",
        actions: "Acciones",
      },
      types: {
        airport: "Aeropuerto",
        seaport: "Puerto marítimo",
        lodging: "Hotel / Alojamiento",
        point_of_interest: "Punto de interés",
      },
      fields: {
        type: "Tipo",
        name: "Nombre",
        iata_code: "Código IATA",
        aliases: "Alias",
        access_instructions: "Instrucciones de acceso",
        active: "Estado",
        zone_assignment: "Asignación de zona",
        zone_assignments: "Asignaciones de zona",
      },
    },
    errors: {
      duplicateTitle: "Registro duplicado",
      duplicateDescription:
        "Ya existe otro registro en el catálogo con ese mismo código o nombre normalizado.",
      operationConflict:
        "Ese intento ya se usó con datos diferentes o encontró una regla incompatible del catálogo. Revisa los datos e intenta de nuevo.",
      unknownFailure: "No se pudo completar la operación en el catálogo.",
    },
    history: {
      title: (name: string) => `Historial de cambios: ${name}`,
      caption: "Cambios históricos ordenados del más reciente al más antiguo",
      loadingTitle: "Cargando historial…",
      emptyTitle: "Sin cambios registrados todavía",
      errorTitle: "No se pudo cargar el historial",
      columns: {
        when: "Fecha y hora (RD)",
        who: "Responsable",
        what: "Cambios aplicados",
      },
      actorUser: (userId: number) => `Usuario #${userId}`,
      createdEntry: "Registro inicial creado",
      noFieldDiff: "Revisión confirmada sin cambios visibles en los campos mostrados.",
      valueActive: "Activa",
      valueInactive: "Inactiva",
      valueEmpty: "Vacío",
      fieldChange: (label: string, from: string, to: string) => `${label}: ${from} → ${to}`,
      fieldInitial: (label: string, value: string) => `${label}: ${value}`,
    },
  },
} as const;
