// ----- OP del programa anterior (solo consulta): Tablero de planta → Terminadas → "Ver también las del programa anterior" -----
// Las cotizaciones del programa anterior se ven en el módulo Cotizaciones, con el mismo editor de las nuevas (ruta /cotizaciones/ant-N-V).
import { useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { Aviso, Cargando, Modal } from '../../ui.jsx'
import { leerTodo, sinTildes } from '../inventario/util.js'

const cant = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString('es-CO', { maximumFractionDigits: 3 }))
const fechaTxt = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const MAX = 300
// Cliente: el tercero enlazado; si no, el texto que traía el programa anterior (un código numérico suelto no dice nada)
const nombreCliente = (terN, x) => terN[x.tercero_id] || (x.cliente && !/^\d+$/.test(x.cliente) ? x.cliente : '')
export const VE_COTIZACIONES = ['admin', 'direccion', 'comercial']
const abrirCot = (n, v) => { window.location.hash = `/cotizaciones/ant-${n}${v ? '-' + v : ''}` }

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

// =================== Tablero de planta → Programa anterior ===================
export function OpAnteriores({ buscar, rol }) {
  const [lista, setLista] = useState(null)
  const [error, setError] = useState('')
  const [ver, setVer] = useState(null)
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
      {ver && <DetalleOp numero={ver} terN={terN} onClose={() => setVer(null)} onCot={veCot ? abrirCot : null} />}
    </div>
  )
}

export function DetalleOp({ numero, terN, onClose, onCot }) {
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
