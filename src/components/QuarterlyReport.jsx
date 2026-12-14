import { useEffect, useMemo, useState } from 'react';
import { notasDelPeriodo } from '../seguimientoDocente';
import { formatQuarterlyFinal } from '../quarterlyFinalGrade.mjs';
import ExportDocument from './ExportDocument';
import ElaraExport from './ElaraExport';
import './QuarterlyReport.css';

const FIELDS = [
  ['LENGUAJES', 'Lenguajes'],
  ['SABERES', 'Saberes y pensamiento científico'],
  ['ETICA', 'Ética, naturaleza y sociedades'],
  ['HUMANO', 'De lo humano y lo comunitario']
];
const text = value => String(value ?? '').trim();
const normalized = value => text(value).replace(/_/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const absent = estado => normalized(estado).startsWith('FALTA') || ['AUSENTE', 'INASISTENCIA', 'NO ASISTIO'].includes(normalized(estado));
const justified = estado => normalized(estado).includes('JUSTIFIC');

export default function QuarterlyReport({ ipc, contexto, grupo, periodo, trimestre, alumnos, variante, calendario }) {
  const [profiles, setProfiles] = useState({});
  const [attendance, setAttendance] = useState([]);
  const [observations, setObservations] = useState({});
  const [matricula, setMatricula] = useState([]);
  const cicloFechaInicio = calendario?.fechaInicioStr || '2026-08-31';
  const mesesCiclo = useMemo(() => {
    const [yearRaw, monthRaw] = cicloFechaInicio.split('-').map(Number);
    const start = new Date(yearRaw || new Date().getFullYear(), (monthRaw || 8) - 1, 1);
    return Array.from({ length: 12 }, (_, offset) => {
      const date = new Date(start.getFullYear(), start.getMonth() + offset, 1);
      return { value: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`, date, label: new Intl.DateTimeFormat('es-MX', { month: 'long' }).format(date) };
    });
  }, [cicloFechaInicio]);
  const [mesConcentrado, setMesConcentrado] = useState(() => {
    const now = new Date();
    const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return mesesCiclo.some(month => month.value === current) ? current : mesesCiclo[0]?.value || current;
  });
  const [mostrarConcentrado, setMostrarConcentrado] = useState(false);
  const mesConcentradoActivo = mesesCiclo.some(month => month.value === mesConcentrado) ? mesConcentrado : mesesCiclo[0]?.value;
  const mesCicloActivo = mesesCiclo.find(month => month.value === mesConcentradoActivo);
  const cicloEscolarLabel = grupo?.ciclo_escolar || (mesesCiclo.length ? `${mesesCiclo[0].date.getFullYear()}-${mesesCiclo[11].date.getFullYear()}` : '');
  const [loadError, setLoadError] = useState('');
  const [mostrarGraficas, setMostrarGraficas] = useState(false);
  const [roundFinal, setRoundFinal] = useState(false);
  const roundingKey = `elara:quarterly-rounding:${variante}:${grupo?.id || ''}:${periodo?.inicio || ''}:${periodo?.fin || ''}`;
  const periodName = periodo?.nombre || `${trimestre}º trimestre`;

  useEffect(() => {
    setRoundFinal(typeof localStorage !== 'undefined' && localStorage.getItem(roundingKey) === 'integer');
  }, [roundingKey]);

  useEffect(() => {
    let active = true;
    setProfiles({}); setAttendance([]); setObservations({}); setLoadError('');
    if (!ipc || !grupo?.id || !periodo?.inicio || !periodo?.fin) return () => { active = false; };
    Promise.all([
      Promise.all((alumnos || []).map(async alumno => [alumno.id, await ipc.invoke('get-perfil', alumno.id)])),
      ipc.invoke('get-asistencia-rango', grupo.id, periodo.inicio, periodo.fin),
      ipc.invoke('get-config')
    ]).then(([profileRows, attendanceRows, config]) => {
      if (!active) return;
      setProfiles(Object.fromEntries(profileRows.map(([id, perfil]) => [String(id), perfil || {}])));
      setAttendance(Array.isArray(attendanceRows) ? attendanceRows : []);
      const byStudent = Object.fromEntries((alumnos || []).map(alumno => [String(alumno.id),
        notasDelPeriodo(config || {}, contexto, alumno.id, periodo)
          .filter(n => ['observaciones', 'retroalimentacion', 'comentarios'].some(key => text(n[key])))
      ]));
      setObservations(byStudent);
    }).catch(error => { if (active) setLoadError(error?.message || 'No fue posible cargar todos los datos complementarios.'); });
    return () => { active = false; };
  }, [ipc, contexto, grupo?.id, periodo?.inicio, periodo?.fin, alumnos]);

  useEffect(() => {
    let active = true;
    setMatricula([]);
    if (!ipc || !grupo?.id) return () => { active = false; };
    ipc.invoke('get-alumnos-matricula', grupo.id).then(rows => { if (active) setMatricula(Array.isArray(rows) ? rows : []); }).catch(error => {
      if (active) setLoadError(prev => [prev, error?.message || 'No fue posible cargar el concentrado de matrícula.'].filter(Boolean).join(' '));
    });
    return () => { active = false; };
  }, [ipc, grupo?.id]);

  const resumenMes = useMemo(() => {
    if (!mesConcentradoActivo) return null;
    const [year, month] = mesConcentradoActivo.split('-').map(Number);
    const finMes = `${mesConcentradoActivo}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
    const rows = { altas: { hombres: 0, mujeres: 0, total: 0 }, bajas: { hombres: 0, mujeres: 0, total: 0 }, total: { hombres: 0, mujeres: 0, total: 0 } };
    for (const alumno of matricula) {
      const field = alumno.sexo === 'Hombre' ? 'hombres' : alumno.sexo === 'Mujer' ? 'mujeres' : null;
      if (String(alumno.fecha_alta || '').startsWith(`${mesConcentradoActivo}-`)) { rows.altas.total++; if (field) rows.altas[field]++; }
      if (String(alumno.fecha_baja || '').startsWith(`${mesConcentradoActivo}-`)) { rows.bajas.total++; if (field) rows.bajas[field]++; }
      if ((!alumno.fecha_alta || alumno.fecha_alta <= finMes) && (!alumno.fecha_baja || alumno.fecha_baja > finMes)) { rows.total.total++; if (field) rows.total[field]++; }
    }
    return rows;
  }, [matricula, mesConcentradoActivo]);

  const attendanceByStudent = useMemo(() => {
    const grouped = {};
    for (const row of attendance) {
      const id = String(row.alumno_id);
      (grouped[id] ||= []).push(row);
    }
    return grouped;
  }, [attendance]);

  const gradesFor = alumno => variante === 'primaria'
    ? FIELDS.map(([key, label]) => [label, alumno[key] ?? '—'])
    : [[grupo?.nombre_disciplina || grupo?.disciplina || grupo?.materia || 'Materia', alumno.promedioFinal ?? '—']];
  const visibleAlumnos = useMemo(() => (alumnos || []).map(alumno => ({
    ...alumno,
    promedioFinal: formatQuarterlyFinal(alumno.promedioFinal, roundFinal)
  })), [alumnos, roundFinal]);
  const average = useMemo(() => {
    const values = visibleAlumnos.map(a => Number(a.promedioFinal)).filter(Number.isFinite);
    return values.length ? (values.reduce((sum, n) => sum + n, 0) / values.length).toFixed(1) : '—';
  }, [visibleAlumnos]);
  const countAbsences = rows => rows.filter(row => absent(row.estado)).length;

  return <section className="quarterly-report" aria-label="Reporte trimestral detallado">
    <div className="quarterly-rounding-control no-print" style={{ display: 'flex', justifyContent: 'flex-end', margin: '0 0 10px', color: '#334155', fontWeight: 600 }}>
      <label>Calificación final del concentrado{' '}
        <select value={roundFinal ? 'integer' : 'decimal'} onChange={event => {
          const whole = event.target.value === 'integer';
          setRoundFinal(whole);
          localStorage.setItem(roundingKey, whole ? 'integer' : 'decimal');
        }}>
          <option value="decimal">Con décimas</option>
          <option value="integer">Número entero</option>
        </select>
      </label>
    </div>
    <header className="quarterly-cover">
      <div className="quarterly-kicker">REPORTE ACADÉMICO · {periodName}</div>
      <h2>Evaluación trimestral</h2>
      <p>{grupo?.escuela || grupo?.nombre_escuela || 'Centro escolar'} · {grupo?.grado || '—'}º {grupo?.seccion || grupo?.grupo || ''} · Ciclo {grupo?.ciclo_escolar || '—'}</p>
      <div className="quarterly-metrics">
        <div><strong>{(alumnos || []).length}</strong><span>Alumnos</span></div>
        <div><strong>{average}</strong><span>Promedio del grupo</span></div>
        <div><strong>{periodo?.inicio || '—'} – {periodo?.fin || '—'}</strong><span>Período evaluado</span></div>
        <div><strong>{(alumnos || []).reduce((total, a) => total + countAbsences(attendanceByStudent[String(a.id)] || []), 0)}</strong><span>Faltas registradas</span></div>
      </div>
    </header>

    {loadError && <p role="status" className="quarterly-load-note">Algunos datos complementarios no están disponibles: {loadError}</p>}
    <section className="quarterly-summary quarterly-enrollment-summary">
      <div className="quarterly-enrollment-heading"><h3>Concentrado mensual de matrícula · Ciclo {cicloEscolarLabel}</h3><label>Mes <select aria-label="Mes del ciclo escolar" value={mesConcentradoActivo || ''} onChange={event => { setMesConcentrado(event.target.value); setMostrarConcentrado(true); }}>{mesesCiclo.map(month => <option key={month.value} value={month.value}>{month.label} {month.date.getFullYear()}</option>)}</select></label><button type="button" onClick={() => setMostrarConcentrado(true)}>Ver concentrado</button></div>
      <p>Selecciona un mes del calendario del ciclo escolar para consultar altas, bajas y matrícula al cierre.</p>
      {mostrarConcentrado && <div className="quarterly-modal-backdrop no-print" onMouseDown={event => { if (event.target === event.currentTarget) setMostrarConcentrado(false); }}><section className="quarterly-modal quarterly-enrollment-modal" role="dialog" aria-modal="true" aria-label={`Concentrado de matrícula ${mesCicloActivo?.label || ''}`}><div className="quarterly-modal-heading"><div><span>CONCENTRADO DE MATRÍCULA · CICLO {cicloEscolarLabel}</span><h2>{mesCicloActivo ? `${mesCicloActivo.label} ${mesCicloActivo.date.getFullYear()}` : 'Mes seleccionado'}</h2></div><button type="button" aria-label="Cerrar concentrado" onClick={() => setMostrarConcentrado(false)}>Cerrar</button></div><ExportDocument title={`Concentrado mensual ${mesCicloActivo?.label || ''} ${cicloEscolarLabel}`} selector=".quarterly-enrollment-month-table" table /><table className="quarterly-enrollment-month-table" data-sheet-name={mesCicloActivo?.label || 'Concentrado mensual'}><thead><tr><th>Movimiento</th><th>Hombres</th><th>Mujeres</th><th>Total</th></tr></thead><tbody>{resumenMes && [['Altas del mes', resumenMes.altas], ['Bajas del mes', resumenMes.bajas], ['Total al cierre', resumenMes.total]].map(([label, row]) => <tr key={label}><th scope="row">{label}</th><td>{row.hombres}</td><td>{row.mujeres}</td><td><strong>{row.total}</strong></td></tr>)}</tbody></table></section></div>}
    </section>
    <section className="quarterly-summary">
      <div className="quarterly-enrollment-heading"><h3>Resumen general del grupo</h3><button type="button" onClick={() => setMostrarGraficas(true)}>Ver gráficas</button></div>
      <table data-sheet-name="Resumen general">
        <thead><tr><th>No.</th><th>Alumno</th>{(variante === 'primaria' ? FIELDS.map(([, label]) => label) : [grupo?.nombre_disciplina || 'Materia']).map(label => <th key={label}>{label}</th>)}<th>Promedio trimestral</th><th>Faltas</th></tr></thead>
        <tbody>{visibleAlumnos.map((alumno, index) => <tr key={alumno.id}>
          <td>{index + 1}</td><td>{alumno.nombre}</td>
          {gradesFor(alumno).map(([label, grade]) => <td key={label}>{grade}</td>)}
          {variante === 'primaria' && <td>{alumno.promedioFinal ?? '—'}</td>}
          {variante === 'secundaria' && <td>{alumno.promedioFinal ?? '—'}</td>}
          <td>{countAbsences(attendanceByStudent[String(alumno.id)] || [])}</td>
        </tr>)}</tbody>
      </table>
    </section>

    <div className="quarterly-student-reports">
      {visibleAlumnos.map((alumno, index) => {
        const perfil = profiles[String(alumno.id)] || {};
        const photo = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(perfil.foto_url || '') ? perfil.foto_url : '';
        const records = attendanceByStudent[String(alumno.id)] || [];
        const faltas = records.filter(row => absent(row.estado));
        const justificadas = faltas.filter(row => justified(row.estado));
        const presentes = records.length - faltas.length;
        const obs = observations[String(alumno.id)] || [];
        return <article key={alumno.id} className="quarterly-student" data-page-break="true" data-student-report={index}>
          <header className="quarterly-student-heading">
            <div><span>REPORTE INDIVIDUAL · {periodName}</span><h3>{alumno.nombre}</h3><p>{grupo?.grado || '—'}º {grupo?.seccion || ''} · {grupo?.ciclo_escolar || ''}</p></div>
          </header>
          <div className="quarterly-enrollment-heading"><h4>Información individual</h4><ElaraExport title={`Reporte individual ${alumno.nombre}`} selector={`[data-student-report="${index}"]`} /></div>
          <table data-sheet-name={`${index + 1} ${alumno.nombre}`}>
            <thead><tr><th>Sección</th><th>Concepto / fecha</th><th>Detalle</th><th>Comentario / referencia</th></tr></thead>
            <tbody>
              <tr><th>Datos personales</th><td>Alumno</td><td>{alumno.nombre}</td><td>{periodName}</td></tr>
              <tr><th>Datos personales</th><td>Fotografía</td><td>{photo ? <img className="quarterly-photo-cell" src={photo} alt={`Foto de ${alumno.nombre}`} /> : 'Sin fotografía'}</td><td>CURP: {perfil.curp || 'Sin registrar'}</td></tr>
              <tr><th>Datos personales</th><td>Grado y grupo</td><td>{grupo?.grado || '—'}º {grupo?.seccion || '—'}</td><td>Ciclo escolar: {grupo?.ciclo_escolar || '—'}</td></tr>
              {gradesFor(alumno).map(([label, grade]) => <tr key={label}><th>Calificaciones</th><td>{label}</td><td>{grade}</td><td>Calificación trimestral</td></tr>)}
              <tr><th>Calificaciones</th><td>Promedio trimestral</td><td>{alumno.promedioFinal ?? '—'}</td><td>—</td></tr>
              <tr><th>Asistencia</th><td>Asistencias</td><td>{presentes}</td><td>Registros de asistencia del período</td></tr>
              <tr><th>Asistencia</th><td>Faltas</td><td>{faltas.length}</td><td>Justificadas: {justificadas.length}</td></tr>
              <tr><th>Asistencia</th><td>Detalle de faltas</td><td colSpan="2"><details><summary>{faltas.length ? `Ver ${faltas.length} faltas (${justificadas.length} justificadas)` : 'Sin faltas registradas'}</summary>{faltas.map((row,i)=><div key={`${row.fecha}-${i}`}>{row.fecha} · {row.estado} · {justified(row.estado)?'Justificada':'Sin indicación de justificación'}</div>)}</details></td></tr>
              {obs.length ? obs.map((note, i) => <tr key={`${note.fecha}-${i}`}><th>Observaciones</th><td>{note.fecha} · {note.campo || 'General'}</td><td>{note.observaciones || ''}</td><td>{[note.retroalimentacion, note.comentarios].filter(Boolean).join(' · ')}</td></tr>) : <tr><th>Observaciones</th><td>{periodName}</td><td>Sin observaciones registradas</td><td>—</td></tr>}
            </tbody>
          </table>
        </article>;
      })}
    </div>
    {mostrarGraficas && <div className="quarterly-modal-backdrop no-print" onMouseDown={event => { if(event.target===event.currentTarget)setMostrarGraficas(false); }}><section className="quarterly-modal" role="dialog" aria-modal="true" aria-label="Gráficas de calificaciones"><button type="button" onClick={() => setMostrarGraficas(false)}>Cerrar</button><h2>Calificaciones del grupo</h2><p>Promedio trimestral por alumno</p><div className="quarterly-chart">{visibleAlumnos.map(alumno=>{const n=Number(alumno.promedioFinal)||0;return <div key={alumno.id} title={`${alumno.nombre}: ${n}`}><span style={{height:`${Math.max(3,Math.min(100,n*10))}%`}}/><small>{alumno.nombre}</small><b>{n||'—'}</b></div>})}</div></section></div>}
  </section>;
}
