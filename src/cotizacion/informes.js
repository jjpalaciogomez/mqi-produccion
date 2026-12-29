// ----- Informes de la cotización: al cliente (precio por ítem) y costeo interno -----
// Se abren en una ventana nueva lista para imprimir o guardar como PDF.
import { AREA_TERCEROS, TIPOS_RECARGO } from './calculo.js'
import { BANCO_BASE, EMPRESA_BASE } from './textos.js'

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const br = (s) => esc(s).replace(/\n/g, '<br>')
const pesos = (v) => '$' + Math.round(Number(v) || 0).toLocaleString('es-CO')
const cant = (v) => (Number(v) || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 })
const fechaLarga = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }) : '')
const masDias = (f, n) => { const d = new Date(f + 'T12:00:00'); d.setDate(d.getDate() + (Number(n) || 0)); return d.toISOString().slice(0, 10) }

const ESTILO = `
  *{box-sizing:border-box} body{font-family:Inter,Segoe UI,Arial,sans-serif;color:#1d2433;margin:0;padding:28px 34px;font-size:12.5px;line-height:1.45}
  .cab{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #1d2433;padding-bottom:14px;margin-bottom:18px}
  .cab img{height:58px;filter:invert(1)} .cab .doc{text-align:right} .cab .doc h1{margin:0;font-size:22px;letter-spacing:.5px} .cab .doc .n{font-size:15px;font-weight:700;color:#c0392b}
  .datos{display:grid;grid-template-columns:1fr 1fr;gap:4px 24px;margin-bottom:16px} .datos b{display:inline-block;min-width:78px;color:#5b6475;font-weight:600}
  h2{font-size:14px;margin:20px 0 6px;border-bottom:1px solid #d5d9e0;padding-bottom:3px} h3{font-size:12.5px;margin:12px 0 4px}
  table{width:100%;border-collapse:collapse;margin:4px 0 8px} th{background:#f1f3f6;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.3px;color:#5b6475}
  th,td{padding:6px 8px;border-bottom:1px solid #e3e6eb;vertical-align:top} .num{text-align:right;white-space:nowrap}
  .desc{color:#5b6475;font-size:11.5px;margin-top:2px} .tot{width:320px;margin-left:auto} .tot td{border:0;padding:3px 8px} .tot .g td{font-size:15px;font-weight:700;border-top:2px solid #1d2433;padding-top:6px}
  .pie{margin-top:26px;color:#5b6475;font-size:11.5px} .firma{margin-top:40px} .muted{color:#8a92a1} .bad{color:#b42318}
  .chip{display:inline-block;padding:1px 7px;border-radius:9px;background:#f1f3f6;font-size:11px;margin-right:4px}
  @media print{body{padding:10mm 12mm} .noprint{display:none} h2{break-after:avoid} tr{break-inside:avoid}}
  .noprint{position:fixed;bottom:14px;right:14px;zoom:1} .noprint button{padding:7px 14px;font-size:13px;cursor:pointer}
  th,.banco,.cab{-webkit-print-color-adjust:exact;print-color-adjust:exact}

  /* ---- Informe al cliente: compacto y siempre en UNA hoja carta (se reduce solo si no cabe) ---- */
  @page{size:letter;margin:9mm 10mm}
  .cliente body,body.cliente{padding:0;font-size:10.5px;line-height:1.35}
  body.cliente .hoja{width:195.9mm;margin:0 auto;overflow:hidden} body.cliente .ajuste{width:195.9mm;display:flex;flex-direction:column} body.cliente .pie-hoja{margin-top:auto;padding-top:10px}
  @media screen{html.cl{background:#e9ecf0} body.cliente{padding:14px 0} body.cliente .hoja{background:#fff;padding:9mm 10mm;width:215.9mm;height:279.4mm;box-shadow:0 2px 10px rgba(0,0,0,.18)}}
  body.cliente .cab{padding-bottom:8px;margin-bottom:10px;border-bottom-width:2px} body.cliente .cab img{height:44px}
  body.cliente .cab .doc h1{font-size:16px} body.cliente .cab .doc .n{font-size:12px}
  body.cliente .datos{gap:1px 18px;margin-bottom:8px} body.cliente .datos b{min-width:62px}
  body.cliente table{margin:2px 0 4px} body.cliente th{font-size:9px;padding:4px 6px} body.cliente td{padding:4px 6px}
  body.cliente .desc{font-size:9.5px;margin-top:1px}
  body.cliente .tot{width:250px;margin-left:auto} body.cliente .tot td{padding:1px 6px} body.cliente .tot .g td{font-size:12.5px;padding-top:4px}
  body.cliente .condiciones{margin-top:8px;font-size:9.5px;line-height:1.3} body.cliente .c-tit{margin:5px 0 1px;font-size:9.5px} body.cliente .c-esp{height:2px}
  body.cliente .c-par{grid-template-columns:150px 1fr}
  body.cliente .firma{margin-top:14px;font-size:10px}
  body.cliente .pie-mqi{margin-top:8px;font-size:9px;text-align:center;color:#3b4252} body.cliente .pie-mqi .banco{margin:0 0 4px;font-size:9.5px;text-align:left}
  /* ---- Costeo interno: misma hoja carta que el informe al cliente (puede ocupar varias hojas) ---- */
  body.costeo{padding:0;font-size:11px;line-height:1.38} body.costeo .hoja{width:195.9mm;margin:0 auto}
  @media screen{body.costeo{padding:14px 0} body.costeo .hoja{background:#fff;padding:9mm 10mm;width:215.9mm;min-height:279.4mm;box-shadow:0 2px 10px rgba(0,0,0,.18)}}
  @media print{body.costeo{padding:0}}
  body.costeo .cab{padding-bottom:8px;margin-bottom:10px;border-bottom-width:2px} body.costeo .cab img{height:44px}
  body.costeo .cab .doc h1{font-size:16px} body.costeo .cab .doc .n{font-size:12px}
  body.costeo .datos{gap:1px 18px;margin-bottom:8px} body.costeo .datos b{min-width:62px}
  body.costeo h2{font-size:12px;margin:12px 0 4px} body.costeo h3{font-size:11px;margin:8px 0 3px}
  body.costeo table{margin:2px 0 6px} body.costeo th{font-size:9px;padding:4px 6px} body.costeo td{padding:3px 6px}
  body.costeo .desc{font-size:9.5px} body.costeo .chip{font-size:9.5px}
  body.costeo .tot{width:260px} body.costeo .tot td{padding:1px 6px} body.costeo .tot .g td{font-size:12.5px;padding-top:4px}
  .condiciones{margin-top:18px;font-size:12px} .c-tit{font-weight:700;text-align:center;margin:8px 0 3px} .c-esp{height:4px}
  .c-par{display:grid;grid-template-columns:200px 1fr} .c-par span:first-child{font-weight:600}
  .banco{background:#1d2433;color:#fff;font-weight:700;padding:3px 6px;margin-top:14px}
  .empresa{text-align:center;margin-top:8px;font-size:12px;line-height:1.7}`

// Ajusta el informe al cliente a una sola hoja carta: si no cabe, lo reduce (y lo ensancha en la misma proporción para que siga ocupando todo el ancho)
const AJUSTAR = `<script>
(function(){
  var MM = 96 / 25.4, ALTO = (279.4 - 18 - 7) * MM, ANCHO = 195.9 * MM
  function ajustar(){
    var a = document.querySelector('.ajuste'); if (!a) return
    var z = 1
    for (var i = 0; i < 8; i++) {
      a.style.zoom = 1; a.style.minHeight = ''; a.style.width = ANCHO / z + 'px'
      var nz = Math.min(1, ALTO / a.scrollHeight)
      if (Math.abs(nz - z) < 0.005) { z = Math.min(z, nz); break }
      z = nz
    }
    // La hoja ocupa todo el alto: condiciones, cuenta y datos de la empresa quedan siempre abajo
    a.style.width = ANCHO / z + 'px'; a.style.minHeight = ALTO / z + 'px'; a.style.zoom = z
  }
  if (document.readyState === 'complete') ajustar(); else window.addEventListener('load', ajustar)
})()
<\/script>`

function encabezado(cot, base, titulo) {
  const t = base.terceros.find((x) => x.id === cot.tercero_id)
  const num = cot.numero ? `${cot.numero}${cot.version > 1 ? ' v' + cot.version : ''}` : '(sin guardar)'
  return `
  <div class="cab"><img src="${new URL('./logo-mqi.png', location.href).href}" alt="MQI">
    <div class="doc"><h1>${esc(titulo)}</h1><div class="n">N.º ${esc(num)}</div><div>${fechaLarga(cot.fecha)}</div></div></div>
  <div class="datos">
    <div><b>Cliente</b> ${esc(t?.nombre || '')}</div><div>${t?.documento ? `<b>${esc(t.tipo_doc === 'Otro' ? 'Documento' : t.tipo_doc || 'NIT')}</b> ${esc(t.documento)}${t.dv ? '-' + esc(t.dv) : ''}` : ''}</div>
    <div><b>Dirección</b> ${esc([t?.direccion, t?.municipio].filter(Boolean).join(', '))}</div><div><b>Teléfono</b> ${esc(t?.telefono || '')}</div>
    <div><b>Correo</b> ${esc(t?.email || '')}</div><div></div>
    <div><b>Proyecto</b> <strong>${esc(cot.nombre)}</strong></div><div><b>Vigencia</b> hasta el ${fechaLarga(masDias(cot.fecha, cot.vigencia_dias))}</div>
  </div>
  ${cot.descripcion ? `<p>${br(cot.descripcion)}</p>` : ''}`
}

function totales(calc) {
  return `<table class="tot">
    <tr><td>Ítems</td><td class="num">${pesos(calc.totalItems)}</td></tr>
    ${calc.instalacion ? `<tr><td>Instalación</td><td class="num">${pesos(calc.instalacion.venta)}</td></tr>` : ''}
    ${calc.transporte ? `<tr><td>Transporte</td><td class="num">${pesos(calc.transporte)}</td></tr>` : ''}
    ${calc.diseno ? `<tr><td>Diseño</td><td class="num">${pesos(calc.diseno)}</td></tr>` : ''}
    <tr><td><strong>Subtotal</strong></td><td class="num"><strong>${pesos(calc.subtotal)}</strong></td></tr>
    <tr><td>IVA ${calc.ivaPct} %</td><td class="num">${pesos(calc.iva)}</td></tr>
    <tr class="g"><td>Total</td><td class="num">${pesos(calc.total)}</td></tr></table>`
}

// Condiciones: una línea en MAYÚSCULAS es un título; "Etiqueta: valor" va en dos columnas
function condiciones(texto) {
  if (!String(texto || '').trim()) return ''
  const filas = String(texto).split('\n').map((l) => {
    const t = l.trim()
    if (!t) return '<div class="c-esp"></div>'
    if (t.length > 3 && t === t.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(t)) return `<div class="c-tit">${esc(t)}</div>`
    const m = t.match(/^([^:]{3,40}):\s*(.+)$/)
    if (m && !t.startsWith('-')) return `<div class="c-par"><span>${esc(m[1])}:</span><span>${esc(m[2])}</span></div>`
    return `<div>${esc(t)}</div>`
  }).join('')
  return `<div class="condiciones">${filas}</div>`
}

export function htmlCliente(cot, calc, base) {
  const filas = (cot.items || []).map((it, i) => `<tr><td>${i + 1}</td><td>${br(String(it.descripcion || '').trim() || it.nombre)}</td>
    <td class="num">${cant(it.cantidad)}</td><td class="num">${pesos(calc.items[i].unitario)}</td><td class="num">${pesos(calc.items[i].total)}</td></tr>`).join('')
  return `${encabezado(cot, base, 'COTIZACIÓN')}
  <table><thead><tr><th style="width:30px">#</th><th>Descripción</th><th class="num">Cantidad</th><th class="num">Valor unitario</th><th class="num">Valor total</th></tr></thead><tbody>${filas}</tbody></table>
  ${totales(calc)}
  <div class="pie-hoja">
  ${condiciones(cot.condiciones)}
  ${cot.comercial ? `<div class="firma">${esc(cot.comercial)}<br><span class="muted">Más Que Impresos S.A.S.</span></div>` : ''}
  <div class="pie-mqi">
    ${(cot.factores?.informe?.banco ?? BANCO_BASE) ? `<div class="banco">${esc(cot.factores?.informe?.banco ?? BANCO_BASE)}</div>` : ''}
    ${String(cot.factores?.informe?.empresa ?? EMPRESA_BASE).split('\n').map((l) => l.trim()).filter(Boolean).map(esc).join(' · ')}
  </div></div>`
}

export function htmlCosteo(cot, calc, base) {
  const nombreArea = (c) => (c === AREA_TERCEROS ? 'Terceros' : base.areas.find((a) => a.codigo === c)?.nombre || c)
  const f = cot.factores?.areas || {}
  const items = (cot.items || []).map((it, i) => {
    const ci = calc.items[i]
    const partes = it.areas.map((a, j) => {
      const p = ci.partes[j], fa = a.factores || f[a.area] || {}
      const mats = a.area === AREA_TERCEROS
        ? (a.terceros || []).map((t) => `<tr><td>${esc(t.descripcion)}${t.proveedor ? ` <span class="muted">· ${esc(t.proveedor)}</span>` : ''}</td><td class="num">${cant(t.cantidad)}</td><td class="num">${pesos(t.valor)}</td><td class="num">${pesos((Number(t.cantidad) || 0) * (Number(t.valor) || 0))}</td></tr>`).join('')
        : (a.materiales || []).map((m) => `<tr><td><span class="muted">${esc(m.codigo)}</span> ${esc(m.nombre)}</td><td class="num">${cant(m.cantidad)}</td><td class="num">${pesos(m.precio)}</td><td class="num">${pesos((Number(m.cantidad) || 0) * (Number(m.precio) || 0))}</td></tr>`).join('')
      return `<h3>${esc(nombreArea(a.area))} <span class="chip">desperdicio ${fa.desperdicio ?? '—'} %</span>${a.area !== AREA_TERCEROS ? `<span class="chip">hora ${pesos(fa.valor_hora)}</span><span class="chip">CIF ${fa.factor_indirecto != null ? Math.round(fa.factor_indirecto * 100) / 100 : '—'} %</span>` : ''}<span class="chip">rentabilidad ${fa.rentabilidad ?? '—'} %</span></h3>
        ${mats ? `<table><thead><tr><th>${a.area === AREA_TERCEROS ? 'Servicio' : 'Material'}</th><th class="num">Cantidad</th><th class="num">Precio</th><th class="num">Subtotal</th></tr></thead><tbody>${mats}</tbody></table>` : ''}
        <table><tbody>
          ${a.area !== AREA_TERCEROS ? `<tr><td>Mano de obra: ${cant(p.horas)} h × ${pesos(fa.valor_hora)} = ${pesos(p.manoObra)} · con CIF</td><td class="num">${pesos(p.manoObraConCif)}</td></tr>` : ''}
          <tr><td>${a.area === AREA_TERCEROS ? 'Servicios' : 'Materiales'} ${pesos(p.material + p.terceros)} · con desperdicio</td><td class="num">${pesos(p.materialConDesperdicio)}</td></tr>
          <tr><td><strong>Costo</strong> · venta ÷ (1 − ${fa.rentabilidad ?? 0} %)</td><td class="num"><strong>${pesos(p.costo)}</strong> → ${pesos(p.venta)}</td></tr>
        </tbody></table>`
    }).join('')
    return `<h2>${i + 1}. ${esc(it.nombre)} <span class="muted">× ${cant(it.cantidad)} · costo unit. ${pesos(ci.costoUnitario)} · venta unit. ${pesos(ci.unitario)} · total ${pesos(ci.total)}</span></h2>${partes}`
  }).join('')
  const ins = calc.instalacion
  const fi = f.INSTALACION || {}
  const inst = ins?.fijo ? `<h2>Instalación <span class="muted">valor fijo del programa anterior · ${pesos(ins.venta)}</span></h2>` : ins ? `<h2>Instalación <span class="muted">costo ${pesos(ins.costo)} · venta ${pesos(ins.venta)}</span></h2>
    <table><thead><tr><th>Horario</th><th class="num">Instaladores</th><th class="num">Horas</th><th class="num">Recargo</th><th class="num">Mano de obra</th></tr></thead><tbody>
    ${ins.lineas.map((l) => `<tr><td>${esc(TIPOS_RECARGO.find((t) => t[0] === l.tipo)?.[1] || l.tipo)}</td><td class="num">${cant(l.instaladores)}</td><td class="num">${cant(l.horas)}</td><td class="num">×${cant(l.recargo)}</td><td class="num">${pesos(l.manoObra)}</td></tr>`).join('')}</tbody></table>
    <table><tbody>
      <tr><td>Mano de obra ${pesos(ins.manoObra)} × (1 + CIF ${fi.factor_indirecto ?? 0} %) + materiales ${pesos(ins.material)} × (1 + ${fi.desperdicio ?? 0} %) + dotación, tercero y alquiler ${pesos(ins.otros)}</td><td class="num">${pesos(ins.base)}</td></tr>
      <tr><td>Intervenciones adicionales: ${cant(cot.instalacion?.intervenciones)} × ${cot.factores?.pct_intervencion ?? 15} %</td><td class="num">×${cant(ins.factorIntervencion)}</td></tr>
      <tr><td><strong>Costo</strong> · venta ÷ (1 − ${fi.rentabilidad ?? 0} %)</td><td class="num"><strong>${pesos(ins.costo)}</strong> → ${pesos(ins.venta)}</td></tr></tbody></table>` : ''
  const base_ = calc.subtotal - calc.transporte - calc.diseno
  const horas = Object.entries(calc.horasArea).map(([a, h]) => `<tr><td>${esc(nombreArea(a))}</td><td class="num">${cant(h)} h</td></tr>`).join('')
  return `${encabezado(cot, base, 'COSTEO INTERNO')}
  <p class="bad"><strong>Documento interno — no enviar al cliente.</strong> Factores tomados el ${cot.factores?.tomados ? new Date(cot.factores.tomados).toLocaleDateString('es-CO') : '—'}.</p>
  ${items}${inst}
  <h2>Resumen</h2>
  <table class="tot" style="width:420px"><tbody>
    <tr><td>Costo total (ítems + instalación)</td><td class="num">${pesos(calc.costo)}</td></tr>
    <tr><td>Venta (sin transporte ni diseño)</td><td class="num">${pesos(base_)}</td></tr>
    <tr><td><strong>Margen</strong></td><td class="num"><strong>${pesos(calc.margen)}${base_ > 0 ? ` (${Math.round(calc.margen / base_ * 100)} %)` : ''}</strong></td></tr>
    <tr><td>Transporte · Diseño</td><td class="num">${pesos(calc.transporte)} · ${pesos(calc.diseno)}</td></tr>
    <tr class="g"><td>Total con IVA</td><td class="num">${pesos(calc.total)}</td></tr></tbody></table>
  ${horas ? `<h2>Horas presupuestadas por área (para la OP)</h2><table style="width:340px"><tbody>${horas}</tbody></table>` : ''}`
}

export function abrirInforme(tipo, cot, calc, base) {
  const titulo = `${tipo === 'cliente' ? 'Cotización' : 'Costeo'} ${cot.numero}${cot.version > 1 ? ' v' + cot.version : ''} - ${cot.nombre}`
  const cuerpo = tipo === 'cliente' ? htmlCliente(cot, calc, base) : htmlCosteo(cot, calc, base)
  const w = window.open('', '_blank')
  if (!w) { alert('El navegador bloqueó la ventana. Permite las ventanas emergentes para este sitio.'); return }
  const cl = tipo === 'cliente'
  // Los dos informes se ven en hoja carta, igual a como quedan al imprimir
  w.document.write(`<!DOCTYPE html><html lang="es" class="cl"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>${ESTILO}</style></head><body class="${cl ? 'cliente' : 'costeo'}">
    <div class="noprint"><button onclick="window.print()">Imprimir / Guardar PDF</button></div>${cl ? `<div class="hoja"><div class="ajuste">${cuerpo}</div></div>${AJUSTAR}` : `<div class="hoja">${cuerpo}</div>`}</body></html>`)
  w.document.close()
}
