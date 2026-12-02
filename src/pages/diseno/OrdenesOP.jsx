// ----- Órdenes de producción por área (etapa 2) -----
// Un documento técnico por ítem × área: datos de la plantilla (familia × área), materiales,
// herrajes y acabados, checklist y bitácora. El diseñador elabora y envía; el Administrador
// aprueba, devuelve o libera. La base de datos (RLS + funciones) aplica los permisos y las
// reglas; la pantalla solo muestra lo que cada quien puede hacer.
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Badge, Cargando, Modal, ESTADO_OP, fmtFecha, fmtNum } from '../../ui.jsx'
import { useOPExistente } from '../../numeroOP.js'
// La mesa de trabajo (lienzo) se carga solo cuando se abre, para no hacer más pesada la app en las tablets
const MesaTrabajo = lazy(() => import('./MesaTrabajo.jsx'))
const VistaPrevia = lazy(() => import('./VistaPrevia.jsx'))
const esperaPrevia = <div className="mesa-fondo"><div className="mesa-carga"><Cargando texto="Preparando la vista previa…" /></div></div>

export const ESTADO_DOC = {
  borrador: 'Borrador', en_elaboracion: 'En elaboración', pendiente_revision: 'Pendiente de revisión',
  devuelta: 'Devuelta para corrección', aprobada: 'Aprobada', liberada: 'Liberada a producción',
}
export const TONO_DOC = { borrador: 'muted', en_elaboracion: 'info', pendiente_revision: 'warn', devuelta: 'bad', aprobada: 'ok', liberada: 'ok' }
const ORDEN_ESTADOS = ['devuelta', 'borrador', 'en_elaboracion', 'pendiente_revision', 'aprobada', 'liberada']
const EDITABLE = ['borrador', 'en_elaboracion', 'devuelta']
const FORMATOS = { A4H: 'A4 horizontal', A4V: 'A4 vertical', A3H: 'A3 horizontal (planos)', A3V: 'A3 vertical' }
export const TIPOS_MAT = [['material', 'Material'], ['herraje', 'Herraje'], ['acabado', 'Acabado'], ['otro', 'Otro']]
const EVENTO = { enviada: 'Enviada a revisión', aprobada: 'Aprobada', devuelta: 'Devuelta', liberada: 'Liberada a producción' }
const ORDEN_AREA = ['MADERA', 'METAL', 'ACRILICO', 'GRAN FORMATO', 'PINTURA', 'TERCEROS', 'INSTALACION']

// Número de OP para mostrar: mientras el Administrador no lo asigna, la OP se identifica por su OT
export const etiquetaOP = (o) => (!o ? '' : o.numero_provisional ? `sin número (${o.diseno_ot || o.numero})` : o.numero)
export const nombreArea = (a) => (a === 'TERCEROS' ? 'Terceros (remisión)' : a === 'GRAN FORMATO' ? 'Gran formato' : a === 'ACRILICO' ? 'Acrílico'
  : a === 'INSTALACION' ? 'Instalación' : a ? a.charAt(0) + a.slice(1).toLowerCase() : '')
const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '')
const numero = (v) => (v === '' || v === null || v === undefined ? null : Number(String(v).replace(',', '.')))
export const ordenArea = (a) => { const i = ORDEN_AREA.indexOf(a); return i < 0 ? 99 : i }
const EstadoDoc = ({ e }) => <Badge tone={TONO_DOC[e] || 'muted'}>{ESTADO_DOC[e] || e}</Badge>

// Campos y checklist que aplican: la plantilla vigente o, si ya se liberó, la copia guardada al liberar
export function reglasDoc(doc, plantilla) {
  const base = doc.estado === 'liberada' && doc.plantilla_liberada ? doc.plantilla_liberada : plantilla
  return { nombre: base?.nombre, campos: (base?.campos || []).filter((c) => c.regla !== 'no_aplica'), checklist: (base?.checklist || []).filter((k) => k.regla !== 'no_aplica') }
}
const lleno = (x) => !!x && (x.no_aplica || String(x.valor ?? '').trim() !== '' || String(x.num ?? '').trim() !== '' || !!x.catalogo_id
  || (x.medidas && Object.values(x.medidas).some((v) => String(v ?? '').trim() !== '')))
function faltantes(reglas, datos, checklist) {
  const f = []
  for (const c of reglas.campos) if (c.regla === 'obligatorio' && !lleno(datos[c.clave])) f.push(c.etiqueta)
  for (const k of reglas.checklist) if (k.regla === 'obligatorio' && !checklist?.[k.texto]) f.push(`Checklist: ${k.texto}`)
  return f
}
export const textoDato = (c, x) => {
  if (!x) return ''
  if (x.no_aplica) return 'No aplica'
  if (c.tipo === 'medidas') { const m = x.medidas || {}; const v = ['ancho', 'alto', 'fondo'].map((k) => m[k]).filter((v) => String(v ?? '').trim() !== ''); return v.length ? `${v.join(' × ')} ${c.unidad || ''}`.trim() : '' }
  if (c.tipo === 'numero') return String(x.num ?? '').trim() !== '' ? `${fmtNum(x.num, 2)} ${c.unidad || ''}`.trim() : ''
  return x.valor || ''
}

// ===================================================================================
// Pestaña "Documentación técnica" de una OP (en Producción y en Diseño)
// ===================================================================================
export function DocumentosOP({ orden, items, perfil, gestor, puedeOP, soloItem }) {
  const admin = perfil.rol === 'admin'
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [abierto, setAbierto] = useState(null)
  const [previaOP, setPreviaOP] = useState(false)
  const cargar = useCallback(async () => {
    try {
      const docs = await q(sb.from('op_documentos').select('*').eq('orden_id', orden.id))
      const ids = docs.map((x) => x.id)
      const [plantillas, datos] = await Promise.all([
        q(sb.from('plantillas_op').select('*')),
        ids.length ? q(sb.from('op_datos').select('*').in('documento_id', ids)) : [],
      ])
      setD({ docs, plantillas, datos }); setError('')
    } catch (e) { setError(e.message) }
  }, [orden.id])
  const proponer = useCallback(async (avisar) => {
    try {
      await q(sb.rpc('proponer_documentos', { p_orden: orden.id }))
      if (avisar) setOk('Órdenes por área actualizadas con los productos de cada ítem.')
    } catch (e) { setError(e.message) }
    cargar()
  }, [orden.id, cargar])
  // Al abrir, el sistema propone las órdenes que falten (una por ítem × área con pasos)
  useEffect(() => { if (puedeOP && orden.requiere_documentacion) proponer(false); else cargar() }, [puedeOP, orden.requiere_documentacion, proponer, cargar])
  useEnVivo(cargar, ['op_documentos', 'op_datos', 'op_materiales', 'plantillas_op'])

  if (!d) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>
  const plantillaDe = (doc) => d.plantillas.find((p) => p.id === doc.plantilla_id)
  const datosDe = (doc) => Object.fromEntries(d.datos.filter((x) => x.documento_id === doc.id).map((x) => [x.clave, x]))
  const faltan = (doc) => faltantes(reglasDoc(doc, plantillaDe(doc)), datosDe(doc), doc.checklist)
  const aprobadas = d.docs.filter((x) => x.estado === 'aprobada')
  const conteo = Object.fromEntries(ORDEN_ESTADOS.map((e) => [e, d.docs.filter((x) => x.estado === e).length]))
  const liberarAprobadas = async () => {
    if (!window.confirm(`¿Liberar a producción ${aprobadas.length} ${aprobadas.length === 1 ? 'orden aprobada' : 'órdenes aprobadas'}? Sus áreas quedan visibles en las tablets y en la programación.`)) return
    try { const n = await q(sb.rpc('liberar_documentos', { p_docs: aprobadas.map((x) => x.id) })); setOk(`${n} ${n === 1 ? 'orden liberada' : 'órdenes liberadas'} a producción.`); cargar() } catch (e) { setError(e.message) }
  }

  return (
    <div className="docs-op">
      {soloItem ? null : orden.requiere_documentacion ? (
        <p className="nota">{orden.estado === 'en_diseno'
          ? <>Esta OP está <b>en Diseño</b>: ninguna de sus áreas sale en tablets, programación ni indicadores hasta que el Administrador libere su orden.</>
          : <>Liberación por área: en las tablets y la programación solo salen las áreas con su orden <b>liberada</b>.</>}
          {' '}Liberar no programa nada: la programación sigue siendo aparte.</p>
      ) : (
        <p className="nota">Esta OP no nació en Diseño: su documentación es opcional y no oculta nada en planta.</p>
      )}
      <div className="barra-horas">
        {!soloItem && <span className="chips">{ORDEN_ESTADOS.filter((e) => conteo[e]).map((e) => <span key={e}><EstadoDoc e={e} /> <b>{conteo[e]}</b></span>)}</span>}
        {(puedeOP || gestor) && <button className="btn btn-sm btn-sec empuja" onClick={() => { setError(''); setOk(''); proponer(true) }}
          title="Crea las órdenes que falten según los productos de cada ítem">{d.docs.length ? 'Actualizar órdenes por área' : 'Crear órdenes por área'}</button>}
        {admin && aprobadas.length > 0 && <button className="btn btn-sm btn-ok" onClick={liberarAprobadas}>Liberar aprobadas ({aprobadas.length})</button>}
        {d.docs.length > 0 && <button className="btn btn-sm btn-sec" onClick={() => setPreviaOP(true)} title="Toda la documentación de la OP en un solo PDF, ordenada por ítem y área">PDF de la OP</button>}
      </div>
      {previaOP && <Suspense fallback={esperaPrevia}><VistaPrevia docIds={d.docs.map((x) => x.id)} onClose={() => setPreviaOP(false)} /></Suspense>}
      <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>
      {!items.length ? <div className="vacio">Esta OP aún no tiene ítems. Agrega los ítems y sus productos: cada área tendrá su orden.</div> : (
        <div className="tabla-cont"><table className="tabla tabla-click">
          <thead><tr>{!soloItem && <th>Ítem</th>}<th>Área</th><th>Plantilla</th><th>Estado</th><th>Pendiente</th><th>Actualizado</th></tr></thead>
          <tbody>{items.map((it) => {
            const docs = d.docs.filter((x) => x.item_id === it.id).sort((a, b) => ordenArea(a.area) - ordenArea(b.area))
            if (!docs.length) return (
              <tr key={it.id}>{!soloItem && <td><b>{it.numero}</b> · {it.descripcion}</td>}<td colSpan={5} className="tenue">{soloItem ? 'Sin órdenes todavía: agrega los productos del ítem y se crea una orden por cada área.' : 'Sin órdenes: el ítem aún no tiene productos con pasos.'}</td></tr>
            )
            return docs.map((doc, i) => {
              const f = doc.estado === 'liberada' ? [] : faltan(doc)
              const pl = plantillaDe(doc)
              return (
                <tr key={doc.id} onClick={() => { setError(''); setOk(''); setAbierto(doc.id) }}>
                  {i === 0 && !soloItem && <td rowSpan={docs.length}><b>{it.numero}</b> · {it.descripcion} <span className="tenue">× {fmtNum(it.cantidad, 2)}</span></td>}
                  <td><b>{nombreArea(doc.area)}</b>{doc.familia && doc.familia !== doc.area && <div className="tenue pequeño">{doc.familias?.join(', ')}</div>}</td>
                  <td className="pequeño">{pl ? pl.nombre || `${pl.familia} × ${pl.area}` : <span className="tenue">Sin plantilla</span>}</td>
                  <td><EstadoDoc e={doc.estado} />{doc.estado === 'devuelta' && doc.observacion_revision && <div className="pequeño" style={{ color: 'var(--bad)' }}>{doc.observacion_revision}</div>}</td>
                  <td className="pequeño">{doc.estado === 'liberada' ? <span className="tenue">—</span> : f.length ? <span title={f.join('\n')}>Faltan {f.length}</span> : <span style={{ color: 'var(--ok)' }}>Completa</span>}</td>
                  <td className="tenue pequeño">{fechaHora(doc.actualizado)}</td>
                </tr>
              )
            })
          })}</tbody>
        </table></div>
      )}
      {abierto && <ModalDocumento docId={abierto} perfil={perfil} gestor={gestor} puedeOP={puedeOP} onClose={() => setAbierto(null)} onCambio={cargar} />}
    </div>
  )
}

// ===================================================================================
// Orden de un ítem × área: datos técnicos, materiales, checklist, flujo y bitácora
// ===================================================================================
export function ModalDocumento({ docId, perfil, gestor, puedeOP, soloLectura, onClose, onCambio }) {
  const admin = perfil.rol === 'admin'
  const [d, setD] = useState(null)
  const [f, setF] = useState(null) // { datos: {clave: fila}, mats: [], checklist: {}, notas, formato }
  const [sucio, setSucio] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [obs, setObs] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [mesa, setMesa] = useState(false)
  const [previa, setPrevia] = useState(false)
  const [asig, setAsig] = useState({ numero: '', fecha: '' }) // número de OP y fecha de compromiso que pone el Administrador al aprobar
  const repetida = useOPExistente(asig.numero, d?.orden?.id)

  const cargar = useCallback(async () => {
    try {
      const doc = await q(sb.from('op_documentos').select('*').eq('id', docId).single())
      const [orden, item, plantilla, cat, datos, mats, bit, pasos, paginas] = await Promise.all([
        q(sb.from('ordenes').select('id, numero, numero_provisional, cliente, proyecto, estado, diseno_ot, fecha_compromiso').eq('id', doc.orden_id).single()),
        q(sb.from('items').select('id, numero, descripcion, cantidad').eq('id', doc.item_id).single()),
        doc.plantilla_id ? q(sb.from('plantillas_op').select('*').eq('id', doc.plantilla_id).maybeSingle()) : null,
        q(sb.from('catalogo_tecnico').select('*').order('orden').order('nombre')),
        q(sb.from('op_datos').select('*').eq('documento_id', docId)),
        q(sb.from('op_materiales').select('*').eq('documento_id', docId).order('orden').order('actualizado')),
        q(sb.from('op_bitacora').select('*').eq('documento_id', docId).order('id', { ascending: false })),
        q(sb.from('v_tareas').select('id, componente_id, producto, producto_nombre, proceso_nombre, paso, cantidad, ancho, alto, profundidad, medida, componente_detalle, estado')
          .eq('item_id', doc.item_id).eq('area', doc.area).neq('estado', 'omitida').order('paso')),
        q(sb.from('op_paginas').select('id, orden, nombre, miniatura, elementos').eq('documento_id', docId).order('orden')),
      ])
      setD({ doc, orden, item, plantilla, cat, bit, pasos, paginas })
      setAsig((x) => (x.numero || x.fecha ? x : { numero: orden.numero_provisional ? '' : orden.numero, fecha: orden.fecha_compromiso || '' }))
      setF({ datos: Object.fromEntries(datos.map((x) => [x.clave, x])), mats, checklist: doc.checklist || {}, notas: doc.notas || '', formato: doc.formato })
      setSucio(false); setError('')
    } catch (e) { setError(e.message) }
  }, [docId])
  useEffect(() => { cargar() }, [cargar])

  const reglas = useMemo(() => (d ? reglasDoc(d.doc, d.plantilla) : null), [d])
  if (!d || !f) return <Modal titulo="Orden de producción" onClose={onClose}><Aviso>{error}</Aviso>{!error && <Cargando />}</Modal>
  const { doc, orden, item, cat } = d
  const editable = !soloLectura && ((gestor && doc.estado !== 'liberada') || (EDITABLE.includes(doc.estado) && puedeOP))
  const falta = faltantes(reglas, f.datos, f.checklist)
  const delCat = (tipo, actual) => cat.filter((c) => c.tipo === tipo && (c.activo || c.id === actual))
  const nombreCat = (id) => cat.find((c) => c.id === id)?.nombre || ''
  const cambia = (cambio) => { setF((x) => ({ ...x, ...cambio })); setSucio(true) }
  const setDato = (c, v) => cambia({ datos: { ...f.datos, [c.clave]: { ...(f.datos[c.clave] || {}), ...v } } })
  const setMat = (i, v) => cambia({ mats: f.mats.map((m, k) => (k === i ? { ...m, ...v } : m)) })

  const guardar = async () => {
    // Datos técnicos (uno por campo de la plantilla)
    const filas = reglas.campos.filter((c) => f.datos[c.clave]).map((c) => {
      const x = f.datos[c.clave]
      return { documento_id: doc.id, clave: c.clave, etiqueta: c.etiqueta, valor: c.tipo === 'catalogo' ? nombreCat(x.catalogo_id) || null : (x.valor ?? null),
        num: c.tipo === 'numero' ? numero(x.num) : null, medidas: c.tipo === 'medidas' ? (x.medidas || null) : null,
        catalogo_id: c.tipo === 'catalogo' ? x.catalogo_id || null : null, unidad: c.unidad || null, no_aplica: !!x.no_aplica, actualizado: new Date().toISOString() }
    })
    if (filas.length) await q(sb.from('op_datos').upsert(filas, { onConflict: 'documento_id,clave' }))
    // Materiales, herrajes y acabados
    const antes = await q(sb.from('op_materiales').select('id').eq('documento_id', doc.id))
    const quedan = new Set(f.mats.filter((m) => m.id).map((m) => m.id))
    const borrar = antes.filter((m) => !quedan.has(m.id)).map((m) => m.id)
    if (borrar.length) await q(sb.from('op_materiales').delete().in('id', borrar))
    for (const [i, m] of f.mats.entries()) {
      const fila = { documento_id: doc.id, orden: i + 1, tipo: m.tipo || 'material', catalogo_id: m.tipo === 'otro' ? null : m.catalogo_id || null,
        referencia_id: m.referencia_id || null, color_id: m.color_id || null, espesor_id: m.espesor_id || null, descripcion: m.descripcion?.trim() || null,
        cantidad: numero(m.cantidad), unidad: m.unidad || null, medidas: m.medidas?.trim() || null, nota: m.nota?.trim() || null, actualizado: new Date().toISOString() }
      if (!fila.catalogo_id && !fila.descripcion && !fila.referencia_id) continue // línea vacía
      if (m.id) await q(sb.from('op_materiales').update(fila).eq('id', m.id))
      else await q(sb.from('op_materiales').insert(fila))
    }
    await q(sb.from('op_documentos').update({ checklist: f.checklist, notas: f.notas.trim() || null, formato: f.formato }).eq('id', doc.id))
  }
  const hacer = async (fn, msj) => {
    setError(''); setOk(''); setOcupado(true)
    try { await fn(); setOk(msj); setObs(''); await cargar(); onCambio?.() } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }
  const salir = () => { if (sucio && !window.confirm('Hay cambios sin guardar. ¿Cerrar sin guardar?')) return; onClose() }

  const acciones = []
  if (editable) acciones.push(<button key="g" className="btn btn-sec" disabled={ocupado || !sucio} onClick={() => hacer(guardar, 'Cambios guardados.')}>Guardar</button>)
  if (!soloLectura && puedeOP && EDITABLE.includes(doc.estado)) acciones.push(
    <button key="e" className="btn" disabled={ocupado || falta.length > 0} title={falta.length ? `Falta: ${falta.join(', ')}` : ''}
      onClick={() => hacer(async () => { if (sucio) await guardar(); await q(sb.rpc('enviar_documento', { p_doc: doc.id, p_obs: obs || null })) }, 'Enviada a revisión del Administrador.')}>Enviar a revisión</button>)
  // Al aprobar, si la OP aún no tiene número, el Administrador le asigna número y fecha de compromiso
  const pideNumero = !soloLectura && admin && doc.estado === 'pendiente_revision' && (orden.numero_provisional || !orden.fecha_compromiso)
  const faltaNumero = pideNumero && (!asig.numero.trim() || !asig.fecha || !!repetida)
  const asignar = async () => { if (pideNumero) await q(sb.rpc('asignar_numero_op', { p_orden: orden.id, p_numero: asig.numero.trim(), p_fecha_compromiso: asig.fecha })) }
  if (!soloLectura && admin && doc.estado === 'pendiente_revision') {
    acciones.push(<button key="a" className="btn" disabled={ocupado || falta.length > 0 || faltaNumero} title={faltaNumero ? 'Escribe el número de OP y la fecha de compromiso' : ''}
      onClick={() => hacer(async () => { if (sucio) await guardar(); await asignar(); await q(sb.rpc('aprobar_documento', { p_doc: doc.id, p_obs: obs || null })) }, pideNumero ? `Orden aprobada. La OP quedó con el número ${asig.numero.trim()}.` : 'Orden aprobada.')}>Aprobar</button>)
    acciones.push(<button key="al" className="btn btn-ok" disabled={ocupado || falta.length > 0 || faltaNumero} title={faltaNumero ? 'Escribe el número de OP y la fecha de compromiso' : ''} onClick={() => hacer(async () => {
      if (sucio) await guardar()
      await asignar()
      await q(sb.rpc('aprobar_documento', { p_doc: doc.id, p_obs: obs || null })); await q(sb.rpc('liberar_documentos', { p_docs: [doc.id] }))
    }, 'Orden aprobada y liberada a producción.')}>Aprobar y liberar</button>)
  }
  if (!soloLectura && admin && doc.estado === 'aprobada') acciones.push(
    <button key="l" className="btn btn-ok" disabled={ocupado} onClick={() => hacer(() => q(sb.rpc('liberar_documentos', { p_docs: [doc.id] })), 'Orden liberada a producción.')}>Liberar a producción</button>)
  if (!soloLectura && admin && ['pendiente_revision', 'aprobada'].includes(doc.estado)) acciones.push(
    <button key="d" className="btn btn-sec peligro-txt" disabled={ocupado} onClick={() => {
      if (!obs.trim()) { setError('Escribe en «Observación» qué debe corregir el diseñador.'); return }
      hacer(() => q(sb.rpc('devolver_documento', { p_doc: doc.id, p_obs: obs })), 'Orden devuelta al diseñador.')
    }}>Devolver</button>)
  const pideObs = !soloLectura && ((puedeOP && EDITABLE.includes(doc.estado)) || (admin && ['pendiente_revision', 'aprobada'].includes(doc.estado)))

  // Productos de esta área en el ítem (lo que el sistema ya sabe por la ruta)
  const productos = Object.values(d.pasos.reduce((g, t) => {
    const k = t.componente_id || 'ens'
    const x = (g[k] ||= { nombre: t.producto_nombre ? `${t.producto} · ${t.producto_nombre}` : 'Ensamble final', detalle: t.componente_detalle,
      medidas: [t.ancho, t.profundidad, t.alto].filter((v) => v !== null && v !== undefined).map((v) => fmtNum(v, 1)).join(' × '), procesos: [] })
    if (t.proceso_nombre && !x.procesos.includes(t.proceso_nombre.toLowerCase())) x.procesos.push(t.proceso_nombre.toLowerCase())
    return g
  }, {}))

  return (
    <Modal titulo={`OP ${etiquetaOP(orden)} · Ítem ${item.numero} · ${nombreArea(doc.area)}`} onClose={salir} ancho={1120}>
      <div className="doc-cab">
        <div><span className="tenue pequeño">Proyecto</span><b>{orden.proyecto || '—'}</b><span className="tenue pequeño">{orden.cliente}</span></div>
        <div><span className="tenue pequeño">Ítem</span><b>{item.descripcion}</b><span className="tenue pequeño">Cantidad {fmtNum(item.cantidad, 2)}</span></div>
        <div><span className="tenue pequeño">Área · familia</span><b>{nombreArea(doc.area)}</b><span className="tenue pequeño">{(doc.familias || []).join(', ') || '—'}</span></div>
        <div><span className="tenue pequeño">Estado · versión</span><EstadoDoc e={doc.estado} /><span className="tenue pequeño">Versión {doc.version}{doc.version_liberada ? ` · vigente en planta: ${doc.version_liberada}` : ''}</span></div>
      </div>
      {doc.estado === 'devuelta' && doc.observacion_revision && <div className="aviso-oculta" style={{ borderColor: 'var(--bad)' }}><span><b>Devuelta:</b> {doc.observacion_revision}</span></div>}
      <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>

      {productos.length > 0 && (
        <div className="doc-bloque">
          <h4>{gestor ? 'Productos y procesos de esta área' : 'Productos de esta área'}</h4>
          <ul className="doc-prods">{productos.map((p, i) => (
            <li key={i}><b>{p.nombre}</b>{p.medidas && <> · {p.medidas} cm</>}{p.detalle && <span className="tenue"> · {p.detalle}</span>}
              {gestor && p.procesos.length > 0 && <span className="tenue pequeño"> ({p.procesos.join(', ')})</span>}</li>))}</ul>
        </div>
      )}

      <div className="doc-bloque">
        <h4 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>Páginas de la orden <span className="tenue pequeño">({d.paginas.length})</span>
          {(d.paginas.length > 0 || editable) && <button className="btn btn-sm" onClick={async () => {
            if (sucio && editable) { try { await guardar(); setSucio(false) } catch (e) { setError(e.message); return } }
            setMesa(true)
          }}>{editable ? '✎ Abrir mesa de trabajo' : 'Ver páginas'}</button>}
          {d.paginas.length > 0 && <button className="btn btn-sm btn-sec" onClick={() => setPrevia(true)}>Vista previa / PDF</button>}</h4>
        {!d.paginas.length ? <p className="tenue pequeño">{editable ? 'Aún no tiene páginas: en la mesa de trabajo se crean las que propone la plantilla (render, planos, materiales…).' : 'Sin páginas.'}</p> : (
          <div className="doc-miniaturas">{d.paginas.map((p, i) => (
            <button key={p.id} className="doc-mini" onClick={() => setMesa(true)} title="Abrir">
              {p.miniatura ? <img src={p.miniatura} alt="" /> : <span>{(p.elementos || []).length} elementos</span>}<small>{i + 1}. {p.nombre || 'Página'}</small>
            </button>))}</div>
        )}
      </div>

      <div className="doc-bloque">
        <h4>Datos técnicos {reglas.nombre && <span className="tenue pequeño">· plantilla {reglas.nombre}</span>}</h4>
        {!reglas.campos.length ? <p className="tenue pequeño">No hay plantilla para {nombreArea(doc.area).toLowerCase()} con {(doc.familias || []).join(', ').toLowerCase() || 'esta familia'}: no se piden campos técnicos. El Administrador puede crearla en Configuración → Órdenes técnicas.</p> : (
          <div className="doc-campos">{reglas.campos.map((c) => (
            <Campo key={c.clave} c={c} x={f.datos[c.clave]} cat={delCat(c.catalogo, f.datos[c.clave]?.catalogo_id)} editable={editable} onChange={(v) => setDato(c, v)} />
          ))}</div>
        )}
      </div>

      <div className="doc-bloque">
        <h4>Materiales, herrajes y acabados</h4>
        {!f.mats.length && !editable ? <p className="tenue pequeño">Sin líneas.</p> : (
          <div className="tabla-cont"><table className="tabla doc-mats">
            <thead><tr><th>Tipo</th><th>Del catálogo</th><th>Referencia</th><th>Color</th><th>Espesor</th><th>Descripción</th><th>Cant.</th><th>Unidad</th><th>Medidas</th><th>Nota</th>{editable && <th />}</tr></thead>
            <tbody>{f.mats.map((m, i) => editable ? (
              <tr key={m.id || `n${i}`}>
                <td><select value={m.tipo || 'material'} onChange={(e) => setMat(i, { tipo: e.target.value, catalogo_id: null })}>{TIPOS_MAT.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></td>
                <td>{m.tipo === 'otro' ? <span className="tenue">—</span> : <select value={m.catalogo_id || ''} onChange={(e) => setMat(i, { catalogo_id: e.target.value || null, referencia_id: null })}>
                  <option value="">—</option>{delCat(m.tipo || 'material', m.catalogo_id).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>}</td>
                <td><select value={m.referencia_id || ''} onChange={(e) => setMat(i, { referencia_id: e.target.value || null })}><option value="">—</option>
                  {delCat('referencia', m.referencia_id).filter((r) => !m.catalogo_id || (m.tipo || 'material') !== 'material' || !r.atributos?.material || r.atributos.material === m.catalogo_id || r.id === m.referencia_id)
                    .map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></td>
                <td><select value={m.color_id || ''} onChange={(e) => setMat(i, { color_id: e.target.value || null })}><option value="">—</option>{delCat('color', m.color_id).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></td>
                <td><select value={m.espesor_id || ''} onChange={(e) => setMat(i, { espesor_id: e.target.value || null })}><option value="">—</option>{delCat('espesor', m.espesor_id).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></td>
                <td><input value={m.descripcion || ''} onChange={(e) => setMat(i, { descripcion: e.target.value })} /></td>
                <td><input value={m.cantidad ?? ''} onChange={(e) => setMat(i, { cantidad: e.target.value })} inputMode="decimal" style={{ width: 64 }} /></td>
                <td><select value={m.unidad || ''} onChange={(e) => setMat(i, { unidad: e.target.value || null })}><option value="">—</option>{delCat('unidad', null).map((c) => <option key={c.id} value={c.codigo || c.nombre}>{c.codigo || c.nombre}</option>)}{m.unidad && !delCat('unidad', null).some((c) => (c.codigo || c.nombre) === m.unidad) && <option value={m.unidad}>{m.unidad}</option>}</select></td>
                <td><input value={m.medidas || ''} onChange={(e) => setMat(i, { medidas: e.target.value })} placeholder="Ej. 60 × 40" style={{ width: 90 }} /></td>
                <td><input value={m.nota || ''} onChange={(e) => setMat(i, { nota: e.target.value })} /></td>
                <td><button className="btn-mini" title="Quitar línea" onClick={() => cambia({ mats: f.mats.filter((_, k) => k !== i) })}>×</button></td>
              </tr>
            ) : (
              <tr key={m.id}>
                <td>{TIPOS_MAT.find(([k]) => k === m.tipo)?.[1]}</td><td><b>{nombreCat(m.catalogo_id)}</b></td><td>{nombreCat(m.referencia_id)}</td><td>{nombreCat(m.color_id)}</td>
                <td>{nombreCat(m.espesor_id)}</td><td>{m.descripcion}</td><td>{m.cantidad !== null ? fmtNum(m.cantidad, 2) : ''}</td><td>{m.unidad}</td><td>{m.medidas}</td><td className="tenue">{m.nota}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {editable && <button className="btn btn-sm btn-sec" style={{ marginTop: 6 }} onClick={() => cambia({ mats: [...f.mats, { tipo: 'material' }] })}>+ Agregar línea</button>}
      </div>

      <div className="doc-dos">
        <div className="doc-bloque">
          <h4>Checklist de validación</h4>
          {!reglas.checklist.length ? <p className="tenue pequeño">La plantilla no tiene checklist.</p> : reglas.checklist.map((k) => (
            <label key={k.texto} className="doc-check">
              <input type="checkbox" checked={!!f.checklist[k.texto]} disabled={!editable} onChange={(e) => cambia({ checklist: { ...f.checklist, [k.texto]: e.target.checked } })} />
              {k.texto} {k.regla === 'obligatorio' ? <span className="etq">obligatorio</span> : <span className="tenue pequeño">opcional</span>}
            </label>
          ))}
        </div>
        <div className="doc-bloque">
          <h4>Notas para Producción</h4>
          {editable ? <textarea rows={3} value={f.notas} onChange={(e) => cambia({ notas: e.target.value })} placeholder="Indicaciones, cuidados, orden de armado…" style={{ width: '100%' }} />
            : <p>{f.notas || <span className="tenue">Sin notas.</span>}</p>}
          <label className="pequeño" style={{ display: 'block', marginTop: 8 }}>Formato de impresión{' '}
            <select value={f.formato} disabled={!editable} onChange={(e) => cambia({ formato: e.target.value })}>{Object.entries(FORMATOS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          </label>
        </div>
      </div>

      {!soloLectura && doc.estado !== 'liberada' && (
        falta.length ? <div className="doc-falta"><b>Para enviar o liberar falta:</b> {falta.join(' · ')}</div>
          : <div className="doc-falta ok">✓ Tiene todo lo que pide la plantilla{doc.estado === 'pendiente_revision' ? '; queda la revisión del Administrador.' : '.'}</div>
      )}
      {pideNumero && (
        <div className="doc-asignar">
          <b>{orden.numero_provisional ? 'Esta OP aún no tiene número.' : 'Esta OP no tiene fecha de compromiso.'}</b> Al aprobar quedan asignados:
          <div className="fila3" style={{ marginTop: 8 }}>
            <label>Número de OP *<input value={asig.numero} onChange={(e) => setAsig({ ...asig, numero: e.target.value })} placeholder={orden.numero_provisional ? 'Ej. 3950' : orden.numero} /></label>
            <label>Fecha de compromiso *<input type="date" value={asig.fecha} onChange={(e) => setAsig({ ...asig, fecha: e.target.value })} /></label>
          </div>
          {repetida && <Aviso>Ya existe la OP {repetida.numero} ({repetida.proyecto} · {repetida.cliente}). No se puede repetir el número.</Aviso>}
        </div>
      )}
      {pideObs && (
        <label className="pequeño" style={{ display: 'block', marginTop: 10 }}>Observación {admin && ['pendiente_revision', 'aprobada'].includes(doc.estado) ? '(obligatoria para devolver)' : '(opcional, queda en la bitácora)'}
          <textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} style={{ width: '100%' }} />
        </label>
      )}
      {!soloLectura && doc.estado === 'pendiente_revision' && !admin && <p className="tenue pequeño">En revisión: el Administrador la aprueba o la devuelve con observaciones.</p>}
      {!soloLectura && doc.estado === 'aprobada' && !admin && <p className="tenue pequeño">Aprobada: falta que el Administrador la libere a producción.</p>}
      {!soloLectura && doc.estado === 'liberada' && <p className="tenue pequeño">Liberada: ya no se edita. Los cambios después de liberar (nueva revisión) llegan en la etapa 5.</p>}
      {acciones.length > 0 && <div className="acciones">{acciones}</div>}

      {d.bit.length > 0 && (
        <div className="doc-bloque">
          <h4>Bitácora</h4>
          <ul className="doc-bit">{d.bit.map((b) => (
            <li key={b.id}><span className="tenue pequeño">{fechaHora(b.creado)}</span> <b>{EVENTO[b.evento] || b.evento}</b> · {b.nombre || '—'}{b.version > 1 ? ` · v${b.version}` : ''}{b.observacion && <> — <i>{b.observacion}</i></>}</li>
          ))}</ul>
        </div>
      )}
      {mesa && <Suspense fallback={<div className="mesa-fondo"><div className="mesa-carga"><Cargando texto="Abriendo la mesa de trabajo…" /></div></div>}>
        <MesaTrabajo docId={doc.id} perfil={perfil} gestor={gestor} puedeOP={puedeOP} soloLectura={soloLectura || !editable} onClose={() => { setMesa(false); cargar(); onCambio?.() }} />
      </Suspense>}
      {previa && <Suspense fallback={esperaPrevia}><VistaPrevia docIds={[doc.id]} onClose={() => setPrevia(false)} /></Suspense>}
    </Modal>
  )
}

function Campo({ c, x, cat, editable, onChange }) {
  const v = x || {}
  const na = !!v.no_aplica
  const ed = editable && !na
  let control
  if (!editable) control = <div className="doc-valor">{textoDato(c, v) || <span className="tenue">—</span>}</div>
  else if (c.tipo === 'medidas') control = (
    <div className="doc-medidas">{['ancho', 'alto', 'fondo'].map((k) => (
      <input key={k} placeholder={k} value={v.medidas?.[k] ?? ''} disabled={!ed} inputMode="decimal"
        onChange={(e) => onChange({ medidas: { ...(v.medidas || {}), [k]: e.target.value } })} />
    ))}<span className="tenue pequeño">{c.unidad || ''}</span></div>
  )
  else if (c.tipo === 'numero') control = <div className="doc-medidas"><input value={v.num ?? ''} disabled={!ed} inputMode="decimal" onChange={(e) => onChange({ num: e.target.value })} /><span className="tenue pequeño">{c.unidad || ''}</span></div>
  else if (c.tipo === 'catalogo') control = (
    <select value={v.catalogo_id || ''} disabled={!ed} onChange={(e) => onChange({ catalogo_id: e.target.value || null })}>
      <option value="">{cat.length ? 'Selecciona…' : 'El catálogo está vacío'}</option>{cat.map((o) => <option key={o.id} value={o.id}>{o.nombre}{o.codigo ? ` (${o.codigo})` : ''}</option>)}
    </select>
  )
  else control = <input value={v.valor ?? ''} disabled={!ed} onChange={(e) => onChange({ valor: e.target.value })} />
  return (
    <div className={`doc-campo${editable && c.regla === 'obligatorio' && !lleno(v) ? ' falta' : ''}`}>
      <span className="doc-etq">{c.etiqueta}{c.regla === 'obligatorio' && <b title="Obligatorio"> *</b>}</span>
      {control}
      {editable && c.regla === 'obligatorio' && (
        <label className="pequeño tenue doc-na"><input type="checkbox" checked={na} onChange={(e) => onChange({ no_aplica: e.target.checked })} /> No aplica</label>
      )}
    </div>
  )
}

// ===================================================================================
// Diseño → Órdenes de producción  /  Revisión de OP (Administrador)
// ===================================================================================
export default function OrdenesOP({ vista, perfil, gestor, ots }) {
  const admin = perfil.rol === 'admin'
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [tab, setTab] = useState('curso')
  const [abierto, setAbierto] = useState(null)
  const cargar = useCallback(async () => {
    try {
      const ordenes = await q(sb.from('ordenes').select('id, numero, numero_provisional, cliente, proyecto, estado, diseno_ot, fecha_compromiso, requiere_documentacion, creado')
        .or('requiere_documentacion.eq.true,diseno_ot.not.is.null').order('creado', { ascending: false }))
      const ids = ordenes.map((o) => o.id)
      const [docs, items] = ids.length ? await Promise.all([
        q(sb.from('op_documentos').select('id, orden_id, item_id, area, estado, actualizado, enviado_en, aprobado_en, observacion_revision').in('orden_id', ids)),
        q(sb.from('items').select('id, orden_id, numero, descripcion').in('orden_id', ids)),
      ]) : [[], []]
      setD({ ordenes, docs, items }); setError('')
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['ordenes', 'op_documentos'])

  if (!d) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>
  // El diseñador ve las OP de sus OT (Gerencia ve todas)
  const misOT = new Set((ots || []).map((o) => o.numero))
  const ordenes = gestor ? d.ordenes : d.ordenes.filter((o) => misOT.has(o.diseno_ot))
  const docsDe = (o) => d.docs.filter((x) => x.orden_id === o.id)
  const itemDe = (id) => d.items.find((i) => i.id === id)
  const opDe = (id) => d.ordenes.find((o) => o.id === id)

  if (vista === 'revision') {
    if (!admin) return <div className="vacio">Solo el Administrador revisa y libera las órdenes de producción.</div>
    const grupo = (estado) => d.docs.filter((x) => x.estado === estado).sort((a, b) => (a.enviado_en || '').localeCompare(b.enviado_en || ''))
    const aprobadas = grupo('aprobada')
    const liberar = async () => {
      if (!window.confirm(`¿Liberar a producción ${aprobadas.length} ${aprobadas.length === 1 ? 'orden aprobada' : 'órdenes aprobadas'}?`)) return
      try { const n = await q(sb.rpc('liberar_documentos', { p_docs: aprobadas.map((x) => x.id) })); setOk(`${n} ${n === 1 ? 'orden liberada' : 'órdenes liberadas'} a producción.`); cargar() } catch (e) { setError(e.message) }
    }
    const Tabla = ({ filas, vacio, fecha }) => !filas.length ? <div className="vacio">{vacio}</div> : (
      <div className="tabla-cont"><table className="tabla tabla-click">
        <thead><tr><th>OP</th><th>Proyecto</th><th>Ítem</th><th>Área</th><th>{fecha[0]}</th><th>Estado</th></tr></thead>
        <tbody>{filas.map((x) => { const o = opDe(x.orden_id), it = itemDe(x.item_id); return (
          <tr key={x.id} onClick={() => { setError(''); setOk(''); setAbierto(x.id) }}>
            <td><b>{etiquetaOP(o)}</b><div className="tenue pequeño">{o?.diseno_ot}</div></td><td>{o?.proyecto}<div className="tenue pequeño">{o?.cliente}</div></td>
            <td>{it ? `${it.numero} · ${it.descripcion}` : ''}</td><td><b>{nombreArea(x.area)}</b></td>
            <td className="tenue pequeño">{fechaHora(x[fecha[1]])}</td>
            <td><EstadoDoc e={x.estado} />{x.estado === 'devuelta' && x.observacion_revision && <div className="pequeño tenue">{x.observacion_revision}</div>}</td>
          </tr>) })}</tbody>
      </table></div>
    )
    return (
      <div>
        <p className="tenue" style={{ marginTop: -4 }}>Órdenes por área que enviaron los diseñadores. Ábrelas para revisar los datos técnicos, aprobarlas, devolverlas con observaciones o liberarlas a producción.</p>
        <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>
        <h3>Pendientes de revisión <Badge tone="warn">{grupo('pendiente_revision').length}</Badge></h3>
        <Tabla filas={grupo('pendiente_revision')} vacio="No hay órdenes esperando revisión." fecha={['Enviada', 'enviado_en']} />
        <h3 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>Aprobadas, por liberar <Badge tone="ok">{aprobadas.length}</Badge>
          {aprobadas.length > 0 && <button className="btn btn-sm btn-ok" onClick={liberar}>Liberar todas</button>}</h3>
        <Tabla filas={aprobadas} vacio="No hay órdenes aprobadas pendientes de liberar." fecha={['Aprobada', 'aprobado_en']} />
        <h3>Devueltas (esperan corrección) <Badge tone="bad">{grupo('devuelta').length}</Badge></h3>
        <Tabla filas={grupo('devuelta')} vacio="No hay órdenes devueltas." fecha={['Actualizada', 'actualizado']} />
        {abierto && <ModalDocumento docId={abierto} perfil={perfil} gestor={gestor} puedeOP={gestor} onClose={() => setAbierto(null)} onCambio={cargar} />}
      </div>
    )
  }

  const cerrada = (o) => ['terminada', 'entregada', 'anulada'].includes(o.estado) || (docsDe(o).length > 0 && docsDe(o).every((x) => x.estado === 'liberada'))
  const filas = ordenes.filter((o) => (tab === 'curso' ? !cerrada(o) : cerrada(o)))
  return (
    <div>
      <p className="tenue" style={{ marginTop: -4 }}>Cada OP creada desde una OT se documenta por ítem y área. La OP se crea desde el detalle de la OT («+ Crear OP de esta OT»).</p>
      <div className="segmentado pestañas" style={{ marginBottom: 10 }}>
        <button className={tab === 'curso' ? 'sel' : ''} onClick={() => setTab('curso')}>En documentación ({ordenes.filter((o) => !cerrada(o)).length})</button>
        <button className={tab === 'listas' ? 'sel' : ''} onClick={() => setTab('listas')}>Liberadas o cerradas ({ordenes.filter(cerrada).length})</button>
      </div>
      <Aviso>{error}</Aviso>
      {!filas.length ? <div className="vacio">{tab === 'curso' ? 'No hay OP en documentación.' : 'Aún no hay OP liberadas.'}</div> : (
        <div className="tabla-cont"><table className="tabla tabla-click">
          <thead><tr><th>OP</th><th>OT</th><th>Cliente · proyecto</th><th>Estado OP</th><th>Órdenes por área</th><th>Compromiso</th></tr></thead>
          <tbody>{filas.map((o) => {
            const ds = docsDe(o)
            return (
              <tr key={o.id} onClick={() => { window.location.hash = `#/diseno/op/${o.id}` }}>
                <td><b>{o.numero_provisional ? <span className="tenue">Por asignar</span> : o.numero}</b></td><td>{o.diseno_ot || <span className="tenue">—</span>}</td>
                <td>{o.cliente}<div className="tenue pequeño">{o.proyecto}</div></td>
                <td><Badge tone={o.estado === 'en_diseno' ? 'warn' : 'info'}>{ESTADO_OP[o.estado] || o.estado}</Badge></td>
                <td>{!ds.length ? <span className="tenue pequeño">Sin ítems todavía</span> : (
                  <span className="chips" style={{ marginTop: 0 }}>{ORDEN_ESTADOS.filter((e) => ds.some((x) => x.estado === e)).map((e) => (
                    <span key={e} className="pequeño"><EstadoDoc e={e} /> {ds.filter((x) => x.estado === e).length}</span>))}</span>
                )}</td>
                <td className="tenue">{fmtFecha(o.fecha_compromiso)}</td>
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
    </div>
  )
}

// ===================================================================================
// Tablet: documentación liberada de un ítem (solo lectura)
// ===================================================================================
export function DocsTablet({ itemId, areas, perfil }) {
  const [docs, setDocs] = useState([])
  const [abierto, setAbierto] = useState(null)
  const clave = areas.join('|')
  useEffect(() => {
    let vivo = true
    sb.from('op_documentos').select('id, area, version_liberada').eq('item_id', itemId).not('version_liberada', 'is', null).in('area', clave.split('|'))
      .then(({ data }) => { if (vivo) setDocs((data || []).sort((a, b) => ordenArea(a.area) - ordenArea(b.area))) })
    return () => { vivo = false }
  }, [itemId, clave])
  if (!docs.length) return null
  return (
    <div className="docs-tablet">
      {docs.map((x) => <button key={x.id} className="btn btn-grande btn-sec" onClick={() => setAbierto(x.id)}>📄 Ver documentación · {nombreArea(x.area)}</button>)}
      {abierto && <ModalDocumento docId={abierto} perfil={perfil} gestor={false} puedeOP={false} soloLectura onClose={() => setAbierto(null)} />}
    </div>
  )
}
