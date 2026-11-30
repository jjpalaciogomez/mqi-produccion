// ----- Diseño: Tablero de Diseño MQI (antes TABLERO_DISEÑO_MQI en Google Sheets) -----
// Órdenes de trabajo de diseño (OT), horas por diseñador, estado del equipo y tarifas.
// Mismas reglas del programa anterior; la base de datos (RLS + disparador) aplica los permisos,
// la pantalla solo deshabilita lo que cada rol no puede cambiar.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Badge, Cargando, Modal } from '../../ui.jsx'
import { useOrden } from '../../nomina/orden.jsx'
import { todas, hoyCO, pesos, num, fechaCorta } from '../../nomina/datos.js'

export const VISTAS_DISENO = {
  tablero: 'Tablero', mis: 'Mis proyectos', proyectos: 'Proyectos', horas: 'Horas', config: 'Tarifas y listas',
}
// Menú de Diseño por rol (igual que el NAV del programa anterior)
export function menuDiseno(rol) {
  if (['admin', 'direccion'].includes(rol)) return ['tablero', 'proyectos', 'horas', 'config']
  if (rol === 'disenador') return ['mis', 'proyectos', 'horas']
  if (rol === 'planeador') return ['mis', 'proyectos', 'horas']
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
  const yo = MAY(perfil.diseno_nombre)
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [modal, setModal] = useState(null) // { tipo: 'nueva'|'editar'|'ver'|'horas', ot }
  const hoy = hoyCO()

  const cargar = useCallback(async () => {
    try {
      const [ot, horas, totales, estado, config, tarifas] = await Promise.all([
        todas('diseno_ot', (x) => x, 'numero'),
        todas('diseno_horas', (x) => x, 'id'),
        q(sb.rpc('diseno_horas_ot')),
        q(sb.from('diseno_estado_hoy').select('*')),
        q(sb.from('diseno_config').select('*')),
        gestor ? q(sb.from('diseno_tarifas').select('*')) : Promise.resolve([]),
      ])
      const cfg = Object.fromEntries(config.map((c) => [c.clave, c.valor]))
      setD({ ot, horas, totales: Object.fromEntries(totales.map((t) => [t.ot, Number(t.horas)])), estado, cfg,
        tarifas: Object.fromEntries(tarifas.map((t) => [MAY(t.disenador), Number(t.valor_hora)])) })
      setError('')
    } catch (e) { setError(e.message) }
  }, [gestor])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['diseno_ot', 'diseno_horas', 'diseno_estado_hoy', 'diseno_config', 'diseno_tarifas'])
  // Encabezados de tabla fijos justo debajo de la barra superior
  useEffect(() => {
    const barra = document.querySelector('.barra-sup')
    if (!barra || !window.ResizeObserver) return
    const medir = () => document.documentElement.style.setProperty('--alto-barra', `${Math.round(barra.getBoundingClientRect().height)}px`)
    medir()
    const ro = new ResizeObserver(medir); ro.observe(barra)
    return () => ro.disconnect()
  }, [])

  if (error && !d) return <Aviso>{error}</Aviso>
  if (!d) return <Cargando />
  if (!gestor && !yo) return <Aviso>Tu usuario no tiene asignado el nombre con el que apareces en las OT. Pide al Administrador que lo configure en Catálogos y usuarios.</Aviso>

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
      {vista === 'config' && gestor && <Config {...ctx} />}

      {modal?.tipo === 'nueva' && <ModalOT {...ctx} error={error} onClose={() => setModal(null)} />}
      {modal?.tipo === 'editar' && <ModalOT {...ctx} error={error} ot={modal.ot} onClose={() => setModal(null)} />}
      {modal?.tipo === 'ver' && <ModalDetalle {...ctx} ot={modal.ot} onClose={() => setModal(null)} />}
      {modal?.tipo === 'horas' && <ModalHoras {...ctx} error={error} ot={modal.ot} onClose={() => setModal(null)} />}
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
                  : <span className="tenue">En pausa / sin OT activa</span>}</div>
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
          <td><b>{o.numero}</b></td><td>{o.cliente}</td><td>{o.proyecto}</td><td className="tenue">{o.linea}</td>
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
function MisProyectos(ctx) {
  const { d, hoy, yo, setModal, setOk, setError, recargar, accion } = ctx
  const mias = activos(d.ot).filter((o) => esMia(o, yo)).sort(ordenCola)
  const actual = d.estado.find((e) => MAY(e.disenador) === yo)
  const [sel, setSel] = useState(actual?.ot_activa || '')
  useEffect(() => { setSel(actual?.ot_activa || '') }, [actual?.ot_activa])
  const mes = mesDe(hoy)
  const horasMes = d.horas.filter((h) => MAY(h.disenador) === yo && mesDe(h.fecha) === mes).reduce((s, h) => s + Number(h.horas), 0)
  const fijar = async (ot) => {
    setError(''); setOk('')
    try {
      await q(sb.from('diseno_estado_hoy').upsert({ disenador: yo, ot_activa: ot || null, actualizado: new Date().toISOString() }))
      setOk(ot ? `Listo: estás trabajando en ${ot}.` : 'Quedaste en pausa.'); recargar()
    } catch (e) { setError(e.message) }
  }
  return (
    <div>
      <div className="kpis">
        <div className="kpi"><span>Mis proyectos activos</span><b>{mias.length}</b></div>
        <div className="kpi"><span>Mis horas en {nombreMes(mes)}</span><b>{num(horasMes, 1)}</b></div>
        <div className="kpi dis-ahora">
          <span>¿En qué estás trabajando ahora?</span>
          <div className="barra-horas" style={{ margin: 0 }}>
            <select value={sel} onChange={(e) => setSel(e.target.value)}><option value="">—</option>{mias.map((o) => <option key={o.numero} value={o.numero}>{o.numero} · {o.cliente} – {o.proyecto}</option>)}</select>
            <button className="btn btn-sm" disabled={!sel} onClick={() => fijar(sel)}>Actualizar</button>
            <button className="btn btn-sec btn-sm" onClick={() => fijar('')}>— Pausar</button>
          </div>
          <small className="tenue">{actual?.actualizado ? `Último cambio: ${new Date(actual.actualizado).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' })}${actual.ot_activa ? ' · ' + actual.ot_activa : ' · en pausa'}` : 'Aún no has marcado nada.'}</small>
        </div>
      </div>
      <div className="barra-horas"><h3 style={{ margin: 0 }}>Mis OT activas</h3>{accion}</div>
      <TablaOT filas={mias} d={d} hoy={hoy} sinOrden onFila={(o) => setModal({ tipo: 'ver', ot: o })}
        acciones={(o) => <>
          <button className="btn-link" onClick={() => { setError(''); setModal({ tipo: 'editar', ot: o }) }}>✏ Editar</button>
          <button className="btn-link" onClick={() => { setError(''); setModal({ tipo: 'horas', ot: o }) }}>⏱ Horas</button>
        </>} />
    </div>
  )
}

// ---------- Proyectos (base de datos de OT) ----------
function Proyectos(ctx) {
  const { d, hoy, gestor, listas, setModal, setOk, setError, recargar, accion } = ctx
  const [buscar, setBuscar] = useState('')
  const [fEstado, setFEstado] = useState('')
  const [fDis, setFDis] = useState('')
  const t = buscar.trim().toLowerCase()
  const filas = d.ot
    .filter((o) => !fEstado || (fEstado === '__activos' ? o.estado !== FIN : o.estado === fEstado))
    .filter((o) => !fDis || esMia(o, fDis))
    .filter((o) => !t || [o.numero, o.cliente, o.proyecto, o.comercial, o.disenador1, o.disenador2, o.linea].some((v) => String(v || '').toLowerCase().includes(t)))
    .sort((a, b) => b.numero.localeCompare(a.numero, 'es', { numeric: true }))
  const eliminar = async (o) => {
    if (!window.confirm(`¿Eliminar ${o.numero} (${o.cliente} – ${o.proyecto})? Esto no se puede deshacer. Las horas registradas a esta OT se conservan.`)) return
    setError(''); setOk('')
    try { await q(sb.from('diseno_ot').delete().eq('numero', o.numero)); setOk(`${o.numero} eliminada.`); recargar() } catch (e) { setError(e.message) }
  }
  return (
    <div>
      <div className="barra-horas">
        <input type="search" placeholder="Buscar OT, cliente, proyecto…" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ minWidth: 240 }} />
        <select value={fEstado} onChange={(e) => setFEstado(e.target.value)}><option value="">Todos los estados</option><option value="__activos">Activos (sin finalizar)</option>{listas.estados.map((s) => <option key={s}>{s}</option>)}</select>
        {gestor && <select value={fDis} onChange={(e) => setFDis(e.target.value)}><option value="">Todos los diseñadores</option>{listas.disenadores.map((n) => <option key={n} value={MAY(n)}>{n}</option>)}</select>}
        <span className="tenue pequeño">{filas.length} OT</span>
        {accion}
      </div>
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
    ? { ...VACIA, fecha_ingreso: hoy, ...(rol === 'comercial' ? { comercial: yo } : {}), ...(rol === 'planeador' ? { disenador1: yo } : {}) }
    : Object.fromEntries(Object.keys({ ...VACIA, fecha_ingreso: '' }).map((k) => [k, ot[k] ?? ''])))
  const [enviando, setEnviando] = useState(false)
  const bloq = (k) => {
    if (gestor) return false
    if (nueva) return rol === 'comercial' ? ['f_inicio', 'f_entrega_prometida', 'estado', 'fecha_cierre', 'comercial'].includes(k) : ['fecha_cierre'].includes(k)
    return k === 'fecha_ingreso' || (BLOQUEADOS[rol] || []).includes(k)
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
        if (gestor && f.fecha_ingreso && f.fecha_ingreso !== ot.fecha_ingreso) cambios.fecha_ingreso = f.fecha_ingreso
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
        {fila('Observaciones', o.observaciones ? <span style={{ whiteSpace: 'pre-wrap' }}>{o.observaciones}</span> : null)}
      </tbody></table>
      <h3 style={{ margin: '14px 0 6px' }}>Historial de horas{!gestor && <span className="tenue pequeño"> (las tuyas)</span>}</h3>
      {!hs.length ? <p className="tenue">Sin horas registradas.</p> : (
        <table className="tabla"><thead><tr><th>Fecha</th><th>Diseñador</th><th className="num">Horas</th><th>Observaciones</th></tr></thead>
          <tbody>{hs.map((h) => <tr key={h.id}><td>{fechaCorta(h.fecha)}</td><td>{h.disenador}</td><td className="num">{num(h.horas, 2)}</td><td className="tenue">{h.observaciones}</td></tr>)}</tbody></table>
      )}
      <div className="acciones" style={{ marginTop: 12 }}>
        {puedeEditar(o, { gestor, ...ctx }) && <button className="btn btn-sec" onClick={() => setModal({ tipo: 'editar', ot: o })}>✏ Editar</button>}
        {(gestor || (['disenador', 'planeador'].includes(ctx.rol) && esMia(o, ctx.yo))) && <button className="btn btn-sec" onClick={() => setModal({ tipo: 'horas', ot: o })}>⏱ Registrar horas</button>}
        <button className="btn" onClick={() => setModal(null)}>Cerrar</button>
      </div>
    </Modal>
  )
}

// ---------- Registrar horas ----------
function ModalHoras({ ot, d, hoy, gestor, yo, listas, error, setError, setOk, recargar, onClose }) {
  const [f, setF] = useState({ fecha: hoy, ot: ot?.numero || '', disenador: gestor ? (ot?.disenador1 || '') : yo, horas: '', observaciones: '' })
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
    if (!(h > 0) || h > 24) return setError('Las horas deben ser un número mayor a 0 (máximo 24).')
    setEnviando(true)
    try {
      await q(sb.from('diseno_horas').insert({ fecha: f.fecha, ot: f.ot, disenador: MAY(f.disenador), horas: h, observaciones: f.observaciones.trim() || null }))
      setOk(`${num(h, 2)} h registradas a ${f.ot}.`); onClose(); recargar()
    } catch (err) { setError(err.message) } finally { setEnviando(false) }
  }
  return (
    <Modal titulo="Registrar horas" onClose={onClose} ancho={620}>
      <form onSubmit={guardar}>
        <div className="fila3">
          <label>Fecha<input type="date" value={f.fecha} max={hoy} onChange={(e) => setF({ ...f, fecha: e.target.value })} required /></label>
          <label>Diseñador{gestor
            ? <select value={f.disenador} onChange={(e) => setF({ ...f, disenador: e.target.value })}><option value="">—</option>{listas.disenadores.map((n) => <option key={n}>{n}</option>)}</select>
            : <input value={yo} disabled />}</label>
          <label>Horas<input type="number" step="0.25" min="0.25" max="24" value={f.horas} onChange={(e) => setF({ ...f, horas: e.target.value })} required autoFocus /></label>
        </div>
        <label style={{ display: 'block', marginTop: 10 }}>OT<select value={f.ot} onChange={(e) => setF({ ...f, ot: e.target.value })} style={{ width: '100%' }}>
          <option value="">—</option>{opciones.map((o) => <option key={o.numero} value={o.numero}>{o.numero} · {o.cliente} – {o.proyecto}{o.estado === FIN ? ' (finalizada)' : ''}</option>)}</select></label>
        <label style={{ display: 'block', marginTop: 10 }}>Observaciones<input value={f.observaciones} onChange={(e) => setF({ ...f, observaciones: e.target.value })} style={{ width: '100%' }} /></label>
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn btn-ok" disabled={enviando}>{enviando ? 'Guardando…' : 'Registrar'}</button></div>
      </form>
    </Modal>
  )
}

// ---------- Horas ----------
function Horas({ d, hoy, gestor, yo, listas, setModal, setOk, setError, recargar }) {
  const mesHoy = mesDe(hoy)
  const meses = [...new Set([mesHoy, ...d.horas.map((h) => mesDe(h.fecha))])].filter(Boolean).sort().reverse()
  const [mes, setMes] = useState(mesHoy)
  const [fDis, setFDis] = useState('')
  const { ordenar, th } = useOrden()
  const porOT = Object.fromEntries(d.ot.map((o) => [o.numero, o]))
  const tarifa = (n) => d.tarifas[MAY(n)] || 0
  const base = d.horas.filter((h) => !fDis || MAY(h.disenador) === fDis)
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
        <div className="kpi"><span>Horas {mes ? nombreMes(mes) : 'todos los meses'}</span><b>{num(suma(delMes), 1)}</b></div>
        <div className="kpi"><span>Horas histórico</span><b>{num(suma(base), 1)}</b></div>
        {gestor && <div className="kpi"><span>Costo {mes ? nombreMes(mes) : 'total'}</span><b>{pesos(costo(delMes))}</b></div>}
      </div>
      <div className="barra-horas">
        <select value={mes} onChange={(e) => setMes(e.target.value)}><option value="">Todos los meses</option>{meses.map((m) => <option key={m} value={m}>{nombreMes(m)}</option>)}</select>
        {gestor && <select value={fDis} onChange={(e) => setFDis(e.target.value)}><option value="">Todos los diseñadores</option>{[...new Set([...listas.disenadores.map(MAY), ...d.horas.map((h) => MAY(h.disenador))])].map((n) => <option key={n}>{n}</option>)}</select>}
        <button className="btn btn-sm empuja" onClick={() => { setError(''); setModal({ tipo: 'horas' }) }}>+ Registrar horas</button>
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
    </div>
  )
}

// ---------- Tarifas y listas (Gerencia) ----------
function Config({ d, hoy, setOk, setError, recargar }) {
  const mesHoy = mesDe(hoy)
  const [mes, setMes] = useState(mesHoy)
  const [tar, setTar] = useState(() => ({ ...d.tarifas }))
  const [lst, setLst] = useState(() => Object.fromEntries(['disenadores', 'comerciales', 'lineas'].map((k) => [k, (d.cfg[k] || []).join('\n')])))
  const meses = [...new Set([mesHoy, ...d.horas.map((h) => mesDe(h.fecha))])].sort().reverse()
  const nombres = [...new Set([...(d.cfg.disenadores || []).map(MAY), ...Object.keys(d.tarifas), ...d.horas.filter((h) => mesDe(h.fecha) === mes).map((h) => MAY(h.disenador))])]
  const horasDe = (n) => d.horas.filter((h) => MAY(h.disenador) === n && mesDe(h.fecha) === mes).reduce((s, h) => s + Number(h.horas), 0)
  const guardarTarifas = async () => {
    setError(''); setOk('')
    try {
      const filas = nombres.filter((n) => tar[n] !== undefined && tar[n] !== '').map((n) => ({ disenador: n, valor_hora: Number(tar[n]) || 0 }))
      await q(sb.from('diseno_tarifas').upsert(filas)); setOk('Tarifas guardadas.'); recargar()
    } catch (e) { setError(e.message) }
  }
  const guardarListas = async () => {
    setError(''); setOk('')
    try {
      const filas = Object.entries(lst).map(([clave, txt]) => ({ clave, valor: [...new Set(txt.split('\n').map((s) => s.trim()).filter(Boolean))] }))
      await q(sb.from('diseno_config').upsert(filas)); setOk('Listas guardadas.'); recargar()
    } catch (e) { setError(e.message) }
  }
  let tH = 0, tC = 0
  return (
    <div>
      <div className="barra-horas"><h3 style={{ margin: 0 }}>Tarifa por hora y costo del mes</h3>
        <select value={mes} onChange={(e) => setMes(e.target.value)}>{meses.map((m) => <option key={m} value={m}>{nombreMes(m)}</option>)}</select>
        <button className="btn btn-sm empuja" onClick={guardarTarifas}>Guardar tarifas</button></div>
      <div className="tabla-cont"><table className="tabla" style={{ maxWidth: 720 }}>
        <thead><tr><th>Diseñador</th><th className="num">Valor hora</th><th className="num">Horas del mes</th><th className="num">Costo del mes</th></tr></thead>
        <tbody>{nombres.map((n) => {
          const h = horasDe(n), c = h * (Number(tar[n]) || 0); tH += h; tC += c
          return <tr key={n}><td><b>{n}</b></td><td className="num"><input type="number" min="0" value={tar[n] ?? ''} onChange={(e) => setTar({ ...tar, [n]: e.target.value })} style={{ width: 110, textAlign: 'right' }} /></td><td className="num">{num(h, 1)}</td><td className="num">{pesos(c)}</td></tr>
        })}
          <tr className="sub"><td><b>Total</b></td><td /><td className="num"><b>{num(tH, 1)}</b></td><td className="num"><b>{pesos(tC)}</b></td></tr></tbody>
      </table></div>
      <div className="barra-horas" style={{ marginTop: 18 }}><h3 style={{ margin: 0 }}>Listas de opciones</h3><span className="tenue pequeño">Una por renglón. Quitar a alguien de la lista no borra sus OT ni sus horas.</span>
        <button className="btn btn-sm empuja" onClick={guardarListas}>Guardar listas</button></div>
      <div className="fila3">
        {[['disenadores', 'Diseñadores activos'], ['comerciales', 'Comerciales'], ['lineas', 'Líneas']].map(([k, t]) => (
          <label key={k}>{t}<textarea rows={8} value={lst[k]} onChange={(e) => setLst({ ...lst, [k]: e.target.value })} /></label>
        ))}
      </div>
    </div>
  )
}
