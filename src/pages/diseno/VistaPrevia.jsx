// ----- Vista previa, PDF e impresión de órdenes de producción (etapa 4) -----
// Muestra todas las páginas como quedan impresas (encabezado, pie, marca de agua si no está liberada)
// y genera el PDF en el navegador desde el mismo lienzo, en alta resolución. Las órdenes de Terceros
// llevan además una remisión para el proveedor.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Stage, Layer, Rect, Text, Line, Group } from 'react-konva'
import { sb, q } from '../../supabase.js'
import { Aviso, Cargando } from '../../ui.jsx'
import { reglasDoc, etiquetaOP, ordenArea, nombreArea } from './OrdenesOP.jsx'
import { Elemento, Tabla } from './MesaTrabajo.jsx'
import { FORMATO_PX, FORMATO_MM, MARGEN, ENCABEZADO, PIE, Encabezado, Pie, MarcaAgua, cargarAjustesOP, cargarImagen, numeracionOP, LOGO } from './paginaOP.jsx'

const DPI_PDF = 2.4 // resolución del PDF respecto a la pantalla (≈ 230 ppp)

// Remisión a terceros: hoja automática con lo que se envía, para el proveedor
function Remision({ W, H, ctx, doc, orden, item, tareas }) {
  const x0 = MARGEN, w = W - 2 * MARGEN
  let y = MARGEN + ENCABEZADO + 6
  const out = []
  const t = (txt, o = {}) => out.push(<Text key={out.length} x={o.x ?? x0} y={o.y ?? y} width={o.w ?? w} text={txt} fontSize={o.tam || 12} fontStyle={o.b ? 'bold' : 'normal'} fill={o.color || '#111827'} align={o.align || 'left'} lineHeight={1.25} />)
  t('REMISIÓN A TERCERO', { tam: 20, b: true, align: 'center' }); y += 34
  const prov = ctx.datos.proveedor?.valor || ctx.datos.tercero?.valor || ''
  const campos = [['Proveedor', prov], ['Fecha de envío', ''], ['Fecha esperada de regreso', ''], ['Cantidad del ítem', `${String(item.cantidad ?? '').replace('.', ',')} und`]]
  const cw = w / 2
  campos.forEach(([k, v], i) => {
    const cx = x0 + (i % 2) * cw, cy = y + Math.floor(i / 2) * 30
    t(`${k}:`, { x: cx, y: cy, w: 170, b: true })
    out.push(<Line key={out.length} points={[cx + 170, cy + 15, cx + cw - 20, cy + 15]} stroke="#9ca3af" strokeWidth={0.8} />)
    if (v) t(v, { x: cx + 174, y: cy, w: cw - 200 })
  })
  y += 70
  t('Trabajo a realizar', { b: true, tam: 14 }); y += 22
  const lineas = tareas.length ? tareas : [{ producto_nombre: '', proceso_nombre: 'Ver páginas de la orden', cantidad: '' }]
  lineas.slice(0, 12).forEach((x) => {
    t(`• ${[x.producto_nombre, x.proceso_nombre].filter(Boolean).join(' — ')}${x.cantidad ? ` × ${String(x.cantidad).replace('.', ',')}` : ''}${x.componente_detalle ? ` (${x.componente_detalle})` : ''}`); y += 18
  })
  y += 10
  if (ctx.materiales.length) {
    y += 18
    out.push(<Group key={out.length} x={x0} y={y}><Tabla el={{ fuente: 'materiales', ancho: w, tam: 10.5 }} ctx={ctx} /></Group>)
    y += (ctx.materiales.length + 1) * 21 + 16
  }
  if (doc.notas) { t('Indicaciones', { b: true, tam: 13 }); y += 20; t(doc.notas); y += Math.max(20, doc.notas.split('\n').length * 16) + 8 }
  // Firmas al pie de la hoja
  const fy = H - MARGEN - PIE - 120, bw = (w - 40) / 3
  ;['Entregado por (MQI)', 'Recibido por (proveedor)', 'Devuelto y recibido en planta'].forEach((k, i) => {
    const bx = x0 + i * (bw + 20)
    out.push(<Rect key={out.length} x={bx} y={fy} width={bw} height={100} stroke="#9ca3af" strokeWidth={0.8} />)
    t(k, { x: bx + 8, y: fy + 6, w: bw - 16, b: true, tam: 11 })
    ;['Nombre', 'Cédula', 'Fecha', 'Firma'].forEach((c, j) => {
      t(`${c}:`, { x: bx + 8, y: fy + 26 + j * 18, w: 60, tam: 10, color: '#4b5563' })
      out.push(<Line key={out.length} points={[bx + 62, fy + 38 + j * 18, bx + bw - 10, fy + 38 + j * 18]} stroke="#d1d5db" strokeWidth={0.7} />)
    })
  })
  return out
}

export default function VistaPrevia({ docIds, onClose }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [trabajando, setTrabajando] = useState('')
  const [ancho, setAncho] = useState(1000)
  const zonaRef = useRef(null)
  const stages = useRef([])

  useEffect(() => {
    let cancel = false
    ;(async () => {
      try {
        const docs = await q(sb.from('op_documentos').select('*').in('id', docIds))
        if (!docs.length) throw new Error('No hay órdenes para mostrar.')
        const ordenId = docs[0].orden_id
        const [orden, items, plantillas, cat, ajustes, paginas, datos, materiales, docsOP, tareasT] = await Promise.all([
          q(sb.from('ordenes').select('id, numero, numero_provisional, diseno_ot, cliente, proyecto').eq('id', ordenId).single()),
          q(sb.from('items').select('id, numero, descripcion, cantidad').eq('orden_id', ordenId)),
          q(sb.from('plantillas_op').select('*')),
          q(sb.from('catalogo_tecnico').select('id, tipo, nombre, codigo')),
          cargarAjustesOP(),
          q(sb.from('op_paginas').select('*').in('documento_id', docIds).order('orden')),
          q(sb.from('op_datos').select('*').in('documento_id', docIds)),
          q(sb.from('op_materiales').select('*').in('documento_id', docIds).order('orden')),
          q(sb.from('op_documentos').select('id, item_id, area').eq('orden_id', ordenId)),
          docs.some((x) => x.area === 'TERCEROS') ? q(sb.from('v_tareas').select('item_id, producto_nombre, proceso_nombre, cantidad, componente_detalle, estado').eq('orden_id', ordenId).eq('area', 'TERCEROS').neq('estado', 'omitida')) : [],
        ])
        const pagsOP = await q(sb.from('op_paginas').select('documento_id').in('documento_id', docsOP.map((x) => x.id)))
        const porDoc = {}; pagsOP.forEach((p) => { porDoc[p.documento_id] = (porDoc[p.documento_id] || 0) + 1 })
        const numOP = numeracionOP(docsOP, items, porDoc)
        // Imágenes firmadas y precargadas: el PDF no puede salir con huecos
        const rutas = [...new Set(paginas.flatMap((p) => (p.elementos || []).filter((e) => e.tipo === 'imagen').map((e) => e.ruta)))]
        let urls = {}
        if (rutas.length) {
          const { data } = await sb.storage.from('op-archivos').createSignedUrls(rutas, 3600)
          urls = Object.fromEntries((data || []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]))
        }
        await Promise.all([LOGO, ...Object.values(urls)].map(cargarImagen))
        // Hojas en orden de ítem y área
        const num = (id) => items.find((i) => i.id === id)?.numero ?? 999
        const ordenados = [...docs].sort((a, b) => num(a.item_id) - num(b.item_id) || ordenArea(a.area) - ordenArea(b.area))
        const hojas = []
        for (const doc of ordenados) {
          const item = items.find((i) => i.id === doc.item_id)
          const ctx = { urls, cat, reglas: reglasDoc(doc, plantillas.find((p) => p.id === doc.plantilla_id)),
            datos: Object.fromEntries(datos.filter((x) => x.documento_id === doc.id).map((x) => [x.clave, x])), materiales: materiales.filter((m) => m.documento_id === doc.id) }
          const pags = paginas.filter((p) => p.documento_id === doc.id)
          if (doc.area === 'TERCEROS') hojas.push({ key: `rem-${doc.id}`, doc, item, ctx, formato: doc.formato || ajustes.formato_defecto, remision: true, tareas: tareasT.filter((x) => x.item_id === doc.item_id) })
          pags.forEach((p, i) => hojas.push({ key: p.id, doc, item, ctx, formato: p.formato || doc.formato || ajustes.formato_defecto, pagina: p,
            info: { pagina: i + 1, paginas: pags.length, opPagina: (numOP.desde[doc.id] ?? 0) + i + 1, opPaginas: numOP.total } }))
        }
        if (!cancel) setD({ orden, hojas, ajustes, docs: ordenados })
      } catch (e) { if (!cancel) setError(e.message) }
    })()
    return () => { cancel = true }
  }, [docIds.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const f = () => zonaRef.current && setAncho(zonaRef.current.clientWidth - 48)
    f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f)
  }, [d])
  useEffect(() => {
    const f = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f)
  }, [onClose])

  const nombreArchivo = useMemo(() => {
    if (!d) return 'Orden.pdf'
    const base = `OP ${etiquetaOP(d.orden)}`.replace(/[\\/:*?"<>|]/g, '-')
    if (d.docs.length === 1) { const x = d.docs[0], it = d.hojas[0]?.item; return `${base} - Item ${it?.numero ?? ''} - ${nombreArea(x.area)} - v${x.version}.pdf` }
    return `${base} - documentacion tecnica.pdf`
  }, [d])

  const generar = async (accion) => {
    const ventana = accion === 'imprimir' ? window.open('', '_blank') : null // se abre ya para que el navegador no la bloquee
    setTrabajando(accion === 'imprimir' ? 'Preparando la impresión…' : 'Generando el PDF…'); setError('')
    try {
      const { jsPDF } = await import('jspdf')
      let pdf = null
      for (const [i, h] of d.hojas.entries()) {
        const st = stages.current[i]; if (!st) continue
        const [wmm, hmm] = FORMATO_MM[h.formato], orient = wmm > hmm ? 'landscape' : 'portrait', tam = h.formato.startsWith('A3') ? 'a3' : 'a4'
        const img = st.toDataURL({ pixelRatio: DPI_PDF / st.scaleX(), mimeType: 'image/jpeg', quality: 0.9 })
        if (!pdf) pdf = new jsPDF({ orientation: orient, unit: 'mm', format: tam, compress: true })
        else pdf.addPage(tam, orient)
        pdf.addImage(img, 'JPEG', 0, 0, wmm, hmm, undefined, 'FAST')
        setTrabajando(`${accion === 'imprimir' ? 'Preparando la impresión' : 'Generando el PDF'}… ${i + 1} de ${d.hojas.length}`)
        await new Promise((r) => setTimeout(r, 0))
      }
      if (!pdf) throw new Error('No hay páginas para generar.')
      pdf.setProperties({ title: nombreArchivo.replace(/\.pdf$/, ''), creator: 'Sistema MQI' })
      if (accion === 'imprimir') { pdf.autoPrint(); ventana.location.href = pdf.output('bloburl') } else pdf.save(nombreArchivo)
    } catch (e) {
      ventana?.close()
      setError(/tainted|insecure/i.test(e.message) ? 'Una imagen no permitió generar el PDF (permiso de lectura). Vuelve a abrir la vista previa e inténtalo de nuevo.' : e.message)
    } finally { setTrabajando('') }
  }

  if (!d) return <div className="mesa-fondo previa-fondo"><div className="mesa-carga">{error ? <><Aviso>{error}</Aviso><button className="btn" onClick={onClose}>Cerrar</button></> : <Cargando texto="Preparando la vista previa…" />}</div></div>
  const sinPaginas = !d.hojas.length
  const borrador = d.docs.some((x) => x.estado !== 'liberada')
  return (
    <div className="mesa-fondo previa-fondo">
      <div className="previa">
        <div className="mesa-sup">
          <div className="mesa-tit"><b>Vista previa · OP {etiquetaOP(d.orden)}</b><span>{d.orden.proyecto} · {d.hojas.length} {d.hojas.length === 1 ? 'hoja' : 'hojas'}{borrador ? ' · incluye órdenes sin liberar (salen marcadas como BORRADOR)' : ''}</span></div>
          {trabajando && <span className="mesa-estado">{trabajando}</span>}
          <button className="btn btn-sm btn-sec" disabled={sinPaginas || !!trabajando} onClick={() => generar('imprimir')}>🖨 Imprimir</button>
          <button className="btn btn-sm" disabled={sinPaginas || !!trabajando} onClick={() => generar('pdf')}>⬇ Descargar PDF</button>
          <button className="btn btn-sm btn-sec" onClick={onClose}>Cerrar</button>
        </div>
        {error && <div className="mesa-error"><Aviso>{error}</Aviso></div>}
        <div className="previa-zona" ref={zonaRef}>
          {sinPaginas && <div className="vacio">Estas órdenes aún no tienen páginas. Se crean en la mesa de trabajo.</div>}
          {d.hojas.map((h, i) => {
            const [W, H] = FORMATO_PX[h.formato]
            const s = Math.min(1, ancho / W)
            return (
              <div key={h.key} className="previa-hoja" style={{ width: W * s, height: H * s }}>
                <Stage ref={(r) => { stages.current[i] = r }} width={W * s} height={H * s} scaleX={s} scaleY={s} listening={false}>
                  <Layer listening={false}>
                    <Rect width={W} height={H} fill="#ffffff" />
                    <MarcaAgua W={W} H={H} doc={h.doc} />
                    {h.remision
                      ? <Remision W={W} H={H} ctx={h.ctx} doc={h.doc} orden={d.orden} item={h.item} tareas={h.tareas} />
                      : (h.pagina.elementos || []).map((el) => <Elemento key={el.id} el={el} ctx={h.ctx} editable={false} herramienta="sel" onSel={() => {}} onCambio={() => {}} />)}
                    <Encabezado W={W} info={{ orden: d.orden, item: h.item, doc: h.doc, remision: h.remision, titulo: h.remision ? 'TERCEROS · REMISIÓN' : undefined, ...(h.info || {}) }} />
                    <Pie W={W} H={H} info={{ doc: h.doc, generado: true }} pie={d.ajustes.pie} />
                  </Layer>
                </Stage>
                <small className="previa-nombre">{h.remision ? 'Remisión a tercero' : `${nombreArea(h.doc.area)} · ${h.pagina.nombre || 'Página'}`}</small>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
