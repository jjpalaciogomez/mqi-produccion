import { useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { Aviso, Cargando } from '../../ui.jsx'

// ----- Presupuesto de la OP (sale de la cotización al pasarla a OP): horas por área y materiales autorizados por ítem -----
// "Informe por área": hoja para el operario con los datos del proyecto y los materiales asignados ítem por ítem.
const num = (v, d = 2) => (Number(v) || 0).toLocaleString('es-CO', { maximumFractionDigits: d })
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const fecha = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }) : '—')

export function usePresupuesto(ordenId) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([
      q(sb.from('op_presupuesto_horas').select('area, horas').eq('orden_id', ordenId)),
      q(sb.from('op_materiales_autorizados').select('*').eq('orden_id', ordenId).order('item_numero', { nullsFirst: false }).order('area').order('nombre')),
      q(sb.from('ordenes').select('cotizacion_id').eq('id', ordenId).maybeSingle()),
      q(sb.from('areas').select('codigo, nombre')),
      q(sb.from('inv_solicitud_lineas').select('*').eq('orden_id', ordenId).order('creado')),
      q(sb.from('inv_movimientos').select('material_id, tipo, cantidad, costo_unitario').eq('orden_id', ordenId).in('tipo', ['salida', 'devolucion'])),
    ]).then(async ([horas, mats, o, areas, lineas, movs]) => {
      const cot = o?.cotizacion_id ? await q(sb.from('cotizaciones').select('id, numero, version').eq('id', o.cotizacion_id).maybeSingle()).catch(() => null) : null
      setD({ horas, mats, cot, lineas, movs, areas: Object.fromEntries(areas.map((a) => [a.codigo, a.nombre])) })
    }).catch((e) => setError(e.message))
  }, [ordenId])
  return { d, error }
}

export default function PresupuestoOP({ orden, items }) {
  const { d, error } = usePresupuesto(orden.id)
  const [area, setArea] = useState('')
  const areasConDatos = useMemo(() => (d ? [...new Set([...d.horas.map((h) => h.area), ...d.mats.map((m) => m.area)])] : []), [d])
  if (error) return <Aviso>{error}</Aviso>
  if (!d) return <Cargando />
  const nom = (c) => d.areas[c] || (c === 'INSTALACION' ? 'Instalación' : c)
  if (!d.horas.length && !d.mats.length) return <div className="vacio">Esta OP no tiene presupuesto: no salió de una cotización (las OP creadas antes del paso de cotización a OP no lo tienen).</div>
  const ver = area || areasConDatos[0]
  // Entregado por el almacén contra solicitudes de la tablet (área, ítem, material; incluye adicionales aprobados)
  const entregadoDe = (m) => d.lineas.filter((l) => l.area === m.area && (l.item_numero ?? null) === (m.item_numero ?? null) && l.material_id === m.material_id)
    .reduce((s2, l) => s2 + Number(l.entregada || 0), 0)
  const adic = d.lineas.filter((l) => l.adicional)
  const costoError = adic.filter((l) => l.aprobacion === 'aprobada').reduce((s2, l) => s2 + Number(l.cantidad) * Number(l.costo_unitario || 0), 0)
  const neto = {}
  d.movs.forEach((x) => { const k = x.material_id; const v = -Number(x.cantidad) * Number(x.costo_unitario || 0); neto[k] = (neto[k] || 0) + v })
  const costoReal = Object.values(neto).reduce((a, b) => a + b, 0)
  const costoCot = d.mats.filter((m) => m.origen !== 'adicional').reduce((s2, m) => s2 + Number(m.cantidad) * Number(m.costo_unitario || 0), 0)
  const matsArea = d.mats.filter((m) => m.area === ver)
  const porItem = {}
  matsArea.forEach((m) => { const k = m.item_numero ?? 'inst'; (porItem[k] = porItem[k] || []).push(m) })
  return (
    <div>
      <p className="tenue">
        Presupuesto tomado de la {d.cot ? <a href={'#/cotizaciones/' + d.cot.id}>cotización {d.cot.numero}{d.cot.version > 1 ? ' v' + d.cot.version : ''}</a> : 'cotización'} al pasarla a OP.
        Las horas por área son el presupuesto con que se comparará lo real; los materiales son lo autorizado para pedir al almacén.
      </p>
      <h3>Horas presupuestadas por área</h3>
      <table className="tabla tabla-compacta" style={{ maxWidth: 420 }}>
        <thead><tr><th>Área</th><th className="num">Horas</th></tr></thead>
        <tbody>{d.horas.map((h) => <tr key={h.area}><td>{nom(h.area)}</td><td className="num">{num(h.horas)} h</td></tr>)}
          <tr><td><b>Total</b></td><td className="num"><b>{num(d.horas.reduce((s, h) => s + Number(h.horas), 0))} h</b></td></tr></tbody>
      </table>

      <h3 style={{ marginTop: 18 }}>Materiales autorizados</h3>
      <div className="cot-areas-tabs">
        {areasConDatos.map((a) => <span key={a} role="button" tabIndex={0} className={'cot-area-tab' + (a === ver ? ' sel' : '')} onClick={() => setArea(a)}>{nom(a)}</span>)}
        <button className="btn btn-sec btn-sm" onClick={() => informeArea(orden, items, d, ver, nom)}>Informe para {nom(ver)}</button>
      </div>
      {!matsArea.length ? <p className="tenue">{nom(ver)} no tiene materiales autorizados.</p> : Object.entries(porItem).map(([k, ms]) => (
        <div key={k} style={{ marginBottom: 10 }}>
          <b>{k === 'inst' ? 'Instalación' : `Ítem ${k}`}</b> <span className="tenue pequeño">{ms[0].item_descripcion}</span>
          <table className="tabla tabla-compacta">
            <thead><tr><th>Material</th><th>Unidad</th><th className="num">Cantidad autorizada</th><th className="num">Costo cotizado</th><th className="num">Entregado</th></tr></thead>
            <tbody>{ms.map((m) => <tr key={m.id}><td><span className="tenue pequeño">{m.codigo}</span> {m.nombre}{m.origen === 'adicional' && <span className="badge badge-warn" style={{ marginLeft: 6 }}>adicional</span>}</td><td>{m.unidad}</td><td className="num">{num(m.cantidad, 3)}</td><td className="num">${num(m.costo_unitario, 0)}</td>
              <td className="num">{m.origen === 'adicional' ? '' : num(entregadoDe(m), 3)}</td></tr>)}</tbody>
          </table>
        </div>
      ))}

      <h3 style={{ marginTop: 18 }}>Material real y adicionales</h3>
      <table className="tabla tabla-compacta" style={{ maxWidth: 560 }}>
        <tbody>
          <tr><td>Material cotizado (autorizado)</td><td className="num">${num(costoCot, 0)}</td></tr>
          <tr><td>Material entregado a la OP (salidas − devoluciones, a costo promedio)</td><td className="num">${num(costoReal, 0)}</td></tr>
          <tr><td><b>Costo de error de cotización</b> (adicionales aprobados)</td><td className="num"><b>${num(costoError, 0)}</b></td></tr>
        </tbody>
      </table>
      {adic.length > 0 && <table className="tabla tabla-compacta" style={{ marginTop: 8 }}>
        <thead><tr><th>Fecha</th><th>Área · ítem</th><th>Material</th><th className="num">Cantidad</th><th className="num">Costo</th><th>Motivo</th><th>Estado</th></tr></thead>
        <tbody>{adic.map((l) => <tr key={l.id}><td>{new Date(l.creado).toLocaleDateString('es-CO')}</td><td>{nom(l.area)} · {l.item_numero == null ? 'instalación' : 'ítem ' + l.item_numero}</td>
          <td>{l.nombre}</td><td className="num">{num(l.cantidad, 3)} {l.unidad}</td><td className="num">${num(Number(l.cantidad) * Number(l.costo_unitario || 0), 0)}</td><td>{l.motivo}</td>
          <td>{l.aprobacion === 'aprobada' ? 'Aprobado' : l.aprobacion === 'rechazada' ? 'Rechazado' : 'Por aprobar'}</td></tr>)}</tbody>
      </table>}
    </div>
  )
}

// Hoja carta para el operario del área: datos del proyecto, ítems y materiales asignados ítem por ítem
function informeArea(orden, items, d, area, nom) {
  const horas = d.horas.find((h) => h.area === area)?.horas
  const mats = d.mats.filter((m) => m.area === area)
  const itemsArea = [...new Set(mats.map((m) => m.item_numero))]
  const bloque = (k) => {
    const ms = mats.filter((m) => (m.item_numero ?? null) === k)
    const it = items.find((i) => i.numero === k)
    return `<h3>${k == null ? 'Instalación' : `Ítem ${k}`} <span class="muted">${esc(it?.descripcion || ms[0]?.item_descripcion || '')}${it ? ` · cantidad ${num(it.cantidad)}` : ''}</span></h3>
      <table><thead><tr><th>Código</th><th>Material</th><th>Unidad</th><th class="num">Autorizado</th><th class="num">Entregado</th></tr></thead>
      <tbody>${ms.map((m) => `<tr><td>${esc(m.codigo)}</td><td>${esc(m.nombre)}</td><td>${esc(m.unidad)}</td><td class="num">${num(m.cantidad, 3)}</td><td></td></tr>`).join('')}</tbody></table>`
  }
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>OP ${esc(orden.numero)} · ${esc(nom(area))}</title><style>
    *{box-sizing:border-box} @page{size:letter;margin:10mm} html{background:#e9ecf0} body{margin:0;padding:14px 0;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1d2433;font-size:11px}
    .hoja{background:#fff;width:215.9mm;min-height:279.4mm;margin:0 auto;padding:10mm;box-shadow:0 2px 10px rgba(0,0,0,.18)}
    @media print{html{background:#fff} body{padding:0} .hoja{width:auto;min-height:0;padding:0;box-shadow:none} .noprint{display:none}}
    .cab{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1d2433;padding-bottom:6px;margin-bottom:10px}
    h1{font-size:17px;margin:0} h2{font-size:13px;margin:0;color:#c0392b} h3{font-size:11.5px;margin:12px 0 4px} .muted{color:#6b7280;font-weight:400}
    .datos{display:grid;grid-template-columns:1fr 1fr;gap:2px 20px;margin-bottom:8px} .datos b{display:inline-block;min-width:90px;color:#5b6475}
    table{width:100%;border-collapse:collapse} th{background:#f1f3f6;text-align:left;font-size:9px;text-transform:uppercase;color:#5b6475;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    th,td{padding:4px 6px;border-bottom:1px solid #e3e6eb} .num{text-align:right} td:last-child{width:80px;border-bottom:1px solid #9aa1ad}
    .noprint{position:fixed;bottom:14px;right:14px} .noprint button{padding:7px 14px;font-size:13px;cursor:pointer}</style></head><body>
    <div class="noprint"><button onclick="window.print()">Imprimir / Guardar PDF</button></div>
    <div class="hoja">
      <div class="cab"><div><h1>${esc(nom(area))}</h1><div class="muted">Informe por área para el operario</div></div><div style="text-align:right"><h2>OP ${esc(orden.numero)}</h2><div class="muted">Compromiso: ${fecha(orden.fecha_compromiso)}</div></div></div>
      <div class="datos"><div><b>Cliente</b>${esc(orden.cliente)}</div><div><b>Proyecto</b>${esc(orden.proyecto)}</div>
        <div><b>Comercial</b>${esc(orden.comercial || '')}</div><div><b>Horas presupuestadas</b>${horas != null ? num(horas) + ' h' : '—'}</div></div>
      <h3>Ítems de la OP</h3>
      <table><thead><tr><th>#</th><th>Descripción</th><th class="num">Cantidad</th></tr></thead><tbody>${items.map((i) => `<tr><td>${i.numero}</td><td>${esc(i.descripcion)}</td><td class="num">${num(i.cantidad)}</td></tr>`).join('')}</tbody></table>
      ${itemsArea.length ? itemsArea.map(bloque).join('') : '<p class="muted">Esta área no tiene materiales autorizados.</p>'}
    </div></body></html>`
  const w = window.open('', '_blank')
  if (!w) return alert('El navegador bloqueó la ventana del informe. Permite las ventanas emergentes para este sitio.')
  w.document.write(html); w.document.close()
}
