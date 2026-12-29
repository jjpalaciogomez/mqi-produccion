import PresupuestoOP from './op/PresupuestoOP.jsx'
import { useOPExistente } from '../numeroOP.js'
import { SIN_FECHA, estaOculta, evaluarOP, hoyCO } from '../cumplimiento.js'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useEnVivo } from '../vivo.js'
import { sb, q } from '../supabase.js'
import { Aviso, Barra, Cargando, ESTADO_OP, EstadoTarea, Modal, Semaforo, fmtFecha, fmtMin, fmtNum } from '../ui.jsx'
import Mapa from './Mapa.jsx'
import { DocumentosOP } from './diseno/OrdenesOP.jsx'
import { BotonAyuda } from '../ayuda.jsx'
import { AREAS_PLANTA, DIF_NOMBRE, ETIQUETA_MEDIDA, calcMaquina, cantProceso, esTerceros, pasosPrincipales, stdPaso, textoMedidas, unidadProc } from '../estandar.js'


export default function OrdenDetalle({ id, perfil, gestor, modoDiseno }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [vista, setVista] = useState(modoDiseno ? 'docs' : 'estructura')
  const [modal, setModal] = useState(null)

  const cargar = useCallback(async () => {
    try {
      const [orden, items, comps, tareas, productos, rutas, difs, prog] = await Promise.all([
        q(sb.from('v_ordenes').select('*').eq('id', id).maybeSingle()),
        q(sb.from('items').select('*').eq('orden_id', id).order('numero')),
        q(sb.from('componentes').select('*, items!inner(orden_id)').eq('items.orden_id', id)),
        q(sb.from('v_tareas').select('*').eq('orden_id', id).order('paso').order('creado')),
        q(sb.from('productos').select('*').order('codigo')),
        q(sb.from('rutas').select('*, procesos(nombre, area, unidad, es_maquina, rendimiento, capacidad_ciclo, min_montaje)').order('paso').order('id')),
        q(sb.from('dificultades').select('*').order('orden')),
        q(sb.from('programacion').select('area, fecha, hora_inicio, hora_fin, personas, min_hombre').eq('orden_id', id).gte('fecha', hoyCO()).order('fecha')),
      ])
      // Datos del cierre manual (no están en la vista)
      const cierre = orden ? await q(sb.from('ordenes').select('cierre_manual, cierre_nota, requiere_documentacion, diseno_ot, numero_provisional').eq('id', id).maybeSingle()).catch(() => null) : null
      if (orden && cierre) Object.assign(orden, cierre)
      // Áreas que se terminaron a mano (sus pasos quedaron omitidos por cierre)
      const cerr = orden ? await q(sb.from('tareas').select('area').eq('orden_id', id).eq('omitida_por_cierre', true)).catch(() => []) : []
      if (orden) orden.areas_cerradas = [...new Set(cerr.map((x) => x.area))].sort()
      if (!orden) { setError('No se encontró la OP.'); return }
      const ids = tareas.map((t) => t.id)
      const registros = ids.length ? await q(sb.from('registros')
        .select('id, tarea_id, inicio, fin, minutos, cantidad, observacion, lote, motivo_pausa, personas(nombre)')
        .in('tarea_id', ids).is('motivo_pausa', null).order('inicio')) : []
      // Documentación por área: quién puede armar la OP y qué ítems ya no se pueden cambiar (en revisión, aprobados o liberados)
      const [puedeOP, docs] = orden ? await Promise.all([
        gestor ? true : q(sb.rpc('puede_editar_op', { p_orden: id })).catch(() => false),
        q(sb.from('op_documentos').select('id, item_id, area, estado, version_liberada').eq('orden_id', id)).catch(() => []),
      ]) : [false, []]
      setD({ orden, items, comps, tareas, productos, rutas, difs, registros, prog, puedeOP: !!puedeOP, docs }); setError('')
    } catch (e) { setError(e.message) }
  }, [id, gestor])

  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['ordenes', 'tareas', 'registros', 'programacion', 'op_documentos'])

  if (error && !d) return <Aviso>{error}</Aviso>
  if (!d) return <Cargando />
  const { orden } = d
  const ev = evaluarOP(orden, d.tareas.filter((t) => t.estado !== 'omitida'), d.prog)
  // El diseñador solo ve su espacio de trabajo: ítems, productos y mesa de trabajo (nada de procesos, tiempos ni avance de planta)
  const disenador = modoDiseno && !gestor

  return (
    <div>
      {modoDiseno ? <a href="#/diseno/ordenes" className="volver">← Órdenes de producción</a> : <a href="#/" className="volver">← Tablero</a>}
      <div className="titulo-pagina">
        <div>
          <h1>OP {orden.numero_provisional ? `sin número (${orden.diseno_ot})` : orden.numero} · {orden.cliente}</h1>
          <div className="tenue">{orden.proyecto}{orden.comercial ? ` · Comercial: ${orden.comercial}` : ''}</div>
        </div>
        <div className="titulo-acciones">
          {!disenador && <BotonAyuda clave={vista === 'mapa' ? 'mapa' : 'op'} rol={perfil.rol} />}
          {gestor && <button className="btn btn-sec" title="Aplica los estándares y dificultades vigentes a los pasos que no han terminado" onClick={async () => {
            if (!window.confirm('¿Recalcular el tiempo estándar de esta OP con los estándares vigentes? Los pasos ya terminados no cambian.')) return
            const { error } = await sb.rpc('recalcular_estandares', { p_orden: orden.id })
            if (error) setError(error.message); else cargar()
          }}>Recalcular estándares</button>}
          {gestor && <button className="btn btn-sec" onClick={() => setModal('editar')}>Editar datos</button>}
          {gestor && !estaOculta(orden) && ['borrador', 'en_planta'].includes(orden.estado) && <button className="btn btn-sec" onClick={() => setModal('ocultar')} title="La saca del tablero, la programación y las tablets por unos días">Ocultar OP</button>}
          {gestor && ['borrador', 'en_planta'].includes(orden.estado) && <button className="btn" onClick={() => setModal('terminar')} title="Marca la OP como terminada aunque falten tiempos por registrar">Terminar OP</button>}
          {gestor && <button className="btn btn-sec peligro-txt" onClick={() => setModal('eliminar')}>Eliminar OP</button>}
        </div>
      </div>

      {!disenador && <div className="kpis">
        <div className="kpi"><span>Compromiso</span><b>{fmtFecha(orden.fecha_compromiso)}</b></div>
        <div className="kpi"><span>Cumplimiento según programación</span><b><span className={`badge badge-${ev.tono}`}>{ev.texto}</span></b></div>
        <div className="kpi"><span>Estado</span><b>{ESTADO_OP[orden.estado]}</b></div>
        <div className="kpi"><span>Avance</span><b><Barra pct={orden.avance_pct} /></b></div>
        <div className="kpi"><span>Trabajo estándar</span><b>{fmtMin(orden.min_std_terminado)} / {fmtMin(orden.min_std_total)}</b></div>
      </div>}
      {estaOculta(orden) && (
        <div className="aviso-oculta">
          <span>👁 Esta OP está <b>oculta {orden.oculta_hasta === SIN_FECHA ? 'hasta que la vuelvas a mostrar' : `hasta el ${fmtFecha(orden.oculta_hasta)}`}</b>: no sale en el tablero, la programación ni las tablets.</span>
          {gestor && <button className="btn btn-sm" onClick={async () => { const { error } = await sb.from('ordenes').update({ oculta_hasta: null }).eq('id', orden.id); if (error) setError(error.message); else cargar() }}>Mostrar ahora</button>}
        </div>
      )}
      {!disenador && orden.areas_cerradas?.length > 0 && orden.estado !== 'terminada' && (
        <div className="aviso-oculta">
          <span>✓ Áreas terminadas a mano: {orden.areas_cerradas.map((a) => (
            <span key={a} className="area-cerrada"><b>{a.toLowerCase()}</b>{gestor && <button className="btn-link pequeño" onClick={async () => {
              if (!window.confirm(`¿Reabrir ${a.toLowerCase()} en la OP ${orden.numero}? Vuelven sus pasos pendientes.`)) return
              const { data, error } = await sb.rpc('reabrir_op', { p_orden: orden.id, p_area: a })
              if (error || data !== 'ok') setError(error?.message || data); else cargar()
            }}>reabrir</button>}</span>
          ))}{orden.cierre_nota ? <span className="tenue pequeño"> · {orden.cierre_nota}</span> : null}</span>
        </div>
      )}
      {!disenador && orden.cierre_manual && orden.estado === 'terminada' && (
        <div className="aviso-oculta">
          <span>✓ Esta OP se <b>terminó a mano</b>{orden.cierre_nota ? `: ${orden.cierre_nota}` : ''}. Los pasos que faltaban quedaron terminados.</span>
          {gestor && <button className="btn btn-sm" onClick={async () => {
            if (!window.confirm(`¿Reabrir la OP ${orden.numero}? Vuelve a planta con los pasos que quedaron sin terminar.`)) return
            const { data, error } = await sb.rpc('reabrir_op', { p_orden: orden.id })
            if (error || data !== 'ok') setError(error?.message || data); else cargar()
          }}>Reabrir OP</button>}
        </div>
      )}
      {orden.notas && <p className="notas-op">{orden.notas}</p>}
      {!modoDiseno && ev.alertas.length > 0 && <div className="alertas-op">{ev.alertas.map((a, i) => <div key={i} className={`alerta-op t-${a.tono}`}>{a.tono === 'bad' ? '⚠' : '•'} {a.texto}</div>)}</div>}
      {!disenador && orden.estado === 'en_diseno' && vista !== 'docs' && (
        <div className="aviso-oculta"><span>✎ Esta OP está <b>en Diseño</b>: no sale en tablets, programación ni indicadores hasta que el Administrador libere la orden de cada área (pestaña «Documentación técnica»).</span></div>
      )}
      {!modoDiseno && <HorasPorArea tareas={d.tareas} prog={d.prog} />}
      <Aviso>{error}</Aviso>

      {disenador ? <TrabajoDiseno d={d} perfil={perfil} recargar={cargar} setError={setError} /> : <>
      <div className="segmentado pestañas">
        <button className={vista === 'estructura' ? 'sel' : ''} onClick={() => setVista('estructura')}>Ítems y pasos</button>
        <button className={vista === 'mapa' ? 'sel' : ''} onClick={() => setVista('mapa')}>Mapa del proyecto</button>
        {(orden.requiere_documentacion || d.docs.length > 0 || gestor) && <button className={vista === 'docs' ? 'sel' : ''} onClick={() => setVista('docs')}>Documentación técnica</button>}
        <button className={vista === 'presupuesto' ? 'sel' : ''} onClick={() => setVista('presupuesto')}>Presupuesto y materiales</button>
      </div>

      {vista === 'presupuesto' ? <PresupuestoOP orden={orden} items={d.items} />
        : vista === 'docs' ? <DocumentosOP orden={orden} items={d.items} perfil={perfil} gestor={gestor} puedeOP={d.puedeOP} />
        : vista === 'mapa'
        ? <Mapa orden={orden} items={d.items} comps={d.comps} tareas={d.tareas} productos={d.productos} />
        : <RegistrosCtx.Provider value={d.registros}><Estructura d={d} gestor={gestor} perfil={perfil} recargar={cargar} setError={setError} /></RegistrosCtx.Provider>}
      </>}

      {modal === 'editar' && <EditarOP orden={orden} onClose={() => setModal(null)} onSaved={() => { setModal(null); cargar() }} />}
      {modal === 'ocultar' && <OcultarOP orden={orden} nBloques={d.prog.length} onClose={() => setModal(null)} onSaved={() => { setModal(null); cargar() }} />}
      {modal === 'terminar' && <TerminarOP o={orden} tareas={d.tareas} onClose={() => setModal(null)} onListo={() => { setModal(null); cargar() }} />}
      {modal === 'eliminar' && <EliminarOP orden={orden} nRegistros={d.registros.length} onClose={() => setModal(null)} />}
    </div>
  )
}

function Estructura({ d, gestor, perfil, recargar, setError }) {
  const { orden, items, comps, tareas, productos, rutas, difs, puedeOP, docs } = d
  const [nuevoItem, setNuevoItem] = useState(false)
  // Gerencia, o el diseñador de la OT mientras el ítem no tenga órdenes en revisión, aprobadas o liberadas ni pasos iniciados
  const editaOP = gestor || puedeOP
  const editaItem = (it) => gestor || (puedeOP
    && !docs.some((x) => x.item_id === it.id && (['pendiente_revision', 'aprobada', 'liberada'].includes(x.estado) || x.version_liberada))
    && !tareas.some((t) => t.item_id === it.id && ['en_curso', 'pausada', 'terminada'].includes(t.estado)))
  const prodPorCod = useMemo(() => Object.fromEntries(productos.map((p) => [p.codigo, p])), [productos])
  const activos = useMemo(() => productos.filter((p) => p.activo), [productos])

  const accion = async (fn) => {
    try {
      await fn()
      // Si la OP nace en Diseño, sus órdenes por área siguen a los productos de cada ítem
      if (orden.requiere_documentacion) await sb.rpc('proponer_documentos', { p_orden: orden.id })
      await recargar()
    } catch (e) { setError(e.message) }
  }

  if (items.length === 0 && !editaOP) return <div className="vacio">Esta OP todavía no tiene ítems.</div>

  return (
    <div className="items">
      {items.length === 0 && (
        <div className="vacio">
          Esta OP aún no tiene ítems. Un ítem es lo que se entrega al cliente (una mesa, un aviso, una barra);
          dentro de cada ítem agregas los productos estándar que lo forman.
        </div>
      )}
      {items.map((it) => (
        <Item key={it.id} it={it} cs={comps.filter((c) => c.item_id === it.id)} tareas={tareas.filter((t) => t.item_id === it.id)}
          prodPorCod={prodPorCod} productos={activos} rutas={rutas} difs={difs} gestor={gestor} edita={editaItem(it)} bloqueadoDoc={!gestor && puedeOP && !editaItem(it)} perfil={perfil} accion={accion} setError={setError} />
      ))}
      {editaOP && (nuevoItem
        ? <FormItem orden={orden} items={items} onClose={() => setNuevoItem(false)} accion={accion} />
        : <button className="btn" onClick={() => setNuevoItem(true)}>+ Agregar ítem</button>)}
    </div>
  )
}

// ---------- Espacio de trabajo del diseñador ----------
// Lista de ítems a la izquierda; a la derecha el ítem elegido: sus productos (con medidas) y sus órdenes por área,
// desde donde se abre la mesa de trabajo. Sin procesos, tiempos, avance ni mapa de planta.
const ESTADO_CORTO = { borrador: 'Borrador', en_elaboracion: 'En elaboración', pendiente_revision: 'En revisión', devuelta: 'Devuelta', aprobada: 'Aprobada', liberada: 'Liberada' }
function TrabajoDiseno({ d, perfil, recargar, setError }) {
  const { orden, items, comps, tareas, productos, rutas, difs, puedeOP, docs } = d
  const clave = `mqi-dis-item-${orden.id}`
  const [sel, setSel] = useState(() => { try { return localStorage.getItem(clave) || null } catch { return null } })
  const [nuevoItem, setNuevoItem] = useState(false)
  const [editando, setEditando] = useState(false)
  const [agregando, setAgregando] = useState(false)
  const [editComp, setEditComp] = useState(null)
  const it = items.find((x) => x.id === sel) || items[0] || null
  // Al crear un ítem queda elegido para empezar a trabajarlo
  const [cuantos, setCuantos] = useState(items.length)
  useEffect(() => {
    if (items.length > cuantos) { const nuevo = items.reduce((m, x) => (x.numero > m.numero ? x : m), items[0]); setSel(nuevo.id); try { localStorage.setItem(clave, nuevo.id) } catch { /* sin almacenamiento */ } }
    setCuantos(items.length)
  }, [items, cuantos, clave])
  useEffect(() => { setEditando(false); setAgregando(false); setEditComp(null) }, [it?.id])
  const elegir = (id) => { setSel(id); setNuevoItem(false); try { localStorage.setItem(clave, id) } catch { /* sin almacenamiento */ } }
  const prodPorCod = useMemo(() => Object.fromEntries(productos.map((p) => [p.codigo, p])), [productos])
  const activos = useMemo(() => productos.filter((p) => p.activo), [productos])
  const editaItem = (x) => puedeOP
    && !docs.some((y) => y.item_id === x.id && (['pendiente_revision', 'aprobada', 'liberada'].includes(y.estado) || y.version_liberada))
    && !tareas.some((t) => t.item_id === x.id && ['en_curso', 'pausada', 'terminada'].includes(t.estado))
  const accion = async (fn) => {
    try {
      await fn()
      if (orden.requiere_documentacion) await sb.rpc('proponer_documentos', { p_orden: orden.id })
      await recargar()
    } catch (e) { setError(e.message) }
  }
  const edita = it ? editaItem(it) : false
  const cs = it ? comps.filter((c) => c.item_id === it.id) : []
  const sincronizar = () => q(sb.rpc('sincronizar_item', { p_item: it.id }))
  const docsDe = (x) => docs.filter((y) => y.item_id === x.id)

  return (
    <div className="trabajo-dis">
      <aside className="tarjeta trabajo-items">
        <div className="trabajo-items-cab"><b>Ítems</b>{puedeOP && <button className="btn btn-sm" onClick={() => setNuevoItem(true)}>+ Nuevo ítem</button>}</div>
        {!items.length && !nuevoItem && <p className="tenue pequeño">Aún no hay ítems. Un ítem es lo que se entrega al cliente (una mesa, un aviso, un stand). Crea el primero para empezar.</p>}
        <ul>{items.map((x) => {
          const ds = docsDe(x)
          return (
            <li key={x.id} className={it?.id === x.id && !nuevoItem ? 'sel' : ''} onClick={() => elegir(x.id)}>
              <span className="trabajo-num">{String(x.numero).padStart(2, '0')}</span>
              <span className="trabajo-desc">{x.descripcion}<small className="tenue">× {fmtNum(x.cantidad, 2)}{ds.length ? ` · ${ds.length} ${ds.length === 1 ? 'área' : 'áreas'}` : ' · sin productos'}</small>
                {ds.length > 0 && <small className="trabajo-estados">{[...new Set(ds.map((y) => y.estado))].map((e) => <span key={e} className={`trabajo-est est-${e}`}>{ESTADO_CORTO[e] || e}</span>)}</small>}
              </span>
            </li>
          )
        })}</ul>
      </aside>

      <div className="trabajo-detalle">
        {nuevoItem ? <FormItem orden={orden} items={items} sinTiempos onClose={() => setNuevoItem(false)} accion={accion} />
          : !it ? <div className="vacio">Crea un ítem para empezar a trabajar.</div> : <>
          <section className="tarjeta">
            {editando ? <FormItem inicial={it} sinTiempos onClose={() => setEditando(false)} accion={accion} /> : (
              <div className="item-cab">
                <h2 className="item-tit"><small>Ítem {it.numero}</small>{it.descripcion} <span className="tenue">× {fmtNum(it.cantidad, 2)}</span></h2>
                {edita && <button className="btn-link" onClick={() => setEditando(true)}>Editar ítem</button>}
                {edita && <button className="btn-link peligro" onClick={() => {
                  if (!window.confirm(`¿Borrar el ítem ${it.numero} (${it.descripcion}) con sus productos y su documentación?`)) return
                  accion(() => q(sb.from('items').delete().eq('id', it.id)))
                }}>Borrar ítem</button>}
                {!edita && puedeOP && <span className="tenue pequeño">Bloqueado: tiene órdenes en revisión, aprobadas o liberadas</span>}
              </div>
            )}
            <h4 className="trabajo-sub">Productos del ítem</h4>
            {!cs.length && <p className="tenue pequeño">Agrega los productos estándar que forman el ítem: con ellos el sistema crea una orden por cada área.</p>}
            {cs.map((c) => {
              const prod = prodPorCod[c.producto]
              if (editComp === c.id) return <FormComponente key={c.id} item={it} productos={activos} rutas={rutas} difs={difs} inicial={c} sinTiempos
                onClose={() => setEditComp(null)} accion={accion} sincronizar={sincronizar} />
              const medidas = textoMedidas(prod?.medida, c.ancho, c.profundidad, c.alto)
              return (
                <div key={c.id} className="componente">
                  <div className="comp-cab">
                    <b>{c.producto}</b> {prod?.nombre}
                    {medidas ? <> · <b>{medidas}</b></> : prod?.medida !== 'UNIDAD' && <span className="etq etq-alerta">faltan medidas</span>}
                    <span className="tenue"> · {fmtNum(c.cantidad, 2)} por ítem = {fmtNum(Number(c.cantidad || 1) * Number(it.cantidad || 1), 2)} und</span>
                    {c.descripcion && <span className="tenue"> · {c.descripcion}</span>}
                    {edita && <button className="btn-link" onClick={() => setEditComp(c.id)}>Editar</button>}
                    {edita && <button className="btn-link peligro" onClick={() => accion(async () => { await q(sb.from('componentes').delete().eq('id', c.id)); await sincronizar() })}>Quitar</button>}
                  </div>
                </div>
              )
            })}
            {edita && (agregando
              ? <FormComponente item={it} productos={activos} rutas={rutas} difs={difs} sinTiempos onClose={() => setAgregando(false)} accion={accion} sincronizar={sincronizar} />
              : <button className="btn btn-sec btn-sm" style={{ marginTop: 10 }} onClick={() => setAgregando(true)}>+ Agregar producto a este ítem</button>)}
          </section>
          <section className="tarjeta">
            <h4 className="trabajo-sub" style={{ marginTop: 0 }}>Órdenes por área · mesa de trabajo</h4>
            <p className="tenue pequeño" style={{ marginTop: 0 }}>Abre la orden de cada área para completar sus datos y armar sus páginas en la mesa de trabajo. Cuando esté lista, envíala a revisión.</p>
            <DocumentosOP orden={orden} items={[it]} perfil={perfil} gestor={false} puedeOP={puedeOP} soloItem />
          </section>
        </>}
      </div>
    </div>
  )
}

function Item({ it, cs, tareas, prodPorCod, productos, rutas, difs, gestor, edita, bloqueadoDoc, perfil, accion, setError }) {
  const [editando, setEditando] = useState(false)
  const [moviendo, setMoviendo] = useState(false)
  const ensList = tareas.filter((t) => !t.componente_id)
  const sincronizar = () => q(sb.rpc('sincronizar_item', { p_item: it.id }))
  const iniciado = tareas.some((t) => ['en_curso', 'pausada', 'terminada'].includes(t.estado))

  return (
    <section className="tarjeta item">
      {editando ? <FormItem inicial={it} onClose={() => setEditando(false)} accion={accion} /> : (
        <div className="item-cab">
          <h2 className="item-tit"><small>Ítem {it.numero}</small>{it.descripcion} <span className="tenue">× {fmtNum(it.cantidad, 2)}</span></h2>
          {edita && <button className="btn-link" onClick={() => setEditando(true)}>Editar ítem</button>}
          {gestor && <button className="btn-link" onClick={() => setMoviendo(true)}>Mover a otra OP</button>}
          {bloqueadoDoc && <span className="tenue pequeño">Bloqueado: tiene órdenes en revisión, aprobadas o liberadas</span>}
          {edita && (
            <button className="btn-link peligro" onClick={() => {
              if (iniciado) { setError('No se puede borrar un ítem con pasos ya iniciados.'); return }
              if (!window.confirm(`¿Borrar el ítem ${it.numero} (${it.descripcion}) y todos sus pasos?`)) return
              accion(() => q(sb.from('items').delete().eq('id', it.id)))
            }}>Borrar ítem</button>
          )}
        </div>
      )}

      {cs.map((c) => (
        <Componente key={c.id} c={c} it={it} prod={prodPorCod[c.producto]} tareas={tareas.filter((t) => t.componente_id === c.id)}
          productos={productos} rutas={rutas} difs={difs} gestor={gestor} edita={edita} perfil={perfil} accion={accion} sincronizar={sincronizar} />
      ))}

      {ensList.length > 0 && (
        <div className="componente ensamble">
          <div className="comp-cab">
            <b>Ensambles finales</b><span className="tenue"> · el ítem lleva productos de varias familias; empiezan cuando terminan todos. Cada área que ensambla tiene su propio paso y su propio tiempo.</span>
            {edita && <AgregarEnsamble it={it} usadas={ensList.map((e) => e.area)} accion={accion} sincronizar={sincronizar} />}
          </div>
          {ensList.map((ens) => (
            <div key={ens.id} className="ens-bloque">
              <div className="ens-sub">
                <b>{ens.area}</b>
                {edita && ens.ensamble_id && ens.estado !== 'terminada' ? (
                  <span className="ens-ctrl">
                    <label>Área
                      <select value={ens.area} onChange={(e) => accion(async () => { await q(sb.from('ensambles').update({ area: e.target.value }).eq('id', ens.ensamble_id)); await sincronizar() })}>
                        {AREAS_PLANTA.filter((a) => a !== 'PINTURA' && (a === ens.area || !ensList.some((x) => x.area === a))).map((a) => <option key={a}>{a}</option>)}
                      </select>
                    </label>
                    <label>Dificultad
                      <select value={ens.dificultad_ensamble || 'MEDIO'} onChange={(e) => accion(async () => { await q(sb.from('ensambles').update({ dificultad: e.target.value }).eq('id', ens.ensamble_id)); await sincronizar() })}>
                        {difs.map((d) => <option key={d.nivel} value={d.nivel}>{d.nombre} (×{fmtNum(d.multiplicador, 2)})</option>)}
                      </select>
                    </label>
                    <label>Qué se ensambla
                      <input className="ens-det" defaultValue={ens.componente_detalle || ''} placeholder="Ej. pegar adhesivo en la tapa"
                        onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== (ens.componente_detalle || null)) accion(() => q(sb.from('ensambles').update({ descripcion: v }).eq('id', ens.ensamble_id))) }} />
                    </label>
                    {ensList.length > 1 && ens.estado === 'pendiente' && (
                      <button className="btn-link peligro" onClick={() => accion(async () => { await q(sb.from('ensambles').delete().eq('id', ens.ensamble_id)); await sincronizar() })}>Quitar</button>
                    )}
                  </span>
                ) : <>
                  <span className={`etq dif-${ens.dificultad_ensamble}`}>Dificultad {DIF_NOMBRE[ens.dificultad_ensamble]?.toLowerCase()}</span>
                  {ens.componente_detalle && <span className="tenue"> · {ens.componente_detalle}</span>}
                </>}
              </div>
              <TablaTareas tareas={[ens]} gestor={gestor} perfil={perfil} accion={accion} />
            </div>
          ))}
        </div>
      )}

      {moviendo && <MoverItem it={it} onClose={() => setMoviendo(false)} accion={accion} />}
      {edita && <AgregarComponente item={it} productos={productos} rutas={rutas} difs={difs} accion={accion} sincronizar={sincronizar} />}
    </section>
  )
}

// Agrega otro ensamble final hecho por otra área (ej. Gran Formato pega el adhesivo después de que Madera arma)
function AgregarEnsamble({ it, usadas, accion, sincronizar }) {
  const libres = AREAS_PLANTA.filter((a) => a !== 'PINTURA' && !usadas.includes(a))
  const [area, setArea] = useState('')
  if (!libres.length) return null
  return (
    <span className="ens-ctrl">
      <select value={area} onChange={(e) => setArea(e.target.value)}>
        <option value="">+ Otro ensamble de…</option>
        {libres.map((a) => <option key={a}>{a}</option>)}
      </select>
      {area && <button className="btn btn-sm" onClick={() => accion(async () => {
        await q(sb.from('ensambles').insert({ item_id: it.id, area, dificultad: 'MEDIO' })); await sincronizar(); setArea('')
      })}>Agregar</button>}
    </span>
  )
}

function Componente({ c, it, prod, tareas, productos, rutas, difs, gestor, edita, perfil, accion, sincronizar }) {
  const [editando, setEditando] = useState(false)
  const iniciado = tareas.some((t) => ['en_curso', 'pausada', 'terminada'].includes(t.estado))
  const medidas = textoMedidas(prod?.medida, c.ancho, c.profundidad, c.alto)
  const total = Number(c.cantidad || 1) * Number(it.cantidad || 1)
  if (editando) {
    return <FormComponente item={it} productos={productos} rutas={rutas} difs={difs} inicial={c}
      onClose={() => setEditando(false)} accion={accion} sincronizar={sincronizar} />
  }
  return (
    <div className="componente">
      <div className="comp-cab">
        <b>{c.producto}</b> {prod?.nombre}
        {medidas ? <> · <b>{medidas}</b></> : prod?.medida !== 'UNIDAD' && <span className="etq etq-alerta">faltan medidas</span>}
        <span className={`etq dif-${c.dificultad}`}>Dificultad {DIF_NOMBRE[c.dificultad]?.toLowerCase()}</span>
        <span className="tenue"> · {fmtNum(c.cantidad, 2)} por ítem = {fmtNum(total, 2)} und</span>
        {c.descripcion && <span className="tenue"> · {c.descripcion}</span>}
        {edita && <button className="btn-link" onClick={() => setEditando(true)}>Editar</button>}
        {edita && !iniciado && (
          <button className="btn-link peligro" onClick={() => accion(async () => { await q(sb.from('componentes').delete().eq('id', c.id)); await sincronizar() })}>Quitar</button>
        )}
      </div>
      <TablaTareas tareas={tareas} gestor={gestor} perfil={perfil} accion={accion} />
    </div>
  )
}

// Horas hombre registradas / estándar por área (y máquina aparte), con lo programado de hoy en adelante
const ORDEN_AREAS = ['METAL', 'MADERA', 'ACRILICO', 'GRAN FORMATO', 'PINTURA', 'INSTALACION']
function HorasPorArea({ tareas, prog }) {
  const g = {}
  for (const t of tareas) {
    if (t.estado === 'omitida' || t.area === 'TERCEROS') continue
    const x = (g[t.area] ||= { real: 0, std: 0, pend: 0, maq: 0, maqReal: 0, prog: 0 })
    x.real += Number(t.min_reales || 0); x.std += Number(t.min_std || 0)
    if (t.estado !== 'terminada') x.pend += Math.max(Number(t.min_std || 0) - Number(t.min_reales || 0), 0)
    if (t.es_maquina) { x.maq += Number(t.min_maquina || 0); x.maqReal += Number(t.min_maquina_real || 0) }
  }
  for (const b of prog) if (g[b.area]) g[b.area].prog += b.min_hombre !== null && b.min_hombre !== undefined ? Number(b.min_hombre) : 0
  const areas = Object.keys(g).sort((a, b) => (ORDEN_AREAS.indexOf(a) + 9) % 99 - (ORDEN_AREAS.indexOf(b) + 9) % 99)
  if (!areas.length) return null
  const h = (m) => fmtNum(Number(m) / 60, 1)
  return (
    <div className="horas-area">
      {areas.map((a) => {
        const x = g[a]
        const p = x.std ? x.real / x.std : 0
        return (
          <div key={a} className="ha-celda">
            <div className="ha-area">{a}</div>
            <div><b>{h(x.real)}</b> / {h(x.std)} h <span className="tenue pequeño">hombre</span></div>
            <i className={`mini-barra t-${p > 1.1 ? 'mal' : p > 0.9 ? 'alerta' : 'ok'}`}><em style={{ width: `${Math.min(p, 1) * 100}%` }} /></i>
            <div className="tenue pequeño">Pendiente {h(x.pend)} h · programado {h(x.prog)} h</div>
            {x.maq > 0 && <div className="tenue pequeño">⚙ Máquina {h(x.maqReal)} / {h(x.maq)} h (aparte)</div>}
          </div>
        )
      })}
    </div>
  )
}

const RegistrosCtx = createContext([])

function TablaTareas({ tareas, gestor, perfil, accion }) {
  const registros = useContext(RegistrosCtx)
  const [abierta, setAbierta] = useState(null)
  const cambiarEstado = (t, estado) => accion(() => q(sb.from('tareas').update({ estado }).eq('id', t.id)))
  const alternar = (t) => {
    // Activa esta alternativa y omite las demás del mismo paso
    const hermanas = tareas.filter((x) => x.paso === t.paso && x.alternativa && x.id !== t.id)
    accion(async () => {
      await q(sb.from('tareas').update({ estado: 'pendiente' }).eq('id', t.id))
      for (const h of hermanas) if (h.estado === 'pendiente') await q(sb.from('tareas').update({ estado: 'omitida' }).eq('id', h.id))
    })
  }
  const tercero = (t, fase) => accion(async () => {
    if (fase === 'enviar') {
      await q(sb.from('registros').insert({ tarea_id: t.id, persona_id: perfil.persona_id }))
      await q(sb.from('tareas').update({ estado: 'en_curso' }).eq('id', t.id))
      await sb.from('ordenes').update({ estado: 'en_planta' }).eq('id', t.orden_id).eq('estado', 'borrador')
    } else {
      await q(sb.from('registros').update({ fin: new Date().toISOString() }).eq('tarea_id', t.id).is('fin', null))
      await q(sb.from('tareas').update({ estado: 'terminada', cantidad_hecha: t.cantidad }).eq('id', t.id))
    }
  })

  return (
    <table className="tabla tabla-tareas">
      <thead><tr><th>Paso</th><th>Proceso</th><th>Área</th><th>Cantidad</th><th>Estándar</th><th>Real</th><th>Quién</th><th>Estado</th>{gestor && <th />}</tr></thead>
      <tbody>
        {tareas.map((t) => {
          const regs = registros.filter((r) => r.tarea_id === t.id)
          return [
          <tr key={t.id} className={t.estado === 'omitida' ? 'omitida' : ''}>
            <td className="centrado">{t.paso === 999 ? 'Final' : t.paso}</td>
            <td>{t.proceso && <b>{t.proceso} </b>}{t.proceso_nombre}{t.es_maquina && <span className="etq etq-maq">máquina</span>}{t.opcional && <span className="etq">opcional</span>}{t.alternativa && <span className="etq">alternativa</span>}</td>
            <td>{t.area}</td>
            <td className="celda-cant">
              {t.estado !== 'terminada' && Number(t.cantidad_registrada) > 0 ? `${fmtNum(t.cantidad_registrada, 2)} de ${fmtNum(t.cantidad, 2)}` : fmtNum(t.cantidad_hecha ?? t.cantidad, 2)}
              <span className="unidad">und</span>
            </td>
            <td>{esTerceros(t) ? `${fmtNum(t.tiempo_std_unit, 0)} días`
              : t.es_maquina ? (t.tiempo_std_unit !== null ? <>{fmtMin(t.min_std)} <span className="tenue pequeño">operario · {t.ciclos} {t.ciclos === 1 ? 'montaje' : 'montajes'}</span>
                <div className="pequeño">⚙ {t.min_maquina !== null ? fmtMin(t.min_maquina) : '—'} máquina · {fmtNum(t.cant_proceso, 2)} {unidadProc(t.unidad_proceso)}</div></> : <span className="tenue">faltan medidas</span>)
              : t.tiempo_std_unit !== null ? <>{fmtMin(t.min_std)}{Number(t.cantidad) > 1 && <span className="tenue pequeño"> ({fmtMin(t.tiempo_std_unit)} c/u)</span>}</>
              : <span className="tenue">{t.componente_id ? 'faltan medidas' : 'sin estándar'}</span>}</td>
            <td>{Number(t.min_reales) > 0 ? (esTerceros(t) ? `${fmtNum(Number(t.min_reales) / 1440, 1)} días` : fmtMin(t.min_reales)) : '—'}
              {t.es_maquina && Number(t.min_maquina_real) > 0 && <div className="pequeño">⚙ {fmtMin(t.min_maquina_real)}</div>}</td>
            <td className="tenue pequeño">{t.personas || ''}</td>
            <td><EstadoTarea estado={t.estado} bloqueada={t.bloqueada} /></td>
            {gestor && (
              <td className="acciones-fila">
                {esTerceros(t) && t.estado === 'pendiente' && !t.bloqueada && <button className="btn btn-sm" onClick={() => tercero(t, 'enviar')}>Enviado al tercero</button>}
                {esTerceros(t) && t.estado === 'en_curso' && <button className="btn btn-sm" onClick={() => tercero(t, 'recibir')}>Recibido</button>}
                {t.alternativa && t.estado === 'omitida' && <button className="btn-link" onClick={() => alternar(t)}>Usar esta</button>}
                {t.opcional && t.estado === 'pendiente' && <button className="btn-link" onClick={() => cambiarEstado(t, 'omitida')}>Omitir</button>}
                {!t.alternativa && t.estado === 'omitida' && <button className="btn-link" onClick={() => cambiarEstado(t, 'pendiente')}>Incluir</button>}
                {!esTerceros(t) && regs.length > 0 && <button className="btn-link" onClick={() => setAbierta(abierta === t.id ? null : t.id)}>{abierta === t.id ? 'Ocultar' : `Registros (${regs.length})`}</button>}
                {t.estado === 'terminada' && <button className="btn-link" onClick={() => accion(() => q(sb.rpc('reabrir_tarea', { p_tarea: t.id })))}>Reabrir</button>}
              </td>
            )}
          </tr>,
          gestor && abierta === t.id && (
            <tr key={t.id + '-r'} className="fila-registros"><td colSpan={9}>
              <ListaRegistros regs={regs} accion={accion} />
            </td></tr>
          ),
          ]
        })}
      </tbody>
    </table>
  )
}

// Crear o editar un ítem (lo que se entrega al cliente)
function FormItem({ orden, items, inicial, onClose, accion, sinTiempos }) {
  const [f, setF] = useState({ descripcion: inicial?.descripcion || '', cantidad: inicial ? String(inicial.cantidad) : '1' })
  const guardar = (e) => {
    e.preventDefault()
    const cantidad = Number(String(f.cantidad).replace(',', '.'))
    if (!(cantidad > 0)) return
    accion(async () => {
      if (inicial) {
        await q(sb.from('items').update({ descripcion: f.descripcion.trim(), cantidad }).eq('id', inicial.id))
        await q(sb.rpc('sincronizar_item', { p_item: inicial.id }))
      } else {
        const numero = Math.max(0, ...items.map((i) => i.numero)) + 1
        await q(sb.from('items').insert({ descripcion: f.descripcion.trim(), cantidad, orden_id: orden.id, numero }))
      }
    }).then(onClose)
  }
  return (
    <form className={inicial ? 'agregar-comp' : 'tarjeta form'} onSubmit={guardar}>
      <h3>{inicial ? `Editar ítem ${inicial.numero}` : 'Nuevo ítem'}</h3>
      <div className="fila2">
        <label>Descripción *<input value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.target.value })} required placeholder="Ej. Mesas para clientes" autoFocus /></label>
        <label>Cantidad<input value={f.cantidad} onChange={(e) => setF({ ...f, cantidad: e.target.value })} inputMode="decimal" required /></label>
      </div>
      {!sinTiempos && <p className="nota">{inicial ? 'Al cambiar la cantidad se recalculan las unidades y el tiempo de los pasos que no han terminado.'
        : 'Si el ítem lleva productos de varias familias (ej. Metal y Madera), el ensamble final se agrega solo.'}</p>}
      <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn">{inicial ? 'Guardar' : 'Agregar ítem'}</button></div>
    </form>
  )
}

function AgregarComponente({ item, productos, rutas, difs, accion, sincronizar }) {
  const [abierto, setAbierto] = useState(false)
  if (!abierto) return <button className="btn btn-sec btn-sm" onClick={() => setAbierto(true)}>+ Agregar producto a este ítem</button>
  return <FormComponente item={item} productos={productos} rutas={rutas} difs={difs}
    onClose={() => setAbierto(false)} accion={accion} sincronizar={sincronizar} />
}

// Agregar o editar un producto dentro de un ítem: medidas, dificultad y unidades
function FormComponente({ item, productos, rutas, difs, inicial, onClose, accion, sincronizar, sinTiempos }) {
  const [f, setF] = useState({
    producto: inicial?.producto || '', cantidad: inicial ? String(inicial.cantidad) : '1', descripcion: inicial?.descripcion || '',
    ancho: inicial?.ancho ?? '', profundidad: inicial?.profundidad ?? '', alto: inicial?.alto ?? '', dificultad: inicial?.dificultad || 'MEDIO',
  })
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const familias = useMemo(() => {
    const g = {}
    for (const p of productos) (g[p.familia] ||= []).push(p)
    return g
  }, [productos])
  const prod = productos.find((p) => p.codigo === f.producto) || (inicial && { codigo: inicial.producto, medida: 'UNIDAD' })
  const mult = difs.find((d) => d.nivel === f.dificultad)?.multiplicador
  const unidades = (Number(String(f.cantidad).replace(',', '.')) || 0) * Number(item.cantidad || 1)
  const pasos = rutas.filter((r) => r.producto === f.producto)
  const porArea = useMemo(() => {
    const g = {}
    for (const r of pasosPrincipales(pasos)) {
      const area = r.procesos?.area
      const x = (g[area] ||= { area, min: 0, maq: 0, falta: false, procesos: [] })
      x.procesos.push(r.procesos?.nombre?.toLowerCase())
      if (r.procesos?.es_maquina) {
        // Máquina: sin dificultad; el operario solo pone los montajes
        const m = calcMaquina(r.procesos, cantProceso(r.procesos, unidades, prod, f))
        if (!m || !unidades) x.falta = true; else { x.min += m.minOperario / unidades; x.maq += m.minMaquina || 0 }
        continue
      }
      const u = stdPaso(prod, r, area, f, mult)
      if (u === null) x.falta = true; else x.min += u
    }
    return Object.values(g)
  }, [pasos, prod, f, mult, unidades])
  const num = (v) => (v === '' || v === null ? null : Number(String(v).replace(',', '.')))

  const guardar = (e) => {
    e.preventDefault()
    const fila = {
      producto: f.producto, cantidad: num(f.cantidad) || 1, descripcion: f.descripcion || null, dificultad: f.dificultad,
      ancho: prod?.medida === 'UNIDAD' ? null : num(f.ancho),
      profundidad: prod?.medida === 'CM3' ? num(f.profundidad) : null,
      alto: prod?.medida === 'UNIDAD' ? null : num(f.alto),
    }
    accion(async () => {
      if (inicial) await q(sb.from('componentes').update(fila).eq('id', inicial.id))
      else await q(sb.from('componentes').insert({ ...fila, item_id: item.id }))
      await sincronizar()
    }).then(onClose)
  }

  return (
    <form className="agregar-comp" onSubmit={guardar}>
      <label>Producto estándar
        <select value={f.producto} onChange={set('producto')} required autoFocus disabled={!!inicial}>
          <option value="">Selecciona…</option>
          {inicial && !productos.some((p) => p.codigo === inicial.producto) && <option value={inicial.producto}>{inicial.producto}</option>}
          {Object.entries(familias).map(([fam, ps]) => (
            <optgroup key={fam} label={fam}>
              {ps.map((p) => <option key={p.codigo} value={p.codigo}>{p.codigo} · {p.nombre}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {prod?.incluye && !inicial && <p className="nota">Incluye: {prod.incluye}</p>}

      {prod && prod.medida !== 'UNIDAD' && (
        <div className="fila3">
          <label>Ancho (cm)<input value={f.ancho} onChange={set('ancho')} inputMode="decimal" required /></label>
          {prod.medida === 'CM3' && <label>Profundidad (cm)<input value={f.profundidad} onChange={set('profundidad')} inputMode="decimal" required /></label>}
          <label>{prod.medida === 'CM3' ? 'Alto (cm)' : 'Alto o largo (cm)'}<input value={f.alto} onChange={set('alto')} inputMode="decimal" required /></label>
        </div>
      )}
      {prod && sinTiempos && (
        <div className="fila3">
          <label>Unidades por ítem<input value={f.cantidad} onChange={set('cantidad')} inputMode="decimal" required /></label>
        </div>
      )}
      {prod && !sinTiempos && (
        <div className="fila3">
          <label>Dificultad
            <select value={f.dificultad} onChange={set('dificultad')}>
              {difs.map((d) => <option key={d.nivel} value={d.nivel}>{d.nombre}{sinTiempos ? '' : ` (×${fmtNum(d.multiplicador, 2)})`}</option>)}
            </select>
          </label>
          <label>Unidades por ítem<input value={f.cantidad} onChange={set('cantidad')} inputMode="decimal" required /></label>
          <label>Detalle (opcional)<input value={f.descripcion} onChange={set('descripcion')} placeholder="Ej. base de mesa, tubo 1½" /></label>
        </div>
      )}
      {!sinTiempos && prod && difs.find((d) => d.nivel === f.dificultad)?.descripcion && (
        <p className="nota">Dificultad {difs.find((d) => d.nivel === f.dificultad).nombre.toLowerCase()}: {difs.find((d) => d.nivel === f.dificultad).descripcion}</p>
      )}

      {!sinTiempos && prod && pasos.some((r) => r.procesos?.es_maquina) && (
        <p className="nota">La dificultad no aplica a los procesos de máquina ({pasos.filter((r) => r.procesos?.es_maquina).map((r) => r.procesos.nombre.toLowerCase()).join(', ')}): su tiempo sale del rendimiento de la máquina.</p>
      )}
      {sinTiempos && prod && <p className="tenue pequeño">Total: {fmtNum(unidades, 2)} und</p>}
      {!sinTiempos && prod && (
        <div className="previa-std">
          <div className="tenue pequeño">{ETIQUETA_MEDIDA[prod.medida]} · referencia: {prod.ref_descripcion || '—'} · total {fmtNum(unidades, 2)} und</div>
          {pasos.length === 0 ? <div className="tenue">Este producto no tiene ruta: no se crearán pasos.</div> : (
            <ul>
              {porArea.map((a) => (
                <li key={a.area}><b>{a.area}</b>: {a.area === 'TERCEROS' ? `${fmtNum(a.min, 0)} días`
                  : a.falta ? <span className="tenue">escribe las medidas</span>
                  : <>{fmtMin(a.min)} c/u · <b>{fmtMin(a.min * unidades)}</b>{a.maq > 0 && <> · máquina <b>{fmtMin(a.maq)}</b></>}</>}
                  <span className="tenue pequeño"> ({a.procesos.join(', ')})</span></li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="acciones">
        <button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button>
        <button className="btn">{sinTiempos ? (inicial ? 'Guardar' : 'Agregar producto') : inicial ? 'Guardar y recalcular pasos' : 'Agregar y crear pasos'}</button>
      </div>
    </form>
  )
}

// Registros de tiempo de un paso: el Administrador puede corregirlos o borrarlos
function ListaRegistros({ regs, accion }) {
  const [edit, setEdit] = useState({})
  const num = (v) => (v === '' || v === null || v === undefined ? null : Number(String(v).replace(',', '.')))
  const guardar = (r) => {
    const e = edit[r.id] || {}
    const minutos = num(e.minutos ?? r.minutos), cantidad = num(e.cantidad ?? r.cantidad)
    accion(() => q(sb.rpc('editar_registro', { p_registro: r.id, p_minutos: minutos, p_cantidad: cantidad })))
  }
  const borrar = (r, lote) => {
    const txt = lote ? '¿Borrar este registro en TODOS los ítems del proyecto donde se repartió?' : '¿Borrar este registro de tiempo?'
    if (!window.confirm(txt)) return
    accion(() => q(sb.rpc('eliminar_registro', { p_registro: r.id, p_todo_el_lote: lote })))
  }
  const minutosDe = (r) => r.minutos ?? (r.fin ? Math.round((new Date(r.fin) - new Date(r.inicio)) / 60000) : null)
  return (
    <div className="registros">
      <table className="tabla">
        <thead><tr><th>Fecha</th><th>Quién</th><th>Minutos</th><th>Cantidad</th><th>Nota</th><th /></tr></thead>
        <tbody>{regs.map((r) => (
          <tr key={r.id}>
            <td className="pequeño">{new Date(r.inicio).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
            <td>{r.personas?.nombre?.split(' ').slice(0, 2).join(' ')}</td>
            <td><input className="input-cant" defaultValue={fmtNum(minutosDe(r), 0)} onChange={(e) => setEdit({ ...edit, [r.id]: { ...edit[r.id], minutos: e.target.value } })} inputMode="decimal" /></td>
            <td><input className="input-cant" defaultValue={r.cantidad ?? ''} onChange={(e) => setEdit({ ...edit, [r.id]: { ...edit[r.id], cantidad: e.target.value } })} inputMode="decimal" /></td>
            <td className="tenue pequeño">{r.lote ? 'Parte de un registro de todo el proyecto' : ''}{r.observacion ? ` ${r.observacion}` : ''}</td>
            <td className="acciones-fila">
              {edit[r.id] && <button className="btn btn-sm" onClick={() => guardar(r)}>Guardar</button>}
              <button className="btn-link peligro" onClick={() => borrar(r, false)}>Borrar</button>
              {r.lote && <button className="btn-link peligro" onClick={() => borrar(r, true)}>Borrar en todo el proyecto</button>}
            </td>
          </tr>
        ))}</tbody>
      </table>
      <p className="tenue pequeño">Si borras todos los registros de un paso, vuelve a quedar pendiente. Para reabrir un paso terminado usa "Reabrir".</p>
    </div>
  )
}

// Mueve el ítem (con sus productos, pasos y tiempos registrados) a otra OP
function MoverItem({ it, onClose, accion }) {
  const [ops, setOps] = useState(null)
  const [destino, setDestino] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    q(sb.from('ordenes').select('id, numero, cliente, proyecto, estado').neq('id', it.orden_id).neq('estado', 'anulada').order('creado', { ascending: false }))
      .then(setOps).catch((e) => setError(e.message))
  }, [it.orden_id])
  const mover = (e) => {
    e.preventDefault()
    if (!destino) return
    accion(() => q(sb.rpc('mover_item', { p_item: it.id, p_orden_destino: destino }))).then(onClose)
  }
  return (
    <Modal titulo={`Mover ítem ${it.numero} · ${it.descripcion}`} onClose={onClose}>
      <form className="form" onSubmit={mover}>
        <p>El ítem pasa a la otra OP con sus productos, pasos y tiempos registrados. Allí queda con el siguiente número de ítem.</p>
        {ops === null ? <Cargando /> : (
          <label>OP destino
            <select value={destino} onChange={(e) => setDestino(e.target.value)} required autoFocus>
              <option value="">Selecciona la OP…</option>
              {ops.map((o) => <option key={o.id} value={o.id}>OP {o.numero} · {o.proyecto} ({o.cliente})</option>)}
            </select>
          </label>
        )}
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn" disabled={!destino}>Mover ítem</button></div>
      </form>
    </Modal>
  )
}

// Ocultar una OP unos días (ej. con plazo amplio que aún no se va a trabajar)
function OcultarOP({ orden, nBloques, onClose, onSaved }) {
  const [hasta, setHasta] = useState(() => { const d = new Date(hoyCO() + 'T12:00:00'); d.setDate(d.getDate() + 7); return d.toLocaleDateString('en-CA') })
  const [indefinida, setIndefinida] = useState(false)
  const [quitarProg, setQuitarProg] = useState(true)
  const [error, setError] = useState('')
  const guardar = async (e) => {
    e.preventDefault()
    if (!indefinida && hasta <= hoyCO()) { setError('Elige una fecha posterior a hoy.'); return }
    const r = await sb.from('ordenes').update({ oculta_hasta: indefinida ? SIN_FECHA : hasta }).eq('id', orden.id)
    if (r.error) { setError(r.error.message); return }
    if (quitarProg && nBloques) {
      const r2 = await sb.from('programacion').delete().eq('orden_id', orden.id).gte('fecha', hoyCO())
      if (r2.error) { setError(r2.error.message); return }
    }
    onSaved()
  }
  return (
    <Modal titulo={`Ocultar OP ${orden.numero}`} onClose={onClose} ancho={520}>
      <form className="form" onSubmit={guardar}>
        <p className="tenue">La OP sale del tablero de planta, de la programación y de las tablets. No se borra nada: la ves en la pestaña "Ocultas" del tablero y vuelve sola en la fecha que elijas.</p>
        <label className="chk"><input type="checkbox" checked={indefinida} onChange={(e) => setIndefinida(e.target.checked)} /> Hasta que la vuelva a mostrar</label>
        {!indefinida && <label>Volver a mostrar el<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} required /></label>}
        {nBloques > 0 && <label className="chk"><input type="checkbox" checked={quitarProg} onChange={(e) => setQuitarProg(e.target.checked)} /> Quitar su programación de hoy en adelante ({nBloques} {nBloques === 1 ? 'bloque' : 'bloques'}) para liberar ese tiempo</label>}
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn">Ocultar</button></div>
      </form>
    </Modal>
  )
}

function EliminarOP({ orden, nRegistros, onClose }) {
  const [txt, setTxt] = useState('')
  const [error, setError] = useState('')
  const [borrando, setBorrando] = useState(false)
  const eliminar = async (e) => {
    e.preventDefault()
    setBorrando(true)
    const { error } = await sb.from('ordenes').delete().eq('id', orden.id)
    if (error) { setError(error.message); setBorrando(false); return }
    location.hash = '#/'
  }
  return (
    <Modal titulo={`Eliminar OP ${orden.numero}`} onClose={onClose}>
      <form className="form" onSubmit={eliminar}>
        <p>Se borrarán la OP <b>{orden.numero}</b> ({orden.proyecto}), todos sus ítems y pasos
          {nRegistros > 0 ? <> y <b>{nRegistros} registros de tiempo</b></> : ''}. <b>No se puede deshacer.</b></p>
        <label>Para confirmar, escribe el número de la OP
          <input value={txt} onChange={(e) => setTxt(e.target.value)} placeholder={orden.numero} autoFocus />
        </label>
        <Aviso>{error}</Aviso>
        <div className="acciones">
          <button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button>
          <button className="btn btn-peligro" disabled={txt.trim() !== String(orden.numero) || borrando}>{borrando ? 'Eliminando…' : 'Eliminar definitivamente'}</button>
        </div>
      </form>
    </Modal>
  )
}

function EditarOP({ orden, onClose, onSaved }) {
  const [f, setF] = useState({
    numero: orden.numero, cliente: orden.cliente, proyecto: orden.proyecto, comercial: orden.comercial || '', fecha_compromiso: orden.fecha_compromiso || '',
    prioridad: orden.prioridad, estado: orden.estado, fecha_entrega_real: orden.fecha_entrega_real || '', notas: orden.notas || '',
  })
  const [error, setError] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const repetida = useOPExistente(f.numero, orden.id)
  const guardar = async (e) => {
    e.preventDefault()
    if (repetida) return
    const { error } = await sb.from('ordenes').update({
      ...f, numero: String(f.numero).trim(), prioridad: Number(f.prioridad), fecha_compromiso: f.fecha_compromiso || null, fecha_entrega_real: f.fecha_entrega_real || null,
    }).eq('id', orden.id)
    if (error) setError(/duplicate|unique/i.test(error.message) ? `Ya existe otra OP con el número ${String(f.numero).trim()}.` : error.message); else onSaved()
  }
  return (
    <Modal titulo={`Editar OP ${orden.numero}`} onClose={onClose}>
      <form className="form" onSubmit={guardar}>
        <label>Número de OP<input value={f.numero} onChange={set('numero')} required /></label>
        {repetida && <Aviso>Ya existe la OP {repetida.numero} ({repetida.proyecto} · {repetida.cliente}). No se puede repetir el número.</Aviso>}
        <label>Cliente<input value={f.cliente} onChange={set('cliente')} required /></label>
        <label>Proyecto<input value={f.proyecto} onChange={set('proyecto')} required /></label>
        <div className="fila2">
          <label>Comercial<input value={f.comercial} onChange={set('comercial')} /></label>
          <label>Prioridad<select value={f.prioridad} onChange={set('prioridad')}>{[1, 2, 3, 4, 5].map((p) => <option key={p}>{p}</option>)}</select></label>
        </div>
        <div className="fila2">
          <label>Fecha compromiso<input type="date" value={f.fecha_compromiso} onChange={set('fecha_compromiso')} /></label>
          <label>Estado<select value={f.estado} onChange={set('estado')}>{Object.entries(ESTADO_OP).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        <label>Fecha de entrega real<input type="date" value={f.fecha_entrega_real} onChange={set('fecha_entrega_real')} /></label>
        <label>Notas<textarea rows={3} value={f.notas} onChange={set('notas')} /></label>
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn" disabled={!!repetida}>Guardar</button></div>
      </form>
    </Modal>
  )
}

// Terminar una OP a mano: los pasos sin terminar quedan omitidos (no cuentan en indicadores) y se borra lo programado de hoy en adelante
function TerminarOP({ o, tareas, onClose, onListo }) {
  const [nota, setNota] = useState('')
  const [area, setArea] = useState('') // '' = OP completa
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  // Pasos sin terminar por área
  const pend = {}
  for (const t of tareas) if (['pendiente', 'en_curso', 'pausada'].includes(t.estado)) pend[t.area] = (pend[t.area] || 0) + 1
  const areas = Object.keys(pend).sort()
  const faltan = area ? pend[area] || 0 : Object.values(pend).reduce((s, n) => s + n, 0)
  const ultima = area && areas.length === 1
  const terminar = async () => {
    setOcupado(true); setError('')
    try {
      const r = await q(sb.rpc('terminar_op', { p_orden: o.id, p_nota: nota || null, p_area: area || null }))
      if (r !== 'ok') throw new Error(r)
      onListo()
    } catch (e) { setError(e.message); setOcupado(false) }
  }
  return (
    <Modal titulo={`Terminar OP ${o.numero}`} onClose={onClose} ancho={560}>
      <div className="form">
        <p><b>{o.proyecto}</b>{o.cliente ? ` · ${o.cliente}` : ''}</p>
        <label>Qué se termina
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">La OP completa (todas las áreas)</option>
            {areas.map((a) => <option key={a} value={a}>Solo {a.toLowerCase()} ({pend[a]} {pend[a] === 1 ? 'paso pendiente' : 'pasos pendientes'})</option>)}
          </select>
        </label>
        <p className="tenue pequeño">
          {faltan > 0 ? `${faltan} ${faltan === 1 ? 'paso queda terminado' : 'pasos quedan terminados'} y suman al avance de la OP (como no tienen todos sus tiempos, no se usan para calcular los estándares reales). ` : ''}
          {area
            ? `Se borra lo programado de ${area.toLowerCase()} para esta OP de hoy en adelante, sale de la tablet de esa área y se detiene cualquier tiempo corriendo en ella. Las demás áreas siguen igual${ultima ? '; como es la última área con trabajo pendiente, la OP queda terminada' : ''}.`
            : 'La OP sale del tablero, de la tablet y de la programación (se borra lo programado de hoy en adelante) y se detiene cualquier tiempo corriendo.'}
          {' '}Se puede reabrir desde esta misma pantalla.
        </p>
        <label>Nota (opcional)<input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej.: se entregó el 20/11, no se registraron los tiempos" /></label>
        <Aviso>{error}</Aviso>
        <div className="acciones">
          <button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn" disabled={ocupado} onClick={terminar}>{area ? `Terminar ${area.toLowerCase()}` : 'Terminar OP'}</button>
        </div>
      </div>
    </Modal>
  )
}
