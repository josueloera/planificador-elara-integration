const fechaLocalQR = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
import ExportDocument from './ExportDocument';
import AdecuacionesQR from './AdecuacionesQR';
import { actividadAsignada } from '../qrAssignments';
import { rangoDelCiclo } from '../evaluacionAutomatica';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
const ExamScan = React.lazy(() => import('./ExamScan'));
import { QRCodeSVG } from 'qrcode.react';
import { exportarAsistenciaExcel, exportarTrabajosExcel, calcularSemanaEscolar } from '../utils/excelExporter';
import jsQR from 'jsqr';
import { prepararFotoAlumno } from '../alumnoFoto.js';

const CAMPOS_FORMATIVOS = [
  'LENGUAJES',
  'SABERES Y PENSAMIENTO CIENTÍFICO',
  'ÉTICA, NATURALEZA Y SOCIEDADES',
  'DE LO HUMANO Y LO COMUNITARIO'
];

const INFO_CAMPOS = {
  'LENGUAJES': {
    id: 'LENGUAJES',
    nombreCorto: 'Lenguajes',
    icono: '🟣',
    colorBg: '#f3e8ff',
    colorTexto: '#6b21a8',
    colorBorde: '#c084fc'
  },
  'SABERES Y PENSAMIENTO CIENTÍFICO': {
    id: 'SABERES Y PENSAMIENTO CIENTÍFICO',
    nombreCorto: 'Saberes y P.C.',
    icono: '🟢',
    colorBg: '#ccfbf1',
    colorTexto: '#0f766e',
    colorBorde: '#5eead4'
  },
  'ÉTICA, NATURALEZA Y SOCIEDADES': {
    id: 'ÉTICA, NATURALEZA Y SOCIEDADES',
    nombreCorto: 'Ética, Nat. y Soc.',
    icono: '🔵',
    colorBg: '#e0f2fe',
    colorTexto: '#0369a1',
    colorBorde: '#7dd3fc'
  },
  'DE LO HUMANO Y LO COMUNITARIO': {
    id: 'DE LO HUMANO Y LO COMUNITARIO',
    nombreCorto: 'De lo Humano',
    icono: '🟠',
    colorBg: '#ffedd5',
    colorTexto: '#c2410c',
    colorBorde: '#fdba74'
  }
};

const getInfoCampo = (campo) => {
  if (!campo) return INFO_CAMPOS['LENGUAJES'];
  return INFO_CAMPOS[campo] || {
    id: campo,
    nombreCorto: campo,
    icono: '📚',
    colorBg: '#f1f5f9',
    colorTexto: '#334155',
    colorBorde: '#94a3b8'
  };
};

export const normalizarCampo = (value) => {
  const text = String(value || 'LENGUAJES').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toUpperCase().replace(/\s+/g, ' ');
  if (text === 'SABERES' || text.startsWith('SABERES Y')) return 'SABERES';
  if (text === 'ETICA' || text.startsWith('ETICA,') || text.startsWith('ETICA ')) return 'ETICA';
  if (text === 'HUMANO' || text.startsWith('DE LO HUMANO')) return 'HUMANO';
  if (text === 'LENGUAJES') return 'LENGUAJES';
  return text;
};

export const getNombreCampoDisplay = (c) => {
  const norm = normalizarCampo(c);
  if (norm === 'LENGUAJES') return 'Lenguajes';
  if (norm === 'SABERES') return 'Saberes y Pensamiento C.';
  if (norm === 'ETICA') return 'Ética, Nat. y Soc.';
  if (norm === 'HUMANO') return 'De lo Humano y lo Com.';
  return c || 'Lenguajes';
};

export default function ControlQR({
  grupoActual,
  alumnos = [],
  fechaEval,
  configCiclo,
  ipcRenderer,
  showToast,
  onAttendanceUpdated,
  onGradeSaved,
  onDateChanged,
  onGradesImported,
  nivel = 'primaria'
}) {
  const esSecundaria = nivel === 'secundaria';
  const ciclo = rangoDelCiclo(configCiclo);
  const camposDisponibles = useMemo(() => esSecundaria
    ? [grupoActual?.nombre_disciplina || 'Materia del grupo']
    : CAMPOS_FORMATIVOS, [esSecundaria, grupoActual?.nombre_disciplina]);
  const [activeTab, setActiveTab] = useState('ESCANER'); // 'ESCANER', 'ASISTENCIA', 'EVALUACION', 'HISTORIAL', 'GAFETES'
  const [modoEscaneo, setModoEscaneo] = useState('ASISTENCIA'); // 'ASISTENCIA' o 'TRABAJO'
  
  // Fecha seleccionada para visualización y registro diario
  const [fechaActualQR, setFechaActualQR] = useState(fechaEval || fechaLocalQR());

  useEffect(() => {
    if (fechaEval && fechaEval !== fechaActualQR) {
      setFechaActualQR(fechaEval);
    }
  }, [fechaEval]);

  // Conexión Móvil
  const [localIp, setLocalIp] = useState('127.0.0.1');
  const [wsPort, setWsPort] = useState(3000);
  const [listaIps, setListaIps] = useState([]);
  const [subtipoAsistencia, setSubtipoAsistencia] = useState('PRESENTE'); // 'PRESENTE', 'RETARDO', 'FALTA', 'JUSTIFICADO'
  
  // Evaluación de Trabajos Diarios y Selección Ágil de Tareas
  const [campoSeleccionado, setCampoSeleccionado] = useState(camposDisponibles[0]);
  const [criterioSeleccionado, setCriterioSeleccionado] = useState(null);
  const [calificacionActual, setCalificacionActual] = useState(10);
  const [tituloTrabajo, setTituloTrabajo] = useState('Tarea 1');
  const [tareaAnterior, setTareaAnterior] = useState(null);
  const [sugerenciasGlobales, setSugerenciasGlobales] = useState([]);
  const [vistaModoEvaluacion, setVistaModoEvaluacion] = useState('MATRIZ'); // 'MATRIZ' o 'LISTA'

  // Estados dedicados para creación y edición amigable de actividades
  const [creandoNuevaActividad, setCreandoNuevaActividad] = useState(false);
  const [nuevoNombreActividad, setNuevoNombreActividad] = useState('');
  const [nuevoCampoActividad, setNuevoCampoActividad] = useState(camposDisponibles[0]);
  const [nuevoTipoActividad, setNuevoTipoActividad] = useState('GENERAL');
  const [alumnosAdecuacionActividad, setAlumnosAdecuacionActividad] = useState([]);
  const [destinatariosActividad, setDestinatariosActividad] = useState([]);
  const [cargandoAlumnosAdecuacion, setCargandoAlumnosAdecuacion] = useState(false);
  const [editandoActividad, setEditandoActividad] = useState(null); // { nombreOriginal, nombre, campo }

  useEffect(() => {
    if (!creandoNuevaActividad || !grupoActual?.id || !ipcRenderer) return undefined;
    let vigente = true;
    setCargandoAlumnosAdecuacion(true);
    ipcRenderer.invoke('get-qr-adecuaciones', grupoActual.id, ciclo.inicio, ciclo.fin, nuevoCampoActividad)
      .then(ids => {
        if (!vigente) return;
        const seleccionados = Array.isArray(ids) ? ids : [];
        setAlumnosAdecuacionActividad(seleccionados);
        setDestinatariosActividad(seleccionados);
      })
      .catch(error => { if (vigente) showToast?.(`No se pudieron cargar los alumnos NEE: ${error.message}`); })
      .finally(() => { if (vigente) setCargandoAlumnosAdecuacion(false); });
    return () => { vigente = false; };
  }, [creandoNuevaActividad, grupoActual?.id, ciclo.inicio, ciclo.fin, nuevoCampoActividad, ipcRenderer]);

  // Historial en vivo y datos del día
  const [historialEscaneos, setHistorialEscaneos] = useState([]);
  const [ultimoEscaneado, setUltimoEscaneado] = useState(null);
  const [asistenciaDia, setAsistenciaDia] = useState({});
  const [trabajosDia, setTrabajosDia] = useState([]);

  const [asignacionesDia, setAsignacionesDia] = useState([]);
  const [actividadesHist, setActividadesHist] = useState([]);
  const [asignacionesListas, setAsignacionesListas] = useState(false);
  const diaRequestRef = useRef(0);
  const scopeRef = useRef('');
  const scope = `${grupoActual?.id}:${fechaActualQR}`;
  scopeRef.current = scope;
  const migrationRef = useRef({});
  const recuperarActividadesLocales = () => {
    const group = grupoActual?.id;
    if (!group) return Promise.resolve();
    if (!migrationRef.current[group]) migrationRef.current[group] = (async () => {
      const prefix = `actividades_creadas_${group}_`, days = [];
      for (let i=0;i<localStorage.length;i++) {
        const key=localStorage.key(i);
        if (!key?.startsWith(prefix)) continue;
        const fecha=key.slice(prefix.length);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
        const raw=localStorage.getItem(key)||'{}';
        if(localStorage.getItem('qr_migrado_'+key)===raw)continue;
        const saved=JSON.parse(raw);
        if(saved && typeof saved==='object' && !Array.isArray(saved)) days.push({key,raw,fecha, actividades:Object.entries(saved).map(([nombre,campo])=>({nombre,campo}))});
      }
      if (days.length) { await ipcRenderer.invoke('import-qr-actividades-locales',group,days); for(const day of days) localStorage.setItem('qr_migrado_'+day.key,day.raw); }
    })().catch(error=>{delete migrationRef.current[group];throw error;});
    return migrationRef.current[group];
  };
  const cargarAsignaciones = async () => {
    const current = scope;
    await recuperarActividadesLocales();
    const rows = await ipcRenderer.invoke('get-qr-actividades', grupoActual?.id, fechaActualQR, fechaActualQR);
    if (scopeRef.current === current) {
      setAsignacionesDia(rows.map(a => esSecundaria ? { ...a, campo: camposDisponibles[0] } : a));
      setAsignacionesListas(true);
    }
  };
  useEffect(() => {
    setAsignacionesDia([]); setAsignacionesListas(false); setTrabajosDia([]);
    setCreandoNuevaActividad(false); setEditandoActividad(null);
    if (ipcRenderer && grupoActual?.id) cargarAsignaciones().catch(e => showToast?.(e.message));
  }, [ipcRenderer, grupoActual?.id, fechaActualQR]);

  // Perfiles / Fotos de alumnos
  const [perfilesMap, setPerfilesMap] = useState({});

  // Referencia para evitar escaneos duplicados por mantener la cámara sobre el QR
  const lastScanRef = useRef({ code: '', studentId: null, timestamp: 0 });

  // Cámara Web
  const [camaraActiva, setCamaraActiva] = useState(false);
  const [camaraError, setCamaraError] = useState('');
  const [camaraDispositivos, setCamaraDispositivos] = useState([]);
  const [camaraSeleccionada, setCamaraSeleccionada] = useState('');
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const animFrameRef = useRef(null);

  // Estados para la pestaña: HISTORIAL Y REPORTES
  const [fechaInicioHistorial, setFechaInicioHistorial] = useState(ciclo.inicio);
  const [fechaFinHistorial, setFechaFinHistorial] = useState(ciclo.fin);
  useEffect(() => {
    setFechaInicioHistorial(ciclo.inicio);
    setFechaFinHistorial(ciclo.fin);
  }, [ciclo.inicio, ciclo.fin]);
  const [subTabHistorial, setSubTabHistorial] = useState('ASISTENCIA'); // 'ASISTENCIA' o 'TRABAJOS'
  const [campoFiltroHistorial, setCampoFiltroHistorial] = useState('TODOS');
  const [vistaModoAsistencia, setVistaModoAsistencia] = useState('RESUMEN'); // 'RESUMEN' o 'MATRIZ'
  const [vistaModoTrabajos, setVistaModoTrabajos] = useState('MATRIZ'); // 'MATRIZ' o 'BITACORA'
  const [resumenAsistenciaHist, setResumenAsistenciaHist] = useState([]);
  const [asistenciaRangoDetalle, setAsistenciaRangoDetalle] = useState([]);
  const [resumenTrabajosHist, setResumenTrabajosHist] = useState([]);
  const [trabajosRangoDetalle, setTrabajosRangoDetalle] = useState([]);
  const [cargandoHistorial, setCargandoHistorial] = useState(false);
  const historialRequestRef = useRef(0);
  const rangoHistorialValido = Boolean(fechaInicioHistorial && fechaFinHistorial && fechaInicioHistorial <= fechaFinHistorial);

  // Modales de exportación a criterios
  const [showModalExportAsis, setShowModalExportAsis] = useState(false);
  const [showModalExportTrab, setShowModalExportTrab] = useState(false);
  const [showExamQuickMenu, setShowExamQuickMenu] = useState(false);
  const [showExamManager, setShowExamManager] = useState(false);
  const [criterioDestinoAsis, setCriterioDestinoAsis] = useState('');
  const [criterioDestinoTrab, setCriterioDestinoTrab] = useState('');
  const [tipoVinculoTrab, setTipoVinculoTrab] = useState('trabajos');
  const [campoDestinoAsis, setCampoDestinoAsis] = useState('TODOS');
  const [escalaDestinoAsis, setEscalaDestinoAsis] = useState(10);
  const [criteriosGrupo, setCriteriosGrupo] = useState([]);
  const [cargandoCriterios, setCargandoCriterios] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [exportarAsistenciaTodas, setExportarAsistenciaTodas] = useState(false);
  const [vinculacionGuardada, setVinculacionGuardada] = useState(null);
  const [mostrarAyudaVinculacion, setMostrarAyudaVinculacion] = useState(false);

  // Cargar IP local, Asistencias, Trabajos y Perfiles guardados en SQLite para la fecha actual
  const cargarDatosDia = () => {
    const request = ++diaRequestRef.current;
    if (ipcRenderer) {
      ipcRenderer.invoke('get-ws-info').then(info => {
        if (info) {
          if (info.ip) setLocalIp(info.ip);
          if (info.port) setWsPort(info.port);
          if (info.ips) setListaIps(info.ips);
        }
      }).catch(console.error);

      ipcRenderer.invoke('get-local-ip').then(ip => setLocalIp(ip || '127.0.0.1')).catch(console.error);
      ipcRenderer.invoke('get-local-ips').then(ips => setListaIps(ips || [])).catch(console.error);
      
      ipcRenderer.invoke('get-asistencia-fecha', fechaActualQR, grupoActual?.id).then(rows => {
        const map = {};
        (rows || []).forEach(r => { map[r.alumno_id] = r.estado; });
        setAsistenciaDia(map);
      }).catch(console.error);

      ipcRenderer.invoke('get-trabajos-qr', fechaActualQR, grupoActual?.id).then(rows => {
        if (request !== diaRequestRef.current) return;
        setTrabajosDia((rows || []).map(t => esSecundaria ? { ...t, campo: camposDisponibles[0] } : t));
      }).catch(error => showToast?.('No se pudieron leer las actividades guardadas: '+error.message));

      ipcRenderer.invoke('get-todos-perfiles').then(map => {
        setPerfilesMap(map || {});
      }).catch(console.error);

      ipcRenderer.invoke('get-tareas-lista-grupo', grupoActual?.id).then(lista => {
        if (lista && lista.length > 0) {
          setSugerenciasGlobales(Array.from(new Set(lista)));
        }
      }).catch(console.error);
    }
  };

  // Clave de almacenamiento local para persistir actividades creadas del día por grupo
  const storageKeyActividades = useMemo(() => {
    return `actividades_creadas_${grupoActual?.id || 'default'}_${fechaActualQR}`;
  }, [grupoActual?.id, fechaActualQR]);

  const [actividadesCreadas, setActividadesCreadas] = useState(() => {
    try {
      const initKey = `actividades_creadas_${grupoActual?.id || 'default'}_${fechaActualQR}`;
      const saved = localStorage.getItem(initKey);
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  });

  // Recargar actividades creadas al cambiar de grupo o fecha
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKeyActividades);
      setActividadesCreadas(saved ? JSON.parse(saved) : {});
    } catch (e) {
      setActividadesCreadas({});
    }
  }, [storageKeyActividades]);

  const guardarActividadCreada = (nombre, campo) => {
    const nomTrim = (nombre || '').trim();
    if (!nomTrim) return;
    setActividadesCreadas(prev => {
      const updated = { ...prev, [nomTrim]: campo || camposDisponibles[0] };
      try {
        localStorage.setItem(storageKeyActividades, JSON.stringify(updated));
        localStorage.setItem('qr_migrado_'+storageKeyActividades, JSON.stringify(updated));
      } catch (e) {
        console.error(e);
      }
      return updated;
    });
  };

  const removerActividadCreada = (nombre) => {
    setActividadesCreadas(prev => {
      const updated = { ...prev };
      delete updated[nombre];
      try {
        localStorage.setItem(storageKeyActividades, JSON.stringify(updated));
        localStorage.setItem('qr_migrado_'+storageKeyActividades, JSON.stringify(updated));
      } catch (e) {
        console.error(e);
      }
      return updated;
    });
  };

  // Listado consolidado de actividades del día (con su respectiva materia / campo formativo y conteo de entregas)
  const actividadesDelDia = useMemo(() => {
    const map = new Map();

    // 1. Tareas reales guardadas en SQLite para esta fecha
    (trabajosDia || []).forEach(t => {
      const nombre = t.nombre_trabajo?.trim();
      if (nombre) {
        if (!map.has(nombre)) {
          map.set(nombre, {
            nombre,
            campo: t.campo || camposDisponibles[0],
            entregas: 0
          });
        }
        map.get(nombre).entregas += 1;
      }
    });

    // 2. Actividades agregadas manualmente para este día (incluso si tienen 0 entregas aún)
    Object.entries(actividadesCreadas || {}).forEach(([nom, cmp]) => {
      const nomTrim = nom?.trim();
      if (nomTrim) {
        if (!map.has(nomTrim)) {
          map.set(nomTrim, {
            nombre: nomTrim,
            campo: esSecundaria ? camposDisponibles[0] : (cmp || camposDisponibles[0]),
            entregas: 0
          });
        } else if (cmp && (!map.get(nomTrim).campo || map.get(nomTrim).campo === 'GENERAL')) {
          map.get(nomTrim).campo = cmp;
        }
      }
    });

    for (const act of asignacionesDia) map.set(act.nombre, { ...map.get(act.nombre), ...act });

    return Array.from(map.values());
  }, [trabajosDia, actividadesCreadas, tituloTrabajo, campoSeleccionado, esSecundaria, camposDisponibles, asignacionesDia]);

  const actividadesCaptura = useMemo(() => actividadesDelDia.filter(a => (a.categoria || 'TRABAJO') === (['TAREA', 'EXAMEN'].includes(modoEscaneo) ? modoEscaneo : 'TRABAJO')), [actividadesDelDia, modoEscaneo]);
  useEffect(() => {
    setCreandoNuevaActividad(false); setEditandoActividad(null);
    const primera = actividadesCaptura[0];
    setTituloTrabajo(actual => actividadesCaptura.some(a => a.nombre === actual) ? actual : primera?.nombre || '');
    if (primera?.campo) setCampoSeleccionado(primera.campo);
  }, [modoEscaneo]);

  const tareaAplica = (nombre, id) => actividadAsignada(actividadesDelDia.find(a => a.nombre === nombre), id);
  const crearActividadGeneral = async (nombre, campo) => {
    const ids = fechaActualQR >= ciclo.inicio && fechaActualQR <= ciclo.fin
      ? await ipcRenderer.invoke('get-qr-adecuaciones', grupoActual.id, ciclo.inicio, ciclo.fin, campo) : [];
    return ipcRenderer.invoke('save-qr-actividad', grupoActual.id, fechaActualQR, {
      nombre, campo, categoria: ['TAREA', 'EXAMEN'].includes(modoEscaneo) ? modoEscaneo : 'TRABAJO', modo: 'GENERAL', alumno_ids: alumnos.filter(a => !ids.includes(a.id)).map(a => a.id)
    });
  };
  const asegurarActividad = async (nombre, campo) => {
    if (!asignacionesListas) throw new Error('Espera a que carguen las actividades del grupo.');
    const current = scope;
    let act = asignacionesDia.find(a => a.nombre === nombre);
    if (act && (act.categoria || 'TRABAJO') !== (['TAREA', 'EXAMEN'].includes(modoEscaneo) ? modoEscaneo : 'TRABAJO')) throw new Error('Selecciona una actividad del apartado actual.');
    if (!nombre?.trim()) throw new Error('Crea o selecciona una actividad antes de calificar.');
    if (!act) {
      act = await crearActividadGeneral(nombre, campo);
      if (scopeRef.current === current) await cargarAsignaciones();
    }
    if (scopeRef.current !== current) throw new Error('Cambió el grupo o la fecha. Vuelve a seleccionar la actividad.');
    return act;
  };

  // Nombres de tareas disponibles (mantiene compatibilidad total con Matriz y componentes existentes)
  const tareasDisponibles = useMemo(() => {
    return actividadesCaptura.map(a => a.nombre);
  }, [actividadesCaptura]);

  // Sincronizar tarea activa y su materia al cambiar de fecha o actividades
  useEffect(() => {
    if (actividadesCaptura.length > 0) {
      const existe = actividadesCaptura.find(a => a.nombre === tituloTrabajo);
      if (!existe) {
        setTituloTrabajo(actividadesCaptura[0].nombre);
        setCampoSeleccionado(actividadesCaptura[0].campo || camposDisponibles[0]);
      } else {
        if (existe.campo && existe.campo !== campoSeleccionado) {
          setCampoSeleccionado(existe.campo);
        }
      }
    }
  }, [fechaActualQR, trabajosDia, actividadesCreadas, asignacionesDia]);

  // Cambiar de actividad activa con 1 clic (sincronizando nombre y su materia correspondiente)
  const seleccionarActividad = (act) => {
    if (!act || !act.nombre) return;
    const nombre = act.nombre.trim();
    if (act.campo) setCampoSeleccionado(act.campo);
    if (nombre !== tituloTrabajo) {
      setTareaAnterior(tituloTrabajo);
      setTituloTrabajo(nombre);
      if (act.campo) {
        setCampoSeleccionado(act.campo);
      }
      if (showToast) {
        const info = getInfoCampo(act.campo);
        showToast(`🎯 Tarea activa: ${nombre} (${info.nombreCorto})`);
      }
    }
  };

  const cambiarTareaActiva = (nuevaTarea) => {
    if (!nuevaTarea || !nuevaTarea.trim()) return;
    const trimmed = nuevaTarea.trim();
    const act = actividadesDelDia.find(a => a.nombre === trimmed);
    if (act) {
      seleccionarActividad(act);
    } else {
      if (trimmed !== tituloTrabajo) {
        setTareaAnterior(tituloTrabajo);
        setTituloTrabajo(trimmed);
        if (showToast) showToast(`🎯 Tarea activa: ${trimmed}`);
      }
    }
  };

  // Abrir formulario para crear una nueva actividad con nombre y materia
  const abrirCreadorActividad = () => {
    const num = actividadesDelDia.length + 1;
    setNuevoNombreActividad(`${modoEscaneo === 'EXAMEN' ? 'Examen' : modoEscaneo === 'TAREA' ? 'Tarea' : 'Actividad'} ${num}`);
    setNuevoCampoActividad(campoSeleccionado || camposDisponibles[0]);
    setNuevoTipoActividad('GENERAL');
    setCreandoNuevaActividad(true);
    setEditandoActividad(null);
  };

  // Confirmar creación de nueva actividad
  const handleConfirmarNuevaActividad = async () => {
    const nomTrim = (nuevoNombreActividad || '').trim();
    if (!nomTrim) {
      if (showToast) showToast('⚠️ Escribe un nombre para la actividad');
      return;
    }
    try {
      if (actividadesDelDia.some(a => a.nombre === nomTrim)) throw new Error('Ya existe una actividad con ese nombre.');
      if (nuevoTipoActividad === 'NEE') {
        const alumnoIds = destinatariosActividad.filter(id => alumnosAdecuacionActividad.some(neeId => String(neeId) === String(id)));
        if (cargandoAlumnosAdecuacion) throw new Error('Espera a que termine la carga de alumnos NEE.');
        if (!alumnoIds.length) throw new Error('Selecciona al menos un alumno NEE para esta actividad.');
        await ipcRenderer.invoke('save-qr-actividad', grupoActual.id, fechaActualQR, {
          nombre: nomTrim, campo: nuevoCampoActividad, categoria: ['TAREA', 'EXAMEN'].includes(modoEscaneo) ? modoEscaneo : 'TRABAJO', modo: 'ADAPTADA', alumno_ids: alumnoIds
        });
      } else if (nuevoTipoActividad === 'TODOS') {
        await ipcRenderer.invoke('save-qr-actividad', grupoActual.id, fechaActualQR, {
          nombre: nomTrim, campo: nuevoCampoActividad, categoria: ['TAREA', 'EXAMEN'].includes(modoEscaneo) ? modoEscaneo : 'TRABAJO', modo: 'TODOS', alumno_ids: alumnos.map(a => a.id)
        });
      } else {
        await crearActividadGeneral(nomTrim, nuevoCampoActividad);
      }
      await cargarAsignaciones();
    } catch (e) { showToast?.(e.message); return; }
    guardarActividadCreada(nomTrim, nuevoCampoActividad);
    if (nomTrim !== tituloTrabajo) {
      setTareaAnterior(tituloTrabajo);
    }
    setTituloTrabajo(nomTrim);
    setCampoSeleccionado(nuevoCampoActividad);
    setCreandoNuevaActividad(false);
    setNuevoNombreActividad('');
    if (showToast) {
      const info = getInfoCampo(nuevoCampoActividad);
      showToast(`🎉 Actividad creada: "${nomTrim}" (${info.nombreCorto})`);
    }
  };

  // Iniciar edición controlada de nombre y materia de una actividad
  const iniciarEdicionActividad = (act, e) => {
    if (e) e.stopPropagation();
    setEditandoActividad({
      nombreOriginal: act.nombre,
      nombre: act.nombre,
      campo: act.campo || camposDisponibles[0],
      fecha: act.fecha || fechaActualQR,
      alumno_ids: Array.isArray(act.alumno_ids) ? act.alumno_ids : alumnos.map(a => a.id),
      modo: act.modo || 'TODOS',
      categoria: act.categoria || 'TRABAJO'
    });
    setCreandoNuevaActividad(false);
  };

  // Guardar edición de nombre y materia
  const handleGuardarEdicionActividad = async () => {
    if (!editandoActividad) return;
    const nombreOrig = editandoActividad.nombreOriginal;
    const nuevoNom = (editandoActividad.nombre || '').trim();
    const nuevoCmp = editandoActividad.campo || camposDisponibles[0];

    if (!nuevoNom) {
      if (showToast) showToast('⚠️ El nombre de la actividad no puede estar vacío');
      return;
    }

    if (ipcRenderer) {
      try {
        await ipcRenderer.invoke('move-qr-actividad', grupoActual?.id, fechaActualQR, editandoActividad.fecha, nombreOrig, {
          nombre: nuevoNom, campo: nuevoCmp, alumno_ids: editandoActividad.alumno_ids, modo: editandoActividad.modo, categoria: editandoActividad.categoria
        });
      } catch (err) {
        showToast?.(err.message); return;
      }
    }

    setTrabajosDia(prev => (prev || []).map(t => {
      if (t.nombre_trabajo === nombreOrig) {
        return { ...t, nombre_trabajo: nuevoNom, campo: nuevoCmp, fecha: editandoActividad.fecha };
      }
      return t;
    }));

    const fechaDestino = editandoActividad.fecha;
    setEditandoActividad(null);
    if (fechaDestino !== fechaActualQR) {
      setFechaActualQR(fechaDestino);
      onDateChanged?.(fechaDestino);
    }
    await cargarAsignaciones();
    try {
      const oldKey = `actividades_creadas_${grupoActual?.id || 'default'}_${fechaActualQR}`;
      const oldMap = JSON.parse(localStorage.getItem(oldKey) || '{}');
      delete oldMap[nombreOrig];
      localStorage.setItem(oldKey, JSON.stringify(oldMap));
      localStorage.setItem(`qr_migrado_${oldKey}`, JSON.stringify(oldMap));
      const newKey = `actividades_creadas_${grupoActual?.id || 'default'}_${fechaDestino}`;
      const newMap = JSON.parse(localStorage.getItem(newKey) || '{}');
      newMap[nuevoNom] = nuevoCmp;
      localStorage.setItem(newKey, JSON.stringify(newMap));
      localStorage.setItem(`qr_migrado_${newKey}`, JSON.stringify(newMap));
      if (fechaDestino === fechaActualQR) setActividadesCreadas(newMap);
    } catch (error) { console.error('No se pudo actualizar la copia local de la actividad QR:', error); }

    if (tituloTrabajo === nombreOrig) {
      setTituloTrabajo(nuevoNom);
      setCampoSeleccionado(nuevoCmp);
    }
    if (tareaAnterior === nombreOrig) {
      setTareaAnterior(nuevoNom);
    }

    setEditandoActividad(null);
    if (showToast) showToast(`✏️ Actividad "${nuevoNom}" actualizada con éxito`);
  };

  // Eliminar actividad del día
  const eliminarActividadDelDia = async (nombreActividad, e) => {
    if (e) e.stopPropagation();
    if (!window.confirm(`¿Deseas eliminar la actividad "${nombreActividad}" de este día (${fechaActualQR})? Se borrarán sus calificaciones registradas.`)) return;

    if (ipcRenderer) {
      try {
        await ipcRenderer.invoke('delete-actividad-fecha', fechaActualQR, nombreActividad, grupoActual?.id);
        setTrabajosDia(prev => prev.filter(t => t.nombre_trabajo !== nombreActividad));
      } catch (err) {
        showToast?.(err.message); return;
      }
    }

    await cargarAsignaciones();
    removerActividadCreada(nombreActividad);

    const restantes = actividadesDelDia.filter(a => a.nombre !== nombreActividad);
    if (tituloTrabajo === nombreActividad) {
      if (restantes.length > 0) {
        setTituloTrabajo(restantes[0].nombre);
        setCampoSeleccionado(restantes[0].campo || camposDisponibles[0]);
      } else {
        setTituloTrabajo('Tarea 1');
        setCampoSeleccionado(camposDisponibles[0]);
      }
      setTareaAnterior(null);
    }
    if (showToast) showToast(`🗑️ Actividad "${nombreActividad}" eliminada de este día`);
  };

  const registrarTrabajoAlumnoDirecto = async (alumnoId, alumnoNombre, nombreTarea, nota) => {
    const valNota = Number(nota);
    if (!Number.isFinite(valNota) || valNota < 0 || valNota > 10) return;
    const nombreT = nombreTarea || tituloTrabajo;
    const actObj = actividadesDelDia.find(a => a.nombre === nombreT);
    const campoFinal = actObj?.campo || campoSeleccionado;
    
    if (ipcRenderer) {
      try {
        const assigned = await asegurarActividad(nombreT, campoFinal);
        if (!actividadAsignada(assigned, alumnoId)) throw new Error('Esta actividad no está asignada al alumno. Selecciona una de sus actividades.');
        const resTrabajo = await ipcRenderer.invoke('save-trabajo-qr', alumnoId, campoFinal, nombreT, fechaActualQR, valNota, grupoActual?.id);
        if (scopeRef.current !== scope) return;
        setTrabajosDia(prev => {
          const sinEste = prev.filter(t => !(String(t.alumno_id) === String(alumnoId) && t.nombre_trabajo === nombreT));
          return [resTrabajo, ...sinEste];
        });
      } catch (err) {
        showToast?.(err.message); return;
      }
    }

    const nuevoLog = {
      id: Date.now(),
      tipo: 'TRABAJO',
      alumnoId,
      alumno: alumnoNombre,
      campo: campoFinal,
      actividad: nombreT,
      nota: valNota,
      hora: new Date().toLocaleTimeString()
    };

    setUltimoEscaneado(nuevoLog);
    setHistorialEscaneos(prev => [nuevoLog, ...prev.slice(0, 19)]);
    playBeep();
    if (showToast) showToast(`🌟 Trabajo Registrado (${valNota}): ${alumnoNombre} - ${nombreT}`);
  };

  useEffect(() => {
    cargarDatosDia();
  }, [ipcRenderer, fechaActualQR, grupoActual]);

  // Cargar datos históricos para la pestaña HISTORIAL
  const cargarHistorial = async () => {
    if (!ipcRenderer) return;
    const requestId = ++historialRequestRef.current;
    if (!rangoHistorialValido) {
      setResumenAsistenciaHist([]);
      setAsistenciaRangoDetalle([]);
      setResumenTrabajosHist([]);
      setTrabajosRangoDetalle([]);
      setActividadesHist([]);
      setCargandoHistorial(false);
      return;
    }
    setCargandoHistorial(true);
    try {
      await recuperarActividadesLocales();
      const [resAsis, detAsis, resTrab, detTrab, acts] = await Promise.all([
        ipcRenderer.invoke('get-resumen-asistencia', grupoActual?.id, fechaInicioHistorial, fechaFinHistorial),
        ipcRenderer.invoke('get-asistencia-rango', grupoActual?.id, fechaInicioHistorial, fechaFinHistorial),
        ipcRenderer.invoke('get-resumen-trabajos', grupoActual?.id, fechaInicioHistorial, fechaFinHistorial, campoFiltroHistorial),
        ipcRenderer.invoke('get-trabajos-rango', grupoActual?.id, fechaInicioHistorial, fechaFinHistorial, campoFiltroHistorial),
        ipcRenderer.invoke('get-qr-actividades', grupoActual?.id, fechaInicioHistorial, fechaFinHistorial, campoFiltroHistorial)
      ]);
      if (requestId !== historialRequestRef.current) return;
      setResumenAsistenciaHist(resAsis || []);
      setAsistenciaRangoDetalle(detAsis || []);
      setResumenTrabajosHist(resTrab || []);
      setActividadesHist((acts || []).map(a => esSecundaria ? { ...a, campo: camposDisponibles[0] } : a));
      setTrabajosRangoDetalle((detTrab || []).map(t => esSecundaria ? { ...t, campo: camposDisponibles[0] } : t));
    } catch (err) {
      if (requestId === historialRequestRef.current) {
        console.error("Error al cargar historial:", err);
        if (showToast) showToast('❌ No se pudo cargar el historial del grupo.');
      }
    } finally {
      if (requestId === historialRequestRef.current) setCargandoHistorial(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'HISTORIAL') {
      cargarHistorial();
    }
  }, [activeTab, fechaInicioHistorial, fechaFinHistorial, campoFiltroHistorial, grupoActual]);

  useEffect(() => {
    if (!ipcRenderer) return;
    let timer;
    const actualizar = (_, payload = {}) => {
      if (payload.grupo_id && payload.grupo_id !== grupoActual?.id) return;
      clearTimeout(timer);
      timer = setTimeout(() => { if (activeTab === 'HISTORIAL') cargarHistorial(); }, 100);
    };
    ipcRenderer.on('evaluacion-qr-actualizada', actualizar);
    return () => { clearTimeout(timer); ipcRenderer.removeListener('evaluacion-qr-actualizada', actualizar); };
  }, [ipcRenderer, activeTab, grupoActual?.id, fechaInicioHistorial, fechaFinHistorial, campoFiltroHistorial]);

  // Presets rápidos para fechas de historial
  const setPresetFechas = (tipo) => {
    const hoy = new Date();
    const hoyStr = fechaLocalQR(hoy);
    if (tipo === 'SEMANA') {
      const diaSemana = hoy.getDay() || 7; // 1 = lunes, 7 = domingo
      const lunes = new Date(hoy);
      lunes.setDate(hoy.getDate() - (diaSemana - 1));
      setFechaInicioHistorial(fechaLocalQR(lunes));
      setFechaFinHistorial(hoyStr);
    } else if (tipo === 'MES') {
      const primeroMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
      setFechaInicioHistorial(fechaLocalQR(primeroMes));
      setFechaFinHistorial(hoyStr);
    } else if (tipo === '30DIAS') {
      const hace30 = new Date(hoy);
      hace30.setDate(hoy.getDate() - 30);
      setFechaInicioHistorial(fechaLocalQR(hace30));
      setFechaFinHistorial(hoyStr);
    } else if (tipo === 'CICLO') {
      setFechaInicioHistorial(ciclo.inicio);
      setFechaFinHistorial(ciclo.fin);
    }
  };

  // Escuchar escaneos recibidos desde el WebSocket de la App Móvil
  useEffect(() => {
    if (!ipcRenderer) return;

    const handleQrScanned = (event, dataStr) => {
      procesarCodigoEscaneado(dataStr);
    };

    ipcRenderer.on('qr-scanned', handleQrScanned);
    return () => {
      ipcRenderer.removeListener('qr-scanned', handleQrScanned);
    };
  }, [ipcRenderer, modoEscaneo, subtipoAsistencia, campoSeleccionado, criterioSeleccionado, calificacionActual, alumnos, fechaActualQR, grupoActual, tituloTrabajo, asignacionesDia, asignacionesListas, actividadesDelDia]);

  // Soporte directo Plug & Play para Pistolas / Lectores USB de Códigos QR y Barras (HID)
  useEffect(() => {
    let buffer = '';
    let lastKeyTime = Date.now();

    const handleKeyDown = (e) => {
      // Si el usuario está escribiendo intencionalmente en un input normal, no interferir
      if (['INPUT', 'TEXTAREA'].includes(e.target?.tagName) && e.target?.id !== 'scannerUsbInput') {
        return;
      }

      const currentTime = Date.now();
      // Los lectores USB envían caracteres en ráfagas rápidas (< 100ms)
      if (currentTime - lastKeyTime > 250) {
        buffer = '';
      }
      lastKeyTime = currentTime;

      if (e.key === 'Enter') {
        if (buffer.trim().length > 0) {
          procesarCodigoEscaneado(buffer.trim());
          buffer = '';
          e.preventDefault();
        }
      } else if (e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [modoEscaneo, subtipoAsistencia, campoSeleccionado, criterioSeleccionado, calificacionActual, alumnos, fechaActualQR, grupoActual, tituloTrabajo, asignacionesDia, asignacionesListas, actividadesDelDia]);

  // Recargar una vez al cambiar de grupo o abrir un modal, sin depender de la lista recibida.
  useEffect(() => {
    let active = true;
    setCriteriosGrupo([]);
    if (!ipcRenderer || !grupoActual?.id) {
      setCargandoCriterios(false);
      return () => { active = false; };
    }
    setCargandoCriterios(true);
    ipcRenderer.invoke('get-criterios', grupoActual.id).then(list => {
      if (active) setCriteriosGrupo(list || []);
    }).catch(err => {
      console.error(err);
      if (active && showToast) showToast('❌ No se pudieron cargar los criterios de evaluación.');
    }).finally(() => {
      if (active) setCargandoCriterios(false);
    });
    return () => { active = false; };
  }, [ipcRenderer, grupoActual?.id, showModalExportAsis, showModalExportTrab]);

  const criteriosDelCampo = useMemo(() => criteriosGrupo.filter(c => esSecundaria ||
    normalizarCampo(c.campo) === normalizarCampo(campoSeleccionado)), [criteriosGrupo, esSecundaria, campoSeleccionado]);
  useEffect(() => {
    setCriterioSeleccionado(prev => criteriosDelCampo.some(c => c.id === prev) ? prev : (criteriosDelCampo[0]?.id || null));
  }, [criteriosDelCampo]);

  const criteriosFiltradosTrab = useMemo(() => criteriosGrupo.filter(c => esSecundaria ||
    campoFiltroHistorial === 'TODOS' || normalizarCampo(c.campo) === normalizarCampo(campoFiltroHistorial)),
    [criteriosGrupo, esSecundaria, campoFiltroHistorial]);
  useEffect(() => {
    if (showModalExportTrab) setCriterioDestinoTrab(prev => criteriosFiltradosTrab.some(c => String(c.id) === prev)
      ? prev : String(criteriosFiltradosTrab.find(c => (tipoVinculoTrab === 'examenes' ? /examen/i : tipoVinculoTrab === 'tareas' ? /tarea/i : /trabaj|activid/i).test(c.nombre))?.id || ''));
  }, [showModalExportTrab, criteriosFiltradosTrab, tipoVinculoTrab]);

  const criteriosFiltradosAsis = useMemo(() => criteriosGrupo.filter(c => esSecundaria ||
    campoDestinoAsis === 'TODOS' || normalizarCampo(c.campo) === normalizarCampo(campoDestinoAsis)),
    [criteriosGrupo, esSecundaria, campoDestinoAsis]);
  useEffect(() => {
    if (showModalExportAsis) setCriterioDestinoAsis(prev => criteriosFiltradosAsis.some(c => String(c.id) === prev)
      ? prev : String(criteriosFiltradosAsis.find(c => /asistenc/i.test(c.nombre))?.id || ''));
  }, [showModalExportAsis, criteriosFiltradosAsis]);

  const criteriosAsistenciaDestino = useMemo(() => {
    const elegido = criteriosFiltradosAsis.find(c => String(c.id) === criterioDestinoAsis);
    if (!elegido) return [];
    const adicionales = !esSecundaria && exportarAsistenciaTodas
      ? criteriosGrupo.filter(c => c.id !== elegido.id && /asistenc/i.test(c.nombre)) : [];
    return [elegido, ...adicionales];
  }, [criteriosGrupo, criteriosFiltradosAsis, criterioDestinoAsis, esSecundaria, exportarAsistenciaTodas]);

  // Cámara web
  const iniciarCamara = useCallback(async (deviceId) => {
    setCamaraError('');
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
        streamRef.current = null;
      }
      const constraints = {
        video: deviceId ? { deviceId: { exact: deviceId }, facingMode: 'environment' } : { facingMode: 'environment' }
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }
      // Listar dispositivos de vídeo disponibles
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter(d => d.kind === 'videoinput');
      setCamaraDispositivos(videoDevices);
      setCamaraActiva(true);
    } catch (err) {
      setCamaraError(`No se pudo acceder a la cámara: ${err.message}`);
      setCamaraActiva(false);
    }
  }, []);

  const detenerCamara = useCallback(() => {
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamaraActiva(false);
    setCamaraError('');
  }, []);

  // Leer fotogramas de la cámara y decodificar QR con jsQR
  useEffect(() => {
    if (!camaraActiva) return;
    let activo = true;

    const tick = () => {
      if (!activo) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'dontInvert' });
        if (code && code.data) {
          procesarCodigoEscaneado(code.data);
        }
      }
      animFrameRef.current = requestAnimationFrame(tick);
    };

    animFrameRef.current = requestAnimationFrame(tick);
    return () => {
      activo = false;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [camaraActiva, modoEscaneo, subtipoAsistencia, campoSeleccionado, calificacionActual, alumnos, fechaActualQR, grupoActual, tituloTrabajo, asignacionesDia, asignacionesListas, actividadesDelDia]);

  // Detener cámara al desmontar el componente
  useEffect(() => () => detenerCamara(), []);

  // ─────────────────────────────────────────────────────────────────────────────

  // Reproducir sonido de confirmación al escanear
  const playBeep = () => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } catch (e) {
      console.log('Audio beep no soportado:', e);
    }
  };

  // Registrar asistencia directamente para un alumno
  const registrarAsistenciaDirecta = async (alumnoId, alumnoNombre, estadoTipo) => {
    setAsistenciaDia(prev => ({ ...prev, [alumnoId]: estadoTipo }));

    if (ipcRenderer) {
      try {
        await ipcRenderer.invoke('save-asistencia-qr', alumnoId, fechaActualQR, estadoTipo, grupoActual?.id);
      } catch (err) {
        console.error("Error guardando asistencia en SQLite:", err);
      }
    }

    if (onAttendanceUpdated) onAttendanceUpdated(alumnoId, fechaActualQR, estadoTipo);

    const nuevoLog = {
      id: Date.now(),
      tipo: 'ASISTENCIA',
      alumno: alumnoNombre,
      estado: estadoTipo,
      hora: new Date().toLocaleTimeString()
    };

    setUltimoEscaneado(nuevoLog);
    setHistorialEscaneos(prev => [nuevoLog, ...prev.slice(0, 19)]);
    if (showToast) showToast(`✅ Asistencia (${estadoTipo}): ${alumnoNombre}`);
  };

  // Procesar código escaneado
  const procesarCodigoEscaneado = async (codigoRaw) => {
    if (!codigoRaw) return;
    const raw = String(codigoRaw).trim();
    const now = Date.now();

    const timeDiff = now - lastScanRef.current.timestamp;
    if (lastScanRef.current.code === raw && timeDiff < 3000) {
      return;
    }
    if (timeDiff < 500) {
      return;
    }

    let studentId = raw;
    let gradeVal = calificacionActual;

    if (raw.includes(':')) {
      const parts = raw.split(':');
      studentId = parts[0].trim();
      if (!isNaN(parseFloat(parts[1]))) {
        gradeVal = parseFloat(parts[1]);
      }
    }

    if (studentId.startsWith('ALU-')) {
      studentId = studentId.replace('ALU-', '').trim();
    }

    const targetAlumno = alumnos.find(a => String(a.id) === String(studentId) || a.nombre.toLowerCase().includes(studentId.toLowerCase()));

    if (!targetAlumno) {
      if (showToast) showToast(`❌ Alumno no encontrado para el código: "${raw}"`);
      return;
    }

    const targetAlumnoId = targetAlumno.id;
    const nombreMostrar = targetAlumno.nombre;

    if (lastScanRef.current.studentId === targetAlumnoId && timeDiff < 3000) {
      return;
    }

    lastScanRef.current = { code: raw, studentId: targetAlumnoId, timestamp: now };
    playBeep();

    if (modoEscaneo === 'ASISTENCIA') {
      await registrarAsistenciaDirecta(targetAlumnoId, nombreMostrar, subtipoAsistencia);
    } else {
      await registrarTrabajoAlumnoDirecto(targetAlumnoId, nombreMostrar, tituloTrabajo, gradeVal);
    }
  };

  // Eliminar un trabajo de la lista del día
  const eliminarTrabajo = async (id) => {
    if (ipcRenderer) {
      await ipcRenderer.invoke('delete-trabajo-qr', id);
      setTrabajosDia(prev => prev.filter(t => t.id !== id));
      setTrabajosRangoDetalle(prev => prev.filter(t => t.id !== id));
      if (showToast) showToast('🗑️ Trabajo eliminado');
    }
  };

  // Guardar/Actualizar Foto de perfil de un alumno desde los gafetes
  const handleUploadFoto = async (alumnoId, file) => {
    if (!file) return;
    try {
      if (!ipcRenderer) throw new Error('Abre los gafetes desde la aplicación instalada.');
      const foto_url = await prepararFotoAlumno(file);
      const perfilNuevo = { ...(perfilesMap[alumnoId] || {}), alumno_id: alumnoId, foto_url };
      const saved = await ipcRenderer.invoke('save-perfil', perfilNuevo);
      setPerfilesMap(prev => ({ ...prev, [alumnoId]: { ...perfilNuevo, ...(typeof saved === 'object' ? saved : {}) } }));
      if (showToast) showToast('📸 Foto guardada para el gafete y el perfil del alumno');
    } catch (error) {
      if (showToast) showToast('⚠️ ' + (error.message || 'No se pudo guardar la foto.'));
    }
  };

  // Cálculo de promedios diarios por alumno
  const calcularPromedioAlumno = (alumnoId) => {
    const trabajosAlumno = trabajosDia.filter(t => String(t.alumno_id) === String(alumnoId));
    if (trabajosAlumno.length === 0) return null;
    const suma = trabajosAlumno.reduce((acc, t) => acc + (parseFloat(t.valor) || 0), 0);
    return (suma / trabajosAlumno.length).toFixed(1);
  };

  // Exportar Asistencias a Excel
  const handleExportarAsistenciaExcel = async () => {
    try {
    const matrizDias = {};
    const setFechas = new Set();
    (asistenciaRangoDetalle || []).forEach(r => {
      if (!matrizDias[r.alumno_id]) matrizDias[r.alumno_id] = {};
      matrizDias[r.alumno_id][r.fecha] = r.estado;
      setFechas.add(r.fecha);
    });
    const fechasUnicas = Array.from(setFechas).sort();

    const saved = await exportarAsistenciaExcel({
      grupoNombre: grupoActual ? `${grupoActual.grado}° ${grupoActual.seccion}` : 'General',
      fechaInicio: fechaInicioHistorial,
      fechaFin: fechaFinHistorial,
      resumenAlumnos: resumenAsistenciaHist,
      matrizDias,
      fechasUnicas
    });
    if (!saved?.cancelled) showToast?.('📥 Archivo Excel de Asistencia generado');
    } catch(error) { showToast?.('No se pudo guardar el Excel: ' + error.message); }
  };

  // Exportar Trabajos a Excel
  const handleExportarTrabajosExcel = async () => {
    try {
    const saved = await exportarTrabajosExcel({
      grupoNombre: grupoActual ? `${grupoActual.grado}° ${grupoActual.seccion}` : 'General',
      fechaInicio: fechaInicioHistorial,
      fechaFin: fechaFinHistorial,
      campo: campoFiltroHistorial,
      trabajos: trabajosRangoDetalle,
      actividades: actividadesHist,
      resumenAlumnos: resumenTrabajosHist
    });
    if (!saved?.cancelled) showToast?.('📥 Archivo Excel de Trabajos generado');
    } catch(error) { showToast?.('No se pudo guardar el Excel: ' + error.message); }
  };

  const notificarImportacion = (criterio) => {
    const campo = esSecundaria ? camposDisponibles[0] : normalizarCampo(criterio.campo);
    if (typeof onGradesImported === 'function') {
      onGradesImported({ fecha: fechaActualQR, campo });
    } else {
      if (typeof onDateChanged === 'function') onDateChanged(fechaActualQR);
      if (typeof onGradeSaved === 'function') onGradeSaved();
    }
  };

  // La asistencia general del grupo puede alimentar sus criterios de varias materias.
  const ejecutarExportacionAsistenciaACriterio = async () => {
    if (exportando || cargandoCriterios) return;
    if (!grupoActual?.id || !criteriosAsistenciaDestino.length) {
      if (showToast) showToast('⚠️ Selecciona el grupo, la materia y un criterio de destino.');
      return;
    }
    setExportando(true);
    try {
      await ipcRenderer.invoke('configurar-evaluacion-automatica', {
        grupo_id: grupoActual.id, tipo: 'asistencia',
        criterio_ids: criteriosAsistenciaDestino.map(c => c.id), escala: Number(escalaDestinoAsis)
      });
      setVinculacionGuardada({ tipo: 'Asistencia', grupo: grupoActual.nombre || `${grupoActual.grado || ''} ${grupoActual.seccion || ''}`.trim(), criterios: criteriosAsistenciaDestino.map(c => c.nombre), escala: Number(escalaDestinoAsis) });
      notificarImportacion(criteriosAsistenciaDestino[0]);
      if (showToast) showToast('✅ Asistencia vinculada. Cada día se actualizará en su fecha durante todo el ciclo.');
    } catch (err) {
      console.error(err);
      if (showToast) showToast(`❌ No se pudo exportar la asistencia: ${err.message}`);
    } finally {
      setExportando(false);
    }
  };

  const ejecutarExportacionTrabajosACriterio = async () => {
    if (exportando || cargandoCriterios) return;
    const destino = criteriosFiltradosTrab.find(c => String(c.id) === criterioDestinoTrab);
    if (!grupoActual?.id || !destino) {
      if (showToast) showToast('⚠️ Selecciona el grupo, la materia y un criterio de destino.');
      return;
    }
    setExportando(true);
    try {
      await ipcRenderer.invoke('configurar-evaluacion-automatica', {
        grupo_id: grupoActual.id, tipo: tipoVinculoTrab, criterio_ids: [destino.id], escala: 10
      });
      setVinculacionGuardada({ tipo: 'Trabajos', grupo: grupoActual.nombre || `${grupoActual.grado || ''} ${grupoActual.seccion || ''}`.trim(), criterios: [destino.nombre], escala: 10 });
      notificarImportacion(destino);
      if (showToast) showToast('✅ Trabajos vinculados. Cada promedio diario se actualizará en su fecha.');
    } catch (err) {
      console.error(err);
      if (showToast) showToast(`❌ No se pudieron exportar los promedios: ${err.message}`);
    } finally {
      setExportando(false);
    }
  };

  const wsUrl = `ws://${localIp}:${wsPort}`;

  // Cálculo de estadísticas globales para el historial de asistencia
  const totalDiasHist = new Set(asistenciaRangoDetalle.map(a => a.fecha)).size;
  const promedioAsisGlobal = resumenAsistenciaHist.length > 0
    ? (resumenAsistenciaHist.reduce((acc, a) => acc + (a.porcentaje || 0), 0) / resumenAsistenciaHist.length).toFixed(1)
    : 0;

  // Cálculo de estadísticas globales para el historial de trabajos
  const promedioTrabajosGlobal = resumenTrabajosHist.filter(t => t.promedio !== null).length > 0
    ? (resumenTrabajosHist.filter(t => t.promedio !== null).reduce((acc, t) => acc + t.promedio, 0) / resumenTrabajosHist.filter(t => t.promedio !== null).length).toFixed(1)
    : '-';

  return (
    <div className={`android-qr${showExamManager ? ' examscan-active' : ''}`} style={{ padding: '20px', fontFamily: 'system-ui, sans-serif', color: '#2d3748' }}>
      {/* ESTILOS DE IMPRESIÓN PARA GAFETES */}
      <style>{`
        @media print {
          .no-print { display: none !important; }
          body { background: white !important; margin: 0; padding: 0; }
          .gafetes-print-grid {
            display: grid !important;
            grid-template-columns: repeat(2, 1fr) !important;
            gap: 20px !important;
            page-break-inside: avoid;
          }
          .gafete-card {
            border: 3px solid #1a365d !important;
            box-shadow: none !important;
            page-break-inside: avoid !important;
          }
          .android-qr.examscan-active { padding: 0 !important; }
          .android-qr.examscan-active > :not(style):not(.examscan-manager-overlay) { display: none !important; }
          .examscan-manager-overlay { position: static !important; display: block !important; inset: auto !important; z-index: auto !important; padding: 0 !important; background: transparent !important; }
          .examscan-manager-overlay > section { width: 100% !important; max-height: none !important; overflow: visible !important; border-radius: 0 !important; box-shadow: none !important; }
        }
      `}</style>

      {activeTab !== 'ESCANER' && <ExportDocument title={`${activeTab === 'GAFETES' ? 'Gafetes' : 'Control QR - ' + activeTab} - ${grupoActual?.grado || ''} ${grupoActual?.seccion || ''} - ${fechaActualQR}`} selector={activeTab === 'GAFETES' ? '.gafetes-print-grid' : '[data-document="qr"]'} table={activeTab !== 'GAFETES'} />}
      {/* HEADER PRINCIPAL DE CONTROL QR */}
      <div className="no-print android-qr-header" style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '14px', backgroundColor: '#ffffff', padding: '16px 24px', borderRadius: '12px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)', marginBottom: '20px' }}>
        <div className="android-qr-heading">
          <h2 className="android-qr-row" style={{ margin: 0, color: '#1a202c', display: 'flex', alignItems: 'center', gap: '10px' }}>
            📱 Control de Asistencia y Trabajos por Código QR
          </h2>
          <div className="android-qr-date-row" style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '6px' }}>
            <span style={{ color: '#718096', fontSize: '14px' }}>
              Grupo Activo: <strong>{grupoActual ? `${grupoActual.grado}° ${grupoActual.seccion}` : 'General'}</strong>
            </span>
            <span style={{ color: '#cbd5e0' }}>|</span>
            <div className="android-qr-date-controls" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#2b6cb0' }}>📅 Fecha Activa:</label>
              <input
                type="date"
                value={fechaActualQR}
                onChange={e => {
                  setFechaActualQR(e.target.value);
                  if (typeof onDateChanged === 'function') onDateChanged(e.target.value);
                }}
                style={{
                  padding: '4px 8px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e0',
                  fontSize: '13px',
                  fontWeight: 'bold',
                  color: '#2d3748',
                  background: '#f7fafc',
                  cursor: 'pointer'
                }}
              />
              <button
                onClick={() => {
                  const hoy = fechaLocalQR();
                  setFechaActualQR(hoy);
                  if (typeof onDateChanged === 'function') onDateChanged(hoy);
                }}
                style={{
                  padding: '4px 8px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e0',
                  background: '#edf2f7',
                  fontSize: '11px',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                Hoy
              </button>
            </div>
          </div>
        </div>

        {/* PESTAÑAS DE NAVEGACIÓN QR */}
        <div className="android-qr-tabs" role="navigation" aria-label="Secciones de Control QR" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', width: '100%', marginTop: '2px' }}>
          {[
            { id: 'ESCANER', label: '📷 Cámara QR' },
            { id: 'ASISTENCIA', label: '📋 Lista de Asistencia' },
            { id: 'EVALUACION', label: '📝 Evaluación Trabajos' },
            { id: 'ADECUACIONES', label: '🧩 Adecuaciones curriculares' },
            { id: 'HISTORIAL', label: '📊 Historial y Reportes' },
            { id: 'GAFETES', label: '🎫 Gafetes QR' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                padding: '8px 16px',
                borderRadius: '8px',
                border: 'none',
                cursor: 'pointer',
                fontWeight: 'bold',
                backgroundColor: activeTab === tab.id ? '#3182ce' : '#edf2f7',
                color: activeTab === tab.id ? '#ffffff' : '#4a5568',
                boxShadow: activeTab === tab.id ? '0 2px 4px rgba(49, 130, 206, 0.3)' : 'none',
                transition: 'all 0.2s ease'
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'ADECUACIONES' && grupoActual?.id && ipcRenderer && (
        <AdecuacionesQR key={scope} alumnos={alumnos} campos={camposDisponibles} fecha={fechaActualQR}
          ciclo={ciclo} grupoId={grupoActual.id} ipcRenderer={ipcRenderer} actividades={actividadesDelDia}
          onSaved={cargarAsignaciones} showToast={showToast}
          onSelect={(act, calificar) => { seleccionarActividad(act); if (calificar) { setModoEscaneo(['TAREA', 'EXAMEN'].includes(act.categoria) ? act.categoria : 'TRABAJO'); setActiveTab('ESCANER'); } }} />
      )}

      {/* VISTA 1: ESCÁNER Y VINCULACIÓN MÓVIL */}
      {activeTab === 'ESCANER' && (
        <div className="no-print android-qr-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
          {/* PANEL IZQUIERDO: CONFIGURACIÓN DE MODO Y VINCULACIÓN */}
          <div style={{ backgroundColor: '#ffffff', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)' }}>
            <h3 style={{ marginTop: 0, color: '#2b6cb0' }}>🎯 Modo de Captura Activo</h3>

            {/* SELECCIÓN MODO ASISTENCIA VS TRABAJO */}
            <div className="android-qr-row" style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
              <button
                onClick={() => setModoEscaneo('ASISTENCIA')}
                style={{
                  flex: 1,
                  padding: '12px',
                  borderRadius: '8px',
                  border: 'none',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  backgroundColor: modoEscaneo === 'ASISTENCIA' ? '#38a169' : '#edf2f7',
                  color: modoEscaneo === 'ASISTENCIA' ? '#ffffff' : '#4a5568'
                }}
              >
                ✅ Pase de Asistencia
              </button>
              <button
                onClick={() => setModoEscaneo('TRABAJO')}
                style={{
                  flex: 1,
                  padding: '12px',
                  borderRadius: '8px',
                  border: 'none',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  backgroundColor: modoEscaneo === 'TRABAJO' ? '#dd6b20' : '#edf2f7',
                  color: modoEscaneo === 'TRABAJO' ? '#ffffff' : '#4a5568'
                }}
              >
                📝 Revisión de Trabajos
              </button>
              <button type="button" onClick={() => setModoEscaneo('TAREA')} style={{ flex: 1, padding: 12, borderRadius: 8, border: 0, fontWeight: 700, background: modoEscaneo === 'TAREA' ? '#6b46c1' : '#edf2f7', color: modoEscaneo === 'TAREA' ? 'white' : '#4a5568' }}>📚 Tareas</button><button type="button" onClick={() => { setModoEscaneo('EXAMEN'); setActiveTab('ESCANER'); setShowExamQuickMenu(true); }} style={{flex:1,padding:12,borderRadius:8,border:0,background:modoEscaneo==='EXAMEN'?'#2b6cb0':'#edf2f7',color:modoEscaneo==='EXAMEN'?'white':'#4a5568'}}>📝 Exámenes</button>
            </div>

            {/* OPCIONES DE ASISTENCIA */}
            {modoEscaneo === 'ASISTENCIA' && (
              <div style={{ backgroundColor: '#f0fff4', padding: '16px', borderRadius: '8px', border: '1px solid #c6f6d5', marginBottom: '20px' }}>
                <label style={{ fontWeight: 'bold', display: 'block', marginBottom: '8px', color: '#22543d' }}>
                  Estado al escanear el QR:
                </label>
                <div className="android-qr-row" style={{ display: 'flex', gap: '10px' }}>
                  {[
                    { id: 'PRESENTE', label: 'Presente (Asistencia)' },
                    { id: 'RETARDO', label: 'Retardo' },
                    { id: 'FALTA', label: 'Falta' },
                    { id: 'JUSTIFICADO', label: 'Justificado' }
                  ].map(op => (
                    <button
                      key={op.id}
                      onClick={() => setSubtipoAsistencia(op.id)}
                      style={{
                        flex: 1,
                        padding: '8px 4px',
                        borderRadius: '6px',
                        fontSize: '12px',
                        border: subtipoAsistencia === op.id ? '2px solid #22543d' : '1px solid #cbd5e0',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        backgroundColor: subtipoAsistencia === op.id ? '#38a169' : '#ffffff',
                        color: subtipoAsistencia === op.id ? '#ffffff' : '#2d3748'
                      }}
                    >
                      {op.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* OPCIONES DE EVALUACIÓN DE TRABAJO */}
            {modoEscaneo !== 'ASISTENCIA' && (() => {
              const actActivaObj = actividadesCaptura.find(a => a.nombre === tituloTrabajo);
              const campoActivoInfo = getInfoCampo(actActivaObj?.campo || campoSeleccionado);
              const entregasActivas = (trabajosDia || []).filter(t => t.nombre_trabajo === tituloTrabajo).length;

              return (
                <div style={{ backgroundColor: '#fffaf0', padding: '16px', borderRadius: '12px', border: '1px solid #feebc8', marginBottom: '20px', boxShadow: '0 2px 6px rgba(221, 107, 32, 0.08)' }}>
                  
                  {['TAREA','EXAMEN'].includes(modoEscaneo) && <button type="button" onClick={() => { setTipoVinculoTrab(modoEscaneo === 'EXAMEN' ? 'examenes' : 'tareas'); setCriterioDestinoTrab(''); setShowModalExportTrab(true); }} style={{ padding: 10, marginBottom: 12 }}>Vincular {modoEscaneo === 'EXAMEN' ? 'Exámenes' : 'Tareas'} al evaluador</button>}
                  {/* BARRA SUPERIOR: RESUMEN DE ACTIVIDAD ACTIVA Y ACCIONES */}
                  <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
                    
                    {/* Indicador de Tarea Activa */}
                    <div className="android-qr-row" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '13px', fontWeight: 'bold', color: '#744210' }}>
                        {modoEscaneo === 'TAREA' ? '📚 Tarea activa:' : '🎯 Actividad activa:'}
                      </span>
                      <div style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        backgroundColor: '#dd6b20',
                        color: '#ffffff',
                        fontWeight: 'bold',
                        padding: '5px 14px',
                        borderRadius: '20px',
                        fontSize: '13px',
                        boxShadow: '0 2px 4px rgba(221, 107, 32, 0.3)'
                      }}>
                        <span>📝 {tituloTrabajo}</span>
                        <span style={{
                          backgroundColor: 'rgba(255, 255, 255, 0.25)',
                          color: '#ffffff',
                          fontSize: '11px',
                          padding: '1px 8px',
                          borderRadius: '10px'
                        }}>
                          {campoActivoInfo.icono} {campoActivoInfo.nombreCorto}
                        </span>
                        <span style={{
                          backgroundColor: 'rgba(0, 0, 0, 0.2)',
                          color: '#fef08a',
                          fontSize: '11px',
                          padding: '1px 6px',
                          borderRadius: '10px'
                        }}>
                          {entregasActivas}/{alumnos.length}
                        </span>
                      </div>
                    </div>

                    {/* Acciones de cabecera: Regresar a previa + Botón Nueva Actividad */}
                    <div className="android-qr-row" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {tareaAnterior && tareaAnterior !== tituloTrabajo && (
                        <button className="android-qr-row"
                          onClick={() => {
                            const actPrev = actividadesDelDia.find(a => a.nombre === tareaAnterior);
                            if (actPrev) seleccionarActividad(actPrev);
                            else cambiarTareaActiva(tareaAnterior);
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            backgroundColor: '#ebf8ff',
                            border: '1px solid #bee3f8',
                            borderRadius: '8px',
                            padding: '6px 12px',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            color: '#2b6cb0',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease'
                          }}
                          title={`Regresar a calificar ${tareaAnterior} para el resto de los alumnos`}
                        >
                          <span>◀ Regresar a:</span>
                          <strong>{tareaAnterior}</strong>
                        </button>
                      )}

                      <button className="android-qr-row"
                        onClick={abrirCreadorActividad}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          backgroundColor: '#dd6b20',
                          color: '#ffffff',
                          border: 'none',
                          borderRadius: '8px',
                          padding: '7px 14px',
                          fontSize: '12px',
                          fontWeight: 'bold',
                          cursor: 'pointer',
                          boxShadow: '0 2px 4px rgba(221, 107, 32, 0.25)',
                          transition: 'all 0.15s ease'
                        }}
                        title="Crear una nueva actividad con su materia"
                      >
                        <span style={{ fontSize: '14px' }}>➕</span>
                        <span>{modoEscaneo === 'EXAMEN' ? 'Nueva actividad' : modoEscaneo === 'TAREA' ? 'Nueva Tarea' : 'Nuevo trabajo'}</span>
                      </button>
                    </div>
                  </div>

                  {/* FORMULARIO INLINE: CREAR NUEVA ACTIVIDAD */}
                  {creandoNuevaActividad && (
                    <div style={{
                      backgroundColor: '#ffffff',
                      border: '2px solid #dd6b20',
                      borderRadius: '10px',
                      padding: '14px',
                      marginBottom: '14px',
                      boxShadow: '0 4px 12px rgba(221, 107, 32, 0.12)'
                    }}>
                      <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                        <span className="android-qr-row" style={{ fontWeight: 'bold', fontSize: '13px', color: '#9a3412', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span>✨</span>
                          <span>Crear Nueva Actividad para este día ({fechaActualQR}):</span>
                        </span>
                        <button
                          onClick={() => setCreandoNuevaActividad(false)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', color: '#94a3b8', padding: '2px 6px' }}
                        >
                          ✕
                        </button>
                      </div>

                      <div role="tablist" aria-label="Destinatarios de la actividad" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '12px 0' }}>
                        {[
                          { id: 'GENERAL', label: '👥 Clase en general' },
                          { id: 'NEE', label: '🧩 Alumnos NEE' },
                          { id: 'TODOS', label: '👥 Ambos: general y NEE' }
                        ].map(tab => (
                          <button key={tab.id} type="button" role="tab" aria-selected={nuevoTipoActividad === tab.id}
                            onClick={() => setNuevoTipoActividad(tab.id)}
                            style={{ padding: '9px 14px', borderRadius: 8, border: nuevoTipoActividad === tab.id ? '2px solid #2b6cb0' : '1px solid #cbd5e0', background: nuevoTipoActividad === tab.id ? '#ebf8ff' : '#f7fafc', color: nuevoTipoActividad === tab.id ? '#1a4f7a' : '#4a5568', fontWeight: 700, cursor: 'pointer' }}>
                            {tab.label}
                          </button>
                        ))}
                      </div>
                      {nuevoTipoActividad === 'NEE' ? (
                        <fieldset disabled={cargandoAlumnosAdecuacion} style={{ border: '1px solid #cbd5e0', borderRadius: 8, padding: 12, margin: '0 0 12px' }}>
                          <legend style={{ padding: '0 6px', fontWeight: 700 }}>Alumnos NEE destinatarios</legend>
                          {cargandoAlumnosAdecuacion ? <p style={{ margin: 0 }}>Cargando alumnos con adecuaciones...</p> : alumnosAdecuacionActividad.length ? (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
                              {alumnos.filter(alumno => alumnosAdecuacionActividad.some(id => String(id) === String(alumno.id))).map(alumno => (
                                <label key={alumno.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 6 }}>
                                  <input type="checkbox" checked={destinatariosActividad.some(id => String(id) === String(alumno.id))}
                                    onChange={() => setDestinatariosActividad(actual => actual.some(id => String(id) === String(alumno.id)) ? actual.filter(id => String(id) !== String(alumno.id)) : [...actual, alumno.id])} />
                                  {alumno.nombre}
                                </label>
                              ))}
                            </div>
                          ) : <p style={{ margin: 0 }}>Todavía no hay alumnos marcados. Agrégalos en Adecuaciones curriculares.</p>}
                        </fieldset>
                      ) : <p style={{ margin: '0 0 12px', color: '#52687d', fontSize: 12 }}>{nuevoTipoActividad === 'TODOS' ? 'Una misma actividad para todo el grupo, incluidos los alumnos NEE.' : 'La actividad se asignará al grupo general, sin los alumnos marcados con adecuaciones.'}</p>}

                      <div className="android-qr-form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', alignItems: 'end' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#744210', marginBottom: '4px' }}>
                            Nombre de la Actividad / Tarea:
                          </label>
                          <input
                            type="text"
                            list="listaSugerenciasTareas"
                            value={nuevoNombreActividad}
                            onChange={(e) => setNuevoNombreActividad(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleConfirmarNuevaActividad(); }}
                            placeholder="Ej. Resumen de lectura, Desafíos matemáticos..."
                            autoFocus
                            style={{
                              width: '100%',
                              padding: '8px 10px',
                              borderRadius: '6px',
                              border: '1px solid #cbd5e0',
                              fontSize: '13px',
                              boxSizing: 'border-box'
                            }}
                          />
                          <datalist id="listaSugerenciasTareas">
                            {sugerenciasGlobales.map(s => <option key={s} value={s} />)}
                          </datalist>
                        </div>

                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#744210', marginBottom: '4px' }}>
                            Materia / Campo Formativo:
                          </label>
                          <select
                            value={nuevoCampoActividad}
                            onChange={(e) => setNuevoCampoActividad(e.target.value)}
                            style={{
                              width: '100%',
                              padding: '8px 10px',
                              borderRadius: '6px',
                              border: '1px solid #cbd5e0',
                              fontSize: '12px',
                              boxSizing: 'border-box'
                            }}
                          >
                            {camposDisponibles.map(c => {
                              const info = getInfoCampo(c);
                              return (
                                <option key={c} value={c}>
                                  {info.icono} {info.nombreCorto} ({c})
                                </option>
                              );
                            })}
                          </select>
                        </div>

                        <div className="android-qr-row" style={{ display: 'flex', gap: '6px' }}>
                          <button
                            onClick={handleConfirmarNuevaActividad}
                            style={{
                              padding: '8px 14px',
                              backgroundColor: '#dd6b20',
                              color: '#ffffff',
                              fontWeight: 'bold',
                              border: 'none',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              whiteSpace: 'nowrap',
                              boxShadow: '0 2px 4px rgba(221, 107, 32, 0.3)'
                            }}
                          >
                            ✓ Crear y Activar
                          </button>
                          <button
                            onClick={() => setCreandoNuevaActividad(false)}
                            style={{
                              padding: '8px 12px',
                              backgroundColor: '#edf2f7',
                              color: '#4a5568',
                              fontWeight: 'bold',
                              border: '1px solid #cbd5e0',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '12px'
                            }}
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* FORMULARIO INLINE: EDITAR ACTIVIDAD EXISTENTE */}
                  {editandoActividad && (
                    <div style={{
                      backgroundColor: '#ffffff',
                      border: '2px solid #3182ce',
                      borderRadius: '10px',
                      padding: '14px',
                      marginBottom: '14px',
                      boxShadow: '0 4px 12px rgba(49, 130, 206, 0.15)'
                    }}>
                      <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                        <span className="android-qr-row" style={{ fontWeight: 'bold', fontSize: '13px', color: '#2b6cb0', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span>✏️</span>
                          <span>Editar Actividad: <strong>"{editandoActividad.nombreOriginal}"</strong></span>
                        </span>
                        <button
                          onClick={() => setEditandoActividad(null)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', color: '#94a3b8', padding: '2px 6px' }}
                        >
                          ✕
                        </button>
                      </div>

                      <div className="android-qr-form-grid" style={{ display: 'grid', gridTemplateColumns: '2fr 1.6fr auto', gap: '10px', alignItems: 'flex-end' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#2b6cb0', marginBottom: '4px' }}>
                            Nombre de la Actividad:
                          </label>
                          <input
                            type="text"
                            value={editandoActividad.nombre}
                            onChange={(e) => setEditandoActividad({ ...editandoActividad, nombre: e.target.value })}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleGuardarEdicionActividad(); }}
                            autoFocus
                            style={{
                              width: '100%',
                              padding: '8px 10px',
                              borderRadius: '6px',
                              border: '1px solid #cbd5e0',
                              fontSize: '13px',
                              boxSizing: 'border-box'
                            }}
                          />
                        </div>

                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#2b6cb0', marginBottom: '4px' }}>
                            Materia / Campo Formativo:
                          </label>
                          <select
                            value={editandoActividad.campo}
                            onChange={(e) => setEditandoActividad({ ...editandoActividad, campo: e.target.value })}
                            style={{
                              width: '100%',
                              padding: '8px 10px',
                              borderRadius: '6px',
                              border: '1px solid #cbd5e0',
                              fontSize: '12px',
                              boxSizing: 'border-box'
                            }}
                          >
                            {camposDisponibles.map(c => {
                              const info = getInfoCampo(c);
                              return (
                                <option key={c} value={c}>
                                  {info.icono} {info.nombreCorto} ({c})
                                </option>
                              );
                            })}
                          </select>
                        </div>

                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#2b6cb0', marginBottom: '4px' }}>Fecha de la actividad:</label>
                          <input type="date" value={editandoActividad.fecha} onChange={e => setEditandoActividad({ ...editandoActividad, fecha: e.target.value })} style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #cbd5e0', boxSizing: 'border-box' }} />
                        </div>

                        <div style={{ gridColumn: '1 / -1' }}>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#2b6cb0', marginBottom: '6px' }}>Alumnos destinatarios:</label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', maxHeight: '130px', overflowY: 'auto' }}>
                            {alumnos.map(a => <label key={a.id} style={{ fontSize: '12px', color: '#334155' }}><input type="checkbox" checked={editandoActividad.alumno_ids.some(id => String(id) === String(a.id))} onChange={e => setEditandoActividad({ ...editandoActividad, alumno_ids: e.target.checked ? [...editandoActividad.alumno_ids, a.id] : editandoActividad.alumno_ids.filter(id => String(id) !== String(a.id)) })} /> {a.nombre}</label>)}
                          </div>
                        </div>

                        <div className="android-qr-row" style={{ display: 'flex', gap: '6px' }}>
                          <button
                            onClick={handleGuardarEdicionActividad}
                            style={{
                              padding: '8px 14px',
                              backgroundColor: '#3182ce',
                              color: '#ffffff',
                              fontWeight: 'bold',
                              border: 'none',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              whiteSpace: 'nowrap',
                              boxShadow: '0 2px 4px rgba(49, 130, 206, 0.3)'
                            }}
                          >
                            ✓ Guardar
                          </button>
                          <button
                            onClick={() => setEditandoActividad(null)}
                            style={{
                              padding: '8px 12px',
                              backgroundColor: '#edf2f7',
                              color: '#4a5568',
                              fontWeight: 'bold',
                              border: '1px solid #cbd5e0',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '12px'
                            }}
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* SELECTOR RÁPIDO DE ACTIVIDADES (BOTONES / TARJETAS POR TAREA Y MATERIA) */}
                  <div style={{ marginBottom: '14px' }}>
                    <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <label className="android-qr-row" style={{ fontWeight: 'bold', fontSize: '12px', color: '#975a16', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span>⚡ Actividades de Hoy (1 clic para cambiar de tarea y materia):</span>
                      </label>
                      <span style={{ fontSize: '11px', color: '#78350f', fontWeight: 'bold' }}>
                        {actividadesCaptura.length} {actividadesDelDia.length === 1 ? 'actividad' : 'actividades'}
                      </span>
                    </div>

                    <div className="android-qr-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'stretch' }}>
                      {actividadesCaptura.map(act => {
                        const isActiva = act.nombre === tituloTrabajo;
                        const campoInfo = getInfoCampo(act.campo);
                        const entregas = (trabajosDia || []).filter(t => t.nombre_trabajo === act.nombre).length;

                        return (
                          <div
                            key={act.nombre}
                            onClick={() => seleccionarActividad(act)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '8px',
                              padding: '6px 12px',
                              borderRadius: '10px',
                              border: isActiva ? `2px solid #dd6b20` : '1px solid #cbd5e1',
                              backgroundColor: isActiva ? '#fff7ed' : '#ffffff',
                              color: isActiva ? '#9a3412' : '#334155',
                              boxShadow: isActiva ? '0 3px 8px rgba(221, 107, 32, 0.25)' : '0 1px 2px rgba(0,0,0,0.04)',
                              cursor: 'pointer',
                              transition: 'all 0.15s ease',
                              userSelect: 'none'
                            }}
                            title={`Clic para activar "${act.nombre}" (${campoInfo.nombreCorto})`}
                          >
                            {/* Indicador de activo */}
                            <span style={{ fontSize: isActiva ? '14px' : '13px' }}>
                              {isActiva ? '🎯' : campoInfo.icono}
                            </span>

                            {/* Nombre y Badge de Materia */}
                            <div className="android-qr-row" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
                              <span style={{
                                fontWeight: isActiva ? '800' : '600',
                                fontSize: '12px',
                                color: isActiva ? '#7c2d12' : '#1e293b',
                                lineHeight: '1.2'
                              }}>
                                {act.nombre}
                              </span>
                              <span style={{
                                fontSize: '10px',
                                fontWeight: '700',
                                color: campoInfo.colorTexto,
                                backgroundColor: campoInfo.colorBg,
                                border: `1px solid ${campoInfo.colorBorde}`,
                                padding: '0px 5px',
                                borderRadius: '4px',
                                marginTop: '2px',
                                lineHeight: '1.2'
                              }}>
                                {campoInfo.icono} {campoInfo.nombreCorto}
                              </span>
                            </div>

                            {/* Badge de Entregas */}
                            <span style={{
                              fontSize: '10px',
                              fontWeight: 'bold',
                              backgroundColor: isActiva ? '#ea580c' : '#f1f5f9',
                              color: isActiva ? '#ffffff' : '#475569',
                              padding: '2px 6px',
                              borderRadius: '10px',
                              marginLeft: '2px'
                            }}>
                              {entregas}/{alumnos.filter(a => actividadAsignada(act, a.id)).length}
                            </span>

                            {/* Botón Editar Actividad */}
                            <button
                              onClick={(e) => iniciarEdicionActividad(act, e)}
                              style={{
                                background: 'none',
                                border: 'none',
                                cursor: 'pointer',
                                fontSize: '12px',
                                color: isActiva ? '#ea580c' : '#94a3b8',
                                padding: '1px 3px',
                                borderRadius: '4px'
                              }}
                              title={`Editar nombre o materia de "${act.nombre}"`}
                            >
                              ✏️
                            </button>

                            {/* Botón Eliminar Actividad */}
                            <button
                              onClick={(e) => eliminarActividadDelDia(act.nombre, e)}
                              style={{
                                background: 'none',
                                border: 'none',
                                cursor: 'pointer',
                                fontSize: '12px',
                                color: isActiva ? '#f87171' : '#cbd5e1',
                                padding: '1px 3px',
                                borderRadius: '4px'
                              }}
                              title={`Eliminar "${act.nombre}" de esta fecha`}
                            >
                              ✕
                            </button>
                          </div>
                        );
                      })}

                      {/* Botón Añadir Otra Tarea */}
                      <button className="android-qr-row"
                        onClick={abrirCreadorActividad}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '10px',
                          border: '1px dashed #dd6b20',
                          backgroundColor: '#fffaf0',
                          color: '#c05621',
                          fontSize: '12px',
                          fontWeight: 'bold',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        <span>➕</span>
                        <span>{modoEscaneo === 'EXAMEN' ? 'Nueva actividad' : modoEscaneo === 'TAREA' ? 'Nueva Tarea' : 'Nuevo trabajo'}</span>
                      </button>
                    </div>
                  </div>

                {/* SELECTOR DE CALIFICACIÓN */}
                <div>
                  <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label style={{ fontWeight: 'bold', fontSize: '12px', color: '#744210' }}>
                      Calificación a asignar al escanear:
                    </label>
                    <span style={{ fontSize: '14px', fontWeight: 'bold', color: '#dd6b20', backgroundColor: '#feebc8', padding: '2px 8px', borderRadius: '6px' }}>
                      Nota: {calificacionActual}
                    </span>
                  </div>
                  <div className="android-qr-row" style={{ display: 'flex', gap: '5px' }}>
                    {[10, 9, 8, 7, 6, 5].map(nota => (
                      <button
                        key={nota}
                        onClick={() => setCalificacionActual(nota)}
                        style={{
                          flex: 1,
                          padding: '8px',
                          borderRadius: '6px',
                          cursor: 'pointer',
                          fontWeight: 'bold',
                          fontSize: '13px',
                          backgroundColor: calificacionActual === nota ? '#dd6b20' : '#ffffff',
                          color: calificacionActual === nota ? '#ffffff' : '#744210',
                          border: calificacionActual === nota ? '1px solid #dd6b20' : '1px solid #cbd5e0',
                          boxShadow: calificacionActual === nota ? '0 2px 4px rgba(221, 107, 32, 0.3)' : 'none'
                        }}
                      >
                        {nota}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              );
            })()}

            {/* VINCULACIÓN CON LA APP MÓVIL APK */}
            {/* VINCULACIÓN CON LA APP MÓVIL APK */}
            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '15px', textAlign: 'center' }}>
              <h4 style={{ margin: '0 0 10px 0', color: '#4a5568' }}>📲 Conectar Celular / App Móvil</h4>
              <p style={{ margin: '0 0 12px 0', fontSize: '13px', color: '#718096' }}>
                Abre la aplicación móvil de escaneo en tu celular y escanea este código para sincronizar:
              </p>

              <div style={{ display: 'inline-block', padding: '10px', backgroundColor: '#ffffff', border: '2px solid #e2e8f0', borderRadius: '10px' }}>
                <QRCodeSVG value={wsUrl} size={150} />
              </div>
              <p style={{ margin: '8px 0 10px 0', fontFamily: 'monospace', fontWeight: 'bold', color: '#2b6cb0', fontSize: '14px' }}>
                {wsUrl}
              </p>

              <div style={{ backgroundColor: '#fffaf0', padding: '12px 14px', borderRadius: '8px', border: '1px solid #feebc8', textAlign: 'left', fontSize: '12px', color: '#744210', marginTop: '10px' }}>
                <strong>⚠️ Si la App APK no conecta:</strong>
                <ol style={{ margin: '6px 0 0 0', paddingLeft: '16px', lineHeight: '1.4' }}>
                  <li>Asegúrate de que la computadora y el celular estén en el <strong>mismo Wi-Fi</strong>.</li>
                  <li>Si cambiaste de red, abre el escáner de la app e ingresa la IP: <strong style={{ background: '#fbd38d', padding: '1px 5px', borderRadius: '3px' }}>{localIp}</strong> y puerto: <strong style={{ background: '#fbd38d', padding: '1px 5px', borderRadius: '3px' }}>{wsPort}</strong>.</li>
                  <li>Si el firewall bloquea la conexión, permite Elara en redes privadas de Windows o en el firewall de macOS.</li>
                </ol>
              </div>
            </div>
          </div>

          {/* PANEL DERECHO: ULTIMO ESCANEO Y HISTORIAL EN VIVO */}
          <div style={{ backgroundColor: '#ffffff', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)' }}>
            <h3 style={{ marginTop: 0, color: '#2b6cb0' }}>⚡ Estado y Lecturas Recientes</h3>

            {/* ÚLTIMO ALUMNO ESCANEADO Y GESTIÓN DE TAREAS */}
            {ultimoEscaneado ? (() => {
              const aluActual = alumnos.find(a => 
                (ultimoEscaneado.alumnoId && String(a.id) === String(ultimoEscaneado.alumnoId)) ||
                (ultimoEscaneado.alumno && a.nombre.toLowerCase().trim() === ultimoEscaneado.alumno.toLowerCase().trim())
              );
              const trabajosEsteAlumno = aluActual ? (trabajosDia || []).filter(t => String(t.alumno_id) === String(aluActual.id)) : [];
              const tareasPendientes = aluActual ? tareasDisponibles.filter(td => tareaAplica(td, aluActual.id) && !trabajosEsteAlumno.some(t => t.nombre_trabajo === td)) : [];

              return (
                <div style={{ backgroundColor: '#ebf8ff', padding: '16px', borderRadius: '10px', borderLeft: '6px solid #3182ce', marginBottom: '20px' }}>
                  <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#2b6cb0', textTransform: 'uppercase' }}>
                      Última Lectura Recibida ({ultimoEscaneado.hora})
                    </span>
                    {aluActual && perfilesMap[aluActual.id]?.foto_url && (
                      <img src={perfilesMap[aluActual.id].foto_url} alt="Foto" style={{ width: '36px', height: '36px', borderRadius: '50%', objectFit: 'cover', border: '2px solid #3182ce' }} />
                    )}
                  </div>

                  <h2 style={{ margin: '6px 0', color: '#1a202c', fontSize: '18px' }}>{ultimoEscaneado.alumno}</h2>
                  
                  <div style={{ fontSize: '13px', color: '#4a5568', marginBottom: '10px' }}>
                    <span>Modo: <strong>{ultimoEscaneado.tipo}</strong></span>
                    {ultimoEscaneado.estado && <span style={{ marginLeft: '10px' }}>Estado: <strong>{ultimoEscaneado.estado}</strong></span>}
                    {ultimoEscaneado.nota !== undefined && <span style={{ marginLeft: '10px' }}>Calificación: <strong style={{ color: '#276749' }}>{ultimoEscaneado.nota}</strong> ({ultimoEscaneado.actividad})</span>}
                  </div>

                  {/* DESGLOSE DE TAREAS ENTREGADAS HOY POR ESTE ALUMNO */}
                  {modoEscaneo !== 'ASISTENCIA' && aluActual && (
                    <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid #bee3f8' }}>
                      <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#2b6cb0', marginBottom: '6px' }}>
                        📋 Tareas registradas hoy para este alumno ({trabajosEsteAlumno.length}):
                      </div>
                      <div className="android-qr-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
                        {trabajosEsteAlumno.length === 0 ? (
                          <span style={{ fontSize: '12px', color: '#718096' }}>Sin tareas registradas hoy</span>
                        ) : (
                          trabajosEsteAlumno.map(t => (
                            <span
                              key={t.id}
                              style={{
                                backgroundColor: '#c6f6d5',
                                color: '#22543d',
                                padding: '3px 8px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 'bold',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                            >
                              ✅ {t.nombre_trabajo}: <strong>{t.valor}</strong>
                            </span>
                          ))
                        )}
                      </div>

                      {/* TAREAS PENDIENTES / CALIFICAR TRABAJOS ADELANTADOS EN 1 CLIC */}
                      {tareasPendientes.length > 0 && (
                        <div style={{ backgroundColor: '#ffffff', padding: '10px', borderRadius: '8px', border: '1px solid #bee3f8' }}>
                          <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#744210', marginBottom: '6px' }}>
                            ⭐ ¿Este alumno se adelantó con más tareas? Califica con 1 clic:
                          </div>
                          <div className="android-qr-row" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            {tareasPendientes.map(tp => (
                              <div className="android-qr-row" key={tp} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fffaf0', padding: '4px 8px', borderRadius: '6px', border: '1px solid #feebc8' }}>
                                <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#744210' }}>📝 {tp}</span>
                                <div className="android-qr-row" style={{ display: 'flex', gap: '3px' }}>
                                  {[10, 9, 8, 7, 6, 5].map(n => (
                                    <button
                                      key={n}
                                      onClick={() => registrarTrabajoAlumnoDirecto(aluActual.id, aluActual.nombre, tp, n)}
                                      style={{
                                        padding: '2px 6px',
                                        borderRadius: '4px',
                                        border: '1px solid #dd6b20',
                                        backgroundColor: '#ffffff',
                                        color: '#dd6b20',
                                        fontWeight: 'bold',
                                        fontSize: '11px',
                                        cursor: 'pointer'
                                      }}
                                      title={`Registrar ${tp} con nota ${n}`}
                                    >
                                      {n}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })() : (
              <div style={{ padding: '20px', backgroundColor: '#f7fafc', borderRadius: '8px', textAlign: 'center', color: '#a0aec0', marginBottom: '20px' }}>
                Esperando el primer escaneo con la cámara...
              </div>
            )}

            {/* ESCÁNER CON LECTOR USB DE PC O SIMULADOR MANUAL */}
            <div style={{ borderTop: '1px solid #edf2f7', paddingTop: '15px', marginBottom: '20px' }}>
              <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#2d3748' }}>
                  🔌 Lector USB de Códigos de Barras / QR (PC o Laptop):
                </label>
                <span style={{ fontSize: '11px', color: '#22543d', backgroundColor: '#c6f6d5', padding: '2px 8px', borderRadius: '10px', fontWeight: 'bold' }}>
                  🟢 Plug & Play Listo
                </span>
              </div>
              <div className="android-qr-row" style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                <input
                  id="scannerUsbInput"
                  type="text"
                  placeholder="Apunta y dispara la pistola lectora USB aquí o escanea directamente..."
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.target.value.trim()) {
                      procesarCodigoEscaneado(e.target.value.trim());
                      e.target.value = '';
                      e.preventDefault();
                    }
                  }}
                  style={{ flex: 1, padding: '8px 10px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '13px' }}
                />
              </div>
              <div className="android-qr-row" style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <span style={{ fontSize: '11px', color: '#718096' }}>O selecciona manualmente:</span>
                <select
                  id="selectSimular"
                  style={{ flex: 1, padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '12px' }}
                >
                  <option value="">-- Seleccionar Alumno --</option>
                  {alumnos.map(a => <option key={a.id} value={`ALU-${a.id}`}>{a.nombre}</option>)}
                </select>
                <button
                  onClick={() => {
                    const el = document.getElementById('selectSimular');
                    if (el && el.value) procesarCodigoEscaneado(el.value);
                  }}
                  style={{ padding: '6px 14px', backgroundColor: '#3182ce', color: '#ffffff', border: 'none', borderRadius: '6px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}
                >
                  Registrar
                </button>
              </div>
            </div>

            {/* CÁMARA WEB */}
            <div style={{ borderTop: '1px solid #edf2f7', paddingTop: '15px', marginBottom: '20px' }}>
              <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <label style={{ fontSize: '12px', fontWeight: 'bold', color: '#2d3748' }}>
                  📷 Cámara Web de la PC / Laptop
                </label>
                <button
                  onClick={() => camaraActiva ? detenerCamara() : iniciarCamara(camaraSeleccionada)}
                  style={{
                    padding: '5px 14px',
                    borderRadius: '6px',
                    border: 'none',
                    fontWeight: 'bold',
                    fontSize: '12px',
                    cursor: 'pointer',
                    backgroundColor: camaraActiva ? '#e53e3e' : '#38a169',
                    color: '#ffffff'
                  }}
                >
                  {camaraActiva ? '⏹ Detener Cámara' : '▶ Activar Cámara'}
                </button>
              </div>

              {camaraError && (
                <div style={{ backgroundColor: '#fff5f5', border: '1px solid #feb2b2', borderRadius: '6px', padding: '8px 12px', fontSize: '12px', color: '#c53030', marginBottom: '8px' }}>
                  ⚠️ {camaraError}
                </div>
              )}

              {camaraDispositivos.length > 1 && (
                <div style={{ marginBottom: '8px' }}>
                  <select
                    value={camaraSeleccionada}
                    onChange={e => { setCamaraSeleccionada(e.target.value); if (camaraActiva) iniciarCamara(e.target.value); }}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '12px' }}
                  >
                    {camaraDispositivos.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Cámara ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div style={{ position: 'relative', borderRadius: '8px', overflow: 'hidden', backgroundColor: '#000', display: camaraActiva ? 'block' : 'none' }}>
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  style={{ width: '100%', maxHeight: '220px', objectFit: 'cover', display: 'block' }}
                />
                <canvas ref={canvasRef} style={{ display: 'none' }} />
                <div style={{ position: 'absolute', top: '8px', right: '8px', backgroundColor: 'rgba(56, 161, 105, 0.9)', color: '#fff', padding: '3px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 'bold' }}>
                  🟢 Escaneando…
                </div>
              </div>

              {!camaraActiva && !camaraError && (
                <div style={{ textAlign: 'center', color: '#a0aec0', fontSize: '12px', padding: '10px 0' }}>
                  Presiona "Activar Cámara" para escanear QR con la webcam de tu PC.
                </div>
              )}
            </div>

            {/* HISTORIAL DE ACTIVIDAD RECIENTE */}
            <h4 style={{ margin: '0 0 10px 0', color: '#4a5568' }}>📜 Historial de la Sesión</h4>
            <div style={{ maxHeight: '220px', overflowY: 'auto', border: '1px solid #edf2f7', borderRadius: '8px' }}>
              {historialEscaneos.length === 0 ? (
                <div style={{ padding: '15px', textAlign: 'center', fontSize: '13px', color: '#a0aec0' }}>Sin lecturas en esta sesión</div>
              ) : (
                historialEscaneos.map((item) => (
                  <div className="android-qr-row" key={item.id} style={{ padding: '10px 14px', borderBottom: '1px solid #edf2f7', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <strong>{item.alumno}</strong>
                      <div style={{ fontSize: '12px', color: '#718096' }}>
                        {item.tipo} {item.estado ? `• ${item.estado}` : ''} {item.nota ? `• Nota: ${item.nota}` : ''} {item.actividad ? `• ${item.actividad}` : ''}
                      </div>
                    </div>
                    <span style={{ fontSize: '11px', color: '#a0aec0' }}>{item.hora}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* VISTA 2: LISTA DE ASISTENCIA COMPLETA DEL DÍA */}
      {activeTab === 'ASISTENCIA' && (
        <div className="no-print" style={{ backgroundColor: '#ffffff', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)' }}>
          <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
            <div>
              <h3 style={{ margin: 0, color: '#2b6cb0' }}>📋 Registro de Asistencia del Día ({fechaActualQR})</h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#718096' }}>
                Marca la asistencia individualmente o mediante escaneo QR. Cambia la fecha en el encabezado para consultar cualquier día.
              </p>
            </div>
            <div className="android-qr-row" style={{ display: 'flex', gap: '10px' }}>
              <button
                onClick={() => setActiveTab('HISTORIAL')}
                style={{ padding: '8px 16px', backgroundColor: '#3182ce', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
              >
                📊 Ver Historial Completo y Excel
              </button>
              <button
                onClick={() => window.print()}
                style={{ padding: '8px 16px', backgroundColor: '#4a5568', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
              >
                🖨️ Imprimir
              </button>
            </div>
          </div>

          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ backgroundColor: '#1e293b', borderBottom: '2px solid #334155' }}>
                <th style={{ padding: '12px', background: '#1e293b', color: '#ffffff' }}>#</th>
                <th style={{ padding: '12px', background: '#1e293b', color: '#ffffff' }}>Nombre del Alumno</th>
                <th style={{ padding: '12px', background: '#1e293b', color: '#ffffff' }}>Estado Asistencia</th>
                <th style={{ padding: '12px', background: '#1e293b', color: '#ffffff' }}>Acciones Rápidas</th>
              </tr>
            </thead>
            <tbody>
              {alumnos.map((a, idx) => {
                const est = asistenciaDia[a.id] || 'SIN REGISTRO';
                return (
                  <tr key={a.id} style={{ borderBottom: '1px solid #edf2f7' }}>
                    <td style={{ padding: '12px', fontWeight: 'bold', color: '#64748b' }}>{idx + 1}</td>
                    <td style={{ padding: '12px', fontWeight: 'bold', color: '#0f172a' }}>{a.nombre}</td>
                    <td style={{ padding: '12px' }}>
                      <span style={{
                        padding: '4px 10px',
                        borderRadius: '12px',
                        fontSize: '12px',
                        fontWeight: 'bold',
                        backgroundColor: est === 'PRESENTE' ? '#c6f6d5' : est === 'RETARDO' ? '#fefcbf' : est === 'FALTA' ? '#fed7d7' : est === 'JUSTIFICADO' ? '#bee3f8' : '#edf2f7',
                        color: est === 'PRESENTE' ? '#22543d' : est === 'RETARDO' ? '#744210' : est === 'FALTA' ? '#742a2a' : est === 'JUSTIFICADO' ? '#2a4365' : '#4a5568'
                      }}>
                        {est}
                      </span>
                    </td>
                    <td className="android-qr-row" style={{ padding: '12px', display: 'flex', gap: '6px' }}>
                      {['PRESENTE', 'RETARDO', 'FALTA', 'JUSTIFICADO'].map(tipo => {
                        const isSelected = est === tipo;
                        return (
                          <button
                            key={tipo}
                            onClick={() => registrarAsistenciaDirecta(a.id, a.nombre, tipo)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '6px',
                              border: isSelected ? '2px solid transparent' : '1px solid #cbd5e0',
                              cursor: 'pointer',
                              fontSize: '12px',
                              fontWeight: isSelected ? 'bold' : '600',
                              backgroundColor: isSelected
                                ? (tipo === 'PRESENTE' ? '#38a169' : tipo === 'RETARDO' ? '#d69e2e' : tipo === 'FALTA' ? '#e53e3e' : '#3182ce')
                                : '#ffffff',
                              color: isSelected ? '#ffffff' : '#4a5568',
                              boxShadow: isSelected ? '0 2px 4px rgba(0,0,0,0.12)' : 'none',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            Marcar {tipo}
                          </button>
                        );
                      })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* VISTA 3: EVALUACIÓN DE TRABAJOS DEL DÍA */}
      {activeTab === 'EVALUACION' && (
        <div className="no-print" style={{ backgroundColor: '#ffffff', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)' }}>
          <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, color: '#276749' }}>📝 Registro y Promedio de Trabajos del Día ({fechaActualQR})</h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#718096' }}>
                Visualiza el avance de las tareas, revisa qué alumnos van adelantados y califica directamente en la matriz.
              </p>
            </div>

            <div className="android-qr-row" style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
              {/* TOGGLE VISTA MATRIZ VS LISTA */}
              <div className="android-qr-row" style={{ display: 'flex', backgroundColor: '#edf2f7', padding: '2px', borderRadius: '8px', border: '1px solid #cbd5e0' }}>
                <button
                  onClick={() => setVistaModoEvaluacion('MATRIZ')}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: 'bold',
                    fontSize: '12px',
                    backgroundColor: vistaModoEvaluacion === 'MATRIZ' ? '#276749' : 'transparent',
                    color: vistaModoEvaluacion === 'MATRIZ' ? '#ffffff' : '#4a5568'
                  }}
                >
                  📊 Matriz de Tareas
                </button>
                <button
                  onClick={() => setVistaModoEvaluacion('LISTA')}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: 'bold',
                    fontSize: '12px',
                    backgroundColor: vistaModoEvaluacion === 'LISTA' ? '#276749' : 'transparent',
                    color: vistaModoEvaluacion === 'LISTA' ? '#ffffff' : '#4a5568'
                  }}
                >
                  📄 Lista Individual
                </button>
              </div>

              <button
                onClick={() => setActiveTab('HISTORIAL')}
                style={{ padding: '8px 14px', backgroundColor: '#3182ce', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}
              >
                📊 Ver Historial y Reportes Excel
              </button>
            </div>
          </div>

          {vistaModoEvaluacion === 'MATRIZ' ? (
            /* VISTA MATRIZ COMPARATIVA DE TAREAS */
            <div className="android-qr-table" style={{ overflow: 'auto', maxHeight: '520px', border: '1px solid #cbd5e1', borderRadius: '10px', backgroundColor: '#ffffff', boxShadow: '0 1px 4px rgba(0,0,0,0.05)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ backgroundColor: '#1e293b', borderBottom: '2px solid #334155', textAlign: 'left' }}>
                    <th style={{ padding: '10px', width: '35px', background: '#1e293b', color: '#cbd5e1', position: 'sticky', top: 0, zIndex: 10, textAlign: 'center' }}>#</th>
                    <th style={{ padding: '10px 14px', minWidth: '220px', background: '#1e293b', color: '#ffffff', position: 'sticky', top: 0, left: 0, zIndex: 12, fontWeight: '800', borderRight: '2px solid #475569' }}>👤 Nombre del Alumno</th>
                    {tareasDisponibles.map(tar => (
                      <th key={tar} style={{ padding: '10px', textAlign: 'center', minWidth: '110px', background: '#1e293b', color: '#ffffff', position: 'sticky', top: 0, zIndex: 10, borderLeft: '1px solid #334155' }}>
                        <div style={{ fontWeight: '800', color: tar === tituloTrabajo ? '#fbd38d' : '#ffffff', fontSize: '12px', textTransform: 'uppercase' }}>
                          {tar}
                        </div>
                        <small style={{ color: '#38bdf8', fontSize: '10px', fontWeight: 'bold' }}>
                          {(trabajosDia || []).filter(t => t.nombre_trabajo === tar && tareaAplica(tar, t.alumno_id)).length}/{alumnos.filter(a => tareaAplica(tar, a.id)).length} entregas
                        </small>
                      </th>
                    ))}
                    <th style={{ padding: '10px', textAlign: 'center', minWidth: '90px', background: '#1e293b', color: '#ffffff', position: 'sticky', top: 0, zIndex: 10 }}>Promedio</th>
                    <th style={{ padding: '10px', textAlign: 'center', minWidth: '110px', background: '#1e293b', color: '#ffffff', position: 'sticky', top: 0, zIndex: 10 }}>Progreso</th>
                  </tr>
                </thead>
                <tbody>
                  {alumnos.map((a, idx) => {
                    const trabajosEsteAlu = (trabajosDia || []).filter(t => String(t.alumno_id) === String(a.id));
                    const prom = calcularPromedioAlumno(a.id);
                    const totalAsignadas = tareasDisponibles.filter(t => tareaAplica(t, a.id)).length;
                    const totalEntregas = trabajosEsteAlu.filter(t => tareaAplica(t.nombre_trabajo, a.id)).length;
                    const esAdelantado = totalEntregas >= totalAsignadas && totalAsignadas > 0;
                    const filaBg = esAdelantado ? '#f0fff4' : (idx % 2 === 0 ? '#ffffff' : '#f8fafc');

                    return (
                      <tr key={a.id} style={{ borderBottom: '1px solid #edf2f7', backgroundColor: filaBg }}>
                        <td style={{ padding: '10px 6px', color: '#64748b', fontWeight: 'bold', textAlign: 'center' }}>{idx + 1}</td>
                        <td style={{ padding: '10px 14px', fontWeight: '800', display: 'flex', alignItems: 'center', gap: '8px', position: 'sticky', left: 0, background: filaBg, zIndex: 4, borderRight: '2px solid #cbd5e1' }}>
                          {perfilesMap[a.id]?.foto_url && (
                            <img src={perfilesMap[a.id].foto_url} alt="Foto" style={{ width: '24px', height: '24px', borderRadius: '50%', objectFit: 'cover' }} />
                          )}
                          <span style={{ color: '#0f172a', fontSize: '13px', textTransform: 'uppercase' }}>{a.nombre}</span>
                        </td>

                        {/* CELDAS POR CADA TAREA */}
                        {tareasDisponibles.map(tar => {
                          if (!tareaAplica(tar, a.id)) return <td key={tar} style={{ textAlign: 'center', color: '#64748b', background: '#f1f5f9' }}>No aplica</td>;
                          const reg = trabajosEsteAlu.find(t => t.nombre_trabajo === tar);
                          return (
                            <td key={tar} style={{ padding: '8px', textAlign: 'center' }}>
                              {reg ? (
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                  <span
                                    style={{
                                      padding: '3px 8px',
                                      borderRadius: '6px',
                                      fontWeight: 'bold',
                                      fontSize: '12px',
                                      backgroundColor: reg.valor >= 8 ? '#c6f6d5' : '#feebc8',
                                      color: reg.valor >= 8 ? '#22543d' : '#744210'
                                    }}
                                  >
                                    {reg.valor}
                                  </span>
                                  <button
                                    onClick={() => eliminarTrabajo(reg.id)}
                                    style={{ border: 'none', background: 'transparent', color: '#e53e3e', cursor: 'pointer', fontSize: '11px', padding: '1px' }}
                                    title="Eliminar calificación"
                                  >
                                    ✕
                                  </button>
                                </div>
                              ) : (
                                <div style={{ display: 'inline-flex', gap: '2px' }}>
                                  {[10, 8, 6].map(quickNota => (
                                    <button
                                      key={quickNota}
                                      onClick={() => registrarTrabajoAlumnoDirecto(a.id, a.nombre, tar, quickNota)}
                                      style={{
                                        padding: '2px 5px',
                                        borderRadius: '4px',
                                        border: '1px solid #e2e8f0',
                                        backgroundColor: '#edf2f7',
                                        fontSize: '10px',
                                        cursor: 'pointer',
                                        color: '#4a5568'
                                      }}
                                      title={`Asignar ${quickNota} a ${a.nombre} en ${tar}`}
                                    >
                                      +{quickNota}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </td>
                          );
                        })}

                        {/* PROMEDIO */}
                        <td style={{ padding: '10px', textAlign: 'center', fontWeight: 'bold', fontSize: '13px', color: prom ? (prom >= 8 ? '#22543d' : '#744210') : '#a0aec0' }}>
                          {prom || '-'}
                        </td>

                        {/* BADGE DE PROGRESO */}
                        <td style={{ padding: '10px', textAlign: 'center' }}>
                          {esAdelantado ? (
                            <span style={{ backgroundColor: '#e9d8fd', color: '#553c9e', padding: '2px 8px', borderRadius: '10px', fontSize: '11px', fontWeight: 'bold' }}>
                              ✓ Completo (100%)
                            </span>
                          ) : totalEntregas > 0 ? (
                            <span style={{ backgroundColor: '#feebc8', color: '#744210', padding: '2px 8px', borderRadius: '10px', fontSize: '11px', fontWeight: 'bold' }}>
                              {totalEntregas}/{totalAsignadas} tareas ({Math.round(totalEntregas / totalAsignadas * 100)}%)
                            </span>
                          ) : (
                            <span style={{ backgroundColor: '#edf2f7', color: '#a0aec0', padding: '2px 8px', borderRadius: '10px', fontSize: '11px' }}>
                              {totalAsignadas ? `0/${totalAsignadas} tareas (0%)` : 'Sin tareas asignadas'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            /* VISTA LISTA INDIVIDUAL ORIGINAL */
            <div className="android-qr-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
              {/* TABLA DE TRABAJOS INDIVIDUALES ESCANEADOS */}
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '16px' }}>
                <h4 style={{ margin: '0 0 12px 0', color: '#2b6cb0' }}>📌 Trabajos de esta Fecha ({trabajosDia.length})</h4>
                <div style={{ maxHeight: '350px', overflowY: 'auto' }}>
                  {trabajosDia.length === 0 ? (
                    <div style={{ padding: '30px', textAlign: 'center', color: '#a0aec0', fontSize: '13px' }}>
                      No hay trabajos registrados en esta fecha ({fechaActualQR}). Usa la pestaña Escáner o selecciona otra fecha en el encabezado.
                    </div>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                      <thead>
                        <tr style={{ backgroundColor: '#1e293b', borderBottom: '2px solid #334155', textAlign: 'left' }}>
                          <th style={{ padding: '8px', background: '#1e293b', color: '#ffffff' }}>Alumno</th>
                          <th style={{ padding: '8px', background: '#1e293b', color: '#ffffff' }}>Actividad</th>
                          <th style={{ padding: '8px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>Nota</th>
                          <th style={{ padding: '8px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>Acción</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trabajosDia.map(t => {
                          const alu = alumnos.find(a => String(a.id) === String(t.alumno_id));
                          return (
                            <tr key={t.id} style={{ borderBottom: '1px solid #edf2f7' }}>
                              <td style={{ padding: '8px', fontWeight: 'bold', color: '#0f172a' }}>{alu ? alu.nombre : `ID ${t.alumno_id}`}</td>
                              <td style={{ padding: '8px', color: '#4a5568' }}>{t.nombre_trabajo} <br/><small style={{ color: '#718096' }}>{t.campo}</small></td>
                              <td style={{ padding: '8px', textAlign: 'center', fontWeight: 'bold', color: '#276749' }}>{t.valor}</td>
                              <td style={{ padding: '8px', textAlign: 'center' }}>
                                <button
                                  onClick={() => eliminarTrabajo(t.id)}
                                  style={{ border: 'none', background: '#fed7d7', color: '#9b2c2c', borderRadius: '4px', padding: '4px 8px', cursor: 'pointer', fontWeight: 'bold' }}
                                  title="Eliminar este trabajo"
                                >
                                  🗑️
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {/* TABLA RESUMEN DE PROMEDIOS DEL DÍA */}
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '16px', backgroundColor: '#f0fff4' }}>
                <h4 style={{ margin: '0 0 12px 0', color: '#22543d' }}>📊 Promedio del Día por Alumno</h4>
                <div style={{ maxHeight: '350px', overflowY: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ backgroundColor: '#1e293b', borderBottom: '2px solid #334155', textAlign: 'left' }}>
                        <th style={{ padding: '8px', background: '#1e293b', color: '#ffffff' }}>Alumno</th>
                        <th style={{ padding: '8px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>Trabajos</th>
                        <th style={{ padding: '8px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>Promedio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {alumnos.map(a => {
                        const count = trabajosDia.filter(t => String(t.alumno_id) === String(a.id)).length;
                        const prom = calcularPromedioAlumno(a.id);
                        return (
                          <tr key={a.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                            <td style={{ padding: '8px', fontWeight: 'bold', color: '#0f172a' }}>{a.nombre}</td>
                            <td style={{ padding: '8px', textAlign: 'center' }}>{count}</td>
                            <td style={{ padding: '8px', textAlign: 'center', fontWeight: 'bold', fontSize: '14px', color: prom ? (prom >= 8 ? '#22543d' : '#744210') : '#a0aec0' }}>
                              {prom || '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VISTA 4: HISTORIAL Y REPORTES EN EXCEL (NUEVA VISTA COMPLETA) */}
      {activeTab === 'HISTORIAL' && (
        <div className="no-print" style={{ backgroundColor: '#ffffff', padding: '24px', borderRadius: '12px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)' }}>
          {/* HEADER DEL HISTORIAL Y FILTROS DE FECHAS */}
          <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '15px', borderBottom: '1px solid #e2e8f0', paddingBottom: '16px', marginBottom: '20px' }}>
            <div>
              <h3 className="android-qr-row" style={{ margin: 0, color: '#1a365d', display: 'flex', alignItems: 'center', gap: '8px' }}>
                📊 Historiales y Reportes Consolidados
              </h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#718096' }}>
                Consulta todas las asistencias y trabajos guardados por rango de fechas, genera reportes oficiales en Excel y expórtalos a tus evaluaciones personalizadas.
              </p>
            </div>

            {/* SELECTOR DE RANGO DE FECHAS */}
            <div className="android-qr-row" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', backgroundColor: '#f7fafc', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div className="android-qr-row" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a5568' }}>Desde:</span>
                <input
                  type="date"
                  value={fechaInicioHistorial}
                  onChange={e => setFechaInicioHistorial(e.target.value)}
                  style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '12px', fontWeight: 'bold' }}
                />
              </div>
              <div className="android-qr-row" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#4a5568' }}>Hasta:</span>
                <input
                  type="date"
                  value={fechaFinHistorial}
                  onChange={e => setFechaFinHistorial(e.target.value)}
                  style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '12px', fontWeight: 'bold' }}
                />
              </div>

              {/* BOTONES PRESET */}
              <div className="android-qr-row" style={{ display: 'flex', gap: '4px' }}>
                <button
                  onClick={() => setPresetFechas('SEMANA')}
                  style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid #cbd5e0', background: '#edf2f7', fontSize: '11px', cursor: 'pointer' }}
                >
                  Esta Semana
                </button>
                <button
                  onClick={() => setPresetFechas('MES')}
                  style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid #cbd5e0', background: '#edf2f7', fontSize: '11px', cursor: 'pointer' }}
                >
                  Mes Actual
                </button>
                <button
                  onClick={() => setPresetFechas('30DIAS')}
                  style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid #cbd5e0', background: '#edf2f7', fontSize: '11px', cursor: 'pointer' }}
                >
                  Últimos 30d
                </button>
                <button
                  onClick={() => setPresetFechas('CICLO')}
                  style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid #cbd5e0', background: '#edf2f7', fontSize: '11px', cursor: 'pointer' }}
                >
                  Ciclo Completo
                </button>
              </div>
            </div>
          </div>

          {/* SUB-PESTAÑAS DEL HISTORIAL: ASISTENCIA VS TRABAJOS */}
          {!rangoHistorialValido && (
            <p role="alert" style={{ color: '#c53030', margin: '0 0 16px' }}>
              Selecciona ambas fechas; la fecha de inicio debe ser anterior o igual a la fecha final.
            </p>
          )}
          <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <div className="android-qr-row" style={{ display: 'flex', gap: '10px' }}>
              <button
                onClick={() => setSubTabHistorial('ASISTENCIA')}
                style={{
                  padding: '10px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  fontSize: '14px',
                  backgroundColor: subTabHistorial === 'ASISTENCIA' ? '#2b6cb0' : '#edf2f7',
                  color: subTabHistorial === 'ASISTENCIA' ? '#ffffff' : '#4a5568'
                }}
              >
                📅 Reporte de Asistencia
              </button>
              <button
                onClick={() => setSubTabHistorial('TRABAJOS')}
                style={{
                  padding: '10px 20px',
                  borderRadius: '8px',
                  border: 'none',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  fontSize: '14px',
                  backgroundColor: subTabHistorial === 'TRABAJOS' ? '#276749' : '#edf2f7',
                  color: subTabHistorial === 'TRABAJOS' ? '#ffffff' : '#4a5568'
                }}
              >
                📝 Reporte de Trabajos
              </button>
            </div>

            {/* BOTONES DE ACCIÓN (EXCEL Y EXPORTAR A CRITERIO) */}
            <div className="android-qr-row" style={{ display: 'flex', gap: '10px' }}>
              {subTabHistorial === 'ASISTENCIA' ? (
                <>
                  <button className="android-qr-row"
                    onClick={handleExportarAsistenciaExcel}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: '#2b6cb0',
                      color: 'white',
                      fontWeight: 'bold',
                      fontSize: '13px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 4px rgba(43, 108, 176, 0.3)'
                    }}
                  >
                    📥 Descargar Excel de Asistencia (.xlsx)
                  </button>
                  <button className="android-qr-row"
                    onClick={() => setShowModalExportAsis(true)}
                    disabled={!grupoActual?.id || !ciclo.inicio || !ciclo.fin}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: '#6b46c1',
                      color: 'white',
                      fontWeight: 'bold',
                      fontSize: '13px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 4px rgba(107, 70, 193, 0.3)'
                    }}
                  >
                    🔗 Vincular asistencia para todo el ciclo
                  </button>
                </>
              ) : (
                <>
                  <button className="android-qr-row"
                    onClick={handleExportarTrabajosExcel}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: '#276749',
                      color: 'white',
                      fontWeight: 'bold',
                      fontSize: '13px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 4px rgba(39, 103, 73, 0.3)'
                    }}
                  >
                    📥 Descargar Excel de Trabajos (.xlsx)
                  </button>
                  <button className="android-qr-row"
                    onClick={() => { setTipoVinculoTrab('trabajos'); setCriterioDestinoTrab(''); setShowModalExportTrab(true); }}
                    disabled={!grupoActual?.id || !ciclo.inicio || !ciclo.fin}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: '#6b46c1',
                      color: 'white',
                      fontWeight: 'bold',
                      fontSize: '13px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 4px rgba(107, 70, 193, 0.3)'
                    }}
                  >
                    🔗 Vincular trabajos para todo el ciclo
                  </button>
                </>
              )}
            </div>
          </div>

          {/* CONTENIDO 1: REPORTE DE ASISTENCIA */}
          {subTabHistorial === 'ASISTENCIA' && (
            <div>
              {/* TARJETAS DE MÉTRICAS GLOBALES */}
              <div className="android-qr-stats" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '15px', marginBottom: '20px' }}>
                <div style={{ backgroundColor: '#ebf8ff', padding: '16px', borderRadius: '10px', borderLeft: '5px solid #3182ce' }}>
                  <div style={{ fontSize: '12px', color: '#2b6cb0', fontWeight: 'bold', textTransform: 'uppercase' }}>Total Alumnos</div>
                  <div style={{ fontSize: '24px', fontWeight: '800', color: '#1a365d', marginTop: '4px' }}>{alumnos.length}</div>
                </div>
                <div style={{ backgroundColor: '#f0fff4', padding: '16px', borderRadius: '10px', borderLeft: '5px solid #38a169' }}>
                  <div style={{ fontSize: '12px', color: '#22543d', fontWeight: 'bold', textTransform: 'uppercase' }}>Días con Pase de Lista</div>
                  <div style={{ fontSize: '24px', fontWeight: '800', color: '#22543d', marginTop: '4px' }}>{totalDiasHist}</div>
                </div>
                <div style={{ backgroundColor: '#faf5ff', padding: '16px', borderRadius: '10px', borderLeft: '5px solid #805ad5' }}>
                  <div style={{ fontSize: '12px', color: '#553c9a', fontWeight: 'bold', textTransform: 'uppercase' }}>Total Registros en Rango</div>
                  <div style={{ fontSize: '24px', fontWeight: '800', color: '#553c9a', marginTop: '4px' }}>{asistenciaRangoDetalle.length}</div>
                </div>
                <div style={{ backgroundColor: '#fffff0', padding: '16px', borderRadius: '10px', borderLeft: '5px solid #d69e2e' }}>
                  <div style={{ fontSize: '12px', color: '#744210', fontWeight: 'bold', textTransform: 'uppercase' }}>% Asistencia Promedio</div>
                  <div style={{ fontSize: '24px', fontWeight: '800', color: '#744210', marginTop: '4px' }}>{promedioAsisGlobal}%</div>
                </div>
              </div>

              {/* SELECTOR ENTRE RESUMEN Y MATRIZ DETALLADA */}
              <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <div className="android-qr-row" style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={() => setVistaModoAsistencia('RESUMEN')}
                    style={{
                      padding: '6px 14px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e0',
                      cursor: 'pointer',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      backgroundColor: vistaModoAsistencia === 'RESUMEN' ? '#3182ce' : '#ffffff',
                      color: vistaModoAsistencia === 'RESUMEN' ? '#ffffff' : '#4a5568'
                    }}
                  >
                    Resumen con Porcentajes
                  </button>
                  <button
                    onClick={() => setVistaModoAsistencia('MATRIZ')}
                    style={{
                      padding: '6px 14px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e0',
                      cursor: 'pointer',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      backgroundColor: vistaModoAsistencia === 'MATRIZ' ? '#3182ce' : '#ffffff',
                      color: vistaModoAsistencia === 'MATRIZ' ? '#ffffff' : '#4a5568'
                    }}
                  >
                    Matriz Completa Día a Día
                  </button>
                </div>
                <span style={{ fontSize: '12px', color: '#718096' }}>
                  {resumenAsistenciaHist.length} alumnos registrados en este periodo
                </span>
              </div>

              {/* VISTA 1: TABLA RESUMEN CON PORCENTAJES */}
              {vistaModoAsistencia === 'RESUMEN' && (
                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ backgroundColor: '#1e293b', borderBottom: '2px solid #334155' }}>
                        <th style={{ padding: '12px', width: '40px', background: '#1e293b', color: '#ffffff' }}>#</th>
                        <th style={{ padding: '12px', background: '#1e293b', color: '#ffffff' }}>Nombre del Alumno</th>
                        <th style={{ padding: '12px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>Días Registrados</th>
                        <th style={{ padding: '12px', textAlign: 'center', background: '#14532d', color: '#86efac' }}>Presentes</th>
                        <th style={{ padding: '12px', textAlign: 'center', background: '#713f12', color: '#fef08a' }}>Retardos</th>
                        <th style={{ padding: '12px', textAlign: 'center', background: '#7f1d1d', color: '#fca5a5' }}>Faltas</th>
                        <th style={{ padding: '12px', textAlign: 'center', background: '#1e3a8a', color: '#bfdbfe' }}>Justificados</th>
                        <th style={{ padding: '12px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>% Asistencia</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cargandoHistorial ? (
                        <tr><td colSpan={8} style={{ padding: '30px', textAlign: 'center', color: '#718096' }}>Cargando historial de asistencias...</td></tr>
                      ) : resumenAsistenciaHist.length === 0 ? (
                        <tr><td colSpan={8} style={{ padding: '30px', textAlign: 'center', color: '#a0aec0' }}>No hay registros de asistencia en el rango de fechas seleccionado.</td></tr>
                      ) : (
                        resumenAsistenciaHist.map((alu, idx) => {
                          const pct = alu.porcentaje || 0;
                          const bgBadge = pct >= 85 ? '#c6f6d5' : pct >= 70 ? '#fefcbf' : '#fed7d7';
                          const colorBadge = pct >= 85 ? '#22543d' : pct >= 70 ? '#744210' : '#742a2a';
                          return (
                            <tr key={alu.alumno_id} style={{ borderBottom: '1px solid #edf2f7' }}>
                              <td style={{ padding: '10px', fontWeight: 'bold', color: '#64748b' }}>{idx + 1}</td>
                              <td style={{ padding: '10px', fontWeight: 'bold', color: '#0f172a' }}>{alu.alumno_nombre}</td>
                              <td style={{ padding: '10px', textAlign: 'center' }}>{alu.total_dias}</td>
                              <td style={{ padding: '10px', textAlign: 'center', fontWeight: 'bold', color: '#22543d' }}>{alu.presentes}</td>
                              <td style={{ padding: '10px', textAlign: 'center', fontWeight: 'bold', color: '#744210' }}>{alu.retardos}</td>
                              <td style={{ padding: '10px', textAlign: 'center', fontWeight: 'bold', color: '#742a2a' }}>{alu.faltas}</td>
                              <td style={{ padding: '10px', textAlign: 'center', fontWeight: 'bold', color: '#2a4365' }}>{alu.justificados}</td>
                              <td style={{ padding: '10px', textAlign: 'center' }}>
                                <span style={{
                                  padding: '4px 10px',
                                  borderRadius: '12px',
                                  fontWeight: '800',
                                  fontSize: '12px',
                                  backgroundColor: bgBadge,
                                  color: colorBadge
                                }}>
                                  {pct.toFixed(1)}%
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* VISTA 2: MATRIZ DÍA A DÍA */}
              {vistaModoAsistencia === 'MATRIZ' && (
                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflowX: 'auto' }}>
                  {(() => {
                    const setFechas = new Set();
                    const matriz = {};
                    (asistenciaRangoDetalle || []).forEach(r => {
                      setFechas.add(r.fecha);
                      if (!matriz[r.alumno_id]) matriz[r.alumno_id] = {};
                      matriz[r.alumno_id][r.fecha] = r.estado;
                    });
                    const fechasArr = Array.from(setFechas).sort();

                    if (fechasArr.length === 0) {
                      return <div style={{ padding: '30px', textAlign: 'center', color: '#a0aec0' }}>No hay días registrados en este rango.</div>;
                    }

                    return (
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                        <thead>
                          <tr style={{ backgroundColor: '#1e293b', borderBottom: '2px solid #334155' }}>
                            <th style={{ padding: '8px', position: 'sticky', left: 0, background: '#1e293b', color: '#ffffff', zIndex: 3 }}>Alumno</th>
                            {fechasArr.map(f => (
                              <th key={f} style={{ padding: '8px', textAlign: 'center', minWidth: '70px', fontSize: '11px', background: '#1e293b', color: '#ffffff' }}>
                                <div style={{ color: '#ffffff', fontWeight: 'bold' }}>{f.substring(5)}</div>
                              </th>
                            ))}
                            <th style={{ padding: '8px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>% Asis</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resumenAsistenciaHist.map(alu => {
                            const pct = alu.porcentaje || 0;
                            return (
                              <tr key={alu.alumno_id} style={{ borderBottom: '1px solid #edf2f7' }}>
                                <td style={{ padding: '8px', fontWeight: 'bold', position: 'sticky', left: 0, background: '#ffffff', color: '#0f172a', zIndex: 1, whiteSpace: 'nowrap' }}>
                                  {alu.alumno_nombre}
                                </td>
                                {fechasArr.map(f => {
                                  const est = (matriz[alu.alumno_id] && matriz[alu.alumno_id][f]) || '-';
                                  let bg = '#ffffff';
                                  let color = '#a0aec0';
                                  let letra = '-';
                                  if (est === 'PRESENTE') { bg = '#c6f6d5'; color = '#22543d'; letra = 'P'; }
                                  else if (est === 'RETARDO') { bg = '#fefcbf'; color = '#744210'; letra = 'R'; }
                                  else if (est === 'FALTA') { bg = '#fed7d7'; color = '#742a2a'; letra = 'F'; }
                                  else if (est === 'JUSTIFICADO') { bg = '#bee3f8'; color = '#2a4365'; letra = 'J'; }
                                  return (
                                    <td key={f} style={{ padding: '6px', textAlign: 'center', backgroundColor: bg, color: color, fontWeight: 'bold' }}>
                                      {letra}
                                    </td>
                                  );
                                })}
                                <td style={{ padding: '8px', textAlign: 'center', fontWeight: 'bold', background: '#f7fafc' }}>
                                  {pct.toFixed(1)}%
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>
              )}
            </div>
          )}

          {/* CONTENIDO 2: REPORTE DE TRABAJOS Y ACTIVIDADES */}
          {subTabHistorial === 'TRABAJOS' && (
            <div>
              {/* FILTRO DE CAMPO FORMATIVO */}
              <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', backgroundColor: '#f0fff4', padding: '12px 16px', borderRadius: '8px', border: '1px solid #c6f6d5' }}>
                <div className="android-qr-row" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#22543d' }}>Filtrar por Campo Formativo:</label>
                  <select
                    value={campoFiltroHistorial}
                    onChange={e => setCampoFiltroHistorial(e.target.value)}
                    style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #9ae6b4', fontSize: '13px', fontWeight: 'bold', color: '#22543d' }}
                  >
                    <option value="TODOS">Todos los Campos Formativos</option>
                    {camposDisponibles.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div style={{ fontSize: '13px', color: '#22543d', fontWeight: 'bold' }}>
                  Total Trabajos Registrados: {trabajosRangoDetalle.length} • Promedio General: {promedioTrabajosGlobal}
                </div>
              </div>

              {/* SELECTOR ENTRE SÁBANA / MATRIZ Y BITÁCORA DETALLADA */}
              <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                <div className="android-qr-row" style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={() => setVistaModoTrabajos('MATRIZ')}
                    style={{
                      padding: '7px 16px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e0',
                      cursor: 'pointer',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      backgroundColor: vistaModoTrabajos === 'MATRIZ' ? '#276749' : '#ffffff',
                      color: vistaModoTrabajos === 'MATRIZ' ? '#ffffff' : '#4a5568',
                      boxShadow: vistaModoTrabajos === 'MATRIZ' ? '0 2px 4px rgba(39,103,73,0.2)' : 'none'
                    }}
                  >
                    📊 Sábana / Matriz de Trabajos
                  </button>
                  <button
                    onClick={() => setVistaModoTrabajos('BITACORA')}
                    style={{
                      padding: '7px 16px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e0',
                      cursor: 'pointer',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      backgroundColor: vistaModoTrabajos === 'BITACORA' ? '#276749' : '#ffffff',
                      color: vistaModoTrabajos === 'BITACORA' ? '#ffffff' : '#4a5568',
                      boxShadow: vistaModoTrabajos === 'BITACORA' ? '0 2px 4px rgba(39,103,73,0.2)' : 'none'
                    }}
                  >
                    📋 Resumen y Bitácora Individual
                  </button>
                </div>
                <span style={{ fontSize: '12px', color: '#718096' }}>
                  {resumenTrabajosHist.length} alumnos registrados en este periodo
                </span>
              </div>

              {/* VISTA 1: SÁBANA DE TRABAJOS Y EVALUACIÓN CONTINUA (MATRIZ) */}
              {vistaModoTrabajos === 'MATRIZ' && (
                <div className="android-qr-table" style={{ border: '1px solid #cbd5e1', borderRadius: '10px', overflow: 'auto', maxHeight: 'calc(100vh - 280px)', backgroundColor: '#ffffff', boxShadow: '0 2px 6px rgba(0,0,0,0.08)' }}>
                  {(() => {
                    const mapaTareas = new Map();
                    const tareasUnicas = [];
                    const matriz = {};
                    const sumasTarea = {};
                    const cuentasTarea = {};

                    [...actividadesHist.map(a => ({ ...a, nombre_trabajo: a.nombre })), ...(trabajosRangoDetalle || [])].forEach(t => {
                      const nombre = (t.nombre_trabajo || 'Actividad').trim();
                      const f = t.fecha || '';
                      const cpo = t.campo || 'GENERAL';
                      const key = `${nombre}___${f}___${cpo}`;

                      if (!mapaTareas.has(key)) {
                        const sem = calcularSemanaEscolar(f);
                        const item = { key, nombre, fecha: f, campo: cpo, semana: sem, alumno_ids: t.alumno_ids };
                        mapaTareas.set(key, item);
                        tareasUnicas.push(item);
                      }

                      if (t.alumno_id == null) return;
                      if (!matriz[t.alumno_id]) matriz[t.alumno_id] = {};
                      const valNum = Number(t.valor);
                      matriz[t.alumno_id][key] = !isNaN(valNum) ? valNum : t.valor;
                    });

                    tareasUnicas.sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));

                    if (tareasUnicas.length === 0) {
                      return (
                        <div style={{ padding: '40px', textAlign: 'center', color: '#a0aec0' }}>
                          <div style={{ fontSize: '36px', marginBottom: '8px' }}>📝</div>
                          <div style={{ fontSize: '15px', fontWeight: 'bold' }}>No hay trabajos registrados en el rango seleccionado.</div>
                          <div style={{ fontSize: '13px' }}>Escanea o califica trabajos para que aparezcan en esta sábana de calificaciones.</div>
                        </div>
                      );
                    }

                    return (
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                        <thead>
                          <tr style={{ backgroundColor: '#1e293b', borderBottom: '2px solid #334155' }}>
                            <th style={{ padding: '12px 6px', position: 'sticky', left: 0, top: 0, background: '#1e293b', color: '#cbd5e1', zIndex: 12, textAlign: 'center', width: '45px', minWidth: '45px', maxWidth: '45px', fontWeight: 'bold' }}>
                              #
                            </th>
                            <th style={{ padding: '12px 14px', position: 'sticky', left: 45, top: 0, background: '#1e293b', color: '#ffffff', zIndex: 12, textAlign: 'left', minWidth: '240px', fontWeight: '800', fontSize: '12px', letterSpacing: '0.5px', borderRight: '2px solid #475569' }}>
                              👤 NOMBRE COMPLETO DEL ALUMNO
                            </th>
                            {tareasUnicas.map(t => (
                              <th key={t.key} style={{ padding: '10px 8px', textAlign: 'center', minWidth: '150px', background: '#1e293b', color: '#ffffff', borderLeft: '1px solid #334155', position: 'sticky', top: 0, zIndex: 10 }}>
                                <div className="android-qr-row" style={{ display: 'flex', justifyContent: 'center', gap: '5px', alignItems: 'center', marginBottom: '5px' }}>
                                  <span style={{ backgroundColor: '#2563eb', color: '#ffffff', padding: '2px 8px', borderRadius: '4px', fontWeight: '800', fontSize: '10px' }}>
                                    {t.semana}
                                  </span>
                                  <span style={{ fontSize: '10px', color: '#93c5fd', fontWeight: '700', textTransform: 'uppercase' }}>
                                    {t.campo}
                                  </span>
                                </div>
                                <div style={{ fontWeight: '800', color: '#ffffff', fontSize: '12px', textTransform: 'uppercase', lineHeight: '1.2', textShadow: '0 1px 2px rgba(0,0,0,0.5)', wordBreak: 'break-word' }}>
                                  {t.nombre}
                                </div>
                                <div style={{ fontSize: '11px', color: '#38bdf8', marginTop: '4px', fontWeight: '600' }}>
                                  📅 {t.fecha}
                                </div>
                              </th>
                            ))}
                            <th style={{ padding: '12px 10px', textAlign: 'center', background: '#334155', color: '#ffffff', minWidth: '80px', fontWeight: '800', position: 'sticky', top: 0, zIndex: 10 }}>
                              Entregas
                            </th>
                            <th style={{ padding: '12px 10px', textAlign: 'center', background: '#15803d', color: '#ffffff', minWidth: '85px', fontWeight: '800', position: 'sticky', top: 0, zIndex: 10 }}>
                              Promedio
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {resumenTrabajosHist.map((alu, idx) => {
                            const notas = matriz[alu.alumno_id] || {};
                            let entregas = 0;
                            let sumaNotas = 0;
                            const filaBg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';

                            return (
                              <tr key={alu.alumno_id} style={{ borderBottom: '1px solid #e2e8f0', backgroundColor: filaBg }}>
                                <td style={{ padding: '10px 6px', position: 'sticky', left: 0, background: filaBg, zIndex: 4, color: '#64748b', fontWeight: 'bold', textAlign: 'center', width: '45px', minWidth: '45px', maxWidth: '45px', borderRight: '1px solid #e2e8f0' }}>
                                  {idx + 1}
                                </td>
                                <td style={{ padding: '10px 14px', position: 'sticky', left: 45, background: filaBg, zIndex: 4, fontWeight: '800', color: '#0f172a', whiteSpace: 'nowrap', borderRight: '2px solid #cbd5e1', fontSize: '13px', minWidth: '240px', textTransform: 'uppercase' }}>
                                  {alu.alumno_nombre}
                                </td>
                                {tareasUnicas.map(t => {
                                  if (!actividadAsignada(t, alu.alumno_id)) return <td key={t.key} style={{ textAlign: 'center', color: '#64748b' }}>No aplica</td>;
                                  const val = notas[t.key];
                                  if (val !== undefined && val !== null && val !== '') {
                                    const nVal = Number(val);
                                    if (!isNaN(nVal)) {
                                      entregas++;
                                      sumaNotas += nVal;
                                      sumasTarea[t.key] = (sumasTarea[t.key] || 0) + nVal;
                                      cuentasTarea[t.key] = (cuentasTarea[t.key] || 0) + 1;

                                      let bg = '#edf2f7';
                                      let clr = '#2d3748';
                                      if (nVal >= 8.5) { bg = '#c6f6d5'; clr = '#22543d'; }
                                      else if (nVal >= 6.0) { bg = '#fefcbf'; clr = '#744210'; }
                                      else { bg = '#fed7d7'; clr = '#742a2a'; }

                                      return (
                                        <td key={t.key} style={{ padding: '6px', textAlign: 'center' }}>
                                          <span style={{ display: 'inline-block', minWidth: '34px', padding: '3px 6px', borderRadius: '6px', fontWeight: '700', backgroundColor: bg, color: clr, fontSize: '11px' }}>
                                            {nVal}
                                          </span>
                                        </td>
                                      );
                                    }
                                    return <td key={t.key} style={{ padding: '6px', textAlign: 'center', color: '#4a5568' }}>{val}</td>;
                                  }
                                  return (
                                    <td key={t.key} style={{ padding: '6px', textAlign: 'center', color: '#cbd5e1' }}>
                                      -
                                    </td>
                                  );
                                })}
                                <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 'bold', color: '#4a5568', background: '#f8fafc' }}>
                                  {entregas}/{tareasUnicas.filter(t => actividadAsignada(t, alu.alumno_id)).length}
                                </td>
                                <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 'bold', background: '#f0fff4' }}>
                                  {entregas > 0 ? (
                                    <span style={{
                                      padding: '3px 8px',
                                      borderRadius: '12px',
                                      fontWeight: '800',
                                      backgroundColor: (sumaNotas / entregas) >= 8.5 ? '#c6f6d5' : (sumaNotas / entregas) >= 6.0 ? '#fefcbf' : '#fed7d7',
                                      color: (sumaNotas / entregas) >= 8.5 ? '#22543d' : (sumaNotas / entregas) >= 6.0 ? '#744210' : '#742a2a'
                                    }}>
                                      {(sumaNotas / entregas).toFixed(1)}
                                    </span>
                                  ) : (
                                    <span style={{ color: '#a0aec0' }}>-</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          {/* FILA FINAL: PROMEDIOS GRUPALES */}
                          <tr style={{ backgroundColor: '#f1f5f9', borderTop: '2px solid #94a3b8', fontWeight: 'bold' }}>
                            <td style={{ padding: '10px 6px', position: 'sticky', left: 0, background: '#f1f5f9', zIndex: 4, textAlign: 'center', width: '45px', minWidth: '45px', maxWidth: '45px', borderRight: '1px solid #cbd5e0', color: '#475569' }}>Σ</td>
                            <td style={{ padding: '10px 14px', position: 'sticky', left: 45, background: '#f1f5f9', zIndex: 4, color: '#0f172a', fontWeight: '800', minWidth: '240px', borderRight: '2px solid #cbd5e1' }}>
                              PROMEDIO GRUPAL
                            </td>
                            {tareasUnicas.map(t => {
                              const sum = sumasTarea[t.key] || 0;
                              const cnt = cuentasTarea[t.key] || 0;
                              const prom = cnt > 0 ? (sum / cnt).toFixed(1) : '-';
                              return (
                                <td key={t.key} style={{ padding: '10px', textAlign: 'center', color: prom !== '-' ? '#22543d' : '#a0aec0' }}>
                                  {prom}
                                </td>
                              );
                            })}
                            <td style={{ padding: '10px', textAlign: 'center', color: '#4a5568' }}>
                              {tareasUnicas.length} Act.
                            </td>
                            <td style={{ padding: '10px', textAlign: 'center', color: '#22543d', background: '#c6f6d5', fontSize: '13px' }}>
                              {promedioTrabajosGlobal}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    );
                  })()}
                </div>
              )}

              {/* VISTA 2: RESUMEN Y BITÁCORA INDIVIDUAL */}
              {vistaModoTrabajos === 'BITACORA' && (
                <div className="android-qr-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
                  {/* TABLA 1: RESUMEN DE PROMEDIOS POR ALUMNO */}
                  <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '16px', backgroundColor: '#ffffff' }}>
                    <h4 style={{ margin: '0 0 12px 0', color: '#276749' }}>📊 Promedio Consolidado por Alumno</h4>
                    <div style={{ maxHeight: '420px', overflowY: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                        <thead>
                          <tr style={{ backgroundColor: '#1e293b', borderBottom: '2px solid #334155', textAlign: 'left' }}>
                            <th style={{ padding: '10px', background: '#1e293b', color: '#ffffff' }}>#</th>
                            <th style={{ padding: '10px', background: '#1e293b', color: '#ffffff' }}>Alumno</th>
                            <th style={{ padding: '10px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>Total Trabajos</th>
                            <th style={{ padding: '10px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>Promedio</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resumenTrabajosHist.length === 0 ? (
                            <tr><td colSpan={4} style={{ padding: '30px', textAlign: 'center', color: '#a0aec0' }}>Sin trabajos registrados en el periodo.</td></tr>
                          ) : (
                            resumenTrabajosHist.map((alu, idx) => {
                              const prom = alu.promedio;
                              const bg = prom !== null ? (prom >= 8.5 ? '#c6f6d5' : prom >= 6.0 ? '#fefcbf' : '#fed7d7') : '#edf2f7';
                              const color = prom !== null ? (prom >= 8.5 ? '#22543d' : prom >= 6.0 ? '#744210' : '#742a2a') : '#a0aec0';
                              return (
                                <tr key={alu.alumno_id} style={{ borderBottom: '1px solid #edf2f7' }}>
                                  <td style={{ padding: '10px', fontWeight: 'bold', color: '#64748b', textAlign: 'center' }}>{idx + 1}</td>
                                  <td style={{ padding: '10px', fontWeight: 'bold', color: '#0f172a', textTransform: 'uppercase' }}>{alu.alumno_nombre}</td>
                                  <td style={{ padding: '10px', textAlign: 'center' }}>{alu.total_trabajos}</td>
                                  <td style={{ padding: '10px', textAlign: 'center' }}>
                                    <span style={{ padding: '4px 10px', borderRadius: '12px', fontWeight: '800', backgroundColor: bg, color: color }}>
                                      {prom !== null ? prom.toFixed(1) : '-'}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* TABLA 2: BITÁCORA DETALLADA DE TRABAJOS */}
                  <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '16px', backgroundColor: '#ffffff' }}>
                    <h4 style={{ margin: '0 0 12px 0', color: '#2b6cb0' }}>📌 Bitácora de Trabajos Realizados ({trabajosRangoDetalle.length})</h4>
                    <div style={{ maxHeight: '420px', overflowY: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                        <thead>
                          <tr style={{ backgroundColor: '#1e293b', borderBottom: '2px solid #334155', textAlign: 'left' }}>
                            <th style={{ padding: '8px', background: '#1e293b', color: '#ffffff' }}>Fecha</th>
                            <th style={{ padding: '8px', background: '#1e293b', color: '#ffffff' }}>Alumno</th>
                            <th style={{ padding: '8px', background: '#1e293b', color: '#ffffff' }}>Actividad</th>
                            <th style={{ padding: '8px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>Nota</th>
                            <th style={{ padding: '8px', textAlign: 'center', background: '#1e293b', color: '#ffffff' }}>Borrar</th>
                          </tr>
                        </thead>
                        <tbody>
                          {trabajosRangoDetalle.length === 0 ? (
                            <tr><td colSpan={5} style={{ padding: '30px', textAlign: 'center', color: '#a0aec0' }}>Sin trabajos registrados.</td></tr>
                          ) : (
                            trabajosRangoDetalle.map(t => (
                              <tr key={t.id} style={{ borderBottom: '1px solid #edf2f7' }}>
                                <td style={{ padding: '8px', color: '#64748b', whiteSpace: 'nowrap' }}>{t.fecha}</td>
                                <td style={{ padding: '8px', fontWeight: 'bold', color: '#0f172a' }}>{t.alumno_nombre}</td>
                                <td style={{ padding: '8px' }}>
                                  {t.nombre_trabajo}
                                  <br/>
                                  <small style={{ color: '#718096' }}>{t.campo}</small>
                                </td>
                                <td style={{ padding: '8px', textAlign: 'center', fontWeight: 'bold', color: '#276749' }}>{t.valor}</td>
                                <td style={{ padding: '8px', textAlign: 'center' }}>
                                  <button
                                    onClick={() => eliminarTrabajo(t.id)}
                                    style={{ border: 'none', background: '#fed7d7', color: '#9b2c2c', borderRadius: '4px', padding: '2px 6px', cursor: 'pointer', fontWeight: 'bold' }}
                                    title="Eliminar este trabajo"
                                  >
                                    🗑️
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* VISTA 5: GENERADOR E IMPRESIÓN DE GAFETES QR */}
      {activeTab === 'GAFETES' && (
        <div>
          <div className="no-print" style={{ backgroundColor: '#ffffff', padding: '20px', borderRadius: '12px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)', marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h3 style={{ margin: 0, color: '#1a365d' }}>🎫 Gafetes Oficiales con Código QR</h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#718096' }}>
                Imprime los gafetes en tamaño credencial. Los alumnos pueden portarlos en su mica para pase de asistencia y entrega de trabajos.
              </p>
            </div>
            <button
              onClick={() => window.print()}
              style={{ padding: '10px 20px', backgroundColor: '#3182ce', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
            >
              🖨️ Imprimir Gafetes
            </button>
          </div>

          <div className="gafetes-print-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '20px' }}>
            {alumnos.map(a => {
              const perfil = perfilesMap[a.id] || {};
              return (
                <div
                  key={a.id}
                  className="gafete-card"
                  data-badge-name={a.nombre}
                  data-badge-id={`ALU-${a.id}`}
                  data-badge-group={grupoActual ? `${grupoActual.grado}° Grado Grupo "${grupoActual.seccion}"` : 'Educación Básica'}
                  style={{
                    backgroundColor: '#ffffff',
                    border: '2px solid #2b6cb0',
                    borderRadius: '12px',
                    padding: '16px',
                    boxShadow: '0 4px 6px rgba(0,0,0,0.08)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    position: 'relative'
                  }}
                >
                  {/* CABECERA OFICIAL */}
                  <div style={{ width: '100%', textAlign: 'center', borderBottom: '2px solid #e2e8f0', paddingBottom: '8px', marginBottom: '12px' }}>
                    <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#2b6cb0', textTransform: 'uppercase' }}>
                      NUEVA ESCUELA MEXICANA
                    </div>
                    <div style={{ fontSize: '13px', fontWeight: '800', color: '#1a202c' }}>
                      {grupoActual ? `${grupoActual.grado}° Grado Grupo "${grupoActual.seccion}"` : 'Educación Básica'}
                    </div>
                  </div>

                  {/* FOTO DEL ALUMNO O PLACEHOLDER */}
                  <div style={{ position: 'relative', width: '90px', height: '90px', borderRadius: '50%', overflow: 'hidden', border: '3px solid #3182ce', marginBottom: '10px', backgroundColor: '#edf2f7' }}>
                    {perfil.foto_url ? (
                      <img src={perfil.foto_url} alt={a.nombre} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div className="android-qr-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', fontSize: '32px', color: '#a0aec0' }}>
                        👤
                      </div>
                    )}
                    <label
                      className="no-print"
                      style={{
                        position: 'absolute',
                        bottom: 0,
                        right: 0,
                        backgroundColor: '#3182ce',
                        color: 'white',
                        borderRadius: '50%',
                        width: '24px',
                        height: '24px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '12px',
                        cursor: 'pointer',
                        boxShadow: '0 2px 4px rgba(0,0,0,0.2)'
                      }}
                      title="Cambiar Foto"
                    >
                      📷
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => handleUploadFoto(a.id, e.target.files[0])}
                        style={{ display: 'none' }}
                      />
                    </label>
                  </div>

                  {/* NOMBRE DE ALUMNO DESTACADO */}
                  <div style={{ width: '100%', textAlign: 'center', margin: '6px 0 12px 0' }}>
                    <div style={{ fontSize: '18px', fontWeight: '800', color: '#1a202c', lineHeight: '1.2', textTransform: 'uppercase' }}>
                      {a.nombre}
                    </div>
                  </div>

                  {/* CÓDIGO QR Y MATRÍCULA */}
                  <div className="android-qr-row" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', backgroundColor: '#f7fafc', padding: '10px 16px', borderRadius: '10px', border: '1px solid #e2e8f0', width: '80%' }}>
                    <QRCodeSVG value={`ALU-${a.id}`} size={115} />
                    <div style={{ fontSize: '12px', fontFamily: 'monospace', fontWeight: 'bold', color: '#2b6cb0', marginTop: '6px' }}>
                      ID: ALU-{a.id}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* MODAL 1: EXPORTAR ASISTENCIA A CRITERIO DE EVALUACIÓN */}
      {showModalExportAsis && (
        <div className="android-dialog-overlay" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="android-dialog" role="dialog" aria-modal="true" style={{ backgroundColor: 'white', padding: '24px', borderRadius: '12px', width: '480px', maxWidth: '90%', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 10px 25px rgba(0,0,0,0.2)' }}>
            <h3 style={{ margin: '0 0 10px 0', color: '#1a365d' }}>🔗 Vincular Asistencia con Evaluación</h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '13px', color: '#718096' }}>
              Vincula la asistencia de todo el ciclo (<strong>{ciclo.inicio} al {ciclo.fin}</strong>) con los criterios elegidos. La nota se actualizará automáticamente con cada registro o corrección.
            </p>

            <button type="button" onClick={() => setMostrarAyudaVinculacion(v => !v)} style={{ marginBottom: '14px', padding: '8px 12px', borderRadius: '6px', border: '1px solid #3182ce', background: '#ebf8ff', color: '#2b6cb0', cursor: 'pointer', fontWeight: 'bold' }}>{mostrarAyudaVinculacion ? 'Ocultar ayuda' : 'Ayuda: configurar la vinculación'}</button>
            {mostrarAyudaVinculacion && <div style={{ marginBottom: '14px', padding: '12px 14px', borderRadius: '8px', border: '1px solid #90cdf4', background: '#ebf8ff', color: '#2a4365', fontSize: '13px', lineHeight: 1.55 }}><strong>Cómo configurar y comprobar la vinculación</strong><ol style={{ paddingLeft: '20px', margin: '8px 0' }}><li>Confirma el grupo activo y el ciclo escolar en Configuración.</li><li>En Evaluación, crea y guarda el criterio que recibirá los datos; revisa nombre, materia o campo y porcentaje.</li><li>Vuelve aquí, elige la materia o campo y selecciona exactamente ese criterio.</li><li>Para asistencia, decide si se aplicará a otros criterios de asistencia y selecciona la escala 10 o 100. Para trabajos, selecciona el criterio que recibirá el promedio diario.</li><li>Revisa el resumen de destinos y pulsa Guardar vinculación automática. Espera la confirmación verde con grupo, criterios y escala.</li><li>Registra o corrige una asistencia o un trabajo y abre Evaluación en esa misma fecha para confirmar que el dato llegó al criterio elegido.</li></ol><span>Si no aparece el criterio, confirma que esté guardado para el grupo activo y vuelve a abrir esta ventana. Los promedios se reflejan por fecha.</span></div>}
            {vinculacionGuardada && vinculacionGuardada.tipo === 'Asistencia' && <div role="status" style={{ marginBottom: '14px', padding: '12px 14px', borderRadius: '8px', border: '1px solid #68d391', background: '#f0fff4', color: '#22543d', fontSize: '13px' }}><strong>Vinculación guardada correctamente</strong><br />Grupo: {vinculacionGuardada.grupo || grupoActual?.nombre || 'Grupo activo'}<br />Criterio(s): {vinculacionGuardada.criterios.join(', ')}<br />Escala: {vinculacionGuardada.escala}<br /><span>Registra una asistencia nueva para comprobar el resultado en Evaluación.</span></div>}
            <div style={{ marginBottom: '14px' }}>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#2d3748', marginBottom: '6px' }}>
                Campo Formativo de Destino:
              </label>
              <select
                value={campoDestinoAsis}
                onChange={e => { setVinculacionGuardada(null); setCampoDestinoAsis(e.target.value); }}
                style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '14px' }}
              >
                <option value="TODOS">Todos los Criterios del Grupo</option>
                {camposDisponibles.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>

            <div style={{ marginBottom: '14px' }}>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#2d3748', marginBottom: '6px' }}>
                Selecciona el Criterio de Destino:
              </label>
              <select
                value={criterioDestinoAsis}
                onChange={e => { setVinculacionGuardada(null); setCriterioDestinoAsis(e.target.value); }}
                style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '14px' }}
              >
                <option value="">-- Elige un Criterio (ej. Asistencia 10%) --</option>
                {criteriosFiltradosAsis.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.nombre} ({c.porcentaje}%) [{esSecundaria ? camposDisponibles[0] : getNombreCampoDisplay(c.campo)}]
                  </option>
                ))}
              </select>
              {criteriosFiltradosAsis.length === 0 && (
                <div style={{ marginTop: '8px', padding: '8px 12px', backgroundColor: '#fff5f5', border: '1px solid #feb2b2', borderRadius: '6px', fontSize: '12px', color: '#c53030' }}>
                  ⚠️ No hay criterios configurados para <strong>{campoDestinoAsis}</strong>. Puedes configurarlos en el módulo de Evaluación.
                </div>
              )}
            </div>

            {!esSecundaria && (
              <label style={{ display: 'block', marginBottom: '14px', fontSize: '13px', color: '#2d3748' }}>
                <input type="checkbox" checked={exportarAsistenciaTodas} disabled={exportando}
                  onChange={e => setExportarAsistenciaTodas(e.target.checked)} />{' '}
                Aplicar también a los criterios de asistencia de las otras materias de este grupo
              </label>
            )}
            <p style={{ fontSize: '12px', color: '#2d3748' }}>
              Actualización automática por fecha durante todo el ciclo escolar.<br />
              Destinos: {criteriosAsistenciaDestino.map(c =>
                (esSecundaria ? camposDisponibles[0] : getNombreCampoDisplay(c.campo)) + ': ' + c.nombre).join('; ') || 'Selecciona un criterio'}.
            </p>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#2d3748', marginBottom: '6px' }}>
                Escala Máxima de Calificación:
              </label>
              <select
                value={escalaDestinoAsis}
                onChange={e => { setVinculacionGuardada(null); setEscalaDestinoAsis(Number(e.target.value)); }}
                style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '14px' }}
              >
                <option value={10}>Base 10 (100% Asistencia = 10, 80% = 8.0)</option>
                <option value={100}>Base 100 (100% Asistencia = 100, 80% = 80)</option>
              </select>
            </div>

            <div style={{ backgroundColor: '#ebf8ff', padding: '10px 14px', borderRadius: '8px', fontSize: '12px', color: '#2b6cb0', marginBottom: '16px' }}>
              ℹ️ Los registros diarios de asistencia no se borran; quedan intactos en tu historial para futuras consultas o reportes.
            </div>

            <div className="android-dialog-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => setShowModalExportAsis(false)}
                style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #cbd5e0', background: '#edf2f7', cursor: 'pointer', fontWeight: 'bold' }}
              >
                Cancelar
              </button>
              <button
                onClick={ejecutarExportacionAsistenciaACriterio}
                disabled={exportando || cargandoCriterios || !criteriosAsistenciaDestino.length}
                style={{ padding: '8px 18px', borderRadius: '6px', border: 'none', background: '#38a169', color: 'white', cursor: 'pointer', fontWeight: 'bold' }}
              >
                Guardar vinculación automática
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: EXPORTAR PROMEDIO DE TRABAJOS A CRITERIO DE EVALUACIÓN */}
            {showExamQuickMenu && (
        <div className="no-print" style={{ position: 'fixed', inset: 0, zIndex: 10000, padding: 14, background: 'rgba(20,34,52,.58)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <section role="dialog" aria-modal="true" aria-labelledby="exam-quick-menu-title" style={{ width: 'min(520px, 100%)', background: '#fff', borderRadius: 16, padding: 24, boxShadow: '0 18px 55px rgba(0,0,0,.25)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14 }}>
              <div><div style={{ color: '#2b6cb0', fontWeight: 800, letterSpacing: .5 }}>CAPTURA QR</div><h2 id="exam-quick-menu-title" style={{ margin: '5px 0 8px' }}>¿Qué necesitas hacer?</h2></div>
              <button type="button" aria-label="Cerrar menú de exámenes" onClick={() => setShowExamQuickMenu(false)} style={{ border: 0, background: '#edf2f7', borderRadius: 8, padding: '7px 11px', cursor: 'pointer' }}>✕</button>
            </div>
            <p style={{ color: '#526579', margin: '0 0 18px' }}>Elige una acción. Al cerrar el creador volverás a esta captura.</p>
            <div style={{ display: 'grid', gap: 10 }}>
              <button type="button" onClick={() => { setShowExamQuickMenu(false); setShowExamManager(true); }} style={{ textAlign: 'left', border: '1px solid #b9d3ee', background: '#f3f8fd', color: '#1f4f83', borderRadius: 10, padding: '13px 15px', cursor: 'pointer' }}><strong style={{ display: 'block', fontSize: 16 }}>Crear o administrar exámenes</strong><span>Diseñar con IA, revisar la clave, agregar imágenes e imprimir hojas.</span></button>
              <button type="button" onClick={() => setShowExamQuickMenu(false)} style={{ textAlign: 'left', border: '1px solid #b9e2d8', background: '#f0faf7', color: '#176b5d', borderRadius: 10, padding: '13px 15px', cursor: 'pointer' }}><strong style={{ display: 'block', fontSize: 16 }}>Capturar respuestas QR</strong><span>Continuar aquí para leer y calificar las hojas de respuesta.</span></button>
              <button type="button" onClick={() => { setShowExamQuickMenu(false); setTipoVinculoTrab('examenes'); setCriterioDestinoTrab(''); setShowModalExportTrab(true); }} style={{ textAlign: 'left', border: '1px solid #f4d3a4', background: '#fff9ef', color: '#92500a', borderRadius: 10, padding: '13px 15px', cursor: 'pointer' }}><strong style={{ display: 'block', fontSize: 16 }}>Vincular con Evaluación</strong><span>Elegir el criterio donde se reflejarán los resultados del ciclo.</span></button>
            </div>
            <button type="button" onClick={() => setShowExamQuickMenu(false)} style={{ display: 'block', margin: '16px 0 0 auto', border: 0, background: 'transparent', color: '#536273', fontWeight: 700, padding: 8, cursor: 'pointer' }}>Seguir en esta captura</button>
          </section>
        </div>
      )}
      {showExamManager && (
        <div className="examscan-manager-overlay" style={{ position: 'fixed', inset: 0, zIndex: 10001, padding: 12, background: 'rgba(20,34,52,.65)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <section role="dialog" aria-modal="true" aria-label="Crear o administrar exámenes" style={{ width: 'min(1180px, 100%)', maxHeight: '96vh', overflowY: 'auto', background: '#fff', borderRadius: 14, boxShadow: '0 18px 55px rgba(0,0,0,.3)' }}>
            <React.Suspense fallback={<p role="status" style={{ padding: 24 }}>Abriendo el menú de exámenes…</p>}>
              <ExamScan edition={esSecundaria ? 'secundaria' : 'primaria'} group={grupoActual} grade={Number(grupoActual?.grado)} cycle={configCiclo} evaluationDate={fechaActualQR} ipc={ipcRenderer} onBack={() => setShowExamManager(false)} onResultSaved={({ fecha, campo }) => { if (fecha) { setFechaActualQR(fecha); onDateChanged?.(fecha); } onGradesImported?.({ fecha, campo }); }} />
            </React.Suspense>
          </section>
        </div>
      )}
      {showModalExportTrab && (
        <div className="android-dialog-overlay" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="android-dialog" role="dialog" aria-modal="true" style={{ backgroundColor: 'white', padding: '24px', borderRadius: '12px', width: '480px', maxWidth: '90%', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 10px 25px rgba(0,0,0,0.2)' }}>
            <h3 style={{ margin: '0 0 10px 0', color: '#1a365d' }}>🔗 Vincular Trabajos con Evaluación</h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '13px', color: '#718096' }}>
              Vincula {tipoVinculoTrab === 'examenes' ? 'los exámenes' : tipoVinculoTrab === 'tareas' ? 'las tareas' : 'los trabajos de clase'} de esta materia durante todo el ciclo (<strong>{ciclo.inicio} al {ciclo.fin}</strong>). Cada promedio diario se mostrará en su fecha y se actualizará al registrar, corregir o eliminar un trabajo.
            </p>

            <button type="button" onClick={() => setMostrarAyudaVinculacion(v => !v)} style={{ marginBottom: '14px', padding: '8px 12px', borderRadius: '6px', border: '1px solid #3182ce', background: '#ebf8ff', color: '#2b6cb0', cursor: 'pointer', fontWeight: 'bold' }}>{mostrarAyudaVinculacion ? 'Ocultar ayuda' : 'Ayuda: configurar la vinculación'}</button>
            {mostrarAyudaVinculacion && <div style={{ marginBottom: '14px', padding: '12px 14px', borderRadius: '8px', border: '1px solid #90cdf4', background: '#ebf8ff', color: '#2a4365', fontSize: '13px', lineHeight: 1.55 }}><strong>Cómo configurar y comprobar la vinculación</strong><ol style={{ paddingLeft: '20px', margin: '8px 0' }}><li>Confirma el grupo activo y el ciclo escolar en Configuración.</li><li>En Evaluación, crea y guarda el criterio que recibirá los datos; revisa nombre, materia o campo y porcentaje.</li><li>Vuelve aquí, elige la materia o campo y selecciona exactamente ese criterio.</li><li>Para asistencia, decide si se aplicará a otros criterios de asistencia y selecciona la escala 10 o 100. Para trabajos, selecciona el criterio que recibirá el promedio diario.</li><li>Revisa el resumen de destinos y pulsa Guardar vinculación automática. Espera la confirmación verde con grupo, criterios y escala.</li><li>Registra o corrige una asistencia o un trabajo y abre Evaluación en esa misma fecha para confirmar que el dato llegó al criterio elegido.</li></ol><span>Si no aparece el criterio, confirma que esté guardado para el grupo activo y vuelve a abrir esta ventana. Los promedios se reflejan por fecha.</span></div>}
            {vinculacionGuardada && vinculacionGuardada.tipo === 'Trabajos' && <div role="status" style={{ marginBottom: '14px', padding: '12px 14px', borderRadius: '8px', border: '1px solid #68d391', background: '#f0fff4', color: '#22543d', fontSize: '13px' }}><strong>Vinculación guardada correctamente</strong><br />Grupo: {vinculacionGuardada.grupo || grupoActual?.nombre || 'Grupo activo'}<br />Criterio(s): {vinculacionGuardada.criterios.join(', ')}<br />Escala: {vinculacionGuardada.escala}<br /><span>Registra un trabajo nuevo para comprobar el resultado en Evaluación.</span></div>}
            <div style={{ marginBottom: '14px' }}>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#2d3748', marginBottom: '6px' }}>
                Filtro de Campo Formativo:
              </label>
              <select
                value={campoFiltroHistorial}
                onChange={e => setCampoFiltroHistorial(e.target.value)}
                style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '14px' }}
              >
                <option value="TODOS">Materia del criterio de destino</option>
                {camposDisponibles.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#2d3748', marginBottom: '6px' }}>
                Selecciona el Criterio de Destino:
              </label>
              <select aria-label="Registros del criterio" value={tipoVinculoTrab} onChange={e => { setTipoVinculoTrab(e.target.value); setCriterioDestinoTrab(''); }}><option value="trabajos">Trabajos de clase</option><option value="tareas">Tareas</option><option value="examenes">Exámenes</option></select>
              <select
                value={criterioDestinoTrab}
                onChange={e => { setVinculacionGuardada(null); setCriterioDestinoTrab(e.target.value); }}
                style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #cbd5e0', fontSize: '14px' }}
              >
                <option value="">-- Elige un Criterio (ej. Trabajos en clase 30%) --</option>
                {criteriosFiltradosTrab.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.nombre} ({c.porcentaje}%) [{esSecundaria ? camposDisponibles[0] : getNombreCampoDisplay(c.campo)}]
                  </option>
                ))}
              </select>
              {criteriosFiltradosTrab.length === 0 && (
                <div style={{ marginTop: '8px', padding: '8px 12px', backgroundColor: '#fff5f5', border: '1px solid #feb2b2', borderRadius: '6px', fontSize: '12px', color: '#c53030' }}>
                  ⚠️ No hay criterios configurados para <strong>{campoFiltroHistorial}</strong>. Puedes configurarlos en el módulo de Evaluación.
                </div>
              )}
            </div>

            <p style={{ fontSize: '12px', color: '#2d3748' }}>
              El vínculo permanece guardado al cerrar la app. Las fechas se ajustan en Configuración del ciclo escolar.
            </p>
            <div style={{ backgroundColor: '#f0fff4', padding: '10px 14px', borderRadius: '8px', fontSize: '12px', color: '#22543d', marginBottom: '16px' }}>
              ℹ️ Cada trabajo registrado individualmente permanece guardado en SQLite. No se sobrescribe ni se pierde ningún detalle histórico.
            </div>

            <div className="android-dialog-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                onClick={() => setShowModalExportTrab(false)}
                style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #cbd5e0', background: '#edf2f7', cursor: 'pointer', fontWeight: 'bold' }}
              >
                Cancelar
              </button>
              <button
                onClick={ejecutarExportacionTrabajosACriterio}
                disabled={exportando || cargandoCriterios || !criterioDestinoTrab}
                style={{ padding: '8px 18px', borderRadius: '6px', border: 'none', background: '#276749', color: 'white', cursor: 'pointer', fontWeight: 'bold' }}
              >
                Guardar vinculación automática
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
