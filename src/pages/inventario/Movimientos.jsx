// ----- Inventario · Etapa 3: documentos de inventario y kardex -----
// Entradas por factura, salidas a OP, devoluciones, traslados, consumo del área y ajustes.
// Todo se registra con la función inv_registrar (valida existencias y calcula el costo promedio en un solo paso).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Badge, Cargando, Modal } from '../../ui.jsx'
import { leerTodo, sinTildes } from './util.js'

const pesos = (n) => (n === null || n === undefined || n === '' || isNaN(n) ? '' : '$' + Math.round(Number(n)).toLocaleString('es-CO'))
const cant = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('es-CO', { maximumFractionDigits: 3 }))
const fechaTxt = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const hoy = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10)
const haceDias = (n) => new Date(Date.now() - 5 * 3600e3 - n * 864e5).toISOString().slice(0, 10)

export const TIPOS_DOC = {
  entrada: { nombre: 'Entrada', titulo: 'Entrada por factura', tono: 'ok', ayuda: 'Compra de un proveedor. Actualiza el último precio y el costo promedio.' },
  salida: { nombre: 'Salida', titulo: 'Salida a OP', tono: 'info', ayuda: 'Material que se entrega para una OP.' },
  devolucion: { nombre: 'Devolución', titulo: 'Devolución de OP', tono: 'muted', ayuda: 'Material que sobró de una OP y vuelve a la bodega.' },
  traslado: { nombre: 'Traslado', titulo: 'Traslado entre bodegas', tono: 'muted', ayuda: 'Pasa material de una bodega a otra.' },
  consumo: { nombre: 'Consumo', titulo: 'Consumo del área', tono: 'warn', ayuda: 'Material que usa un área sin OP (aseo, mantenimiento, insumos generales). Queda registrado.' },
  ajuste: { nombre: 'Ajuste', titulo: 'Ajuste de inventario', tono: 'bad', ayuda: 'Corrige diferencias del conteo físico. Cantidad positiva suma, negativa resta. Solo Administrador.' },
}

// =================== Lista de documentos ===================
export function Movimientos({ d, per, recargar }) {
  const [docs, setDocs] = useState(null)
  const [error, setError] = useState('')
  const [tipo, setTipo] = useState('')
  const [desde, setDesde] = useState(haceDias(30))
  const [hasta, setHasta] = useState(hoy())
  const [buscar, setBuscar] = useState('')
  const [nuevo, setNuevo] = useState(null)
  const [ver, setVer] = useState(null)
  const [ok, setOk] = useState('')
  const cargar = useCallback(async () => {
    try {
      let c = sb.from('inv_documentos').select('*').gte('fecha', desde).lte('fecha', hasta)
      if (tipo) c = c.eq('tipo', tipo)
      setDocs(await q(c.order('fecha', { ascending: false }).order('creado', { ascending: false }).limit(1000))); setError('')
    } catch (e) { setError(e.message) }
  }, [tipo, desde, hasta])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['inv_documentos'], 120000)
  const terN = useMemo(() => Object.fromEntries(d.terceros.map((t) => [t.id, t.nombre])), [d.terceros])
  const bodN = useMemo(() => Object.fromEntries(d.bodegas.map((b) => [b.codigo, b.nombre])), [d.bodegas])
  const puede = per.editaMateriales
  const tipos = Object.keys(TIPOS_DOC).filter((t) => t !== 'ajuste' || per.gestor)
  const detalle = (x) => x.tipo === 'entrada' ? `${terN[x.tercero_id] || ''} · factura ${x.factura || ''}`
    : x.tipo === 'traslado' ? `${bodN[x.bodega] || x.bodega} → ${bodN[x.bodega_destino] || x.bodega_destino}`
    : [x.op ? `OP ${x.op}` : '', bodN[x.bodega] || x.bodega, x.recibe ? `recibe ${x.recibe}` : '', x.tipo === 'consumo' || x.tipo === 'ajuste' ? x.nota : ''].filter(Boolean).join(' · ')
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean)
  const lista = (docs || []).filter((x) => palabras.every((p) => sinTildes(`${TIPOS_DOC[x.tipo].nombre} ${x.numero} ${detalle(x)} ${x.nota || ''}`).includes(p)))
  return (
    <div>
      <div className="titulo-pagina"><h1>Movimientos</h1></div>
      {puede && (
        <div className="acciones-izq" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {tipos.map((t) => <button key={t} className={t === 'entrada' ? 'btn' : 'btn btn-sec'} onClick={() => { setOk(''); setNuevo(t) }}>+ {TIPOS_DOC[t].titulo}</button>)}
        </div>
      )}
      <Aviso tipo="ok">{ok}</Aviso>
      <div className="filtros">
        <select value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="">Todos los tipos</option>{Object.entries(TIPOS_DOC).map(([k, v]) => <option key={k} value={k}>{v.titulo}</option>)}</select>
        <label className="pequeño">Desde <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label className="pequeño">Hasta <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <input className="buscar" placeholder="Buscar número, proveedor, factura, OP…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
      </div>
      <Aviso>{error}</Aviso>
      {!docs ? <Cargando /> : lista.length === 0 ? <div className="vacio">No hay documentos en ese periodo.</div> : (
        <table className="tabla tabla-click">
          <thead><tr><th>Documento</th><th>Fecha</th><th>Detalle</th><th className="num">Total</th><th></th></tr></thead>
          <tbody>{lista.map((x) => (
            <tr key={x.id} onClick={() => setVer(x)} className={x.anulado ? 'omitida' : ''}>
              <td><Badge tone={TIPOS_DOC[x.tipo].tono}>{TIPOS_DOC[x.tipo].nombre}</Badge> <b>{x.numero}</b></td>
              <td className="pequeño">{fechaTxt(x.fecha)}</td><td className="pequeño">{detalle(x)}</td>
              <td className="num">{x.tipo === 'entrada' ? pesos(x.total) : ''}</td>
              <td>{x.anulado && <Badge tone="bad">Anulado</Badge>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {nuevo && <FormDocumento tipo={nuevo} d={d} onClose={() => setNuevo(null)} onListo={(r) => { setNuevo(null); setOk(`${TIPOS_DOC[nuevo].titulo} N.º ${r.numero} registrada con ${r.lineas} material(es).`); cargar(); recargar?.() }} />}
      {ver && <VerDocumento doc={ver} d={d} per={per} detalle={detalle(ver)} onClose={() => setVer(null)} onCambio={() => { setVer(null); cargar(); recargar?.() }} />}
    </div>
  )
}

// =================== Formulario ===================
function FormDocumento({ tipo, d, onClose, onListo }) {
  const T = TIPOS_DOC[tipo]
  const bodActivas = d.bodegas.filter((b) => b.activo)
  const [f, setF] = useState({ fecha: hoy(), bodega: 'ALMACEN', bodega_destino: '', tercero_id: '', factura: '', op: '', recibe: '', nota: '' })
  const [lineas, setLineas] = useState([])
  const [ex, setEx] = useState({})          // material_id → { bodega → cantidad }
  const [ordenes, setOrdenes] = useState([])
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [buscaProv, setBuscaProv] = useState('')
  useEffect(() => {
    leerTodo('inv_existencias', 'material_id, bodega, cantidad', 'material_id', 'bodega').then((r) => {
      const m = {}; for (const e of r) (m[e.material_id] = m[e.material_id] || {})[e.bodega] = Number(e.cantidad); setEx(m)
    }).catch(() => {})
    if (tipo === 'salida' || tipo === 'devolucion') q(sb.from('ordenes').select('id, numero, cliente, proyecto, estado').neq('estado', 'anulada').order('creado', { ascending: false }).limit(500)).then(setOrdenes).catch(() => {})
  }, [tipo])
  const mat = useMemo(() => Object.fromEntries(d.materiales.map((m) => [m.id, m])), [d.materiales])
  const uni = useMemo(() => Object.fromEntries(d.unidades.map((u) => [u.codigo, u.nombre])), [d.unidades])
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const sale = ['salida', 'consumo', 'traslado'].includes(tipo)
  const saldo = (id) => ex[id]?.[f.bodega] || 0
  const orden = ordenes.find((o) => o.numero === f.op.trim())
  const prov = d.terceros.find((t) => t.id === f.tercero_id)
  const provs = buscaProv.trim() ? d.terceros.filter((t) => t.activo && t.es_proveedor && sinTildes(buscaProv).split(/\s+/).every((p) => sinTildes(`${t.nombre} ${t.documento || ''}`).includes(p))).slice(0, 8) : []

  const agregar = (m) => {
    if (lineas.some((l) => l.material_id === m.id)) return
    // Con el primer material, la bodega pasa a ser la habitual de ese material
    if (!lineas.length && m.bodega && bodActivas.some((x) => x.codigo === m.bodega) && m.bodega !== f.bodega_destino) setF((x) => ({ ...x, bodega: m.bodega }))
    setLineas([...lineas, { material_id: m.id, cantidad: '', precio: tipo === 'entrada' ? (m.precio_ultimo ?? '') : '', iva: m.iva ?? 19 }])
  }
  const setL = (i, k, v) => setLineas(lineas.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const subtotal = lineas.reduce((s, l) => s + (Number(l.cantidad) || 0) * (Number(l.precio) || 0), 0)
  const iva = lineas.reduce((s, l) => s + (Number(l.cantidad) || 0) * (Number(l.precio) || 0) * (Number(l.iva) || 0) / 100, 0)
  const valorCosto = lineas.reduce((s, l) => s + Math.abs(Number(l.cantidad) || 0) * (Number(mat[l.material_id]?.costo_promedio) || 0), 0)

  const guardar = async () => {
    setError('')
    if (!lineas.length) return setError('Agrega al menos un material.')
    for (const l of lineas) {
      const m = mat[l.material_id], c = Number(l.cantidad)
      if (!c || (tipo !== 'ajuste' && c < 0)) return setError(`Revisa la cantidad de ${m.nombre}.`)
      if ((sale || (tipo === 'ajuste' && c < 0)) && Math.abs(c) > saldo(l.material_id) + 1e-9) return setError(`No hay suficiente ${m.nombre} en la bodega: hay ${cant(saldo(l.material_id))}.`)
      if (tipo === 'entrada' && (l.precio === '' || Number(l.precio) < 0)) return setError(`Falta el precio de ${m.nombre}.`)
    }
    const doc = { ...f, tipo, orden_id: orden?.id || null, op: f.op.trim() }
    setEnviando(true)
    try {
      const r = await q(sb.rpc('inv_registrar', { doc, lineas: lineas.map((l) => ({ material_id: l.material_id, cantidad: Number(l.cantidad), precio: l.precio === '' ? null : Number(l.precio), iva: Number(l.iva) })) }))
      onListo(r)
    } catch (e) { setError(e.message) }
    setEnviando(false)
  }

  return (
    <Modal titulo={T.titulo} onClose={onClose} ancho={1000}>
      <p className="tenue pequeño" style={{ marginTop: 0 }}>{T.ayuda}</p>
      <div className="form">
        <div className="fila-form">
          <label>Fecha<input type="date" value={f.fecha} onChange={set('fecha')} max={hoy()} /></label>
          <label>{tipo === 'entrada' || tipo === 'devolucion' ? 'Bodega que recibe' : tipo === 'traslado' ? 'Bodega de origen' : tipo === 'ajuste' ? 'Bodega' : 'Bodega de la que sale'}
            <select value={f.bodega} onChange={set('bodega')}>{bodActivas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}</select></label>
          {tipo === 'traslado' && <label>Bodega destino<select value={f.bodega_destino} onChange={set('bodega_destino')}><option value="">—</option>{bodActivas.filter((b) => b.codigo !== f.bodega).map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}</select></label>}
          {tipo === 'entrada' && <label>N.º de factura<input value={f.factura} onChange={set('factura')} /></label>}
          {(tipo === 'salida' || tipo === 'devolucion') && (
            <label>OP<input value={f.op} onChange={set('op')} list="inv-ops" placeholder="Número de OP" style={{ width: 130 }} />
              <datalist id="inv-ops">{ordenes.map((o) => <option key={o.id} value={o.numero}>{o.proyecto} · {o.cliente}</option>)}</datalist>
              <span className="tenue pequeño">{orden ? `${orden.proyecto} · ${orden.cliente}` : f.op.trim() ? 'No está en el programa nuevo (se guarda el número)' : ''}</span>
            </label>
          )}
          {(tipo === 'salida' || tipo === 'consumo') && <label>Recibe<input value={f.recibe} onChange={set('recibe')} placeholder="Nombre" /></label>}
        </div>
        {tipo === 'entrada' && (
          <div className="fila-form" style={{ alignItems: 'flex-end' }}>
            <label className="crece">Proveedor
              {prov ? <span className="con-unidad"><b>{prov.nombre}</b> <button type="button" className="btn-link" onClick={() => setF({ ...f, tercero_id: '' })}>Cambiar</button></span>
                : <input value={buscaProv} onChange={(e) => setBuscaProv(e.target.value)} placeholder="Escribe para buscar el proveedor…" />}
            </label>
          </div>
        )}
        {tipo === 'entrada' && !prov && provs.length > 0 && <ul className="lista-simple">{provs.map((t) => <li key={t.id}><button type="button" className="btn-link" onClick={() => { setF({ ...f, tercero_id: t.id }); setBuscaProv('') }}>{t.nombre}</button> <span className="tenue pequeño">{t.documento}</span></li>)}</ul>}
        {(tipo === 'consumo' || tipo === 'ajuste' || tipo === 'devolucion' || tipo === 'traslado' || tipo === 'salida') && (
          <label>{tipo === 'consumo' ? 'Para qué se usa' : tipo === 'ajuste' ? 'Motivo del ajuste' : 'Nota'}<input value={f.nota} onChange={set('nota')} /></label>
        )}
      </div>

      <h4 style={{ marginBottom: 4 }}>Materiales</h4>
      <BuscarMaterial d={d} soloConSaldo={sale ? (id) => saldo(id) > 0 : null} onElegir={agregar} excluir={lineas.map((l) => l.material_id)} incluirServicios={tipo === 'entrada'} saldo={sale || tipo === 'ajuste' ? saldo : null} />
      {lineas.length > 0 && (
        <table className="tabla tabla-compacta" style={{ marginTop: 8 }}>
          <thead><tr><th>Material</th><th>Unidad</th>{tipo !== 'entrada' && <th className="num">En bodega</th>}<th className="num">Cantidad</th>
            {tipo === 'entrada' ? <><th className="num">Precio sin IVA</th><th className="num">IVA %</th><th className="num">Subtotal</th></> : <th className="num">Costo prom.</th>}<th></th></tr></thead>
          <tbody>{lineas.map((l, i) => {
            const m = mat[l.material_id], c = Number(l.cantidad) || 0
            const falta = (sale || (tipo === 'ajuste' && c < 0)) && Math.abs(c) > saldo(l.material_id) + 1e-9
            return (
              <tr key={l.material_id}>
                <td><span className="tenue pequeño">{m.codigo}</span> {m.nombre}</td><td className="pequeño">{uni[m.unidad] || m.unidad}</td>
                {tipo !== 'entrada' && <td className="num">{cant(saldo(l.material_id))}</td>}
                <td className="num"><input type="number" step="any" min={tipo === 'ajuste' ? undefined : 0} value={l.cantidad} onChange={(e) => setL(i, 'cantidad', e.target.value)} style={{ width: 90, borderColor: falta ? 'var(--mal, #b42318)' : undefined }} autoFocus={i === lineas.length - 1} /></td>
                {tipo === 'entrada' ? <>
                  <td className="num"><input type="number" step="any" min={0} value={l.precio} onChange={(e) => setL(i, 'precio', e.target.value)} style={{ width: 120 }} /></td>
                  <td className="num"><input type="number" step="any" min={0} value={l.iva} onChange={(e) => setL(i, 'iva', e.target.value)} style={{ width: 60 }} /></td>
                  <td className="num">{pesos(c * (Number(l.precio) || 0))}</td>
                </> : <td className="num">{pesos(m.costo_promedio)}</td>}
                <td><button type="button" className="btn-link" onClick={() => setLineas(lineas.filter((_, j) => j !== i))}>Quitar</button></td>
              </tr>
            )
          })}</tbody>
        </table>
      )}
      {lineas.length > 0 && (tipo === 'entrada'
        ? <p className="der">Subtotal {pesos(subtotal)} · IVA {pesos(iva)} · <b>Total {pesos(subtotal + iva)}</b></p>
        : <p className="der tenue">Valor al costo promedio: {pesos(valorCosto)}</p>)}
      <Aviso>{error}</Aviso>
      <div className="acciones">
        <button className="btn" onClick={guardar} disabled={enviando}>{enviando ? 'Registrando…' : 'Registrar'}</button>
        <button className="btn btn-sec" onClick={onClose}>Cancelar</button>
      </div>
    </Modal>
  )
}

// Buscador de materiales por código o nombre
function BuscarMaterial({ d, onElegir, excluir, soloConSaldo, incluirServicios, saldo }) {
  const [t, setT] = useState('')
  const palabras = sinTildes(t).split(/\s+/).filter(Boolean)
  const lista = palabras.length ? d.materiales.filter((m) => m.activo && (incluirServicios || !m.es_servicio) && !excluir.includes(m.id)
    && palabras.every((p) => sinTildes(`${m.codigo} ${m.nombre}`).includes(p))).slice(0, 12) : []
  return (
    <div>
      <input className="buscar" style={{ width: '100%' }} value={t} onChange={(e) => setT(e.target.value)} placeholder="Escribe código o nombre del material para agregarlo…"
        onKeyDown={(e) => { if (e.key === 'Enter' && lista[0]) { e.preventDefault(); onElegir(lista[0]); setT('') } }} />
      {lista.length > 0 && <ul className="lista-simple">{lista.map((m) => {
        const sin = soloConSaldo && !soloConSaldo(m.id)
        return (
          <li key={m.id} style={sin ? { opacity: 0.55 } : null}>
            <button type="button" className="btn-link" onClick={() => { onElegir(m); setT('') }}>{m.codigo} · {m.nombre}</button>
            {saldo && <span className="tenue pequeño"> — en bodega: {cant(saldo(m.id))}</span>}
          </li>
        )
      })}</ul>}
    </div>
  )
}

// =================== Detalle de un documento ===================
function VerDocumento({ doc, d, per, detalle, onClose, onCambio }) {
  const [mv, setMv] = useState(null)
  const [error, setError] = useState('')
  const [motivo, setMotivo] = useState(null)
  const T = TIPOS_DOC[doc.tipo]
  useEffect(() => {
    q(sb.from('inv_movimientos').select('*').eq('documento_id', doc.id).order('creado')).then(setMv).catch((e) => setError(e.message))
  }, [doc.id])
  const mat = Object.fromEntries(d.materiales.map((m) => [m.id, m]))
  const bodN = Object.fromEntries(d.bodegas.map((b) => [b.codigo, b.nombre]))
  const anular = async () => {
    setError('')
    try { await q(sb.rpc('inv_anular', { p_doc: doc.id, p_motivo: motivo })); onCambio() } catch (e) { setError(e.message) }
  }
  const propios = (mv || []).filter((m) => m.origen !== 'anulacion')
  const anul = (mv || []).filter((m) => m.origen === 'anulacion')
  return (
    <Modal titulo={`${T.titulo} N.º ${doc.numero}`} onClose={onClose} ancho={900}>
      <p><b>{fechaTxt(doc.fecha)}</b> · {detalle}{doc.nota && doc.tipo !== 'consumo' && doc.tipo !== 'ajuste' ? ` · ${doc.nota}` : ''}</p>
      {doc.anulado && <Aviso>Anulado el {new Date(doc.anulado_en).toLocaleDateString('es-CO')}: {doc.motivo_anulacion}</Aviso>}
      {!mv ? <Cargando /> : (
        <table className="tabla tabla-compacta">
          <thead><tr><th>Material</th><th>Bodega</th><th className="num">Cantidad</th><th className="num">{doc.tipo === 'entrada' ? 'Precio sin IVA' : 'Costo unit.'}</th><th className="num">Valor</th></tr></thead>
          <tbody>{propios.map((m) => (
            <tr key={m.id}><td><span className="tenue pequeño">{mat[m.material_id]?.codigo}</span> {mat[m.material_id]?.nombre}</td><td className="pequeño">{bodN[m.bodega] || m.bodega}</td>
              <td className="num">{cant(m.cantidad)}</td><td className="num">{pesos(m.costo_unitario)}</td><td className="num">{pesos(Math.abs(m.cantidad) * (m.costo_unitario || 0))}</td></tr>
          ))}</tbody>
        </table>
      )}
      {doc.tipo === 'entrada' && <p className="der">Subtotal {pesos(doc.subtotal)} · IVA {pesos(doc.iva)} · <b>Total {pesos(doc.total)}</b></p>}
      {anul.length > 0 && <p className="tenue pequeño">{anul.length} movimiento(s) de anulación registrados.</p>}
      <Aviso>{error}</Aviso>
      <div className="acciones">
        {per.gestor && !doc.anulado && motivo === null && <button className="btn btn-sec" onClick={() => setMotivo('')}>Anular documento</button>}
        <button className="btn btn-sec" onClick={onClose}>Cerrar</button>
      </div>
      {motivo !== null && (
        <div className="form">
          <label>Motivo de la anulación<input value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus /></label>
          <p className="tenue pequeño">Se crean los movimientos contrarios; el documento queda en la lista marcado como anulado.</p>
          <div className="acciones"><button className="btn" disabled={!motivo.trim()} onClick={anular}>Confirmar anulación</button><button className="btn btn-sec" onClick={() => setMotivo(null)}>Cancelar</button></div>
        </div>
      )}
    </Modal>
  )
}

// =================== Kardex de un material ===================
export function Kardex({ material, d, onClose }) {
  const [mv, setMv] = useState(null)
  const [error, setError] = useState('')
  const [bod, setBod] = useState('')
  useEffect(() => {
    // Solo los de este material, por páginas de 1000
    ;(async () => {
      const filas = []
      for (let i = 0; ; i += 1000) {
        const p = await q(sb.from('inv_movimientos').select('id, fecha, tipo, bodega, cantidad, costo_unitario, documento, op, tercero_id, nota, origen, creado')
          .eq('material_id', material.id).order('fecha').order('creado').order('id').range(i, i + 999))
        filas.push(...p)
        if (p.length < 1000) return filas
      }
    })().then(setMv).catch((e) => setError(e.message))
  }, [material.id])
  const bodN = Object.fromEntries(d.bodegas.map((b) => [b.codigo, b.nombre]))
  const terN = Object.fromEntries(d.terceros.map((t) => [t.id, t.nombre]))
  let saldo = 0
  const filas = (mv || []).filter((m) => !bod || m.bodega === bod).map((m) => ({ ...m, saldo: (saldo += Number(m.cantidad)) }))
  const bodegas = [...new Set((mv || []).map((m) => m.bodega))]
  return (
    <Modal titulo={`Kardex · ${material.codigo} ${material.nombre}`} onClose={onClose} ancho={1000}>
      <div className="filtros"><select value={bod} onChange={(e) => setBod(e.target.value)}><option value="">Todas las bodegas</option>{bodegas.map((b) => <option key={b} value={b}>{bodN[b] || b}</option>)}</select></div>
      <Aviso>{error}</Aviso>
      {!mv ? <Cargando /> : filas.length === 0 ? <p className="tenue">Sin movimientos.</p> : (
        <table className="tabla tabla-compacta">
          <thead><tr><th>Fecha</th><th>Movimiento</th><th>Bodega</th><th>Detalle</th><th className="num">Entra</th><th className="num">Sale</th><th className="num">Saldo</th><th className="num">Costo unit.</th></tr></thead>
          <tbody>{filas.slice().reverse().map((m) => (
            <tr key={m.id} className={m.origen === 'anulacion' ? 'omitida' : ''}>
              <td className="pequeño">{fechaTxt(m.fecha)}</td>
              <td className="pequeño">{m.tipo === 'saldo_inicial' ? 'Saldo inicial' : m.documento || TIPOS_DOC[m.tipo]?.nombre}</td>
              <td className="pequeño">{bodN[m.bodega] || m.bodega}</td>
              <td className="pequeño">{[m.op ? `OP ${m.op}` : '', terN[m.tercero_id] || '', m.nota || ''].filter(Boolean).join(' · ')}</td>
              <td className="num">{m.cantidad > 0 ? cant(m.cantidad) : ''}</td><td className="num">{m.cantidad < 0 ? cant(-m.cantidad) : ''}</td>
              <td className="num"><b>{cant(m.saldo)}</b></td><td className="num">{pesos(m.costo_unitario)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p className="tenue pequeño">Del más reciente al más antiguo. El saldo es el acumulado {bod ? 'de la bodega elegida' : 'de todas las bodegas'}.</p>
    </Modal>
  )
}
