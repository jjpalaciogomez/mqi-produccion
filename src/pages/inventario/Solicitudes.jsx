// ----- Etapa 6 · Solicitudes de material (desde la tablet) -----
// Adicionales por aprobar (Administrador) · Por entregar (almacenista: confirma lo que entrega del Almacén y
// solo entonces baja el inventario, como Salida a la OP) · Historial.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Badge, Cargando, Modal } from '../../ui.jsx'
import { estadoLinea } from '../op/MaterialesTablet.jsx'

const num = (v) => (Number(v) || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 })
const pesos = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CO')
const aNum = (s) => { const n = Number(String(s ?? '').replace(',', '.')); return isFinite(n) ? n : NaN }
const cuando = (t) => new Date(t).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const nomArea = (a) => ({ INSTALACION: 'Instalación' }[a] || (a || '').charAt(0) + (a || '').slice(1).toLowerCase())

export function Solicitudes({ per }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState(''), [ok, setOk] = useState('')
  const [rechazo, setRechazo] = useState(null)
  const [verHist, setVerHist] = useState(false)
  const cargar = useCallback(async () => {
    try {
      const desde = new Date(Date.now() - 30 * 864e5).toISOString()
      const lineas = await q(sb.from('inv_solicitud_lineas').select('*').or(`estado.eq.pendiente,creado.gte.${desde}`).order('creado').limit(2000))
      const idsSol = [...new Set(lineas.map((l) => l.solicitud_id))], idsOrd = [...new Set(lineas.map((l) => l.orden_id))], idsMat = [...new Set(lineas.map((l) => l.material_id))]
      const [sols, ords, ex] = await Promise.all([
        idsSol.length ? q(sb.from('inv_solicitudes').select('*').in('id', idsSol)) : [],
        idsOrd.length ? q(sb.from('ordenes').select('id, numero, proyecto, cliente').in('id', idsOrd)) : [],
        idsMat.length ? q(sb.from('inv_existencias').select('material_id, cantidad').eq('bodega', 'ALMACEN').in('material_id', idsMat)) : [],
      ])
      const stock = {}; ex.forEach((e) => { stock[e.material_id] = (stock[e.material_id] || 0) + Number(e.cantidad) })
      setD({ lineas, sols: Object.fromEntries(sols.map((s) => [s.id, s])), ords: Object.fromEntries(ords.map((o) => [o.id, o])), stock }); setError('')
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['inv_solicitud_lineas', 'inv_solicitudes'], 30000)

  const grupos = useMemo(() => {
    if (!d) return { adic: [], entregar: [], hist: [] }
    const adic = d.lineas.filter((l) => l.aprobacion === 'pendiente' && l.estado === 'pendiente')
    const porSol = {}
    d.lineas.filter((l) => l.estado === 'pendiente' && l.aprobacion !== 'pendiente').forEach((l) => { (porSol[l.solicitud_id] ||= []).push(l) })
    const entregar = Object.entries(porSol).map(([id, ls]) => ({ sol: d.sols[id] || { id }, lineas: ls })).sort((a, b) => String(a.sol.creado).localeCompare(String(b.sol.creado)))
    const hist = d.lineas.filter((l) => l.estado !== 'pendiente').reverse()
    return { adic, entregar, hist }
  }, [d])

  const resolver = async (l, aprobar, nota) => {
    setError(''); setOk('')
    try {
      await q(sb.rpc('inv_resolver_adicional', { p_linea: l.id, p_aprobar: aprobar, p_nota: nota || null }))
      setOk(aprobar ? `Adicional aprobado: ${l.nombre}. Ya puede entregarse.` : `Adicional rechazado: ${l.nombre}.`); setRechazo(null); cargar()
    } catch (e) { setError(e.message) }
  }

  if (!d) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>
  const op = (id) => d.ords[id] || {}
  const sol = (id) => d.sols[id] || {}
  return (
    <div>
      <p className="tenue">Lo que piden los operarios desde la tablet para sus OP. Lo autorizado en la cotización llega directo; lo que se pasa o no estaba es <b>adicional</b> y lo aprueba el Administrador (queda medido como costo de error de cotización). El inventario baja solo cuando el almacenista confirma la entrega (sale del Almacén). Las devoluciones se registran en Movimientos → Devolución.</p>
      <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>

      <h3>Adicionales por aprobar {grupos.adic.length > 0 && <Badge tone="warn">{grupos.adic.length}</Badge>}</h3>
      {!grupos.adic.length ? <p className="tenue">No hay adicionales esperando.</p> : (
        <div className="tabla-cont"><table className="tabla tabla-compacta">
          <thead><tr><th>Pedido</th><th>OP</th><th>Área · ítem</th><th>Material</th><th className="num">Cantidad</th><th className="num">Costo estimado</th><th>Motivo</th><th></th></tr></thead>
          <tbody>{grupos.adic.map((l) => (
            <tr key={l.id}><td>{cuando(l.creado)}<div className="tenue pequeño">{sol(l.solicitud_id).persona_nombre}</div></td>
              <td><a href={'#/op/' + l.orden_id}>OP {op(l.orden_id).numero}</a><div className="tenue pequeño">{op(l.orden_id).proyecto}</div></td>
              <td>{nomArea(l.area)} · {l.item_numero == null ? 'instalación' : 'ítem ' + l.item_numero}</td>
              <td>{l.nombre}<div className="tenue pequeño">{l.codigo}</div></td><td className="num">{num(l.cantidad)} {l.unidad}</td>
              <td className="num">{l.costo_unitario ? pesos(l.cantidad * l.costo_unitario) : '—'}</td><td>{l.motivo}</td>
              <td className="nowrap">{per.gestor
                ? <><button className="btn btn-ok btn-sm" onClick={() => resolver(l, true)}>Aprobar</button> <button className="btn btn-sec btn-sm" onClick={() => setRechazo({ l, nota: '' })}>Rechazar</button></>
                : <span className="tenue pequeño">Espera al Administrador</span>}</td></tr>))}</tbody>
        </table></div>)}

      <h3 style={{ marginTop: 22 }}>Por entregar {grupos.entregar.length > 0 && <Badge tone="info">{grupos.entregar.length}</Badge>}</h3>
      {!grupos.entregar.length ? <p className="tenue">No hay solicitudes pendientes de entrega.</p>
        : grupos.entregar.map((g) => <Entrega key={g.sol.id} g={g} op={op(g.lineas[0].orden_id)} stock={d.stock} puede={per.editaMateriales}
          onHecho={(t) => { setOk(t); cargar() }} onError={setError} />)}

      <h3 style={{ marginTop: 22 }}><button className="btn-link" onClick={() => setVerHist(!verHist)}>{verHist ? '▾' : '▸'} Historial de los últimos 30 días ({grupos.hist.length})</button></h3>
      {verHist && <div className="tabla-cont"><table className="tabla tabla-compacta">
        <thead><tr><th>Pedido</th><th>N.º</th><th>OP</th><th>Área · ítem</th><th>Material</th><th className="num">Pedido</th><th className="num">Entregado</th><th>Estado</th></tr></thead>
        <tbody>{grupos.hist.map((l) => { const e = estadoLinea(l); return (
          <tr key={l.id}><td>{cuando(l.creado)}<div className="tenue pequeño">{sol(l.solicitud_id).persona_nombre}</div></td><td>{sol(l.solicitud_id).numero}</td>
            <td>OP {op(l.orden_id).numero}</td><td>{nomArea(l.area)} · {l.item_numero == null ? 'instalación' : 'ítem ' + l.item_numero}</td>
            <td>{l.nombre}{l.adicional && <span className="tenue pequeño"> · adicional</span>}</td><td className="num">{num(l.cantidad)} {l.unidad}</td><td className="num">{num(l.entregada)}</td>
            <td><Badge tone={e.tono}>{e.txt}</Badge>{l.nota_aprobacion && <div className="tenue pequeño">{l.nota_aprobacion}</div>}</td></tr>) })}</tbody>
      </table></div>}

      {rechazo && <Modal titulo="Rechazar adicional" onClose={() => setRechazo(null)} ancho={520}>
        <p>{rechazo.l.nombre} · {num(rechazo.l.cantidad)} {rechazo.l.unidad} para la OP {op(rechazo.l.orden_id).numero}</p>
        <label>¿Por qué se rechaza? (lo ve el operario)<input autoFocus value={rechazo.nota} onChange={(e) => setRechazo({ ...rechazo, nota: e.target.value })} /></label>
        <div className="acciones"><button className="btn btn-sec" onClick={() => setRechazo(null)}>Cancelar</button><button className="btn btn-peligro" onClick={() => resolver(rechazo.l, false, rechazo.nota)}>Rechazar</button></div>
      </Modal>}
    </div>
  )
}

function Entrega({ g, op, stock, puede, onHecho, onError }) {
  const inicial = () => Object.fromEntries(g.lineas.map((l) => {
    const falta = Number(l.cantidad) - Number(l.entregada)
    return [l.id, { cant: String(Math.max(0, Math.min(falta, stock[l.material_id] || 0))), cerrar: false }]
  }))
  const [v, setV] = useState(inicial)
  const [enviando, setEnviando] = useState(false)
  useEffect(() => { setV(inicial()) }, [g.lineas.map((l) => l.id + l.entregada).join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const confirmar = async () => {
    onError('')
    const lineas = []
    for (const l of g.lineas) {
      const x = v[l.id]; const n = x.cant === '' ? 0 : aNum(x.cant)
      if (!(n >= 0)) { onError(`Revisa la cantidad de ${l.nombre}.`); return }
      if (n > 0 || x.cerrar) lineas.push({ linea_id: l.id, cantidad: n, cerrar: x.cerrar })
    }
    if (!lineas.length) { onError('Escribe cuánto entregas o marca "No se entrega lo que falta".'); return }
    setEnviando(true)
    try {
      const r = await q(sb.rpc('inv_entregar', { p_lineas: lineas, p_recibe: g.sol.persona_nombre || null }))
      onHecho(r.salidas?.length ? `Entrega confirmada: Salida N.º ${r.salidas.join(', ')} a la OP ${op.numero}.` : 'Solicitud cerrada.')
    } catch (e) { onError(e.message) } finally { setEnviando(false) }
  }
  return (
    <div className="sol-tarjeta">
      <div className="sol-cab"><span><b>Solicitud N.º {g.sol.numero}</b> · <a href={'#/op/' + op.id}>OP {op.numero}</a> {op.proyecto} · {nomArea(g.sol.area)}</span>
        <span className="tenue">Pidió {g.sol.persona_nombre} · {g.sol.creado ? cuando(g.sol.creado) : ''}{g.sol.nota ? ` · “${g.sol.nota}”` : ''}</span></div>
      <table className="tabla tabla-compacta">
        <thead><tr><th>Material</th><th>Ítem</th><th className="num">Pedido</th><th className="num">Ya entregado</th><th className="num">En Almacén</th><th>Entregar</th><th>No se entrega lo que falta</th></tr></thead>
        <tbody>{g.lineas.map((l) => {
          const falta = Number(l.cantidad) - Number(l.entregada), hay = stock[l.material_id] || 0
          return (
            <tr key={l.id}><td>{l.nombre} <span className="tenue pequeño">{l.codigo}</span>{l.adicional && <Badge tone="warn">adicional aprobado</Badge>}</td>
              <td>{l.item_numero == null ? 'Instalación' : l.item_numero}</td><td className="num">{num(l.cantidad)} {l.unidad}</td><td className="num">{num(l.entregada)}</td>
              <td className={'num' + (hay < falta ? ' sol-falta' : '')}>{num(hay)}</td>
              <td><input className="mat-cant" inputMode="decimal" disabled={!puede} value={v[l.id]?.cant ?? ''} onChange={(e) => setV({ ...v, [l.id]: { ...v[l.id], cant: e.target.value } })} /></td>
              <td><input type="checkbox" disabled={!puede} checked={!!v[l.id]?.cerrar} onChange={(e) => setV({ ...v, [l.id]: { ...v[l.id], cerrar: e.target.checked } })} /></td></tr>)
        })}</tbody>
      </table>
      {puede && <div className="acciones"><button className="btn btn-ok" disabled={enviando} onClick={confirmar}>{enviando ? 'Registrando…' : 'Confirmar entrega'}</button></div>}
    </div>
  )
}
