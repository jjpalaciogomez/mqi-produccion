// ----- Etapa 6 · Pedir materiales al almacén desde la tablet -----
// El operario ve lo autorizado de la OP (sale de la cotización) para las áreas de su tablet, con lo pedido,
// lo entregado y lo que todavía puede pedir. Lo que pase de lo autorizado (o un material que no estaba) es
// adicional: espera la aprobación del Administrador antes de llegar al almacén.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Modal, Badge } from '../../ui.jsx'

const num = (v) => (Number(v) || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 })
const aNum = (s) => { const n = Number(String(s ?? '').replace(',', '.')); return isFinite(n) ? n : NaN }
const clave = (area, item, mat) => `${area}|${item ?? 'inst'}|${mat}`
const nomArea = (a) => ({ INSTALACION: 'Instalación', GRAN_FORMATO: 'Gran formato' }[a] || (a || '').charAt(0) + (a || '').slice(1).toLowerCase())

// Lo pedido que cuenta contra lo autorizado (igual que inv_disponible_pedir en la base)
export const pedidoEfectivo = (l) => (['no_requiere', 'aprobada'].includes(l.aprobacion) && !['rechazada', 'cancelada'].includes(l.estado)
  ? (l.estado === 'cerrada' ? Number(l.entregada) : Number(l.cantidad)) : 0)

export function estadoLinea(l) {
  if (l.estado === 'rechazada') return { tono: 'bad', txt: 'Adicional rechazado' }
  if (l.estado === 'cancelada') return { tono: 'muted', txt: 'Cancelado' }
  if (l.aprobacion === 'pendiente') return { tono: 'warn', txt: 'Esperando aprobación' }
  if (l.estado === 'entregada') return { tono: 'ok', txt: 'Entregado' }
  if (l.estado === 'cerrada') return { tono: 'muted', txt: Number(l.entregada) > 0 ? `Entregado ${num(l.entregada)} (cerrado)` : 'Cerrado sin entregar' }
  if (Number(l.entregada) > 0) return { tono: 'info', txt: `Entregado ${num(l.entregada)} · faltan ${num(l.cantidad - l.entregada)}` }
  return { tono: 'info', txt: 'Por entregar' }
}

export default function PedirMateriales({ op, areas, personas, onClose, onHecho }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [area, setArea] = useState('')
  const [persona, setPersona] = useState(null)
  const [cant, setCant] = useState({})      // clave → cantidad escrita
  const [motivo, setMotivo] = useState({})  // clave → motivo del adicional
  const [extras, setExtras] = useState([])  // materiales que no estaban en la cotización
  const [nuevo, setNuevo] = useState(null)
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)

  const cargar = useCallback(async () => {
    try {
      const o = await q(sb.from('ordenes').select('id, numero, cotizacion_id').eq('id', op.id).maybeSingle())
      if (!o?.cotizacion_id) { setD({ sinCot: true }); return }
      const [aut, lineas, sols, items] = await Promise.all([
        q(sb.from('op_materiales_autorizados').select('*').eq('orden_id', op.id).not('material_id', 'is', null).order('item_numero', { nullsFirst: false }).order('nombre')),
        q(sb.from('inv_solicitud_lineas').select('*').eq('orden_id', op.id).order('creado', { ascending: false })),
        q(sb.from('inv_solicitudes').select('id, numero, persona_nombre, creado').eq('orden_id', op.id)),
        q(sb.from('items').select('numero, descripcion').eq('orden_id', op.id).order('numero')),
      ])
      setD({ aut, lineas, sols: Object.fromEntries(sols.map((s) => [s.id, s])), items }); setError('')
    } catch (e) { setError(e.message) }
  }, [op.id])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['inv_solicitud_lineas'], 30000)

  const permitidas = (a) => !areas || areas.includes(a)
  const areasAut = useMemo(() => (d?.aut ? [...new Set(d.aut.map((m) => m.area))].filter(permitidas).sort((a, b) => (areas ? areas.indexOf(a) - areas.indexOf(b) : a.localeCompare(b))) : []), [d]) // eslint-disable-line react-hooks/exhaustive-deps
  const areasTab = areasAut.length ? areasAut : (areas ? [areas[0]] : [])
  const ver = area || areasTab[0] || ''

  // Autorizado, pedido y entregado por (área, ítem, material)
  const filas = useMemo(() => {
    if (!d?.aut) return []
    const g = {}
    for (const m of d.aut.filter((x) => x.area === ver)) {
      const k = clave(m.area, m.item_numero, m.material_id)
      const f = (g[k] ||= { k, area: m.area, item: m.item_numero, item_desc: m.item_descripcion, material_id: m.material_id, codigo: m.codigo, nombre: m.nombre, unidad: m.unidad, aut: 0, adic: 0, pedido: 0, entregado: 0 })
      f.aut += Number(m.cantidad) || 0
      if (m.origen === 'adicional') f.adic += Number(m.cantidad) || 0
    }
    for (const l of d.lineas.filter((x) => x.area === ver)) {
      const f = g[clave(l.area, l.item_numero, l.material_id)]
      if (!f) continue
      f.pedido += pedidoEfectivo(l)
      f.entregado += Number(l.entregada) || 0
    }
    return Object.values(g).map((f) => ({ ...f, puede: Math.max(0, f.aut - f.pedido) }))
      .sort((a, b) => (a.item ?? 9999) - (b.item ?? 9999) || a.nombre.localeCompare(b.nombre, 'es'))
  }, [d, ver])
  const porItem = useMemo(() => {
    const g = {}
    filas.forEach((f) => { (g[f.item ?? 'inst'] ||= { item: f.item, desc: f.item_desc, filas: [] }).filas.push(f) })
    return Object.values(g)
  }, [filas])

  const enviar = async () => {
    setError('')
    if (!persona) { setError('Toca tu nombre arriba antes de enviar.'); return }
    const lineas = []
    for (const f of filas) {
      const v = cant[f.k]
      if (v === undefined || String(v).trim() === '') continue
      const n = aNum(v)
      if (!(n > 0)) { setError(`Revisa la cantidad de ${f.nombre}.`); return }
      if (n > f.puede + 0.0005 && !(motivo[f.k] || '').trim()) { setError(`De ${f.nombre} pides ${num(n - f.puede)} ${f.unidad || ''} más de lo autorizado: escribe por qué lo necesitas.`); return }
      lineas.push({ material_id: f.material_id, item_numero: f.item, cantidad: n, motivo: (motivo[f.k] || '').trim() || null })
    }
    for (const x of extras) lineas.push({ material_id: x.material_id, item_numero: x.item, cantidad: x.cantidad, motivo: x.motivo })
    if (!lineas.length) { setError('Escribe la cantidad de al menos un material.'); return }
    setEnviando(true)
    try {
      const r = await q(sb.rpc('inv_solicitar', { p_orden: op.id, p_area: ver, p_persona: persona.id, p_lineas: lineas, p_nota: nota || null }))
      const partes = []
      if (r.normales) partes.push(`${r.normales} material${r.normales === 1 ? '' : 'es'} al almacén`)
      if (r.adicionales) partes.push(`${r.adicionales} adicional${r.adicionales === 1 ? '' : 'es'} esperando aprobación del Administrador`)
      onHecho(`Solicitud N.º ${r.numero} enviada: ${partes.join(' y ')}.`)
    } catch (e) { setError(e.message) } finally { setEnviando(false) }
  }
  const cancelar = async (l) => {
    if (!window.confirm(`¿Cancelar lo que falta por entregar de ${l.nombre}?`)) return
    try { await q(sb.rpc('inv_cancelar_solicitud_linea', { p_linea: l.id })); cargar() } catch (e) { setError(e.message) }
  }

  const titulo = `Materiales · OP ${op.numero}`
  if (!d) return <Modal titulo={titulo} onClose={onClose} ancho={1000}><Aviso>{error}</Aviso>{!error && <div className="vacio">Cargando…</div>}</Modal>
  if (d.sinCot) return (
    <Modal titulo={titulo} onClose={onClose} ancho={600}>
      <p>Esta OP no viene de una cotización, así que no tiene materiales autorizados para pedir desde la tablet.</p>
      <p className="tenue">Pide el material directamente al almacenista.</p>
      <div className="acciones"><button className="btn btn-grande" onClick={onClose}>Entendido</button></div>
    </Modal>
  )
  const misLineas = d.lineas.filter((l) => permitidas(l.area))
  return (
    <Modal titulo={titulo} onClose={onClose} ancho={1040}>
      <p className="tenue">{op.proyecto}. Pide lo autorizado en la cotización. Si necesitas más o un material que no estaba, es un <b>adicional</b>: lo aprueba el Administrador antes de que llegue al almacén.</p>
      <Aviso>{error}</Aviso>

      <p className="paso-tit">¿Quién pide?</p>
      {persona
        ? <p><b>{persona.nombre}</b> <button className="btn-link" onClick={() => setPersona(null)}>Cambiar</button></p>
        : <div className="personas personas-mini">{personas.map((p) => <button key={p.id} className="persona" onClick={() => setPersona(p)}>{p.nombre}<span>{p.area}</span></button>)}
          {personas.length === 0 && <p>No hay personas para esta tablet.</p>}</div>}

      {areasTab.length > 1 && <div className="cot-areas-tabs" style={{ marginTop: 12 }}>
        {areasTab.map((a) => <span key={a} role="button" tabIndex={0} className={'cot-area-tab' + (a === ver ? ' sel' : '')} onClick={() => { setArea(a); setExtras([]) }}>{nomArea(a)}</span>)}
      </div>}

      {!filas.length
        ? <p className="tenue" style={{ marginTop: 12 }}>La cotización no autorizó materiales para {nomArea(ver)}. Si necesitas alguno, agrégalo como adicional.</p>
        : porItem.map((g) => (
          <div key={g.item ?? 'inst'} className="mat-item">
            <h4>{g.item == null ? 'Instalación' : `Ítem ${g.item}`} <span className="tenue">{g.desc}</span></h4>
            <table className="tabla tabla-compacta mat-tabla">
              <thead><tr><th>Material</th><th className="num">Autorizado</th><th className="num">Pedido</th><th className="num">Entregado</th><th className="num">Puedes pedir</th><th>Cantidad</th></tr></thead>
              <tbody>{g.filas.map((f) => {
                const n = aNum(cant[f.k]); const pasa = n > f.puede + 0.0005
                return (
                  <tr key={f.k}>
                    <td><b>{f.nombre}</b> <span className="tenue pequeño">{f.codigo} · {f.unidad}{f.adic ? ` · incluye ${num(f.adic)} adicional` : ''}</span>
                      {pasa && <div><input className="mat-motivo" placeholder={`¿Por qué necesitas ${num(n - f.puede)} más? (adicional)`} value={motivo[f.k] || ''} onChange={(e) => setMotivo({ ...motivo, [f.k]: e.target.value })} /></div>}</td>
                    <td className="num">{num(f.aut)}</td><td className="num">{num(f.pedido)}</td><td className="num">{num(f.entregado)}</td>
                    <td className="num"><b>{num(f.puede)}</b></td>
                    <td><input className={'mat-cant' + (pasa ? ' pasa' : '')} inputMode="decimal" value={cant[f.k] ?? ''} onChange={(e) => setCant({ ...cant, [f.k]: e.target.value })} /></td>
                  </tr>)
              })}</tbody>
            </table>
          </div>))}

      {extras.length > 0 && <div className="mat-item"><h4>Adicionales que no estaban en la cotización</h4>
        <table className="tabla tabla-compacta mat-tabla"><tbody>{extras.map((x, i) => (
          <tr key={i}><td><b>{x.nombre}</b> <span className="tenue pequeño">{x.item == null ? 'Instalación' : `Ítem ${x.item}`} · {x.motivo}</span></td><td className="num">{num(x.cantidad)} {x.unidad}</td>
            <td><button className="btn-link peligro" onClick={() => setExtras(extras.filter((_, j) => j !== i))}>Quitar</button></td></tr>))}</tbody></table></div>}

      <div className="mat-acciones">
        <button className="btn btn-sec" onClick={() => setNuevo({ material_id: '', item: d.items[0]?.numero ?? '', cantidad: '', motivo: '' })}>+ Material que no está en la cotización</button>
        <input className="mat-nota" placeholder="Nota para el almacén (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} />
        <button className="btn btn-ok btn-grande" disabled={enviando} onClick={enviar}>{enviando ? 'Enviando…' : 'Enviar solicitud al almacén'}</button>
      </div>

      {misLineas.length > 0 && <>
        <h3 style={{ marginTop: 20 }}>Solicitudes de esta OP</h3>
        <table className="tabla tabla-compacta">
          <thead><tr><th>N.º</th><th>Fecha</th><th>Pidió</th><th>Área</th><th>Material</th><th className="num">Cantidad</th><th>Estado</th><th></th></tr></thead>
          <tbody>{misLineas.map((l) => {
            const s = d.sols[l.solicitud_id] || {}; const e = estadoLinea(l)
            return (
              <tr key={l.id}><td>{s.numero}</td><td>{new Date(l.creado).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                <td>{(s.persona_nombre || '').split(' ')[0]}</td><td>{nomArea(l.area)}</td>
                <td>{l.nombre}{l.adicional && <span className="tenue pequeño"> · adicional: {l.motivo}</span>}{l.nota_aprobacion && l.estado === 'rechazada' && <div className="tenue pequeño">Motivo: {l.nota_aprobacion}</div>}</td>
                <td className="num">{num(l.cantidad)} {l.unidad}</td><td><Badge tone={e.tono}>{e.txt}</Badge></td>
                <td>{l.estado === 'pendiente' && <button className="btn-link peligro" onClick={() => cancelar(l)}>Cancelar</button>}</td></tr>)
          })}</tbody>
        </table></>}

      {nuevo && <NuevoAdicional nuevo={nuevo} setNuevo={setNuevo} items={d.items} conInst={ver === 'INSTALACION'}
        onAgregar={(x) => { setExtras([...extras, x]); setNuevo(null) }} />}
    </Modal>
  )
}

function NuevoAdicional({ nuevo, setNuevo, items, conInst, onAgregar }) {
  const [mats, setMats] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    q(sb.from('inv_materiales').select('id, codigo, nombre, unidad, es_servicio, activo').eq('es_servicio', false).order('nombre').limit(5000))
      .then((r) => setMats(r.filter((m) => m.activo !== false))).catch((e) => setError(e.message))
  }, [])
  const agregar = () => {
    const m = mats?.find((x) => x.id === nuevo.material_id)
    const n = aNum(nuevo.cantidad)
    if (!m) { setError('Elige el material.'); return }
    if (!(n > 0)) { setError('Escribe la cantidad.'); return }
    if (!nuevo.motivo.trim()) { setError('Escribe por qué lo necesitas.'); return }
    onAgregar({ material_id: m.id, nombre: m.nombre, unidad: m.unidad, item: nuevo.item === '' || nuevo.item === 'inst' ? null : Number(nuevo.item), cantidad: n, motivo: nuevo.motivo.trim() })
  }
  return (
    <Modal titulo="Material adicional" onClose={() => setNuevo(null)} ancho={640}>
      <p className="tenue">No estaba en la cotización: lo aprueba el Administrador antes de que llegue al almacén.</p>
      <Aviso>{error}</Aviso>
      {!mats ? <div className="vacio">Cargando materiales…</div> : <div className="form">
        <label>Material<select value={nuevo.material_id} onChange={(e) => setNuevo({ ...nuevo, material_id: e.target.value })}>
          <option value="">— Toca y escribe para buscar —</option>{mats.map((m) => <option key={m.id} value={m.id}>{m.nombre} · {m.codigo} ({m.unidad})</option>)}</select></label>
        <div className="fila3">
          <label>Para<select value={nuevo.item ?? ''} onChange={(e) => setNuevo({ ...nuevo, item: e.target.value })}>
            {items.map((i) => <option key={i.numero} value={i.numero}>Ítem {i.numero} · {i.descripcion}</option>)}{(conInst || !items.length) && <option value="inst">Instalación</option>}</select></label>
          <label>Cantidad<input inputMode="decimal" value={nuevo.cantidad} onChange={(e) => setNuevo({ ...nuevo, cantidad: e.target.value })} /></label>
        </div>
        <label>¿Por qué lo necesitas?<input value={nuevo.motivo} onChange={(e) => setNuevo({ ...nuevo, motivo: e.target.value })} /></label>
        <div className="acciones"><button className="btn btn-sec" onClick={() => setNuevo(null)}>Cancelar</button><button className="btn btn-ok" onClick={agregar}>Agregar</button></div>
      </div>}
    </Modal>
  )
}
