// ----- Inventario · Etapa 2: existencias, historial de precios y cotizaciones / OP del programa anterior -----
import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Badge, Cargando, Modal } from '../../ui.jsx'
import { leerTodo, sinTildes } from './util.js'

const pesos = (n) => (n === null || n === undefined || n === '' ? '' : '$' + Math.round(Number(n)).toLocaleString('es-CO'))
const cant = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString('es-CO', { maximumFractionDigits: 3 }))
const fechaTxt = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const pct = (v) => (v === null || v === undefined ? '' : `${cant(Math.abs(v) <= 1 ? v * 100 : v)} %`)
const MAX = 300

// =================== Existencias ===================
export function Existencias({ d }) {
  const [ex, setEx] = useState(null)
  const [error, setError] = useState('')
  const [buscar, setBuscar] = useState('')
  const [bod, setBod] = useState('')
  const [cat, setCat] = useState('')
  const [bajo, setBajo] = useState(false)
  const cargar = useCallback(async () => {
    try { setEx(await leerTodo('inv_existencias', 'material_id, bodega, cantidad', 'material_id', 'bodega')); setError('') } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['inv_movimientos'], 120000)
  const mat = useMemo(() => Object.fromEntries(d.materiales.map((m) => [m.id, m])), [d.materiales])
  const uni = useMemo(() => Object.fromEntries(d.unidades.map((u) => [u.codigo, u.nombre])), [d.unidades])
  const bodN = useMemo(() => Object.fromEntries(d.bodegas.map((b) => [b.codigo, b.nombre])), [d.bodegas])
  const categorias = useMemo(() => [...new Set(d.materiales.map((m) => m.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')), [d.materiales])
  if (!ex) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>

  const totalMat = ex.reduce((t, e) => ((t[e.material_id] = (t[e.material_id] || 0) + Number(e.cantidad)), t), {})
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean)
  let lista
  if (bajo) {
    // Materiales activos con mínimo definido cuya existencia total (todas las bodegas) está por debajo
    lista = d.materiales.filter((m) => m.activo && m.minimo > 0 && (totalMat[m.id] || 0) < m.minimo).map((m) => ({ material_id: m.id, bodega: null, cantidad: totalMat[m.id] || 0 }))
  } else lista = ex.filter((e) => !bod || e.bodega === bod)
  lista = lista.filter((e) => {
    const m = mat[e.material_id]
    return m && (!cat || m.categoria === cat) && palabras.every((p) => sinTildes(`${m.codigo} ${m.nombre}`).includes(p))
  }).sort((a, b) => mat[a.material_id].nombre.localeCompare(mat[b.material_id].nombre, 'es') || String(a.bodega).localeCompare(String(b.bodega)))
  const valor = lista.reduce((s, e) => s + Number(e.cantidad) * (Number(mat[e.material_id].costo_promedio) || 0), 0)
  return (
    <div>
      <div className="titulo-pagina"><h1>Existencias</h1></div>
      <p className="tenue" style={{ marginTop: -4 }}>Cantidades por bodega, valoradas al costo promedio ponderado (sin IVA).</p>
      <Aviso>{error}</Aviso>
      <div className="filtros">
        <input className="buscar" placeholder="Buscar código o material…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <select value={bod} onChange={(e) => setBod(e.target.value)} disabled={bajo}><option value="">Todas las bodegas</option>{d.bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}</select>
        <select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas las categorías</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select>
        <label className="check pequeño"><input type="checkbox" checked={bajo} onChange={(e) => setBajo(e.target.checked)} /> Solo bajo el mínimo</label>
      </div>
      <p><b>{lista.length}</b> {bajo ? 'materiales bajo el mínimo' : 'saldos'} · valor <b>{pesos(valor)}</b></p>
      {lista.length === 0 ? <div className="vacio">{ex.length ? 'Nada coincide con los filtros.' : 'Aún no hay existencias. Se cargan con el historial del programa anterior (Configuración → Inventario y cotización → Importar).'}</div> : (
        <>
          <table className="tabla">
            <thead><tr><th>Código</th><th>Material</th><th>{bajo ? 'Mínimo' : 'Bodega'}</th><th className="num">Cantidad</th><th>Unidad</th><th className="num">Costo promedio</th><th className="num">Valor</th></tr></thead>
            <tbody>{lista.slice(0, MAX).map((e) => {
              const m = mat[e.material_id]
              return (
                <tr key={e.material_id + (e.bodega || '')}>
                  <td className="pequeño">{m.codigo}</td><td><b>{m.nombre}</b></td>
                  <td className="pequeño">{bajo ? cant(m.minimo) : bodN[e.bodega] || e.bodega}</td>
                  <td className={'num' + (Number(e.cantidad) < 0 ? ' t-mal' : '')}>{cant(e.cantidad)}</td>
                  <td className="pequeño">{uni[m.unidad] || m.unidad}</td>
                  <td className="num">{pesos(m.costo_promedio)}</td><td className="num">{pesos(Number(e.cantidad) * (Number(m.costo_promedio) || 0))}</td>
                </tr>
              )
            })}</tbody>
          </table>
          {lista.length > MAX && <p className="tenue pequeño">Mostrando {MAX} de {lista.length}. Usa el buscador o los filtros para ver los demás.</p>}
        </>
      )}
    </div>
  )
}

// =================== En la ficha del material ===================
export function ExistenciasYPrecios({ material, d }) {
  const [x, setX] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([
      q(sb.from('inv_existencias').select('bodega, cantidad').eq('material_id', material.id)),
      q(sb.from('inv_precios').select('fecha, precio, cantidad, documento, tercero_id').eq('material_id', material.id).order('fecha', { ascending: false }).limit(15)),
    ]).then(([ex, pr]) => setX({ ex, pr })).catch((e) => setError(e.message))
  }, [material.id])
  const bodN = Object.fromEntries(d.bodegas.map((b) => [b.codigo, b.nombre]))
  const terN = Object.fromEntries(d.terceros.map((t) => [t.id, t.nombre]))
  if (error) return <Aviso>{error}</Aviso>
  if (!x) return <Cargando />
  const total = x.ex.reduce((s, e) => s + Number(e.cantidad), 0)
  return (
    <>
      <div className="bloque-sec">
        <h4>Existencias {x.ex.length > 0 && <span className="tenue pequeño">· total {cant(total)}{material.costo_promedio ? ` · ${pesos(total * material.costo_promedio)}` : ''}</span>}</h4>
        {x.ex.length === 0 ? <p className="tenue pequeño">Sin existencias.</p> : (
          <table className="tabla tabla-compacta"><tbody>{x.ex.map((e) => <tr key={e.bodega}><td>{bodN[e.bodega] || e.bodega}</td><td className="num">{cant(e.cantidad)}</td></tr>)}</tbody></table>
        )}
      </div>
      <div className="bloque-sec">
        <h4>Últimas compras</h4>
        {x.pr.length === 0 ? <p className="tenue pequeño">Sin compras registradas.</p> : (
          <table className="tabla tabla-compacta">
            <thead><tr><th>Fecha</th><th>Proveedor</th><th className="num">Cantidad</th><th className="num">Precio (sin IVA)</th><th>Documento</th></tr></thead>
            <tbody>{x.pr.map((p, i) => <tr key={i}><td>{fechaTxt(p.fecha)}</td><td>{terN[p.tercero_id] || ''}</td><td className="num">{cant(p.cantidad)}</td><td className="num">{pesos(p.precio)}</td><td className="pequeño">{p.documento}</td></tr>)}</tbody>
          </table>
        )}
      </div>
    </>
  )
}

// =================== Cotizaciones y OP del programa anterior ===================
export function Anteriores({ terceros }) {
  const [tab, setTab] = useState('cot')
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [buscar, setBuscar] = useState('')
  const [verCot, setVerCot] = useState(null)
  const [verOp, setVerOp] = useState(null)
  useEffect(() => {
    Promise.all([
      leerTodo('cot_anteriores', 'id, numero, version, fecha, nombre, cliente, tercero_id, op, activo', 'numero', 'version'),
      leerTodo('op_anteriores', 'id, numero, nombre, cliente, tercero_id, fecha_inicial, fecha_final, cotizacion_numero, cotizacion_version', 'numero', null),
    ]).then(([cot, op]) => setD({ cot: cot.reverse(), op: op.sort((a, b) => (parseInt(b.numero, 10) || 0) - (parseInt(a.numero, 10) || 0)) })).catch((e) => setError(e.message))
  }, [])
  const terN = useMemo(() => Object.fromEntries(terceros.map((t) => [t.id, t.nombre])), [terceros])
  if (!d) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>
  const cliente = (x) => terN[x.tercero_id] || x.cliente || ''
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean)
  const filtra = (x, extra) => palabras.every((p) => sinTildes(`${x.numero} ${x.nombre || ''} ${cliente(x)} ${extra}`).includes(p))
  const cots = d.cot.filter((c) => filtra(c, `op ${c.op || ''}`))
  const ops = d.op.filter((o) => filtra(o, `cot ${o.cotizacion_numero || ''}`))
  const abrirCot = (numero, version) => { const c = d.cot.find((x) => x.numero === Number(numero) && (!version || x.version === Number(version))); if (c) { setVerOp(null); setVerCot(c) } }
  const abrirOp = (numero) => { const o = d.op.find((x) => x.numero === String(numero)); if (o) { setVerCot(null); setVerOp(o) } }
  return (
    <div>
      <div className="titulo-pagina"><h1>Cotizaciones y OP anteriores</h1></div>
      <p className="tenue" style={{ marginTop: -4 }}>Lo que se hizo en el programa anterior, solo para consulta.</p>
      <div className="filtros">
        <div className="segmentado">{[['cot', `Cotizaciones (${d.cot.length})`], ['op', `OP (${d.op.length})`]].map(([k, t]) => <button key={k} className={tab === k ? 'sel' : ''} onClick={() => setTab(k)}>{t}</button>)}</div>
        <input className="buscar" placeholder="Buscar número, nombre o cliente…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
      </div>
      {tab === 'cot' && (cots.length === 0 ? <div className="vacio">{d.cot.length ? 'Nada coincide.' : 'Aún no se han importado las cotizaciones anteriores.'}</div> : <>
        <table className="tabla tabla-click">
          <thead><tr><th className="num">N.º</th><th>Fecha</th><th>Nombre</th><th>Cliente</th><th>OP</th></tr></thead>
          <tbody>{cots.slice(0, MAX).map((c) => (
            <tr key={c.id} onClick={() => setVerCot(c)} className={c.activo ? '' : 'omitida'}>
              <td className="num">{c.numero}{c.version > 1 && <span className="tenue"> v{c.version}</span>}</td><td className="pequeño">{fechaTxt(c.fecha)}</td>
              <td><b>{c.nombre}</b></td><td className="pequeño">{cliente(c)}</td><td>{c.op && <Badge tone="ok">OP {c.op}</Badge>}</td>
            </tr>
          ))}</tbody>
        </table>
        {cots.length > MAX && <p className="tenue pequeño">Mostrando {MAX} de {cots.length}. Usa el buscador para ver las demás.</p>}
      </>)}
      {tab === 'op' && (ops.length === 0 ? <div className="vacio">{d.op.length ? 'Nada coincide.' : 'Aún no se han importado las OP anteriores.'}</div> : <>
        <table className="tabla tabla-click">
          <thead><tr><th className="num">OP</th><th>Nombre</th><th>Cliente</th><th>Fechas</th><th>Cotización</th></tr></thead>
          <tbody>{ops.slice(0, MAX).map((o) => (
            <tr key={o.id} onClick={() => setVerOp(o)}>
              <td className="num"><b>{o.numero}</b></td><td>{o.nombre}</td><td className="pequeño">{cliente(o)}</td>
              <td className="pequeño">{fechaTxt(o.fecha_inicial)}{o.fecha_final && o.fecha_final !== o.fecha_inicial ? ` → ${fechaTxt(o.fecha_final)}` : ''}</td>
              <td className="pequeño">{o.cotizacion_numero ? `N.º ${o.cotizacion_numero}${o.cotizacion_version > 1 ? ' v' + o.cotizacion_version : ''}` : ''}</td>
            </tr>
          ))}</tbody>
        </table>
        {ops.length > MAX && <p className="tenue pequeño">Mostrando {MAX} de {ops.length}. Usa el buscador para ver las demás.</p>}
      </>)}
      {verCot && <DetalleCot c={verCot} cliente={cliente(verCot)} onClose={() => setVerCot(null)} onOp={abrirOp} />}
      {verOp && <DetalleOp o={verOp} cliente={cliente(verOp)} onClose={() => setVerOp(null)} onCot={abrirCot} />}
    </div>
  )
}

function DetalleCot({ c, cliente, onClose, onOp }) {
  const [x, setX] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    q(sb.from('cot_anteriores').select('*').eq('id', c.id).single()).then(setX).catch((e) => setError(e.message))
  }, [c.id])
  return (
    <Modal titulo={`Cotización ${c.numero}${c.version > 1 ? ' v' + c.version : ''} · ${c.nombre || ''}`} onClose={onClose} ancho={980}>
      <Aviso>{error}</Aviso>
      {!x ? !error && <Cargando /> : <>
        <p>
          <b>Cliente:</b> {cliente || '—'} · <b>Fecha:</b> {fechaTxt(x.fecha)}{x.vigencia ? ` · vigente hasta ${fechaTxt(x.vigencia)}` : ''}
          {x.op && <> · <button className="btn-link" onClick={() => onOp(x.op)}>OP {x.op}</button></>}
          {!x.activo && <> · <Badge tone="muted">Anulada</Badge></>}
        </p>
        {x.descripcion && <p className="tenue">{x.descripcion}</p>}
        {(x.diseno || x.transporte || x.instalacion) ? <p>{x.diseno ? <>Diseño {pesos(x.diseno)} · </> : null}{x.transporte ? <>Transporte {pesos(x.transporte)} · </> : null}{x.instalacion ? <>Instalación {pesos(x.instalacion)}</> : null}</p> : null}
        {(x.detalle || []).map((el, i) => (
          <div key={i} className="bloque-sec">
            <h4>{el.nombre} <span className="tenue pequeño">× {cant(el.cantidad)}</span></h4>
            {el.descripcion && <p className="tenue pequeño">{el.descripcion}</p>}
            {(el.areas || []).map((a, j) => {
              const mat = (a.materiales || []).reduce((s, m) => s + (m.cantidad || 0) * (m.precio || 0), 0)
              return (
                <div key={j} style={{ marginBottom: 8 }}>
                  <div className="pequeño"><b>{a.area}</b> · {cant(a.horas)} h × {pesos(a.valor_hora)} = {pesos((a.horas || 0) * (a.valor_hora || 0))} de mano de obra · CIF {cant(a.cif)} · desperdicio {pct(a.desperdicio)} · rentabilidad {pct(a.rentabilidad)} · materiales {pesos(mat)}</div>
                  {a.materiales?.length > 0 && (
                    <table className="tabla tabla-compacta">
                      <tbody>{a.materiales.map((m, k) => <tr key={k}><td className="pequeño">{m.codigo}</td><td>{m.nombre}</td><td className="num">{cant(m.cantidad)}</td><td className="num">{pesos(m.precio)}</td><td className="num">{pesos((m.cantidad || 0) * (m.precio || 0))}</td></tr>)}</tbody>
                    </table>
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </>}
    </Modal>
  )
}

function DetalleOp({ o, cliente, onClose, onCot }) {
  const [x, setX] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    q(sb.from('op_anteriores').select('*').eq('id', o.id).single()).then(setX).catch((e) => setError(e.message))
  }, [o.id])
  return (
    <Modal titulo={`OP ${o.numero} · ${o.nombre || ''}`} onClose={onClose} ancho={820}>
      <Aviso>{error}</Aviso>
      {!x ? !error && <Cargando /> : <>
        <p>
          <b>Cliente:</b> {cliente || '—'} · <b>Fechas:</b> {fechaTxt(x.fecha_inicial)}{x.fecha_final ? ` → ${fechaTxt(x.fecha_final)}` : ''}
          {x.cotizacion_numero ? <> · <button className="btn-link" onClick={() => onCot(x.cotizacion_numero, x.cotizacion_version)}>Cotización {x.cotizacion_numero}{x.cotizacion_version > 1 ? ' v' + x.cotizacion_version : ''}</button></> : null}
        </p>
        <table className="tabla">
          <thead><tr><th>Área</th><th>Descripción</th><th className="num">Cantidad</th><th>Origen</th></tr></thead>
          <tbody>{(x.areas || []).map((a, i) => (
            <tr key={i} className={a.activo === false ? 'omitida' : ''}><td><b>{a.area}</b></td><td className="pequeño" style={{ whiteSpace: 'pre-wrap' }}>{a.descripcion}</td><td className="num">{cant(a.cantidad)}</td><td className="pequeño">{a.proceso}</td></tr>
          ))}</tbody>
        </table>
      </>}
    </Modal>
  )
}
