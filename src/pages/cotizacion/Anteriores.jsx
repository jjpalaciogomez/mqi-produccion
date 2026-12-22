// ----- Cotizaciones y OP del programa anterior (solo consulta) -----
// Cotizaciones anteriores: módulo Cotizaciones. OP anteriores: Tablero de planta → pestaña "Programa anterior".
import { useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { Aviso, Badge, Cargando, Modal } from '../../ui.jsx'
import { leerTodo, sinTildes } from '../inventario/util.js'

const pesos = (n) => (n === null || n === undefined || n === '' ? '' : '$' + Math.round(Number(n)).toLocaleString('es-CO'))
const cant = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString('es-CO', { maximumFractionDigits: 3 }))
const fechaTxt = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const pct = (v) => (v === null || v === undefined ? '' : `${cant(Math.abs(v) <= 1 ? v * 100 : v)} %`)
const MAX = 300
// Cliente: el tercero enlazado; si no, el texto que traía el programa anterior (un código numérico suelto no dice nada)
const nombreCliente = (terN, x) => terN[x.tercero_id] || (x.cliente && !/^\d+$/.test(x.cliente) ? x.cliente : '')
export const VE_COTIZACIONES = ['admin', 'direccion', 'comercial']

// Nombres de terceros (para mostrar el cliente cuando quedó enlazado a la base de terceros)
function useNombresTerceros() {
  const [n, setN] = useState({})
  useEffect(() => { leerTodo('terceros', 'id, nombre').then((t) => setN(Object.fromEntries(t.map((x) => [x.id, x.nombre])))).catch(() => {}) }, [])
  return n
}
const filtrar = (lista, buscar, texto) => {
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean)
  return lista.filter((x) => palabras.every((p) => sinTildes(texto(x)).includes(p)))
}

// =================== Módulo Cotizaciones → Cotizaciones anteriores ===================
export function CotizacionesAnteriores() {
  const [lista, setLista] = useState(null)
  const [error, setError] = useState('')
  const [buscar, setBuscar] = useState('')
  const [ver, setVer] = useState(null)   // { numero, version }
  const [verOp, setVerOp] = useState(null)
  const terN = useNombresTerceros()
  useEffect(() => {
    leerTodo('cot_anteriores', 'id, numero, version, fecha, nombre, cliente, tercero_id, op, activo', 'numero', 'version').then((c) => setLista(c.reverse())).catch((e) => setError(e.message))
  }, [])
  if (!lista) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>
  const cliente = (x) => nombreCliente(terN, x)
  const cots = filtrar(lista, buscar, (c) => `${c.numero} ${c.nombre || ''} ${cliente(c)} op ${c.op || ''}`)
  return (
    <div className="pagos">
      <div className="titulo-pagina"><h1>Cotizaciones anteriores</h1></div>
      <p className="tenue" style={{ marginTop: -4 }}>Las {lista.length} cotizaciones del programa anterior, solo para consulta.</p>
      <div className="filtros"><input className="buscar" placeholder="Buscar número, nombre, cliente u OP…" value={buscar} onChange={(e) => setBuscar(e.target.value)} /></div>
      {cots.length === 0 ? <div className="vacio">{lista.length ? 'Nada coincide.' : 'Aún no se han importado las cotizaciones anteriores (Configuración → Inventario y cotización → Importar).'}</div> : <>
        <table className="tabla tabla-click">
          <thead><tr><th className="num">N.º</th><th>Fecha</th><th>Nombre</th><th>Cliente</th><th>OP</th></tr></thead>
          <tbody>{cots.slice(0, MAX).map((c) => (
            <tr key={c.id} onClick={() => setVer(c)} className={c.activo ? '' : 'omitida'}>
              <td className="num">{c.numero}{c.version > 1 && <span className="tenue"> v{c.version}</span>}</td><td className="pequeño">{fechaTxt(c.fecha)}</td>
              <td><b>{c.nombre}</b></td><td className="pequeño">{cliente(c)}</td><td>{c.op && <Badge tone="ok">OP {c.op}</Badge>}</td>
            </tr>
          ))}</tbody>
        </table>
        {cots.length > MAX && <p className="tenue pequeño">Mostrando {MAX} de {cots.length}. Usa el buscador para ver las demás.</p>}
      </>}
      {ver && <DetalleCot numero={ver.numero} version={ver.version} terN={terN} onClose={() => setVer(null)} onOp={(n) => { setVer(null); setVerOp(n) }} />}
      {verOp && <DetalleOp numero={verOp} terN={terN} onClose={() => setVerOp(null)} onCot={(n, v) => { setVerOp(null); setVer({ numero: n, version: v }) }} />}
    </div>
  )
}

// =================== Tablero de planta → Programa anterior ===================
export function OpAnteriores({ buscar, rol }) {
  const [lista, setLista] = useState(null)
  const [error, setError] = useState('')
  const [ver, setVer] = useState(null)
  const [verCot, setVerCot] = useState(null)
  const terN = useNombresTerceros()
  const veCot = VE_COTIZACIONES.includes(rol)
  useEffect(() => {
    leerTodo('op_anteriores', 'id, numero, nombre, cliente, tercero_id, fecha_inicial, fecha_final, cotizacion_numero, cotizacion_version', 'numero', null)
      .then((o) => setLista(o.sort((a, b) => (parseInt(b.numero, 10) || 0) - (parseInt(a.numero, 10) || 0)))).catch((e) => setError(e.message))
  }, [])
  const cliente = (x) => nombreCliente(terN, x)
  const ops = useMemo(() => (lista ? filtrar(lista, buscar, (o) => `${o.numero} ${o.nombre || ''} ${cliente(o)} cot ${o.cotizacion_numero || ''}`) : []), [lista, buscar, terN]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!lista) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>
  return (
    <div>
      <p className="tenue pequeño">Las {lista.length} OP del programa anterior, solo para consulta.</p>
      {ops.length === 0 ? <div className="vacio">{lista.length ? 'Nada coincide con la búsqueda.' : 'Aún no se han importado las OP del programa anterior.'}</div> : <>
        <div className="tabla-cont">
          <table className="tabla tabla-click">
            <thead><tr><th>OP</th><th>Proyecto / cliente</th><th>Fechas</th><th>Cotización</th></tr></thead>
            <tbody>{ops.slice(0, MAX).map((o) => (
              <tr key={o.id} onClick={() => setVer(o.numero)}>
                <td><b>{o.numero}</b></td><td><b>{o.nombre}</b><div className="tenue pequeño">{cliente(o)}</div></td>
                <td className="pequeño">{fechaTxt(o.fecha_inicial)}{o.fecha_final && o.fecha_final !== o.fecha_inicial ? ` → ${fechaTxt(o.fecha_final)}` : ''}</td>
                <td className="pequeño">{o.cotizacion_numero ? `N.º ${o.cotizacion_numero}${o.cotizacion_version > 1 ? ' v' + o.cotizacion_version : ''}` : ''}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {ops.length > MAX && <p className="tenue pequeño">Mostrando {MAX} de {ops.length}. Usa el buscador para ver las demás.</p>}
      </>}
      {ver && <DetalleOp numero={ver} terN={terN} onClose={() => setVer(null)} onCot={veCot ? (n, v) => { setVer(null); setVerCot({ numero: n, version: v }) } : null} />}
      {verCot && <DetalleCot numero={verCot.numero} version={verCot.version} terN={terN} onClose={() => setVerCot(null)} onOp={(n) => { setVerCot(null); setVer(n) }} />}
    </div>
  )
}

function DetalleCot({ numero, version, terN, onClose, onOp }) {
  const [x, setX] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let c = sb.from('cot_anteriores').select('*').eq('numero', numero)
    if (version) c = c.eq('version', version)
    q(c.order('version', { ascending: false }).limit(1)).then(([r]) => (r ? setX(r) : setError(`No se encontró la cotización ${numero}.`))).catch((e) => setError(e.message))
  }, [numero, version])
  return (
    <Modal titulo={`Cotización ${numero}${version > 1 ? ' v' + version : ''}${x?.nombre ? ' · ' + x.nombre : ''}`} onClose={onClose} ancho={980}>
      <Aviso>{error}</Aviso>
      {!x ? !error && <Cargando /> : <>
        <p>
          <b>Cliente:</b> {nombreCliente(terN, x) || '—'} · <b>Fecha:</b> {fechaTxt(x.fecha)}{x.vigencia ? ` · vigente hasta ${fechaTxt(x.vigencia)}` : ''}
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

function DetalleOp({ numero, terN, onClose, onCot }) {
  const [x, setX] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    q(sb.from('op_anteriores').select('*').eq('numero', String(numero)).limit(1)).then(([r]) => (r ? setX(r) : setError(`No se encontró la OP ${numero} en el programa anterior.`))).catch((e) => setError(e.message))
  }, [numero])
  return (
    <Modal titulo={`OP ${numero}${x?.nombre ? ' · ' + x.nombre : ''}`} onClose={onClose} ancho={820}>
      <Aviso>{error}</Aviso>
      {!x ? !error && <Cargando /> : <>
        <p>
          <b>Cliente:</b> {nombreCliente(terN, x) || '—'} · <b>Fechas:</b> {fechaTxt(x.fecha_inicial)}{x.fecha_final ? ` → ${fechaTxt(x.fecha_final)}` : ''}
          {x.cotizacion_numero ? <> · {onCot
            ? <button className="btn-link" onClick={() => onCot(x.cotizacion_numero, x.cotizacion_version)}>Cotización {x.cotizacion_numero}{x.cotizacion_version > 1 ? ' v' + x.cotizacion_version : ''}</button>
            : <>Cotización {x.cotizacion_numero}</>}</> : null}
        </p>
        <table className="tabla">
          <thead><tr><th>Área</th><th>Descripción</th><th className="num">Cantidad</th></tr></thead>
          <tbody>{(x.areas || []).map((a, i) => (
            <tr key={i} className={a.activo === false ? 'omitida' : ''}><td><b>{a.area}</b></td><td className="pequeño" style={{ whiteSpace: 'pre-wrap' }}>{a.descripcion}</td><td className="num">{cant(a.cantidad)}</td></tr>
          ))}</tbody>
        </table>
      </>}
    </Modal>
  )
}
