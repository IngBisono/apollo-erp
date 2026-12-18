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
    subtitle: "Zonas, lugares, agencias y proveedores operativos para traslados y excursiones.",
    tabsLabel: "Apartados del catálogo",
    readOnlyNotice:
      "Tu perfil tiene acceso de solo lectura al catálogo. Para crear o modificar registros se requiere el permiso de gestión de configuración.",
    tabAccessDeniedTitle: "No tienes permiso para ver este apartado",
    tabAccessDeniedDescription:
      "Tu perfil activo no incluye permisos de lectura para esta pestaña del catálogo.",
    tabs: {
      zonas: "Zonas",
      lugares: "Lugares",
      agencias: "Agencias",
      proveedores: "Proveedores",
      tarifas: "Tarifas",
    },
    statuses: {
      all: "Todos",
      active: "Activos",
      inactive: "Inactivos",
    },
    actions: {
      createZone: "Nueva zona",
      createPlace: "Nuevo lugar",
      createAgency: "Nueva agencia",
      createContact: "Nuevo contacto",
      createSupplier: "Nuevo proveedor",
      createRate: "Nueva tarifa",
      newValidity: "Nueva vigencia",
      importAction: "Importar",
      contacts: "Contactos",
      backToAgencies: "Volver a agencias",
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
      useExistingPartner: "Usar el registro existente",
      searchInList: "Buscar en el listado",
      goToZones: "Ir a Zonas",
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
      canonicalFields: {
        name: "nombre",
        tax_id: "RNC",
        email: "correo",
        phone: "teléfono",
      },
      canonicalChangedList: (fields: string) => `Cambió: ${fields}`,
      valueActive: "Activa",
      valueInactive: "Inactiva",
      valueEmpty: "Vacío",
      fieldChange: (label: string, from: string, to: string) => `${label}: ${from} → ${to}`,
      fieldInitial: (label: string, value: string) => `${label}: ${value}`,
    },
    parties: {
      searchPlaceholder: "Buscar por nombre…",
      duplicateTitle: "Ya existe un registro con el mismo nombre o RNC",
      duplicateDescription:
        "Coincide el nombre o el RNC con un registro ya guardado en AureusERP. Si eliges usarlo, se conservarán los datos guardados en AureusERP y se descartarán los que escribiste.",
      duplicateAlreadyInListTitle: "Este registro ya está en este listado",
      duplicateAlreadyInListDescription:
        "Ya existe un perfil asociado a esa entidad en este listado. Si la coincidencia fue por RNC con otro nombre, buscar por el nombre que escribiste podría no encontrarlo: prueba buscarlo por su nombre guardado o revisa el listado completo.",
      editDuplicateTitle: "Ya existe otro registro con el mismo nombre o RNC",
      editDuplicateTitleWithoutTaxId: "Ya existe otro registro con el mismo nombre",
      editDuplicateDescription:
        "No se guardó ningún cambio. Cambia el nombre o el RNC por valores distintos, o cancela para conservar los datos actuales.",
      editDuplicateDescriptionWithoutTaxId:
        "No se guardó ningún cambio. Cambia el nombre por uno distinto, o cancela para conservar los datos actuales.",
      archivedBadge: "Archivado en AureusERP",
      unavailableBadge: "No disponible",
      archivedExplanation: "Este registro está archivado en AureusERP. Solo puedes desactivarlo.",
      unavailableExplanation:
        "Este registro no está disponible en AureusERP. Solo puedes desactivarlo.",
      partnerMissingVersionNotice:
        "No se pudo verificar la versión actual en AureusERP para editar estos datos; solo puedes modificar la configuración operativa.",
      postSaveFetchFailed:
        "Los cambios se guardaron correctamente, pero no se pudo recargar la ficha al momento. Si no ves los datos actualizados, reintenta cargar el listado.",
      taxIdFormatOnlyNotice: (name: string) =>
        `No se aplicaron cambios en "${name}": el sistema conserva el formato original del RNC (guiones y mayúsculas).`,
      noChangesNotice: (name: string) => `No hubo cambios que guardar en "${name}".`,
      nameRequired: "El nombre es obligatorio.",
      emailInvalid: "Indica un correo electrónico válido o deja el campo vacío.",
      phoneInvalid:
        "El teléfono solo admite números, espacios, +, -, paréntesis, puntos y # (máx. 40 caracteres).",
      taxIdInvalid:
        "El RNC solo admite letras, números, espacios, puntos y guiones, empezando por letra o dígito.",
      serviceRequired: "Selecciona al menos un servicio ofrecido (transporte o excursión).",
      nameLabel: "Nombre",
      nameHint: "Nombre visible para operaciones y facturación (máx. 160 caracteres).",
      taxIdLabel: "RNC",
      taxIdHint:
        "Identificación fiscal o tributaria (opcional). Cambiar solo guiones o mayúsculas en un RNC existente conserva el formato original.",
      emailLabel: "Correo electrónico",
      emailHint: "Opcional.",
      phoneLabel: "Teléfono",
      phoneHint: "Opcional.",
      emptyText: "Sin especificar",
      policies: {
        required: "Obligatoria",
        optional: "Opcional",
        unused: "No utilizada",
      },
      services: {
        transport: "Transporte",
        excursion: "Excursión",
      },
      fields: {
        name: "Nombre",
        tax_id: "RNC",
        email: "Correo",
        phone: "Teléfono",
        reference_policy: "Política de referencia",
        services: "Servicios",
        active: "Estado",
      },
    },
    agencies: {
      tableTitle: "Listado de agencias",
      tableCaption: "Agencias operativas vinculadas a AureusERP",
      loadingTitle: "Cargando agencias…",
      emptyTitle: "Aún no hay agencias registradas",
      emptyDescription: "Registra agencias compradoras o vincula una existente en AureusERP.",
      emptyFilteredTitle: "No hay agencias que coincidan con los filtros",
      emptyFilteredDescription: "Prueba limpiando el filtro de nombre, política o estado.",
      errorTitle: "No se pudieron cargar las agencias",
      createHeading: "Nueva agencia",
      editHeading: (name: string) => `Editar agencia: ${name}`,
      statusActive: "Activa",
      statusInactive: "Inactiva",
      statusFilterAll: "Todas",
      statusFilterActive: "Activas",
      statusFilterInactive: "Inactivas",
      policyFilterLabel: "Política de referencia",
      policyFilterAll: "Todas las políticas",
      policyLabel: "Política de referencia",
      policyHint:
        "Define si se exige una referencia externa al crear reservaciones de esta agencia.",
      activeCheckboxLabel: "Agencia activa para operaciones",
      createdNotice: (name: string) => `Agencia "${name}" registrada correctamente.`,
      updatedNotice: (name: string) => `Agencia "${name}" actualizada correctamente.`,
      reloadedNotice: (name: string) => `Se cargó la última versión de "${name}".`,
      confirmToggleTitle: (active: boolean) => (active ? "Desactivar agencia" : "Activar agencia"),
      confirmToggleDescription: (name: string, active: boolean) =>
        active
          ? `¿Confirmas que deseas desactivar "${name}"? Sus contactos figurarán como no disponibles y no podrán crearse nuevos mientras permanezca inactiva.`
          : `¿Confirmas que deseas volver a activar "${name}"?`,
      confirmToggleAction: (active: boolean) => (active ? "Sí, desactivar" : "Sí, activar"),
      columns: {
        name: "Nombre / RNC",
        contact: "Contacto",
        policy: "Referencia",
        status: "Estado",
        actions: "Acciones",
      },
    },
    contacts: {
      sectionTitle: (agencyName: string) => `Contactos de ${agencyName}`,
      tableTitle: "Listado de contactos",
      tableCaption: "Personas de contacto asociadas a la agencia seleccionada",
      loadingTitle: "Cargando contactos…",
      emptyTitle: "Esta agencia aún no tiene contactos registrados",
      emptyDescription:
        "Registra las personas de contacto operativas o comerciales de esta agencia.",
      emptyFilteredTitle: "No hay contactos que coincidan con los filtros",
      emptyFilteredDescription: "Prueba cambiando el nombre buscado o el estado.",
      errorTitle: "No se pudieron cargar los contactos",
      agencyInactiveNotice:
        "Esta agencia no está disponible en este momento; sus contactos aparecen como no disponibles y no se pueden crear nuevos ni editarlos.",
      createHeading: "Nuevo contacto",
      editHeading: (name: string) => `Editar contacto: ${name}`,
      statusActive: "Activo",
      statusInactive: "Inactivo",
      activeCheckboxLabel: "Contacto activo para esta agencia",
      createdNotice: (name: string) => `Contacto "${name}" registrado correctamente.`,
      updatedNotice: (name: string) => `Contacto "${name}" actualizado correctamente.`,
      reloadedNotice: (name: string) => `Se cargó la última versión de "${name}".`,
      confirmToggleTitle: (active: boolean) =>
        active ? "Desactivar contacto" : "Activar contacto",
      confirmToggleDescription: (name: string, active: boolean) =>
        active
          ? `¿Confirmas que deseas desactivar a "${name}"?`
          : `¿Confirmas que deseas volver a activar a "${name}"?`,
      confirmToggleAction: (active: boolean) => (active ? "Sí, desactivar" : "Sí, activar"),
      columns: {
        name: "Nombre",
        contact: "Correo y teléfono",
        status: "Estado",
        actions: "Acciones",
      },
    },
    suppliers: {
      tableTitle: "Listado de proveedores",
      tableCaption: "Proveedores operativos de transporte o excursiones",
      loadingTitle: "Cargando proveedores…",
      emptyTitle: "Aún no hay proveedores registrados",
      emptyDescription: "Registra proveedores de transporte o excursiones para operaciones.",
      emptyFilteredTitle: "No hay proveedores que coincidan con los filtros",
      emptyFilteredDescription: "Prueba limpiando el filtro de nombre, servicio o estado.",
      errorTitle: "No se pudieron cargar los proveedores",
      createHeading: "Nuevo proveedor",
      editHeading: (name: string) => `Editar proveedor: ${name}`,
      statusActive: "Activo",
      statusInactive: "Inactivo",
      serviceFilterLabel: "Servicio",
      serviceFilterAll: "Todos los servicios",
      servicesLabel: "Servicios que ofrece",
      servicesHint: "Marca al menos uno: transporte, excursión o ambos.",
      activeCheckboxLabel: "Proveedor activo para asignaciones operativas",
      createdNotice: (name: string) => `Proveedor "${name}" registrado correctamente.`,
      updatedNotice: (name: string) => `Proveedor "${name}" actualizado correctamente.`,
      reloadedNotice: (name: string) => `Se cargó la última versión de "${name}".`,
      confirmToggleTitle: (active: boolean) =>
        active ? "Desactivar proveedor" : "Activar proveedor",
      confirmToggleDescription: (name: string, active: boolean) =>
        active
          ? `¿Confirmas que deseas desactivar a "${name}"?`
          : `¿Confirmas que deseas volver a activar a "${name}"?`,
      confirmToggleAction: (active: boolean) => (active ? "Sí, desactivar" : "Sí, activar"),
      columns: {
        name: "Nombre / RNC",
        contact: "Contacto",
        services: "Servicios",
        status: "Estado",
        actions: "Acciones",
      },
    },
    import: {
      heading: (kindLabel: string) => `Importar ${kindLabel} desde Excel o CSV`,
      subtitle:
        "Pega filas copiadas desde Excel o selecciona un archivo .csv. Revisa la vista previa antes de enviar.",
      pasteLabel: "Pegar celdas de Excel o contenido CSV",
      pasteHint:
        "Admite tabulador, coma o punto y coma, comillas y UTF-8 o Windows-1252. Máximo 1 MB y 1000 filas.",
      fileLabel: "O elegir archivo .csv",
      copyHeaders: "Copiar encabezados",
      headersCopied: "Encabezados copiados al portapapeles.",
      copyUnavailable: "No se pudo copiar automáticamente; puedes seleccionarlos manualmente.",
      headersHint: (headersText: string) => `Columnas esperadas: ${headersText}`,
      placesZoneTodayHint: "Si indicas una zona, se asignará vigente desde hoy.",
      previewHeading: "Vista previa antes de enviar",
      ignoredColumns: (cols: string) => `Columnas ignoradas: ${cols}`,
      missingHeadersError: (cols: string) => `Faltan columnas obligatorias: ${cols}`,
      extraCellsError: "La fila tiene más celdas que columnas.",
      parseErrors: {
        too_large: "El archivo o texto pegado supera el límite de 1 MB.",
        empty: "Pega filas con encabezados y al menos una fila de datos, o elige un archivo .csv.",
        too_many_rows: "La importación admite un máximo de 1000 filas de datos.",
        unclosed_quote: "Hay comillas sin cerrar en los datos importados.",
        invalid_file_type:
          "Solo se admiten archivos .csv; para copiar desde Excel, pega las celdas en el cuadro de texto.",
        utf16_unsupported:
          "El archivo usa codificación UTF-16 (no compatible). Guárdalo como CSV UTF-8 o pega las celdas desde Excel.",
      },
      summary: {
        total: (count: number) => `Total: ${count}`,
        ready: (count: number) => `Listas: ${count}`,
        errors: (count: number) => `Con error: ${count}`,
        duplicatesInFile: (count: number) => `Repetidas en archivo: ${count}`,
        created: (count: number) => `Creadas: ${count}`,
        existing: (count: number) => `Ya existían: ${count}`,
        needsReview: (count: number) => `Por revisar: ${count}`,
        unconfirmed: (count: number) => `Sin confirmar: ${count}`,
        stopped: (count: number) => `Detenidas: ${count}`,
      },
      columns: {
        row: "Fila",
        summary: "Registro",
        status: "Estado",
        action: "Acción",
      },
      rowStatuses: {
        ready: "Lista para importar",
        error: "Con error",
        duplicate_in_file: "Repetida en archivo",
        running: "Importando…",
        created: "Creada",
        existing: "Ya existía",
        needs_review: "Por revisar",
        unconfirmed: "Sin confirmar",
        server_error: "Rechazada",
        stopped: "Detenida",
      },
      runImport: (count: number) => `Importar válidas (${count})`,
      stopImport: "Detener",
      retryRow: "Reintentar",
      retryZonesDirectory: "Reintentar carga de zonas",
      copyPending: "Copiar filas pendientes",
      pendingCopied: "Filas pendientes copiadas con su motivo para corregir en Excel.",
      closePanel: "Cerrar importación",
      progressLabel: (done: number, total: number) => `Procesadas ${done} de ${total}`,
      waitingRateLimit: (seconds: number) =>
        `Límite temporal de envíos alcanzado: esperando ${seconds} s antes de continuar…`,
      rateLimitHaltedReason: "Límite temporal de envíos agotado tras varios reintentos.",
      rateLimitHaltedNotice:
        "Se alcanzó el límite temporal del servidor tras varios reintentos. La importación se detuvo en esta fila para no saturar; espera unos segundos y pulsa Importar para reanudar.",
      zonesWaitingNotice:
        "Cargando el directorio completo de zonas activas; la vista previa se recalculará al terminar.",
      zonesErrorNotice:
        "No se pudo cargar el directorio de zonas activas. Las filas que asignan zona no se pueden validar ni importar todavía.",
      zonesTruncatedNotice:
        "El directorio de zonas supera el máximo consultado y está incompleto. No es posible validar ni importar filas que asignan zona.",
      stoppedNotice:
        "Importación detenida. Puedes reanudar las filas detenidas, copiar las pendientes o cerrar el panel.",
      authHaltedNotice:
        "Importación detenida por pérdida de sesión o permisos. Vuelve a iniciar sesión o verifica tu perfil.",
      finishedNotice:
        "Importación finalizada. Revisa el resumen de filas creadas, ya existentes y pendientes.",
      duplicateInFileReason: (firstLine: number) => `Repetida en la fila ${firstLine} del archivo`,
      reasonsHeader: "Motivo",
      reviewReasons: {
        partyNeedsManualLink: (kindLabel: string, entityName: string) =>
          `Existe en AureusERP con ese nombre o RNC, pero no aparece en el listado de ${kindLabel} como "${entityName}". Dala de alta a mano desde el formulario usando "Usar el registro existente".`,
        partyCheckFailed:
          "No se pudo comprobar en el listado si esta empresa ya existe aquí; revísala o créala manualmente.",
        zoneConflict: (code: string, name: string) =>
          `Choca con la zona existente "${code} · ${name}". Revisa si es el mismo registro o corrige el archivo.`,
        placeConflict: (name: string, typeLabel: string, iata?: string | null) =>
          `Choca con el lugar existente "${name}" (${typeLabel}${iata ? ` · IATA ${iata}` : ""}). Revisa si es el mismo registro o corrige el archivo.`,
        duplicateCheckFailed: (detail: string) =>
          `No se pudo verificar el registro existente (${detail}). Revísalo antes de reintentar.`,
        duplicateCheckAborted: "Importación detenida antes de confirmar si el registro ya existía.",
      },
      validation: {
        zoneCodeRequired: "El código de zona es obligatorio.",
        zoneCodeInvalid:
          "El código solo admite letras mayúsculas, números, guion o guion bajo (máx. 32).",
        zoneNameTooLong: "El nombre supera los 160 caracteres.",
        placeTypeRequired: "El tipo de lugar es obligatorio.",
        placeTypeInvalid: (raw: string) =>
          `Tipo no reconocido "${raw}". Usa aeropuerto, puerto, hotel o punto de interés.`,
        placeHubNoZone: "Los aeropuertos y puertos no admiten asignación de zona.",
        placeIataNonAirport: "El código IATA solo se admite para aeropuertos.",
        placeZoneLoading: "Esperando la carga completa del directorio de zonas activas…",
        placeZoneLoadError: "No se pudo cargar el directorio de zonas activas.",
        placeZoneDirectoryTruncated:
          "El directorio de zonas está incompleto; no se puede validar esta zona.",
        placeZoneNotFound: (raw: string) => `Zona activa no encontrada: "${raw}".`,
        placeZoneAmbiguous: (raw: string) =>
          `Zona ambigua "${raw}": coincide con más de una zona activa.`,
        policyInvalid: (raw: string) =>
          `Política no reconocida "${raw}". Usa obligatoria, opcional o no utilizada.`,
        serviceInvalid: (raw: string) =>
          `Servicio no reconocido "${raw}". Usa transporte o excursión.`,
      },
      kinds: {
        zones: "zonas",
        places: "lugares",
        agencies: "agencias",
        suppliers: "proveedores",
      },
    },
    rates: {
      tableTitle: "Listado de tarifas de traslado",
      tableCaption: "Tarifas configuradas por ruta, vehículo, agencia y vigencia",
      bookingPricePolicyNotice:
        "Las reservaciones ya confirmadas conservan el precio con el que fueron tomadas.",
      loadingTitle: "Cargando tarifas…",
      emptyTitle: "Aún no hay tarifas registradas",
      emptyDescription:
        "Crea la primera tarifa indicando origen, zona, vehículo, importe y fecha de inicio.",
      emptyFilteredTitle: "No hay tarifas que coincidan con los filtros",
      emptyFilteredDescription: "Prueba limpiando el origen, zona, modalidad, agencia o fecha.",
      errorTitle: "No se pudieron cargar las tarifas",
      createHeading: "Nueva tarifa de traslado",
      editHeading: (routeLabel: string) => `Editar tarifa: ${routeLabel}`,
      newValidityHeading: (routeLabel: string) => `Nueva vigencia: ${routeLabel}`,
      statusActive: "Activa",
      statusInactive: "Inactiva",
      generalAgency: "General",
      generalAgencyOption: "General (todas las agencias)",
      allOrigins: "Todos los orígenes",
      allModes: "Todas las modalidades",
      allAgencies: "Todas las agencias",
      noEndDate: "Sin fecha de fin",
      modes: {
        private: "Privado",
        shared: "Compartido",
      },
      units: {
        serviceShort: "Por vehículo",
        personShort: "Por persona",
        serviceLong: "por vehículo",
        personLong: "por persona",
      },
      fields: {
        origin_id: "Origen (aeropuerto o puerto)",
        zone_id: "Zona operativa",
        mode: "Modalidad",
        vehicle: "Vehículo",
        max_passengers: "Máximo de pasajeros",
        charge_unit: "Unidad de cobro",
        currency: "Moneda",
        amount: "Importe",
        starts_on: "Inicio de vigencia",
        last_valid_on: "Último día de vigencia",
        validity: "Vigencia",
        agency_id: "Agencia",
        valid_on: "Vigente en fecha",
        active: "Tarifa activa",
      },
      activeCheckboxLabel: "Tarifa activa para cotización y reservas",
      vehicleHint: "Nombre visible del tipo de vehículo (ejemplo: Sedán 1–3 pax o Van).",
      amountHint: "Usa punto decimal, sin coma ni separadores de miles (ejemplo: 45 o 45.50).",
      editAmountCorrectionNotice:
        'Edita el importe directamente solo para corregir un error de captura. Para aplicar un cambio de precio desde una fecha, usa la acción "Nueva vigencia" y conserva el historial anterior.',
      startsOnHint: "Primer día en que esta tarifa aplica.",
      lastValidOnHint: "Opcional. Déjalo vacío para dejarla vigente sin fecha de fin.",
      applyTodayFilter: "Hoy",
      clearDateFilter: "Quitar fecha",
      columns: {
        origin: "Origen",
        zone: "Zona",
        modeVehicle: "Modalidad y vehículo",
        amount: "Importe",
        validity: "Vigencia",
        agency: "Agencia",
        status: "Estado",
        actions: "Acciones",
      },
      maxPassengersInline: (count: number) => `Máx. ${count} pax`,
      validityFromOnly: (start: string) => `Desde ${start} (Sin fecha de fin)`,
      validityFromUntil: (start: string, lastDay: string) => `Del ${start} al ${lastDay}`,
      originPickerLoading: "Cargando aeropuertos y puertos…",
      originPickerError: "No se pudieron cargar los aeropuertos y puertos.",
      originPickerEmptyOption: "Selecciona un aeropuerto o puerto",
      originPickerEmptyList: "No hay aeropuertos ni puertos activos disponibles.",
      originPickerHelp: "Aeropuerto o puerto de salida.",
      agencyPickerSearchLabel: "Buscar agencia por nombre",
      agencyPickerSearchPlaceholder: "Escribe el nombre de la agencia…",
      agencyPickerSelectLabel: "Agencia aplicable",
      agencyPickerLoading: "Buscando agencias activas…",
      agencyPickerError: "No se pudieron cargar las agencias.",
      agencyPickerEmpty: "No hay agencias activas con ese criterio.",
      agencyPickerPageInfo: (page: number) => `Página ${page} de agencias activas`,
      directoryLoadingLabel: "Cargando…",
      directoryUnavailableName: "Nombre no disponible",
      directoriesErrorNotice: "No se pudieron cargar los nombres de orígenes, zonas o agencias.",
      inactiveOriginNotice: (name: string) =>
        `El origen "${name}" está inactivo. Puedes desactivar esta tarifa o elegir otro aeropuerto o puerto activo.`,
      inactiveAgencyNotice: (name: string, label: string) =>
        `La agencia "${name}" está ${label.toLowerCase()}. Puedes desactivar esta tarifa o seleccionar otra agencia activa.`,
      inactiveReferenceOnActiveSaveError:
        "Una de las referencias elegidas está inactiva; cámbiala por una activa o desactiva la tarifa.",
      directoryTruncatedNotice:
        "Hay más registros en el catálogo que el límite consultado; algunos nombres o selectores podrían requerir búsqueda directa.",
      amountRequired: "Ingresa el importe de la tarifa.",
      amountNoComma:
        "No uses coma decimal ni separadores de miles; escribe solo punto decimal (ejemplo: 45.50).",
      amountNoSpaces: "El importe no debe contener espacios; usa dígitos y punto decimal.",
      amountPositive: "El importe debe ser mayor que cero (mínimo 0.01).",
      amountInvalidFormat:
        "Formato de importe no válido; usa dígitos y un único punto decimal con hasta dos decimales (ejemplo: 45 o 45.50).",
      amountTooManyDecimals: "El importe admite como máximo dos decimales (ejemplo: 45.50).",
      amountTooLarge: "El importe supera el máximo permitido.",
      originRequired: "Selecciona un aeropuerto o puerto de origen.",
      zoneRequired: "Selecciona una zona operativa.",
      vehicleRequired: "Indica el vehículo de la tarifa.",
      maxPassengersInvalid: "Indica una cantidad entera de pasajeros mayor que cero.",
      startsOnRequired: "Indica la fecha de inicio de vigencia.",
      lastValidBeforeStart: "El último día de vigencia debe ser igual o posterior al inicio.",
      newValidityStartsMustFollow: (previousStart: string) =>
        `La nueva vigencia debe empezar después del inicio actual (${previousStart}).`,
      newValidityExceedsCurrentEnd: (currentLastDay: string) =>
        `La tarifa actual ya termina el ${currentLastDay}; elige una fecha igual o anterior o edita la vigencia actual.`,
      newValiditySummary: (
        oldAmount: string,
        oldLastDay: string,
        newAmount: string,
        newStart: string,
        newEndLabel: string,
      ) =>
        `Paso 1: la tarifa actual (${oldAmount}) cerrará el ${oldLastDay}. Paso 2: se creará una nueva tarifa (${newAmount}) vigente desde ${newStart} (${newEndLabel}).`,
      newValidityStartButton: "Aplicar nueva vigencia",
      newValidityRetrySecondStep: "Reintentar creación de la nueva tarifa",
      newValidityStep1ClosedTitle: "La tarifa anterior ya quedó cerrada",
      newValidityStep1ClosedBody: (closedLastDay: string, revision: number) =>
        `La tarifa anterior cerró el ${closedLastDay} (revisión ${revision}) y ya no volverá a modificarse. Solo falló el segundo paso para crear la tarifa nueva.`,
      newValidityLeaveTitle: "Salir con la vigencia anterior cerrada",
      newValidityLeaveDescription:
        "La tarifa anterior ya quedó cerrada y quedará sin sustituta hasta que crees otra vigencia nueva. ¿Seguro que deseas salir ahora?",
      newValidityLeaveConfirm: "Salir y dejar sin sustituta",
      newValiditySuccessNotice: (closedLastDay: string, newStart: string) =>
        `Nueva vigencia aplicada: la tarifa anterior cerró el ${closedLastDay} y la nueva inicia el ${newStart}.`,
      newValidityOverlapBlocked:
        "No se aplicó ningún cambio: ya existe otra tarifa activa cargada que se solapa en esas fechas.",
      newValidityInactiveRefsBlocked: (details: string) =>
        `No se puede aplicar una nueva vigencia porque hay referencias inactivas o no disponibles (${details}). La tarifa actual sigue intacta.`,
      newValidityInactiveOrigin: "origen inactivo",
      newValidityInactiveZone: "zona inactiva",
      newValidityInactiveAgency: "agencia inactiva o no disponible",
      overlapBannerTitle: "Ya existe otra tarifa activa que se solapa en estas fechas",
      overlapBannerLoading: "Consultando los datos de la tarifa en conflicto…",
      overlapBannerDetail: (vehicle: string, validity: string, amount: string, agency: string) =>
        `${vehicle} · ${validity} · ${amount} · ${agency}`,
      overlapBannerFallback:
        "No pudimos cargar el detalle completo, pero tus cambios siguen en pantalla.",
      openOverlappingRate: "Abrir tarifa existente",
      createdNotice: "Tarifa registrada correctamente.",
      updatedNotice: "Tarifa actualizada correctamente.",
      reloadedNotice: "Se cargó la última versión de la tarifa.",
      confirmToggleTitle: (active: boolean) => (active ? "Desactivar tarifa" : "Activar tarifa"),
      confirmToggleDescription: (routeLabel: string, active: boolean) =>
        active
          ? `¿Confirmas que deseas desactivar la tarifa "${routeLabel}"? Dejará de ofrecerse en nuevas cotizaciones y reservas, sin afectar reservaciones ya confirmadas.`
          : `¿Confirmas que deseas volver a activar la tarifa "${routeLabel}"?`,
      confirmToggleAction: (active: boolean) => (active ? "Sí, desactivar" : "Sí, activar"),
    },
  },
  reservations: {
    eyebrow: "VENTA Y RESERVA / RESERVACIONES",
    heading: "Reservaciones",
    subtitle: "Traslados de llegada con hora de Santo Domingo, procedencia y precio congelado.",
    accessDeniedTitle: "No tienes permiso para ver reservaciones",
    accessDeniedDescription:
      "Tu perfil activo no incluye permiso de lectura de reservaciones. Si intentas crear o editar, además se requiere permiso de escritura.",
    writeDeniedTitle: "No tienes permiso para crear o modificar reservaciones",
    writeDeniedDescription:
      "Tu perfil tiene acceso de solo lectura a reservaciones. Para registrar o editar se requiere permiso de escritura.",
    notFoundTitle: "Reservación no encontrada",
    notFoundDescription: "La reservación solicitada no existe o no pertenece a tu sucursal activa.",
    tableTitle: "Listado de reservaciones",
    tableCaption: "Traslados de llegada ordenados por fecha y hora en Santo Domingo",
    loadingTitle: "Cargando reservaciones…",
    emptyTitle: "No hay reservaciones para los filtros seleccionados",
    emptyDescription:
      "Prueba cambiar el rango de fechas (por defecto desde hoy en Santo Domingo) o crea una nueva reservación.",
    pendingRateTrayAction: "Tarifa pendiente",
    pendingRateTrayActiveNotice:
      "Mostrando bandeja de trabajo: reservaciones con tarifa pendiente.",
    allDatesAction: "Todas las fechas",
    fromTodayAction: "Desde hoy (RD)",
    unavailableLabel: "No disponible",
    actions: {
      create: "Nueva reservación",
      view: "Ver",
      edit: "Editar",
      backToList: "Volver al listado",
      backToDetail: "Volver al detalle",
      createAnother: "Crear otra",
      printVoucher: "Imprimir voucher",
      consultCurrentRates: "Consultar tarifas actuales",
      keepFrozenRate: "Conservar tarifa congelada",
      keepPendingRate: "Seguir con tarifa pendiente",
      addMember: "Añadir acompañante",
      removeMember: "Quitar",
    },
    columns: {
      code: "Código",
      holder: "Titular",
      scheduledAt: "Fecha y hora (RD)",
      route: "Origen y destino",
      mode: "Modalidad",
      passengers: "Pasajeros",
      channelAgency: "Agencia / Canal",
      price: "Precio",
      actions: "Acciones",
    },
    filters: {
      dateFrom: "Desde (RD)",
      dateTo: "Hasta (RD)",
      code: "Código",
      codePlaceholder: "Ej. R-0001",
      holder: "Titular",
      holderPlaceholder: "Buscar por nombre del titular…",
      agency: "Agencia",
      allAgencies: "Todas las agencias",
      mode: "Modalidad",
      allModes: "Todas las modalidades",
      rateStatus: "Estado de tarifa",
      allRateStatuses: "Todas las tarifas",
      rateAuthorized: "Autorizada",
      ratePending: "Tarifa pendiente",
    },
    sources: {
      agency: "Agencia (B2B)",
      representative: "Representante (B2C)",
      office: "Oficina (B2C)",
    },
    channels: {
      b2b: "B2B · Agencia",
      b2cRepresentative: "B2C · Representante",
      b2cOffice: "B2C · Oficina",
    },
    lodgingPicker: {
      searchLabel: "Buscar alojamiento",
      searchPlaceholder: "Nombre o alias del hotel…",
      selectLabel: "Hotel o alojamiento de destino",
      emptyOption: "Selecciona un alojamiento",
      loading: "Buscando alojamientos activos…",
      error: "No se pudieron cargar los alojamientos.",
      empty: "No hay alojamientos activos con ese criterio.",
      pageInfo: (page: number) => `Página ${page} de alojamientos activos`,
    },
    form: {
      createHeading: "Nueva reservación de llegada",
      editHeading: (code: string) => `Editar reservación ${code}`,
      blocks: {
        service: "1. Servicio de llegada",
        holder: "2. Titular y contacto",
        passengers: "3. Pasajeros y acompañantes",
        attribution: "4. Procedencia y referencia",
        pricing: "5. Tarifa autorizada y total",
        notes: "6. Notas operativas y del cliente",
      },
      fields: {
        origin_id: "Origen (aeropuerto o puerto)",
        destination_id: "Alojamiento de destino",
        date: "Fecha de llegada (RD)",
        time: "Hora de llegada (RD)",
        flight: "Vuelo (opcional)",
        mode: "Modalidad",
        holder_name: "Nombre completo del titular",
        email: "Correo electrónico (opcional)",
        phone: "Teléfono (opcional)",
        language: "Idioma del pasajero",
        adults: "Adultos",
        children: "Niños",
        infants: "Infantes",
        members: "Nombres de acompañantes",
        source: "Procedencia",
        agency_id: "Agencia",
        contact_id: "Contacto de la agencia (opcional)",
        agency_reference: "Referencia de la agencia",
        representative_user_id: "Representante interno",
        public_notes: "Notas públicas (visibles en el voucher)",
        internal_notes: "Notas internas (nunca salen en el voucher)",
      },
      timeZoneHint: "Hora de Santo Domingo (UTC-04:00), sin depender de la zona de tu navegador.",
      flightHint: "Máximo 20 caracteres.",
      languageHint: "Opcional. Código de 2 letras (ejemplo: es, en, fr).",
      passengersExplanation: (holderName: string, expectedCompanions: number, total: number) =>
        `Total: ${total} pasajero(s). El titular (${holderName || "por definir"}) no se repite aquí: se esperan ${expectedCompanions} acompañante(s). Puedes guardar aunque falten nombres ahora.`,
      membersMatchesHolderNotice:
        "Parece que repetiste el nombre del titular en la lista de acompañantes; solo deben figurar los demás pasajeros.",
      membersMissingCountHint: (entered: number, expected: number) =>
        `Faltan ${expected - entered} nombre(s) de acompañante por completar (no bloquea el guardado).`,
      memberLabel: (index: number) => `Acompañante ${index + 1}`,
      memberPlaceholder: "Nombre y apellido del acompañante",
      noContactOption: "Sin contacto específico",
      selectAgencyOption: "Selecciona una agencia",
      agencyPolicyLoading: "Consultando la política de referencia de la agencia…",
      agencyPolicyError: "No se pudo consultar la política de referencia de la agencia.",
      contactsLoading: "Cargando contactos de la agencia…",
      contactsError: "No se pudieron cargar los contactos de la agencia.",
      representativesLoading: "Cargando representantes activos…",
      representativesError: "No se pudieron cargar los representantes internos.",
      representativeUnavailable: (userId: number) =>
        `Usuario #${userId} (inactivo o fuera del listado actual)`,
      agencyReferenceRequiredHint: "Esta agencia exige referencia externa.",
      agencyReferenceOptionalHint: "Opcional para esta agencia.",
      agencyReferenceUnusedNotice:
        "Esta agencia tiene política de referencia no utilizada; no se admite referencia externa.",
      sourceCleanedNotice: {
        agencyToOther: "Se limpiaron agencia, contacto y referencia al cambiar de procedencia.",
        repToOther: "Se limpió el representante seleccionado al cambiar de procedencia.",
        agencyChanged:
          "Se limpió el contacto (y la referencia si no aplica) al cambiar de agencia.",
      },
      lodgingNoZoneNotice:
        "El alojamiento elegido no tiene zona operativa asignada para esa fecha. La reservación se guardará con tarifa pendiente.",
      keepFrozenNotice:
        "Se conserva la tarifa congelada de la reservación. Si el catálogo cambió desde que se creó, el precio guardado no cambia solo.",
      keepPendingNotice:
        "Esta reservación sigue con tarifa pendiente. Puedes guardar otros cambios o consultar si ya existen tarifas vigentes.",
      rateChangedParamsNotice:
        "Cambiaron datos que afectan el precio; debes seleccionar una tarifa vigente o guardar con tarifa pendiente.",
      optionsPromptNotice:
        "Elige explícitamente una de las tarifas autorizadas disponibles para esta ruta y fecha:",
      optionsLoading: "Consultando tarifas autorizadas…",
      optionsError: "No se pudieron consultar las opciones de tarifa.",
      optionsEmptyPendingNotice:
        "No hay tarifas autorizadas vigentes para esta combinación. La reservación se guardará como Tarifa pendiente.",
      noPreselectedHint: "Ninguna opción se marca sola: selecciona una tarifa antes de guardar.",
      rateSelectionRequiredError: "Selecciona una tarifa autorizada de la lista antes de guardar.",
      preSaveRateDisplay: (rateText: string) =>
        `Tarifa seleccionada: ${rateText} (el total definitivo lo calcula y congela el servidor al guardar).`,
      conflicts: {
        rate_changed:
          "La tarifa que habías elegido cambió o ya no está vigente en el catálogo. Actualizamos las opciones disponibles y conservamos tus datos: elige otra tarifa y vuelve a guardar.",
        rate_available:
          "Mientras completabas la reserva apareció al menos una tarifa autorizada disponible para esta ruta. Actualizamos las opciones y conservamos tus datos: elige una antes de guardar.",
        rate_selection_required:
          "Los datos que determinan el precio cambiaron respecto a la versión guardada y ya no se puede conservar la tarifa anterior. Elige una de las opciones actuales y vuelve a guardar.",
        service_in_progress:
          "El servicio de esta reservación ya está en curso o completado: no se pueden cambiar fecha, hora, lugares, modalidad ni pasajeros, aunque sí notas, datos de contacto y nombres. Tus cambios siguen en el formulario.",
      },
      validation: {
        originRequired: "Selecciona el aeropuerto o puerto de origen.",
        destinationRequired: "Selecciona el alojamiento de destino.",
        dateRequired: "Indica una fecha de llegada válida.",
        timeRequired: "Indica una hora de llegada válida (HH:MM).",
        holderRequired: "El nombre del titular es obligatorio.",
        emailInvalid: "Indica un correo electrónico válido o déjalo vacío.",
        phoneInvalid:
          "El teléfono solo admite números, espacios, +, -, paréntesis, puntos y # (máx. 40 caracteres).",
        languageInvalid:
          "Indica un código de idioma de 2 letras (ejemplo: es, en, fr) o déjalo vacío.",
        passengersMinOne: "Debe viajar al menos 1 pasajero (adultos + niños + infantes).",
        agencyRequired: "Selecciona una agencia para procedencia B2B.",
        agencyReferenceRequired: "Esta agencia exige escribir una referencia externa.",
        representativeRequired: "Selecciona un representante interno.",
      },
      createdTitle: (code: string) => `Reservación registrada: ${code}`,
      createdDescriptionFor: (
        rateStatus: "authorized" | "pending" | undefined,
        totalStatus: "calculated" | "rate_pending" | "rule_pending" | undefined,
      ) => {
        if (rateStatus === "pending") {
          return "La reservación quedó guardada en el servidor con hora de Santo Domingo y tarifa pendiente por asignar.";
        }
        if (totalStatus === "rule_pending") {
          return "La reservación quedó guardada en el servidor con hora de Santo Domingo y tarifa aplicada; el total definitivo queda pendiente por definir reglas para niños e infantes.";
        }
        return "La reservación quedó guardada en el servidor con hora de Santo Domingo y precio congelado.";
      },
      updatedNotice: "Reservación actualizada correctamente.",
      reloadedNotice: "Se cargó la última versión de la reservación.",
    },
    pricing: {
      rateAuthorized: "Autorizada",
      ratePendingBadge: "Tarifa pendiente",
      totalRulePending: "Total pendiente: falta definir cuánto pagan niños e infantes",
      channelB2B: "B2B",
      channelB2C: "B2C",
      optionLabel: (vehicle: string, maxPax: number, amountDisplay: string) =>
        `${vehicle} (máx. ${maxPax} pax) — ${amountDisplay}`,
      rateRevisionSuffix: (revision: number) => `(rev. ${revision})`,
      passengersCompact: (adults: number, children: number, infants: number) => {
        const total = adults + children + infants;
        const parts: string[] = [`${adults} ad`];
        if (children > 0) parts.push(`${children} ni`);
        if (infants > 0) parts.push(`${infants} inf`);
        return `${total} pax (${parts.join(", ")})`;
      },
    },
    detail: {
      title: (code: string) => `Reservación ${code}`,
      dataHeading: "Datos del traslado",
      routeItemLabel: (index: number) => `Ruta ${index}`,
      multipleRoutesEditNotice:
        "Esta reserva tiene varias rutas; su edición llegará con los traslados completos",
      pricingHeading: "Precio y tarifa congelada",
      notesHeading: "Notas",
      historyHeading: "Historial de cambios",
      publicNotesLabel: "Notas públicas (aparecen en el voucher)",
      internalNotesLabel: "Notas internas (uso exclusivo interno — nunca en el voucher)",
      noNotes: "Sin notas",
      totalLabel: "Total calculado",
      appliedRateLabel: "Tarifa congelada",
      revisionLabel: (revision: number) => `Revisión ${revision}`,
    },
    voucher: {
      heading: "Voucher · Lo que verá el cliente",
      subtitle:
        "Vista previa generada exclusivamente desde la proyección externa autorizada para el cliente.",
      loading: "Cargando vista previa del voucher…",
      error: "No se pudo cargar el voucher de esta reservación.",
      passengersSummary: (adults: number, children: number, infants: number) =>
        `${adults} adulto(s), ${children} niño(s), ${infants} infante(s)`,
      companionsLabel: "Acompañantes",
      agencyLabel: "Agencia",
      referenceLabel: "Referencia",
      flightLabel: "Vuelo",
      publicNotesLabel: "Indicaciones para el pasajero",
      arrivalTransferLabel: "Traslado de llegada",
    },
    errors: {
      loadListFailed: "No se pudo cargar el listado de reservaciones.",
      loadDetailFailed: "No se pudo cargar el detalle de la reservación.",
      loadVoucherFailed: "No se pudo cargar el voucher de la reservación.",
      loadRepresentativesFailed: "No se pudieron cargar los representantes internos.",
      saveFailed: "No se pudo guardar la reservación.",
    },
  },
} as const;
