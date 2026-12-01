// ----- Diseño: Tablero de Diseño MQI (antes TABLERO_DISEÑO_MQI en Google Sheets) -----
// Órdenes de trabajo de diseño (OT), horas por diseñador, estado del equipo y tarifas.
// Mismas reglas del programa anterior; la base de datos (RLS + disparador) aplica los permisos,
// la pantalla solo deshabilita lo que cada rol no puede cambiar.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Badge, Cargando, Modal, ESTADO_OP } from '../../ui.jsx'
import { useOPExistente } from '../../numeroOP.js'
import { useOrden } from '../../nomina/orden.jsx'
import { todas, hoyCO, pesos, num, fechaCorta } from '../../nomina/datos.js'
import OrdenesOP from './OrdenesOP.jsx'

export const VISTAS_DISENO = {
  tablero: 'Tablero', mis: 'Mis proyectos', proyectos: 'Proyectos', ordenes: 'Órdenes de producción', revision: 'Revisión de OP', horas: 'Horas',
}
// Menú de Diseño por rol (igual que el NAV del programa anterior)
export function menuDiseno(rol) {
  if (rol === 'admin') return ['tablero', 'proyectos', 'ordenes', 'revision', 'horas']
  if (rol === 'direccion') return ['tablero', 'proyectos', 'ordenes', 'horas']
  if (rol === 'disenador') return ['mis', 'proyectos', 'ordenes', 'horas']
  if (rol === 'planeador') return ['mis', 'proyectos', 'ordenes', 'horas']
  if (rol === 'comercial') return ['mis']
  return []
}

const PRIO = { Alta: 0, Media: 1, Baja: 2 }
const FIN = 'Finalizado'
const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5)
const mesDe = (iso) => (iso || '').slice(0, 7)
const nombreMes = (m) => { const [y, mm] = m.split('-').map(Number); return new Date(y, mm - 1, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' }) }
const MAY = (s) => String(s || '').trim().toUpperCase()
// Campos que cada rol NO puede cambiar en una OT existente (el disparador de la base hace lo mismo)
const BLOQUEADOS = {
  disenador: ['cliente', 'proyecto', 'linea', 'prioridad', 'f_entrega_cliente', 'comercial', 'disenador1', 'disenador2', 'fecha_cierre'],
  planeador: ['cliente', 'proyecto', 'linea', 'comercial'],
  comercial: ['f_inicio', 'f_entrega_prometida', 'estado', 'fecha_cierre', 'comercial'],
}

// Semáforo de entrega al cliente (igual que la hoja)
function Entrega({ o, hoy }) {
  if (!o.f_entrega_cliente) return <span className="tenue">Sin fecha</span>
  const d = dias(o.f_entrega_cliente, hoy)
  if (o.estado === FIN) return <span>{fechaCorta(o.f_entrega_cliente)}</span>
  const tono = d < 0 ? 'bad' : d <= 2 ? 'bad' : d <= 5 ? 'warn' : 'ok'
  const txt = d < 0 ? 'Vencido' : d === 0 ? 'Hoy' : `${d} d`
  return <span className="dis-entrega">{fechaCorta(o.f_entrega_cliente)} <Badge tone={tono}>{txt}</Badge></span>
}
const TONO_ESTADO = { 'Pendiente de asignar': 'warn', 'En diseño': 'info', 'En revisión / cambios': 'warn', 'Aprobado producción': 'ok', Finalizado: 'muted' }
const Estado = ({ e }) => <Badge tone={TONO_ESTADO[e] || 'muted'}>{e}</Badge>
function SinMov({ o, hoy }) {
  if (o.estado === FIN || !o.f_ultimo_cambio) return <span className="tenue">—</span>
  const d = dias(hoy, o.f_ultimo_cambio)
  return <b style={{ color: d > 4 ? 'var(--bad)' : d > 2 ? 'var(--warn)' : 'inherit' }}>{d}</b>
}

export default function Diseno({ vista, perfil }) {
  const rol = perfil.rol
  const gestor = ['admin', 'direccion'].includes(rol)
  const [d0, setD] = useState(null)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [modal, setModal] = useState(null) // { tipo: 'nueva'|'editar'|'ver'|'horas', ot }
  const hoy = hoyCO()

  const cargar = useCallback(async () => {
    try {
      const [ot, horas, totales, estado, config, tarifas, personas, ops] = await Promise.all([
        todas('diseno_ot', (x) => x, 'numero'),
        todas('diseno_horas', (x) => x, 'id'),
        q(sb.rpc('diseno_horas_ot')),
        q(sb.from('diseno_estado_hoy').select('*')),
        q(sb.from('diseno_config').select('*')),
        gestor ? q(sb.from('diseno_tarifas').select('*')) : Promise.resolve([]),
        // Diseñadores y comerciales: los de Configuración → Empleados (y personas sin nómina)
        q(sb.from('personas').select('id, nombre, activo, rol_diseno').not('rol_diseno', 'is', null).order('nombre')),
        // OP de Producción creadas o enlazadas desde cada OT
        q(sb.from('ordenes').select('id, numero, estado, diseno_ot').not('diseno_ot', 'is', null)),
      ])
      const cfg = Object.fromEntries(config.map((c) => [c.clave, c.valor]))
      cfg.disenadores = personas.filter((p) => p.activo && p.rol_diseno === 'disenador').map((p) => MAY(p.nombre))
      cfg.comerciales = personas.filter((p) => p.activo && p.rol_diseno === 'comercial').map((p) => MAY(p.nombre))
      setD({ personas, ops: Object.fromEntries(ops.map((x) => [x.diseno_ot, x])), ot, horas, totales: Object.fromEntries(totales.map((t) => [t.ot, Number(t.horas)])), estado, cfg,
        tarifas: Object.fromEntries(tarifas.map((t) => [MAY(t.disenador), Number(t.valor_hora)])) })
      setError('')
    } catch (e) { setError(e.message) }
  }, [gestor])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['diseno_ot', 'diseno_horas', 'diseno_estado_hoy', 'diseno_config', 'diseno_tarifas', 'personas', 'ordenes'])
  // Encabezados de tabla fijos justo debajo de la barra superior
  useEffect(() => {
    const barra = document.querySelector('.barra-sup')
    if (!barra || !window.ResizeObserver) return
    const medir = () => document.documentElement.style.setProperty('--alto-barra', `${Math.round(barra.getBoundingClientRect().height)}px`)
    medir()
    const ro = new ResizeObserver(medir); ro.observe(barra)
    return () => ro.disconnect()
  }, [])

  if (error && !d0) return <Aviso>{error}</Aviso>
  if (!d0) return <Cargando />
  // Nombre de quien entra: el de su persona (Configuración → Empleados); en "Ver como" lo da el Administrador
  const yo = MAY(perfil.diseno_nombre) || MAY(d0.personas.find((p) => p.id === perfil.persona_id)?.nombre)
  // Cada rol ve solo lo suyo (la base de datos ya lo filtra; esto aplica también en el modo "Ver como" del Administrador)
  const d = gestor ? d0 : {
    ...d0,
    ot: d0.ot.filter((o) => (rol === 'comercial' ? MAY(o.comercial) === yo : esMia(o, yo))),
    // Planeador: las horas de todos (como en la hoja). Diseñador/Comercial: las de sus OT (para el detalle); en "Horas" el diseñador ve solo las suyas
    horas: rol === 'planeador' ? d0.horas : d0.horas.filter((h) => MAY(h.disenador) === yo || d0.ot.some((o) => o.numero === h.ot && (rol === 'comercial' ? MAY(o.comercial) === yo : esMia(o, yo)))),
  }
  if (!gestor && !yo) return <Aviso>Tu usuario no está enlazado a tu persona de Diseño. Pide al Administrador que lo enlace en Configuración → Catálogos y usuarios.</Aviso>

  const listas = {
    estados: d.cfg.estados || ['Pendiente de asignar', 'En diseño', 'En revisión / cambios', 'Aprobado producción', FIN],
    lineas: d.cfg.lineas || [], prioridades: d.cfg.prioridades || ['Alta', 'Media', 'Baja'],
    disenadores: d.cfg.disenadores || [], comerciales: d.cfg.comerciales || [],
  }
  const ctx = { d, hoy, rol, gestor, yo, listas, setModal, setOk, setError, recargar: cargar }
  const puedeCrear = ['admin', 'direccion', 'planeador', 'comercial'].includes(rol)
  const nuevaOT = puedeCrear ? <button className="btn btn-sm empuja" onClick={() => { setError(''); setModal({ tipo: 'nueva' }) }}>+ Nueva OT</button> : null

  return (
    <div className="pagos diseno">
      <div className="titulo-pagina"><h1>{vista === 'mis' && rol === 'comercial' ? 'Mis proyectos' : VISTAS_DISENO[vista]}</h1></div>
      <Aviso>{!modal ? error : ''}</Aviso><Aviso tipo="ok">{ok}</Aviso>
      {vista === 'tablero' && <Tablero {...ctx} />}
      {vista === 'mis' && (rol === 'comercial' ? <Proyectos {...ctx} accion={nuevaOT} /> : <MisProyectos {...ctx} accion={nuevaOT} />)}
      {vista === 'proyectos' && <Proyectos {...ctx} accion={rol === 'disenador' ? null : nuevaOT} />}
      {vista === 'horas' && <Horas {...ctx} />}
      {['ordenes', 'revision'].includes(vista) && <OrdenesOP vista={vista} perfil={perfil} gestor={gestor} ots={d.ot} />}

      {modal?.tipo === 'nueva' && <ModalOT {...ctx} error={error} onClose={() => setModal(null)} />}
      {modal?.tipo === 'editar' && <ModalOT {...ctx} error={error} ot={modal.ot} onClose={() => setModal(null)} />}
      {modal?.tipo === 'ver' && <ModalDetalle {...ctx} ot={modal.ot} onClose={() => setModal(null)} />}
      {modal?.tipo === 'crear-op' && <ModalCrearOP {...ctx} error={error} ot={modal.ot} onClose={() => setModal({ tipo: 'ver', ot: modal.ot })} />}
      {modal?.tipo === 'horas' && gestor && <ModalHoras {...ctx} error={error} ot={modal.ot} onClose={() => setModal(null)} />}
      {modal?.tipo === 'detener' && <ModalDetener {...ctx} error={error} ot={modal.ot} inicio={modal.inicio} onClose={() => setModal(null)} />}
    </div>
  )
}

const activos = (ots) => ots.filter((o) => o.estado !== FIN)
const ordenCola = (a, b) => (PRIO[a.prioridad] ?? 9) - (PRIO[b.prioridad] ?? 9) || (a.f_entrega_cliente || '9999').localeCompare(b.f_entrega_cliente || '9999')
const esMia = (o, yo) => MAY(o.disenador1) === yo || MAY(o.disenador2) === yo
const puedeEditar = (o, { gestor, rol, yo }) => gestor || (['disenador', 'planeador'].includes(rol) && esMia(o, yo)) || (rol === 'comercial' && MAY(o.comercial) === yo)

// ---------- Tablero (Gerencia) ----------
function Tablero({ d, hoy, listas, setModal }) {
  const act = activos(d.ot)
  const sinAsignar = act.filter((o) => !o.disenador1)
  const riesgo = act.filter((o) => o.f_entrega_cliente && dias(o.f_entrega_cliente, hoy) <= 2).sort((a, b) => a.f_entrega_cliente.localeCompare(b.f_entrega_cliente))
  const estancados = act.filter((o) => o.f_ultimo_cambio && dias(hoy, o.f_ultimo_cambio) > 2).sort((a, b) => a.f_ultimo_cambio.localeCompare(b.f_ultimo_cambio))
  const cola = [...act].sort(ordenCola)
  const porOT = Object.fromEntries(d.ot.map((o) => [o.numero, o]))
  const est = Object.fromEntries(d.estado.map((e) => [MAY(e.disenador), e]))
  const equipo = [...new Set([...listas.disenadores.map(MAY)])]
  const ver = (o) => setModal({ tipo: 'ver', ot: o })
  const ahora = useAhora(d.estado.some((e) => e.crono_inicio))
  return (
    <div>
      <div className="kpis">
        <div className="kpi"><span>Proyectos activos</span><b>{act.length}</b></div>
        <div className={'kpi' + (sinAsignar.length ? ' kpi-warn' : '')}><span>Sin asignar</span><b>{sinAsignar.length}</b></div>
        <div className={'kpi' + (riesgo.length ? ' kpi-bad' : '')}><span>En riesgo (entrega ≤ 2 días)</span><b>{riesgo.length}</b></div>
        <div className={'kpi' + (estancados.length ? ' kpi-warn' : '')}><span>Estancados (&gt; 2 días sin cambio)</span><b>{estancados.length}</b></div>
      </div>
      <div className="dis-grid">
        <div className="tarjeta dis-panel">
          <h3>Equipo hoy</h3>
          {equipo.map((n) => {
            const e = est[n], o = e?.ot_activa ? porOT[e.ot_activa] : null
            const deHoy = e?.actualizado && new Date(e.actualizado).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }) === hoy
            const carga = act.filter((x) => esMia(x, n)).length
            return (
              <div key={n} className="dis-persona">
                <div><b>{n}</b> <span className="tenue pequeño">· {carga} activos</span></div>
                <div className="pequeño">{e?.ot_activa
                  ? <>{o ? <button className="btn-link" style={{ padding: 0 }} onClick={() => ver(o)}>{e.ot_activa}</button> : e.ot_activa} {o ? `· ${o.cliente} – ${o.proyecto}` : ''}</>
                  : <span className="tenue">En pausa / sin OT activa</span>}
                  {e?.ot_activa && e?.crono_inicio && <> · <span className="dis-crono-mini">⏱ {fmtCrono(ahora - new Date(e.crono_inicio).getTime())}</span></>}</div>
                <div className="tenue pequeño">{e?.actualizado ? `Actualizado ${new Date(e.actualizado).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'Nunca actualizado'}
                  {e?.actualizado && !deHoy && <> · <Badge tone="warn">sin actualizar hoy</Badge></>}</div>
              </div>
            )
          })}
        </div>
        <div className="tarjeta dis-panel">
          <h3>⚠ En riesgo de entrega</h3>
          {!riesgo.length && <p className="tenue">Ninguno.</p>}
          {riesgo.map((o) => <div key={o.numero} className="dis-alerta" onClick={() => ver(o)}><b>{o.numero}</b> {o.cliente} – {o.proyecto} <Entrega o={o} hoy={hoy} /> <span className="tenue">{o.disenador1 || 'sin asignar'}</span></div>)}
          <h3 style={{ marginTop: 14 }}>⏸ Estancados</h3>
          {!estancados.length && <p className="tenue">Ninguno.</p>}
          {estancados.map((o) => <div key={o.numero} className="dis-alerta" onClick={() => ver(o)}><b>{o.numero}</b> {o.cliente} – {o.proyecto} · <Estado e={o.estado} /> <b style={{ color: 'var(--bad)' }}>{dias(hoy, o.f_ultimo_cambio)} días</b> <span className="tenue">{o.disenador1 || 'sin asignar'}</span></div>)}
        </div>
      </div>
      <h3 style={{ margin: '16px 0 6px' }}>Cola de trabajo <span className="tenue pequeño">(por prioridad y fecha de entrega)</span></h3>
      <TablaOT filas={cola} d={d} hoy={hoy} onFila={ver} sinOrden />
    </div>
  )
}

// ---------- Tabla de OT reutilizable ----------
function TablaOT({ filas: crudas, d, hoy, onFila, acciones, sinOrden }) {
  const { ordenar, th } = useOrden()
  const filas = sinOrden ? crudas : ordenar(crudas, (o, k) => k === 'horas' ? (d.totales[o.numero] || 0) : k === 'sinmov' ? (o.estado === FIN ? null : dias(hoy, o.f_ultimo_cambio || hoy)) : k === 'prioridad' ? PRIO[o.prioridad] : o[k])
  if (!filas.length) return <div className="vacio">No hay proyectos para mostrar.</div>
  return (
    <div className="tabla-cont"><table className="tabla tabla-click dis-tabla">
      <thead><tr>{th('numero', 'OT')}{th('cliente', 'Cliente')}{th('proyecto', 'Proyecto')}{th('linea', 'Línea')}{th('prioridad', 'Prio.')}{th('f_entrega_cliente', 'F. entrega')}{th('disenador1', 'Diseñador')}{th('estado', 'Estado')}{th('sinmov', 'Días sin mov.', { className: 'num' })}{th('horas', 'Horas', { className: 'num' })}{acciones ? <th /> : null}</tr></thead>
      <tbody>{filas.map((o) => (
        <tr key={o.numero} onClick={() => onFila?.(o)}>
          <td><b>{o.numero}</b>{d.ops[o.numero] && <div className="tenue pequeño">OP {d.ops[o.numero].numero}</div>}</td><td>{o.cliente}</td><td>{o.proyecto}</td><td className="tenue">{o.linea}</td>
          <td><Badge tone={o.prioridad === 'Alta' ? 'bad' : o.prioridad === 'Media' ? 'warn' : 'muted'}>{o.prioridad || '—'}</Badge></td>
          <td><Entrega o={o} hoy={hoy} /></td>
          <td>{o.disenador1 || <Badge tone="warn">Sin asignar</Badge>}{o.disenador2 ? <div className="tenue">{o.disenador2}</div> : null}</td>
          <td><Estado e={o.estado} /></td>
          <td className="num"><SinMov o={o} hoy={hoy} /></td>
          <td className="num">{num(d.totales[o.numero] || 0, 1)}</td>
          {acciones ? <td className="acciones-fila" onClick={(e) => e.stopPropagation()}>{acciones(o)}</td> : null}
        </tr>
      ))}</tbody>
    </table></div>
  )
}

// ---------- Mis proyectos (diseñador / planeador) ----------
const fmtCrono = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((x) => String(x).padStart(2, '0')).join(':') }
function useAhora(activo) {
  const [ahora, setAhora] = useState(Date.now())
  useEffect(() => { if (!activo) return; const t = setInterval(() => setAhora(Date.now()), 1000); return () => clearInterval(t) }, [activo])
  return ahora
}

function MisProyectos(ctx) {
  const { d, hoy, yo, setModal, setOk, setError, recargar, accion } = ctx
  const mias = activos(d.ot).filter((o) => esMia(o, yo)).sort(ordenCola)
  const actual = d.estado.find((e) => MAY(e.disenador) === yo)
  const corriendo = !!actual?.crono_inicio && !!actual?.ot_activa
  const ahora = useAhora(corriendo)
  const [sel, setSel] = useState(actual?.ot_activa || '')
  useEffect(() => { setSel(actual?.ot_activa || '') }, [actual?.ot_activa])
  const mes = mesDe(hoy)
  const horasMes = d.horas.filter((h) => MAY(h.disenador) === yo && mesDe(h.fecha) === mes).reduce((s, h) => s + Number(h.horas), 0)
  const otActiva = actual?.ot_activa ? d.ot.find((o) => o.numero === actual.ot_activa) : null
  const ms = corriendo ? ahora - new Date(actual.crono_inicio).getTime() : 0
  // Todo pasa por funciones de la base de datos que usan la hora del servidor (no se puede digitar tiempo)
  const rpc = async (fn, args, txt) => {
    setError(''); setOk('')
    try { await q(sb.rpc(fn, { ...args, p_disenador: yo })); if (txt) setOk(txt); recargar(); return true } catch (e) { setError(e.message); return false }
  }
  const iniciar = (ot) => {
    if (!ot) return setError('Selecciona primero la OT en la que vas a trabajar.')
    if (corriendo) return setError(`El cronómetro está corriendo en ${actual.ot_activa}. Detenlo primero para registrar ese tiempo.`)
    rpc('diseno_iniciar_crono', { p_ot: ot }, `⏱ Cronómetro iniciado en ${ot}.`)
  }
  // Detener: pide qué hizo; las horas las calcula el servidor con el tiempo real transcurrido
  const detener = () => { setError(''); setModal({ tipo: 'detener', ot: otActiva || { numero: actual.ot_activa }, inicio: actual.crono_inicio }) }
  const descartar = () => {
    if (!window.confirm(`¿Descartar ${fmtCrono(ms)} del cronómetro? Ese tiempo NO quedará registrado.`)) return
    rpc('diseno_descartar_crono', {}, 'Cronómetro descartado: no se registró tiempo.')
  }
  return (
    <div>
      <p className="tenue" style={{ marginTop: -4 }}>Actualiza tu OT activa y gestiona tus pendientes</p>
      <div className="tarjeta dis-trabajo">
        <div className="dis-trabajo-tit">🟢 Estoy trabajando ahora en:</div>
        {actual?.ot_activa
          ? <div className="dis-activa">
              <div><div className="dis-activa-ot">{actual.ot_activa}</div><div className="tenue">{otActiva ? `${otActiva.proyecto} · ${otActiva.cliente}` : ''}</div></div>
              {corriendo
                ? <div className="dis-crono"><span className="dis-crono-reloj">⏱ {fmtCrono(ms)}</span><small className="tenue">desde las {new Date(actual.crono_inicio).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' })}</small>
                    {ms > 10 * 3600000 && <small className="mal-txt">{ms > 12 * 3600000 ? 'Más de 12 horas: no se puede registrar. Descártalo y avisa a Gerencia.' : 'Lleva más de 10 horas: ¿olvidaste detenerlo?'}</small>}</div>
                : <div style={{ marginLeft: 'auto', textAlign: 'right' }}><div className="tenue pequeño">Actualizado</div><b className="pequeño">{actual.actualizado ? new Date(actual.actualizado).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' }) : ''}</b></div>}
            </div>
          : <div className="tenue" style={{ fontStyle: 'italic', margin: '4px 0 10px' }}>Sin proyecto activo. Selecciona abajo la OT en que estás trabajando.</div>}
        <div className="barra-horas" style={{ margin: 0 }}>
          <select value={sel} disabled={corriendo} onChange={(e) => setSel(e.target.value)} style={{ flex: 1, minWidth: 220 }}>
            <option value="">— Selecciona la OT en que estás —</option>{mias.map((o) => <option key={o.numero} value={o.numero}>{o.numero} — {o.proyecto}</option>)}</select>
          {corriendo
            ? <><button className="btn btn-ok btn-sm" onClick={detener}>⏹ Detener y registrar</button><button className="btn-link peligro" onClick={descartar}>Descartar</button></>
            : <><button className="btn btn-ok btn-sm" disabled={!sel} onClick={() => iniciar(sel)}>▶ Iniciar cronómetro</button>
                <button className="btn btn-sm" disabled={!sel} onClick={() => rpc('diseno_marcar_ot', { p_ot: sel }, `✅ Trabajando en ${sel}`)}>Actualizar</button>
                <button className="btn btn-sec btn-sm" onClick={() => rpc('diseno_marcar_ot', { p_ot: '' }, '✅ Sin proyecto activo')}>— Pausar</button></>}
        </div>
      </div>
      <div className="dis-mihoras">
        <span>⏱ Mis horas este mes:</span><b>{num(horasMes, 1)} hrs</b>
        <span className="tenue pequeño">El tiempo se registra solo con el cronómetro (▶ Iniciar / ⏹ Detener).</span>
        {accion}
      </div>
      <h3 style={{ margin: '14px 0 6px' }}>📋 Mis proyectos pendientes</h3>
      <TablaOT filas={mias} d={d} hoy={hoy} sinOrden onFila={(o) => setModal({ tipo: 'ver', ot: o })}
        acciones={(o) => <>
          {!corriendo && <button className="btn-link" title="Iniciar el cronómetro en esta OT" onClick={() => iniciar(o.numero)}>▶ Iniciar</button>}
          <button className="btn-link" onClick={() => { setError(''); setModal({ tipo: 'editar', ot: o }) }}>✏ Editar</button>
        </>} />
    </div>
  )
}

// ---------- Proyectos (base de datos de OT) ----------
function Proyectos(ctx) {
  const { d, hoy, gestor, listas, setModal, setOk, setError, recargar, accion } = ctx
  const [buscar, setBuscar] = useState('')
  const [grupo, setGrupo] = useState('proceso') // 'proceso' | 'finalizados'
  const [fEstado, setFEstado] = useState('')
  const [fDis, setFDis] = useState('')
  const t = buscar.trim().toLowerCase()
  const base = d.ot
    .filter((o) => !fDis || esMia(o, fDis))
    .filter((o) => !t || [o.numero, o.cliente, o.proyecto, o.comercial, o.disenador1, o.disenador2, o.linea].some((v) => String(v || '').toLowerCase().includes(t)))
  const enProceso = base.filter((o) => o.estado !== FIN)
  const finalizados = base.filter((o) => o.estado === FIN)
  // En proceso: por prioridad y fecha de entrega (lo urgente arriba); finalizados: lo más reciente arriba
  const filas = grupo === 'proceso'
    ? enProceso.filter((o) => !fEstado || o.estado === fEstado).sort(ordenCola)
    : finalizados.sort((a, b) => (b.fecha_cierre || b.f_ultimo_cambio || '').localeCompare(a.fecha_cierre || a.f_ultimo_cambio || '') || b.numero.localeCompare(a.numero, 'es', { numeric: true }))
  const eliminar = async (o) => {
    if (!window.confirm(`¿Eliminar ${o.numero} (${o.cliente} – ${o.proyecto})? Esto no se puede deshacer. Las horas registradas a esta OT se conservan.`)) return
    setError(''); setOk('')
    try { await q(sb.from('diseno_ot').delete().eq('numero', o.numero)); setOk(`${o.numero} eliminada.`); recargar() } catch (e) { setError(e.message) }
  }
  return (
    <div>
      <div className="barra-horas">
        <div className="segmentado">
          <button className={grupo === 'proceso' ? 'sel' : ''} onClick={() => setGrupo('proceso')}>En proceso ({enProceso.length})</button>
          <button className={grupo === 'finalizados' ? 'sel' : ''} onClick={() => setGrupo('finalizados')}>Finalizados ({finalizados.length})</button>
        </div>
        <input type="search" placeholder="Buscar OT, cliente, proyecto…" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ minWidth: 240 }} />
        {grupo === 'proceso' && <select value={fEstado} onChange={(e) => setFEstado(e.target.value)}><option value="">Todos los estados</option>{listas.estados.filter((x) => x !== FIN).map((x) => <option key={x}>{x}</option>)}</select>}
        {gestor && <select value={fDis} onChange={(e) => setFDis(e.target.value)}><option value="">Todos los diseñadores</option>{listas.disenadores.map((n) => <option key={n} value={MAY(n)}>{n}</option>)}</select>}
        {accion}
      </div>
      {t && !filas.length && (grupo === 'proceso' ? finalizados : enProceso).length > 0 && <p className="tenue pequeño">La búsqueda encontró {(grupo === 'proceso' ? finalizados : enProceso).length} OT en «{grupo === 'proceso' ? 'Finalizados' : 'En proceso'}».</p>}
      {!gestor && <div className="aviso-consulta">📌 {ctx.rol === 'comercial' ? `Mostrando solo tus proyectos (Comercial: ${ctx.yo})` : `Mostrando solo tus OTs asignadas (${ctx.yo})`}</div>}
      <TablaOT filas={filas} d={d} hoy={hoy} onFila={(o) => setModal({ tipo: 'ver', ot: o })}
        acciones={(o) => <>
          {puedeEditar(o, ctx) && <button className="btn-link" onClick={() => { setError(''); setModal({ tipo: 'editar', ot: o }) }}>✏</button>}
          <button className="btn-link" onClick={() => setModal({ tipo: 'ver', ot: o })}>👁</button>
          {gestor && <button className="btn-link peligro" onClick={() => eliminar(o)}>✕</button>}
        </>} />
    </div>
  )
}

// ---------- Crear / editar OT ----------
const VACIA = { cliente: '', proyecto: '', linea: '', prioridad: 'Media', f_entrega_cliente: '', comercial: '', disenador1: '', disenador2: '', f_inicio: '', f_entrega_prometida: '', estado: 'Pendiente de asignar', observaciones: '', fecha_cierre: '' }
function ModalOT({ ot, rol, gestor, yo, hoy, listas, error, setError, setOk, recargar, onClose }) {
  const nueva = !ot
  const [f, setF] = useState(() => nueva
    ? { ...VACIA, prioridad: 'Alta', fecha_ingreso: hoy, ...(rol === 'comercial' ? { comercial: yo } : {}), ...(rol === 'planeador' ? { disenador1: yo } : {}) }
    : Object.fromEntries(Object.keys({ ...VACIA, fecha_ingreso: '' }).map((k) => [k, ot[k] ?? ''])))
  const [enviando, setEnviando] = useState(false)
  const bloq = (k) => {
    if (gestor) return false
    if (nueva) return rol === 'comercial' ? ['f_inicio', 'f_entrega_prometida', 'estado', 'fecha_cierre', 'comercial'].includes(k) : ['fecha_cierre'].includes(k)
    return (k === 'fecha_ingreso' && rol !== 'comercial') || (BLOQUEADOS[rol] || []).includes(k)
  }
  const oculto = (k) => !gestor && nueva && rol === 'comercial' && ['f_inicio', 'f_entrega_prometida', 'estado', 'fecha_cierre'].includes(k)
  const conActual = (lista, v) => (v && !lista.map(MAY).includes(MAY(v)) ? [...lista, v] : lista)
  const campo = (k, etiqueta, tipo = 'text', opciones) => oculto(k) ? null : (
    <label key={k}>{etiqueta}{opciones
      ? <select value={f[k] || ''} disabled={bloq(k)} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="">—</option>{conActual(opciones, f[k]).map((o) => <option key={o}>{o}</option>)}</select>
      : <input type={tipo} value={f[k] || ''} disabled={bloq(k)} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</label>
  )
  const guardar = async (e) => {
    e.preventDefault(); setError(''); setOk('')
    if (!f.cliente.trim() || !f.proyecto.trim()) return setError('Cliente y Proyecto son obligatorios.')
    setEnviando(true)
    try {
      if (nueva) {
        const num = await q(sb.rpc('crear_ot', { p: f }))
        setOk(`${num} creada.`)
      } else {
        const cambios = {}
        for (const k of Object.keys(VACIA)) if (!bloq(k) && (f[k] || '') !== (ot[k] ?? '')) cambios[k] = f[k] === '' ? null : f[k]
        if ((gestor || rol === 'comercial') && f.fecha_ingreso && f.fecha_ingreso !== ot.fecha_ingreso) cambios.fecha_ingreso = f.fecha_ingreso
        if (Object.keys(cambios).length) await q(sb.from('diseno_ot').update(cambios).eq('numero', ot.numero))
        setOk(`${ot.numero} actualizada.`)
      }
      onClose(); recargar()
    } catch (err) { setError(err.message) } finally { setEnviando(false) }
  }
  return (
    <Modal titulo={nueva ? 'Nueva orden de trabajo de diseño' : `Editar ${ot.numero}`} onClose={onClose} ancho={820}>
      <form onSubmit={guardar}>
        <div className="fila3">
          {campo('fecha_ingreso', 'Fecha de ingreso', 'date')}
          {campo('cliente', 'Cliente *')}
          {campo('proyecto', 'Proyecto *')}
          {campo('linea', 'Línea', 'text', listas.lineas)}
          {campo('prioridad', 'Prioridad', 'text', listas.prioridades)}
          {campo('f_entrega_cliente', 'Fecha entrega al cliente', 'date')}
          {campo('comercial', 'Comercial', 'text', listas.comerciales)}
          {campo('disenador1', 'Diseñador 1', 'text', listas.disenadores)}
          {campo('disenador2', 'Diseñador 2', 'text', listas.disenadores)}
          {campo('f_inicio', 'Fecha inicio diseño', 'date')}
          {campo('f_entrega_prometida', 'Entrega prometida (diseño)', 'date')}
          {campo('estado', 'Estado', 'text', listas.estados)}
          {(gestor || !nueva) && campo('fecha_cierre', 'Fecha de cierre', 'date')}
        </div>
        <label style={{ display: 'block', marginTop: 12 }}>Observaciones<textarea rows={4} value={f.observaciones || ''} disabled={bloq('observaciones')} onChange={(e) => setF({ ...f, observaciones: e.target.value })} style={{ width: '100%' }} /></label>
        {nueva && <p className="tenue pequeño">Al asignar Diseñador 1 la OT pasa a "En diseño" y la fecha de inicio queda en hoy (igual que la hoja).</p>}
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn btn-ok" disabled={enviando}>{enviando ? 'Guardando…' : nueva ? 'Crear OT' : 'Guardar cambios'}</button></div>
      </form>
    </Modal>
  )
}

// ---------- Detalle de una OT ----------
function ModalDetalle({ ot, d, hoy, gestor, setModal, ...ctx }) {
  const o = d.ot.find((x) => x.numero === ot.numero) || ot
  const hs = d.horas.filter((h) => h.ot === o.numero).sort((a, b) => b.fecha.localeCompare(a.fecha))
  const fila = (t, v) => <tr><td className="tenue">{t}</td><td>{v || <span className="tenue">—</span>}</td></tr>
  return (
    <Modal titulo={`${o.numero} · ${o.cliente} – ${o.proyecto}`} onClose={() => setModal(null)} ancho={760}>
      <table className="tabla tabla-resumen"><tbody>
        {fila('Fecha de ingreso', fechaCorta(o.fecha_ingreso))}{fila('Línea', o.linea)}{fila('Prioridad', o.prioridad)}
        {fila('Entrega al cliente', <Entrega o={o} hoy={hoy} />)}{fila('Comercial', o.comercial)}
        {fila('Diseñadores', [o.disenador1, o.disenador2].filter(Boolean).join(' · '))}
        {fila('Inicio de diseño', fechaCorta(o.f_inicio))}{fila('Entrega prometida', fechaCorta(o.f_entrega_prometida))}
        {fila('Estado', <><Estado e={o.estado} /> <span className="tenue pequeño">desde {fechaCorta(o.f_ultimo_cambio)}</span></>)}
        {fila('Fecha de cierre', fechaCorta(o.fecha_cierre))}
        {fila('Horas totales', num(d.totales[o.numero] || 0, 1))}
        {fila('Orden de producción', d.ops[o.numero]
          ? <><b>OP {d.ops[o.numero].numero}</b> <Badge tone={d.ops[o.numero].estado === 'en_diseno' ? 'warn' : 'info'}>{ESTADO_OP[d.ops[o.numero].estado] || d.ops[o.numero].estado}</Badge>{(gestor || esMia(o, ctx.yo)) && <> · <a href={`#/diseno/op/${d.ops[o.numero].id}`}>abrir documentación</a></>}{gestor && <> · <a href={`#/op/${d.ops[o.numero].id}`}>abrir en Producción</a></>}</>
          : puedeCrearOP(o, { gestor, ...ctx }) ? <button className="btn btn-sm" onClick={() => { ctx.setError(''); setModal({ tipo: 'crear-op', ot: o }) }}>+ Crear OP de esta OT</button> : null)}
        {fila('Observaciones', o.observaciones ? <span style={{ whiteSpace: 'pre-wrap' }}>{o.observaciones}</span> : null)}
      </tbody></table>
      <h3 style={{ margin: '14px 0 6px' }}>Historial de horas</h3>
      {!hs.length ? <p className="tenue">Sin horas registradas.</p> : (
        <table className="tabla"><thead><tr><th>Fecha</th><th>Diseñador</th><th className="num">Horas</th><th>Observaciones</th></tr></thead>
          <tbody>{hs.map((h) => <tr key={h.id}><td>{fechaCorta(h.fecha)}</td><td>{h.disenador}</td><td className="num">{num(h.horas, 2)}</td><td className="tenue">{h.observaciones}</td></tr>)}</tbody></table>
      )}
      <div className="acciones" style={{ marginTop: 12 }}>
        {puedeEditar(o, { gestor, ...ctx }) && <button className="btn btn-sec" onClick={() => setModal({ tipo: 'editar', ot: o })}>✏ Editar</button>}
        {gestor && <button className="btn btn-sec" onClick={() => setModal({ tipo: 'horas', ot: o })}>⏱ Registrar horas</button>}
        <button className="btn" onClick={() => setModal(null)}>Cerrar</button>
      </div>
    </Modal>
  )
}

// ---------- Crear la OP de Producción desde una OT (el diseñador digita el número: decisión 1) ----------
const puedeCrearOP = (o, { gestor, rol, yo }) => gestor || (['disenador', 'planeador'].includes(rol) && esMia(o, yo))
function ModalCrearOP({ ot, gestor, error, setError, setOk, recargar, onClose }) {
  const [numero, setNumero] = useState('')
  const [fecha, setFecha] = useState(ot.f_entrega_cliente || '')
  const [enlazar, setEnlazar] = useState('')
  const [libres, setLibres] = useState([])
  const [enviando, setEnviando] = useState(false)
  const repetida = useOPExistente(numero)
  useEffect(() => { if (gestor) q(sb.from('ordenes').select('id, numero, proyecto, cliente, estado').is('diseno_ot', null).not('estado', 'in', '(anulada,entregada)').order('creado', { ascending: false })).then(setLibres).catch(() => {}) }, [gestor])
  const crear = async (e) => {
    e.preventDefault(); setError(''); setOk('')
    if (!numero.trim()) return setError('Escribe el número de la OP.')
    if (repetida) return
    setEnviando(true)
    try {
      await q(sb.rpc('crear_op_desde_ot', { p_ot: ot.numero, p_numero: numero.trim(), p_fecha_compromiso: fecha || null }))
      setOk(`OP ${numero.trim()} creada desde ${ot.numero}. Queda «En diseño»: no sale en planta hasta liberarla.`); recargar(); onClose()
    } catch (err) { setError(err.message) } finally { setEnviando(false) }
  }
  const unir = async () => {
    setError(''); setOk('')
    try { await q(sb.rpc('enlazar_op_ot', { p_ot: ot.numero, p_orden: enlazar })); setOk(`OP enlazada a ${ot.numero}.`); recargar(); onClose() } catch (err) { setError(err.message) }
  }
  return (
    <Modal titulo={`Crear la OP de ${ot.numero}`} onClose={onClose} ancho={600}>
      <form onSubmit={crear}>
        <p className="tenue pequeño" style={{ marginTop: 0 }}>Cliente, proyecto, comercial y prioridad se copian de la OT ({ot.cliente} – {ot.proyecto}). La OP nace «En diseño»: no aparece en tablets, programación ni indicadores hasta que se libere.</p>
        <div className="fila3">
          <label>Número de OP *<input value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="Ej. 3950" autoFocus /></label>
          <label>Fecha compromiso<input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
        </div>
        {repetida && <Aviso>Ya existe la OP {repetida.numero} ({repetida.proyecto} · {repetida.cliente}). No se puede repetir el número.</Aviso>}
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn btn-ok" disabled={enviando || !!repetida}>{enviando ? 'Creando…' : 'Crear OP'}</button></div>
      </form>
      {gestor && libres.length > 0 && <div style={{ marginTop: 16, borderTop: '1px solid var(--linea)', paddingTop: 12 }}>
        <b className="pequeño">O enlazar una OP que ya existe</b>
        <div className="barra-horas"><select value={enlazar} onChange={(e) => setEnlazar(e.target.value)} style={{ flex: 1 }}><option value="">—</option>{libres.map((x) => <option key={x.id} value={x.id}>OP {x.numero} · {x.cliente} – {x.proyecto}</option>)}</select>
          <button type="button" className="btn btn-sec btn-sm" disabled={!enlazar} onClick={unir}>Enlazar</button></div>
      </div>}
    </Modal>
  )
}

// ---------- Registrar horas ----------
// Detener el cronómetro: el diseñador solo escribe qué hizo; las horas las calcula el servidor
function ModalDetener({ ot, inicio, yo, error, setError, setOk, recargar, onClose }) {
  const ahora = useAhora(true)
  const [obs, setObs] = useState('')
  const [enviando, setEnviando] = useState(false)
  const ms = ahora - new Date(inicio).getTime()
  const guardar = async (e) => {
    e.preventDefault(); setError(''); setOk('')
    if (!obs.trim()) return setError('Escribe qué hiciste.')
    setEnviando(true)
    try {
      const h = await q(sb.rpc('diseno_detener_crono', { p_observaciones: obs.trim(), p_disenador: yo }))
      setOk(`✅ ${num(h, 2)} h registradas en ${ot.numero}.`); onClose(); recargar()
    } catch (err) { setError(err.message) } finally { setEnviando(false) }
  }
  return (
    <Modal titulo={`⏹ Detener cronómetro · ${ot.numero}`} onClose={onClose} ancho={520}>
      <form onSubmit={guardar}>
        <div className="dis-activa" style={{ marginBottom: 12 }}>
          <div><div className="dis-activa-ot">{ot.numero}</div><div className="tenue">{ot.proyecto ? `${ot.proyecto} · ${ot.cliente}` : ''}</div></div>
          <div className="dis-crono"><span className="dis-crono-reloj">⏱ {fmtCrono(ms)}</span><small className="tenue">desde las {new Date(inicio).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' })}</small></div>
        </div>
        <p className="tenue pequeño" style={{ marginTop: 0 }}>Se registra el tiempo real del cronómetro hasta que pulses «Registrar». Si cancelas, el cronómetro sigue corriendo.</p>
        <label style={{ display: 'block' }}>Observación (¿qué hiciste?)<textarea rows={3} autoFocus placeholder="Describe brevemente el trabajo..." value={obs} onChange={(e) => setObs(e.target.value)} style={{ width: '100%' }} /></label>
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn btn-ok" disabled={enviando}>{enviando ? 'Registrando…' : '⏹ Detener y registrar'}</button></div>
      </form>
    </Modal>
  )
}

// Registro manual de horas: solo Gerencia/Administrador (correcciones)
function ModalHoras({ ot, d, hoy, gestor, yo, listas, error, setError, setOk, recargar, onClose }) {
  const [f, setF] = useState({ fecha: hoy, ot: ot?.numero || '', disenador: ot?.disenador1 || '', horas: '', observaciones: '' })
  const [enviando, setEnviando] = useState(false)
  const opciones = useMemo(() => {
    const vis = gestor ? d.ot : d.ot.filter((o) => esMia(o, yo))
    return [...vis].sort((a, b) => (a.estado === FIN) - (b.estado === FIN) || b.numero.localeCompare(a.numero, 'es', { numeric: true }))
  }, [d.ot, gestor, yo])
  const guardar = async (e) => {
    e.preventDefault(); setError(''); setOk('')
    const h = Number(String(f.horas).replace(',', '.'))
    if (!f.ot) return setError('Elige la OT.')
    if (!f.disenador) return setError('Elige el diseñador.')
    if (!(h > 0) || h > 16) return setError('Las horas deben ser un número mayor a 0 (máximo 16 por registro).')
    setEnviando(true)
    try {
      await q(sb.from('diseno_horas').insert({ fecha: f.fecha, ot: f.ot, disenador: MAY(f.disenador), horas: h, observaciones: f.observaciones.trim() || null }))
      setOk(`✅ ${num(h, 2)} h registradas en ${f.ot}.`); onClose(); recargar()
    } catch (err) { setError(err.message) } finally { setEnviando(false) }
  }
  return (
    <Modal titulo="⏱ Registrar horas" onClose={onClose} ancho={620}>
      <form onSubmit={guardar}>
        <p className="aviso-consulta" style={{ marginTop: 0 }}>Registro manual (solo Gerencia, para correcciones). Los diseñadores registran su tiempo con el cronómetro.</p>
        <div className="fila3">
          <label>Fecha<input type="date" value={f.fecha} max={hoy} onChange={(e) => setF({ ...f, fecha: e.target.value })} required /></label>
          <label>Diseñador{gestor
            ? <select value={f.disenador} onChange={(e) => setF({ ...f, disenador: e.target.value })}><option value="">—</option>{listas.disenadores.map((n) => <option key={n}>{n}</option>)}</select>
            : <input value={yo} disabled />}</label>
          <label>Horas trabajadas<input type="number" step="any" min="0.1" max="16" placeholder="Ej: 3.5" value={f.horas} onChange={(e) => setF({ ...f, horas: e.target.value })} required autoFocus /></label>
        </div>
        <label style={{ display: 'block', marginTop: 10 }}>Número OT<select value={f.ot} onChange={(e) => setF({ ...f, ot: e.target.value })} style={{ width: '100%' }}>
          <option value="">—</option>{opciones.map((o) => <option key={o.numero} value={o.numero}>{o.numero} · {o.cliente} – {o.proyecto}{o.estado === FIN ? ' (finalizada)' : ''}</option>)}</select></label>
        <label style={{ display: 'block', marginTop: 10 }}>Observación (¿qué hiciste?)<textarea rows={2} placeholder="Describe brevemente el trabajo..." value={f.observaciones} onChange={(e) => setF({ ...f, observaciones: e.target.value })} style={{ width: '100%' }} /></label>
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn btn-ok" disabled={enviando}>{enviando ? 'Guardando…' : 'Registrar'}</button></div>
      </form>
    </Modal>
  )
}

// ---------- Horas ----------
function Horas({ d, hoy, rol, gestor, yo, listas, setModal, setOk, setError, recargar }) {
  const mesHoy = mesDe(hoy)
  const meses = [...new Set([mesHoy, ...d.horas.map((h) => mesDe(h.fecha))])].filter(Boolean).sort().reverse()
  const [mes, setMes] = useState('')
  const [fDis, setFDis] = useState('')
  const { ordenar, th } = useOrden()
  const porOT = Object.fromEntries(d.ot.map((o) => [o.numero, o]))
  const tarifa = (n) => d.tarifas[MAY(n)] || 0
  const base = d.horas.filter((h) => (rol !== 'disenador' || MAY(h.disenador) === yo) && (!fDis || MAY(h.disenador) === fDis))
  const delMes = base.filter((h) => !mes || mesDe(h.fecha) === mes)
  const suma = (xs) => xs.reduce((s, h) => s + Number(h.horas), 0)
  const costo = (xs) => xs.reduce((s, h) => s + Number(h.horas) * tarifa(h.disenador), 0)
  const filas = ordenar([...delMes].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id.localeCompare(a.id)),
    (h, k) => k === 'proyecto' ? porOT[h.ot]?.proyecto : k === 'costo' ? Number(h.horas) * tarifa(h.disenador) : k === 'horas' ? Number(h.horas) : h[k])
  const borrar = async (h) => {
    if (!window.confirm(`¿Borrar ${num(h.horas, 2)} h de ${h.disenador} en ${h.ot} (${fechaCorta(h.fecha)})?`)) return
    setError(''); setOk('')
    try { await q(sb.from('diseno_horas').delete().eq('id', h.id)); setOk('Registro borrado.'); recargar() } catch (e) { setError(e.message) }
  }
  return (
    <div>
      <div className="kpis">
        <div className="kpi"><span>Este mes</span><b>{num(suma(base.filter((h) => mesDe(h.fecha) === mesHoy)), 1)} <small>horas</small></b></div>
        <div className="kpi"><span>Histórico</span><b>{num(suma(base), 1)} <small>horas</small></b></div>
        {gestor && <div className="kpi"><span>Costo mes</span><b>{pesos(costo(base.filter((h) => mesDe(h.fecha) === mesHoy)))}</b></div>}
        {mes && <div className="kpi"><span>{nombreMes(mes)}</span><b>{num(suma(delMes), 1)} <small>horas</small></b></div>}
      </div>
      <div className="barra-horas">
        <select value={mes} onChange={(e) => setMes(e.target.value)}><option value="">Todos los meses</option>{meses.map((m) => <option key={m} value={m}>{nombreMes(m)}</option>)}</select>
        {gestor && <select value={fDis} onChange={(e) => setFDis(e.target.value)}><option value="">Todos los diseñadores</option>{[...new Set([...listas.disenadores.map(MAY), ...d.horas.map((h) => MAY(h.disenador))])].map((n) => <option key={n}>{n}</option>)}</select>}
        {gestor ? <button className="btn btn-sm empuja" onClick={() => { setError(''); setModal({ tipo: 'horas' }) }}>+ Registrar horas</button>
          : <span className="tenue pequeño empuja">El tiempo se registra con el cronómetro en «Mis proyectos».</span>}
      </div>
      {!filas.length ? <div className="vacio">No hay horas registradas en este periodo.</div> : (
        <div className="tabla-cont"><table className="tabla">
          <thead><tr>{th('fecha', 'Fecha')}{th('ot', 'OT')}{th('proyecto', 'Proyecto')}{th('disenador', 'Diseñador')}{th('horas', 'Horas', { className: 'num' })}{th('observaciones', 'Observaciones')}{gestor && th('costo', 'Costo', { className: 'num' })}<th /></tr></thead>
          <tbody>{filas.map((h) => (
            <tr key={h.id}>
              <td>{fechaCorta(h.fecha)}</td><td><b>{h.ot}</b></td><td>{porOT[h.ot] ? `${porOT[h.ot].cliente} – ${porOT[h.ot].proyecto}` : <span className="tenue">—</span>}</td>
              <td>{h.disenador}</td><td className="num">{num(h.horas, 2)}</td><td className="tenue">{h.observaciones}</td>
              {gestor && <td className="num">{pesos(Number(h.horas) * tarifa(h.disenador))}</td>}
              <td className="acciones-fila">{(gestor || MAY(h.disenador) === yo) && <button className="btn-link peligro" onClick={() => borrar(h)}>Borrar</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {gestor && <CostoMes d={d} horas={delMes} titulo={mes ? nombreMes(mes) : 'todos los meses'} />}
    </div>
  )
}

// ---------- Costo por diseñador (Gerencia) ----------
function CostoMes({ d, horas, titulo }) {
  const tarifa = (n) => d.tarifas[MAY(n)] || 0
  const por = {}
  horas.forEach((h) => { const n = MAY(h.disenador); por[n] = (por[n] || 0) + Number(h.horas) })
  const filas = Object.entries(por).sort((a, b) => b[1] - a[1])
  if (!filas.length) return null
  let tH = 0, tC = 0
  return (
    <div style={{ marginTop: 18 }}>
      <h3 style={{ margin: '0 0 6px' }}>Costo por diseñador · {titulo}</h3>
      <div className="tabla-cont"><table className="tabla" style={{ maxWidth: 720 }}>
        <thead><tr><th>Diseñador</th><th className="num">Valor hora</th><th className="num">Horas</th><th className="num">Costo</th></tr></thead>
        <tbody>{filas.map(([n, h]) => { const c = h * tarifa(n); tH += h; tC += c
          return <tr key={n}><td><b>{n}</b></td><td className="num">{tarifa(n) ? pesos(tarifa(n)) : <span className="tenue">sin tarifa</span>}</td><td className="num">{num(h, 1)}</td><td className="num">{pesos(c)}</td></tr> })}
          <tr className="sub"><td><b>Total</b></td><td /><td className="num"><b>{num(tH, 1)}</b></td><td className="num"><b>{pesos(tC)}</b></td></tr></tbody>
      </table></div>
      <p className="tenue pequeño">El valor hora de cada diseñador se fija en Configuración → Empleados.</p>
    </div>
  )
}
