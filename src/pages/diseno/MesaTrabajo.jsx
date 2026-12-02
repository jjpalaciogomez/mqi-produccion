// ----- Mesa de trabajo visual de una orden por área (etapa 3) -----
// Páginas con imágenes, textos, líneas, flechas, formas, cotas y tablas vinculadas a los datos técnicos.
// Cada elemento se guarda como dato editable (JSON en op_paginas), nunca como imagen plana.
// Un editor a la vez (tomar_edicion), guardado automático y copia local por si se cae la conexión.
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Stage, Layer, Rect, Text, Line, Arrow, Ellipse, Image as KImage, Group, Transformer, Circle } from 'react-konva'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Cargando } from '../../ui.jsx'
import { reglasDoc, textoDato, nombreArea, TIPOS_MAT, etiquetaOP } from './OrdenesOP.jsx'
import { FORMATO_PX, NOMBRE_FORMATO, MARGEN, ENCABEZADO, useImagen, Encabezado, Pie, cargarAjustesOP, numeracionOP } from './paginaOP.jsx'
const VistaPrevia = lazy(() => import('./VistaPrevia.jsx'))

const COLORES = ['#111827', '#dc2626', '#2563eb', '#16a34a', '#ea580c', '#7c3aed', '#6b7280', '#ffffff']
const LINEALES = ['linea', 'flecha', 'cota']
const EDITABLE = ['borrador', 'en_elaboracion', 'devuelta']
const nuevoId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2))
const clon = (x) => JSON.parse(JSON.stringify(x))
const HERRAMIENTAS = [
  ['sel', '↖', 'Seleccionar y mover (V)'], ['texto', 'T', 'Texto (T)'], ['rect', '▭', 'Rectángulo (R)'], ['elipse', '◯', 'Elipse (E)'],
  ['linea', '╱', 'Línea (L)'], ['flecha', '➚', 'Flecha (A)'], ['cota', '↔', 'Cota con medida (C)'],
]
const ATAJO_HERR = { v: 'sel', t: 'texto', r: 'rect', e: 'elipse', l: 'linea', a: 'flecha', c: 'cota' }

// ---------- Imágenes: se comprimen en el navegador antes de subir (lado máx. 2.000 px, WebP) ----------
async function comprimir(file) {
  const bmp = await createImageBitmap(file)
  let lado = 2000, calidad = 0.82, blob = null, w = 0, h = 0
  for (let intento = 0; intento < 4; intento++) {
    const k = Math.min(1, lado / Math.max(bmp.width, bmp.height))
    w = Math.round(bmp.width * k); h = Math.round(bmp.height * k)
    const c = document.createElement('canvas'); c.width = w; c.height = h
    c.getContext('2d').drawImage(bmp, 0, 0, w, h)
    blob = await new Promise((r) => c.toBlob(r, 'image/webp', calidad))
    if (!blob || blob.type !== 'image/webp') blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', calidad))
    if (blob.size <= 450 * 1024) break
    calidad -= 0.12; lado = Math.round(lado * 0.85)
  }
  return { blob, w, h, tipo: blob.type }
}

// ---------- Tablas vinculadas a los datos de la orden ----------
export function contenidoTabla(el, ctx) {
  const cat = (id) => ctx.cat.find((c) => c.id === id)?.nombre || ''
  if (el.fuente === 'datos') {
    const filas = ctx.reglas.campos.map((c) => [c.etiqueta, textoDato(c, ctx.datos[c.clave]) || '—'])
    return { titulo: 'Datos técnicos', cab: ['Dato', 'Valor'], pesos: [1, 1.6], filas }
  }
  const tipo = (k) => TIPOS_MAT.find(([x]) => x === k)?.[1] || ''
  const filas = ctx.materiales.map((m) => [tipo(m.tipo), cat(m.catalogo_id) || m.descripcion || '', cat(m.referencia_id), cat(m.color_id), cat(m.espesor_id),
    m.cantidad !== null && m.cantidad !== undefined ? String(m.cantidad).replace('.', ',') : '', m.unidad || '', m.medidas || ''])
  return { titulo: 'Materiales, herrajes y acabados', cab: ['Tipo', 'Material / herraje', 'Referencia', 'Color', 'Espesor', 'Cant.', 'Und', 'Medidas'], pesos: [0.8, 1.6, 1.2, 0.9, 0.8, 0.5, 0.5, 0.9], filas }
}
export function Tabla({ el, ctx }) {
  const t = contenidoTabla(el, ctx)
  const tam = el.tam || 11, alto = Math.round(tam * 2), w = el.ancho
  const total = t.pesos.reduce((a, b) => a + b, 0)
  const xs = []; let acc = 0
  for (const p of t.pesos) { xs.push(acc); acc += (p / total) * w }
  const filas = t.filas.length ? t.filas : [['Sin datos', ...t.cab.slice(1).map(() => '')]]
  const out = [<Text key="tt" text={t.titulo} fontSize={tam + 1} fontStyle="bold" fill="#111827" y={-tam - 8} width={w} />]
  ;[t.cab, ...filas].forEach((fila, r) => {
    out.push(<Rect key={`r${r}`} y={r * alto} width={w} height={alto} fill={r === 0 ? '#e5e7eb' : r % 2 ? '#ffffff' : '#f9fafb'} stroke="#9ca3af" strokeWidth={0.6} />)
    fila.forEach((txt, c) => out.push(<Text key={`t${r}-${c}`} x={xs[c] + 4} y={r * alto + (alto - tam) / 2} width={(t.pesos[c] / total) * w - 8} text={String(txt ?? '')}
      fontSize={tam} fontStyle={r === 0 ? 'bold' : 'normal'} fill="#111827" wrap="none" ellipsis />))
  })
  xs.slice(1).forEach((x, i) => out.push(<Line key={`v${i}`} points={[x, 0, x, (filas.length + 1) * alto]} stroke="#9ca3af" strokeWidth={0.6} />))
  return out
}

// ---------- Un elemento del lienzo ----------
export function Elemento({ el, ctx, editable, herramienta, seleccionado, onSel, onCambio }) {
  const img = useImagen(el.tipo === 'imagen' ? ctx.urls[el.ruta] : null)
  const arrastrable = editable && herramienta === 'sel' && !el.bloqueado
  const comun = {
    id: el.id, name: 'el', x: el.x, y: el.y, rotation: el.rot || 0, draggable: arrastrable,
    onMouseDown: (e) => { if (herramienta === 'sel') { e.cancelBubble = true; onSel(el.id, e.evt.shiftKey) } },
    onTap: (e) => { e.cancelBubble = true; onSel(el.id, false) },
    onDragEnd: (e) => onCambio(el.id, { x: Math.round(e.target.x()), y: Math.round(e.target.y()) }),
    onTransformEnd: (e) => {
      const n = e.target, sx = n.scaleX(), sy = n.scaleY()
      n.scale({ x: 1, y: 1 })
      const sinAlto = ['texto', 'tabla'].includes(el.tipo)
      onCambio(el.id, { x: Math.round(n.x()), y: Math.round(n.y()), rot: Math.round(n.rotation()), ancho: Math.max(12, Math.round(el.ancho * sx)), ...(sinAlto ? {} : { alto: Math.max(8, Math.round(el.alto * sy)) }) })
    },
  }
  if (el.tipo === 'texto') return (
    <Group {...comun}>
      {el.fondo && <Rect width={el.ancho} height={Math.max(el.tam * 1.4, (el.texto || '').split('\n').length * el.tam * 1.25) + 8} fill={el.fondo} cornerRadius={3} />}
      <Text text={el.texto || ' '} width={el.ancho} fontSize={el.tam || 16} fill={el.color || '#111827'} fontStyle={el.negrita ? 'bold' : 'normal'} align={el.alinear || 'left'} padding={4} lineHeight={1.2} />
    </Group>
  )
  if (el.tipo === 'rect') return <Group {...comun}><Rect width={el.ancho} height={el.alto} stroke={el.color} strokeWidth={el.grosor || 2} fill={el.relleno || undefined} cornerRadius={el.redondeo || 0} /></Group>
  if (el.tipo === 'elipse') return <Group {...comun}><Ellipse x={el.ancho / 2} y={el.alto / 2} radiusX={el.ancho / 2} radiusY={el.alto / 2} stroke={el.color} strokeWidth={el.grosor || 2} fill={el.relleno || undefined} /></Group>
  if (el.tipo === 'imagen') return (
    <Group {...comun}>
      {img ? <KImage image={img} width={el.ancho} height={el.alto} /> : <><Rect width={el.ancho} height={el.alto} fill="#f3f4f6" stroke="#d1d5db" dash={[6, 4]} /><Text text="Cargando imagen…" width={el.ancho} y={el.alto / 2 - 8} align="center" fill="#6b7280" /></>}
    </Group>
  )
  if (el.tipo === 'tabla') return <Group {...comun}><Tabla el={el} ctx={ctx} /></Group>
  // Líneas, flechas y cotas: puntos relativos a (x, y)
  const [x1, y1, x2, y2] = el.puntos || [0, 0, 100, 0]
  const color = el.color || '#111827', g = el.grosor || 2
  if (el.tipo === 'linea') return <Group {...comun}><Line points={[x1, y1, x2, y2]} stroke={color} strokeWidth={g} hitStrokeWidth={14} dash={el.punteada ? [8, 6] : undefined} /></Group>
  if (el.tipo === 'flecha') return <Group {...comun}><Arrow points={[x1, y1, x2, y2]} stroke={color} fill={color} strokeWidth={g} pointerLength={10 + g * 2} pointerWidth={8 + g * 2} hitStrokeWidth={14} /></Group>
  // Cota: línea con flechas en los extremos, marcas perpendiculares y la medida encima
  const ang = Math.atan2(y2 - y1, x2 - x1), px = -Math.sin(ang) * 9, py = Math.cos(ang) * 9
  const largo = Math.hypot(x2 - x1, y2 - y1), grados = (ang * 180) / Math.PI, leer = grados > 90 || grados < -90
  const tam = el.tam || 13
  return (
    <Group {...comun}>
      <Arrow points={[x1, y1, x2, y2]} stroke={color} fill={color} strokeWidth={g} pointerAtBeginning pointerLength={8} pointerWidth={7} hitStrokeWidth={14} />
      <Line points={[x1 - px, y1 - py, x1 + px, y1 + py]} stroke={color} strokeWidth={g} />
      <Line points={[x2 - px, y2 - py, x2 + px, y2 + py]} stroke={color} strokeWidth={g} />
      <Group x={(x1 + x2) / 2} y={(y1 + y2) / 2} rotation={leer ? grados + 180 : grados}>
        <Text text={el.texto || ''} fontSize={tam} fill={color} fontStyle="bold" width={Math.max(largo, 60)} offsetX={Math.max(largo, 60) / 2} offsetY={tam + 6} align="center" />
      </Group>
    </Group>
  )
}

// ===================================================================================
export default function MesaTrabajo({ docId, perfil, gestor, puedeOP, soloLectura, onClose }) {
  const [d, setD] = useState(null)                 // doc, orden, item, plantilla, cat
  const [vivo, setVivo] = useState({ datos: {}, materiales: [] })
  const [paginas, setPaginas] = useState([])
  const [actual, setActual] = useState(0)
  const [urls, setUrls] = useState({})
  const [sel, setSel] = useState([])
  const [herr, setHerr] = useState('sel')
  const [zoom, setZoom] = useState(null)
  const [modo, setModo] = useState(null)           // 'edicion' | 'lectura'
  const [ocupadaPor, setOcupadaPor] = useState('')
  const [estadoG, setEstadoG] = useState('guardado') // guardado | pendiente | guardando | error
  const [error, setError] = useState('')
  const [panel, setPanel] = useState('props')
  const [subiendo, setSubiendo] = useState(0)
  const [dibujo, setDibujo] = useState(null)
  const [previa, setPrevia] = useState(false)
  const stageRef = useRef(null), trRef = useRef(null), zonaRef = useRef(null), archivoRef = useRef(null)
  const pasado = useRef([]), futuro = useRef([]), sucias = useRef(new Set()), copia = useRef(null), timer = useRef(null)
  const pagRef = useRef(paginas); pagRef.current = paginas
  const claveLocal = `mqi-mesa-${docId}`

  // ---------- Carga ----------
  const cargarVivo = useCallback(async () => {
    const [datos, materiales] = await Promise.all([
      q(sb.from('op_datos').select('*').eq('documento_id', docId)),
      q(sb.from('op_materiales').select('*').eq('documento_id', docId).order('orden').order('actualizado')),
    ])
    setVivo({ datos: Object.fromEntries(datos.map((x) => [x.clave, x])), materiales })
  }, [docId])
  useEffect(() => {
    let cancel = false
    ;(async () => {
      try {
        const doc = await q(sb.from('op_documentos').select('*').eq('id', docId).single())
        const [orden, item, plantilla, cat, pags, archivos, ajustes, docsOP, itemsOP] = await Promise.all([
          q(sb.from('ordenes').select('id, numero, numero_provisional, diseno_ot, cliente, proyecto').eq('id', doc.orden_id).single()),
          q(sb.from('items').select('id, numero, descripcion, cantidad').eq('id', doc.item_id).single()),
          doc.plantilla_id ? q(sb.from('plantillas_op').select('*').eq('id', doc.plantilla_id).maybeSingle()) : null,
          q(sb.from('catalogo_tecnico').select('id, tipo, nombre, codigo')),
          q(sb.from('op_paginas').select('*').eq('documento_id', docId).order('orden')),
          q(sb.from('op_archivos').select('ruta').eq('documento_id', docId)),
          cargarAjustesOP(),
          q(sb.from('op_documentos').select('id, item_id, area').eq('orden_id', doc.orden_id)),
          q(sb.from('items').select('id, numero').eq('orden_id', doc.orden_id)),
        ])
        // Numeración de la OP: páginas de las demás órdenes (ítem × área) de la misma OP
        const pagsOP = docsOP.length ? await q(sb.from('op_paginas').select('documento_id').in('documento_id', docsOP.map((x) => x.id))) : []
        const porDoc = {}; pagsOP.forEach((p) => { porDoc[p.documento_id] = (porDoc[p.documento_id] || 0) + 1 })
        const numOP = numeracionOP(docsOP, itemsOP, porDoc)
        await cargarVivo()
        const editable = !soloLectura && ((gestor && doc.estado !== 'liberada') || (EDITABLE.includes(doc.estado) && puedeOP))
        let m = 'lectura'
        if (editable) {
          const r = await q(sb.rpc('tomar_edicion', { p_doc: docId }))
          if (r?.ok) m = 'edicion'; else if (r?.motivo === 'ocupada') setOcupadaPor(r.nombre || 'otra persona')
        }
        let lista = pags
        if (!lista.length && m === 'edicion') {
          // Páginas que propone la plantilla, cada una con su formato (p. ej. planos en A3 horizontal)
          const propuestas = (plantilla?.paginas || []).filter((p) => (p.nombre || '').trim())
          lista = await q(sb.from('op_paginas').insert((propuestas.length ? propuestas : [{ nombre: 'Página 1' }]).map((p, i) => ({ documento_id: docId, orden: i + 1, nombre: p.nombre.trim(),
            formato: p.formato && ajustes.formatos.includes(p.formato) ? p.formato : null, elementos: [] }))).select())
          lista.sort((a, b) => a.orden - b.orden)
        }
        // Copia local de cambios que no alcanzaron a guardarse
        if (m === 'edicion') {
          try {
            const c = JSON.parse(localStorage.getItem(claveLocal) || 'null')
            const ultima = Math.max(0, ...lista.map((p) => Date.parse(p.actualizado) || 0))
            if (c && c.ts > ultima && window.confirm('Hay cambios de esta orden que no alcanzaron a guardarse (se cerró la ventana o se cayó la conexión). ¿Recuperarlos?')) {
              lista = lista.map((p) => (c.paginas[p.id] ? { ...p, elementos: c.paginas[p.id] } : p))
              Object.keys(c.paginas).forEach((id) => sucias.current.add(id))
            } else localStorage.removeItem(claveLocal)
          } catch { /* sin almacenamiento local */ }
        }
        const rutas = [...new Set([...archivos.map((a) => a.ruta), ...lista.flatMap((p) => (p.elementos || []).filter((e) => e.tipo === 'imagen').map((e) => e.ruta))])]
        if (rutas.length) {
          const { data } = await sb.storage.from('op-archivos').createSignedUrls(rutas, 8 * 3600)
          if (!cancel) setUrls(Object.fromEntries((data || []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl])))
        }
        if (cancel) return
        setD({ doc, orden, item, plantilla, cat, editable, ajustes, numOP, propiasGuardadas: porDoc[docId] || 0 })
        setPaginas(lista); setModo(m)
        if (sucias.current.size) setEstadoG('pendiente')
      } catch (e) { if (!cancel) setError(e.message) }
    })()
    return () => { cancel = true }
  }, [docId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEnVivo(() => { cargarVivo().catch(() => {}) }, ['op_datos', 'op_materiales'])

  const edicion = modo === 'edicion'
  // Renovar la edición mientras la mesa está abierta; soltarla al cerrar
  useEffect(() => {
    if (!edicion) return
    const t = setInterval(() => { sb.rpc('tomar_edicion', { p_doc: docId }) }, 45000)
    return () => { clearInterval(t); sb.rpc('soltar_edicion', { p_doc: docId }) }
  }, [edicion, docId])

  // ---------- Guardado automático ----------
  const guardar = useCallback(async () => {
    clearTimeout(timer.current)
    const ids = [...sucias.current]
    if (!ids.length) return true
    setEstadoG('guardando')
    try {
      for (const id of ids) {
        const p = pagRef.current.find((x) => x.id === id)
        if (!p) { sucias.current.delete(id); continue }
        let miniatura
        if (pagRef.current[actualRef.current]?.id === id && stageRef.current) {
          try {
            const [w] = FORMATO_PX[p.formato || d?.doc.formato || 'A4H']
            const tr = trRef.current; tr?.visible(false)
            try { miniatura = stageRef.current.toDataURL({ pixelRatio: 220 / (w * stageRef.current.scaleX()), mimeType: 'image/webp', quality: 0.6 }) } finally { tr?.visible(true) }
          } catch { /* imagen sin permiso de lectura: se guarda sin miniatura */ }
        }
        await q(sb.from('op_paginas').update({ elementos: p.elementos, nombre: p.nombre, formato: p.formato, ...(miniatura ? { miniatura } : {}), actualizado: new Date().toISOString() }).eq('id', id))
        sucias.current.delete(id)
        if (miniatura) setPaginas((ps) => { const out = ps.map((x) => (x.id === id ? { ...x, miniatura } : x)); pagRef.current = out; return out })
      }
      try { localStorage.removeItem(claveLocal) } catch { /* */ }
      setEstadoG('guardado'); return true
    } catch (e) { setEstadoG('error'); setError(`No se pudo guardar: ${e.message}. Los cambios quedan en este navegador; se reintenta solo.`); timer.current = setTimeout(() => guardar(), 8000); return false }
  }, [claveLocal, d])
  const actualRef = useRef(actual); actualRef.current = actual
  const marcar = useCallback((ids) => {
    ids.forEach((id) => sucias.current.add(id))
    setEstadoG('pendiente')
    try { localStorage.setItem(claveLocal, JSON.stringify({ ts: Date.now(), paginas: Object.fromEntries(pagRef.current.filter((p) => sucias.current.has(p.id)).map((p) => [p.id, p.elementos])) })) } catch { /* */ }
    clearTimeout(timer.current); timer.current = setTimeout(() => guardar(), 1500)
  }, [claveLocal, guardar])
  useEffect(() => {
    const f = (e) => { if (sucias.current.size) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', f); return () => window.removeEventListener('beforeunload', f)
  }, [])

  // ---------- Cambios con deshacer ----------
  const pag = paginas[actual]
  const fmt = pag?.formato || d?.doc.formato || 'A4H'
  const [W, H] = FORMATO_PX[fmt]
  const cambiar = useCallback((fn, { historial = true } = {}) => {
    setPaginas((ps) => {
      const p = ps[actualRef.current]; if (!p) return ps
      const nuevos = fn(p.elementos)
      if (nuevos === p.elementos) return ps
      if (historial) { pasado.current.push({ id: p.id, els: p.elementos }); if (pasado.current.length > 80) pasado.current.shift(); futuro.current = [] }
      const out = ps.map((x, i) => (i === actualRef.current ? { ...x, elementos: nuevos } : x))
      pagRef.current = out
      return out
    })
    marcar([pagRef.current[actualRef.current]?.id].filter(Boolean))
  }, [marcar])
  const cambiarEl = useCallback((id, cambios) => cambiar((els) => els.map((e) => (e.id === id ? { ...e, ...cambios } : e))), [cambiar])
  const cambiarSel = (cambios) => cambiar((els) => els.map((e) => (sel.includes(e.id) ? { ...e, ...(typeof cambios === 'function' ? cambios(e) : cambios) } : e)))
  const deshacerRehacer = (de, a) => {
    const paso = de.current.pop(); if (!paso) return
    setPaginas((ps) => {
      const i = ps.findIndex((p) => p.id === paso.id); if (i < 0) return ps
      a.current.push({ id: paso.id, els: ps[i].elementos })
      const out = ps.map((p, k) => (k === i ? { ...p, elementos: paso.els } : p)); pagRef.current = out
      setActual(i); return out
    })
    setSel([]); marcar([paso.id])
  }
  const deshacer = () => deshacerRehacer(pasado, futuro)
  const rehacer = () => deshacerRehacer(futuro, pasado)

  const agregar = (el) => { cambiar((els) => [...els, el]); setSel([el.id]); setHerr('sel') }
  const borrarSel = () => { if (!sel.length) return; const bloq = new Set(pag.elementos.filter((e) => e.bloqueado).map((e) => e.id)); cambiar((els) => els.filter((e) => !sel.includes(e.id) || bloq.has(e.id))); setSel([]) }
  const duplicarSel = () => {
    const nuevos = pag.elementos.filter((e) => sel.includes(e.id)).map((e) => ({ ...clon(e), id: nuevoId(), x: e.x + 20, y: e.y + 20, bloqueado: false }))
    if (!nuevos.length) return
    cambiar((els) => [...els, ...nuevos]); setSel(nuevos.map((e) => e.id))
  }
  const ordenar = (accion) => cambiar((els) => {
    const s = els.filter((e) => sel.includes(e.id)), resto = els.filter((e) => !sel.includes(e.id))
    if (accion === 'frente') return [...resto, ...s]
    if (accion === 'fondo') return [...s, ...resto]
    const out = [...els]
    const idxs = out.map((e, i) => (sel.includes(e.id) ? i : -1)).filter((i) => i >= 0)
    if (accion === 'adelante') for (const i of idxs.reverse()) { if (i < out.length - 1 && !sel.includes(out[i + 1].id)) [out[i], out[i + 1]] = [out[i + 1], out[i]] }
    if (accion === 'atras') for (const i of idxs) { if (i > 0 && !sel.includes(out[i - 1].id)) [out[i], out[i - 1]] = [out[i - 1], out[i]] }
    return out
  })
  // Alinear: un elemento contra la página (márgenes); varios, entre ellos
  const alinear = (modoA) => {
    const st = stageRef.current; if (!st || !sel.length) return
    const cajas = Object.fromEntries(sel.map((id) => { const n = st.findOne('#' + id); return [id, n ? n.getClientRect({ relativeTo: st.findOne('Layer') }) : null] }).filter(([, r]) => r))
    const rs = Object.values(cajas); if (!rs.length) return
    const ref = rs.length === 1 ? { x: MARGEN, y: MARGEN + ENCABEZADO, width: W - 2 * MARGEN, height: H - 2 * MARGEN - ENCABEZADO }
      : { x: Math.min(...rs.map((r) => r.x)), y: Math.min(...rs.map((r) => r.y)), width: Math.max(...rs.map((r) => r.x + r.width)) - Math.min(...rs.map((r) => r.x)), height: Math.max(...rs.map((r) => r.y + r.height)) - Math.min(...rs.map((r) => r.y)) }
    cambiar((els) => els.map((e) => {
      const r = cajas[e.id]; if (!r || e.bloqueado) return e
      let dx = 0, dy = 0
      if (modoA === 'izq') dx = ref.x - r.x; if (modoA === 'der') dx = ref.x + ref.width - (r.x + r.width); if (modoA === 'cen') dx = ref.x + ref.width / 2 - (r.x + r.width / 2)
      if (modoA === 'arr') dy = ref.y - r.y; if (modoA === 'aba') dy = ref.y + ref.height - (r.y + r.height); if (modoA === 'med') dy = ref.y + ref.height / 2 - (r.y + r.height / 2)
      return { ...e, x: Math.round(e.x + dx), y: Math.round(e.y + dy) }
    }))
  }

  // ---------- Imágenes ----------
  const subirImagenes = async (files, donde) => {
    if (!edicion) return
    const imgs = [...files].filter((f) => /^image\/(png|jpe?g|webp|gif|bmp)$/i.test(f.type))
    if (!imgs.length) return
    setSubiendo((n) => n + imgs.length); setError('')
    for (const [k, f] of imgs.entries()) {
      try {
        const c = await comprimir(f)
        const ext = c.tipo === 'image/webp' ? 'webp' : 'jpg'
        const ruta = `${d.orden.id}/${docId}/${nuevoId()}.${ext}`
        const { error: e1 } = await sb.storage.from('op-archivos').upload(ruta, c.blob, { contentType: c.tipo, upsert: false })
        if (e1) throw e1
        await q(sb.from('op_archivos').insert({ documento_id: docId, ruta, nombre: f.name || 'imagen pegada', tipo: c.tipo, bytes: c.blob.size, ancho: c.w, alto: c.h }))
        const { data } = await sb.storage.from('op-archivos').createSignedUrl(ruta, 8 * 3600)
        if (data?.signedUrl) setUrls((u) => ({ ...u, [ruta]: data.signedUrl }))
        const maxW = (W - 2 * MARGEN) * 0.6, maxH = (H - 2 * MARGEN - ENCABEZADO) * 0.6, k2 = Math.min(1, maxW / c.w, maxH / c.h)
        const w = Math.round(c.w * k2), h = Math.round(c.h * k2)
        const x = donde ? Math.round(donde.x - w / 2) + k * 20 : Math.round((W - w) / 2) + k * 20
        const y = donde ? Math.round(donde.y - h / 2) + k * 20 : Math.round(MARGEN + ENCABEZADO + (H - ENCABEZADO - 2 * MARGEN - h) / 2) + k * 20
        agregar({ id: nuevoId(), tipo: 'imagen', ruta, x, y, ancho: w, alto: h, anchoOrig: c.w, altoOrig: c.h, rot: 0 })
      } catch (e) { setError(`No se pudo subir la imagen: ${e.message}`) } finally { setSubiendo((n) => n - 1) }
    }
  }

  // ---------- Teclado y portapapeles ----------
  useEffect(() => {
    if (!edicion) return
    const enCampo = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')
    const tecla = (e) => {
      if (enCampo(e) || previa) return
      const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
      if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); deshacer() }
      else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); rehacer() }
      else if (ctrl && k === 'd') { e.preventDefault(); duplicarSel() }
      else if (ctrl && k === 'c') { copia.current = pag.elementos.filter((x) => sel.includes(x.id)).map(clon) }
      else if (ctrl && k === 's') { e.preventDefault(); guardar() }
      else if (k === 'delete' || k === 'backspace') { e.preventDefault(); borrarSel() }
      else if (k === 'escape') { setSel([]); setHerr('sel'); setDibujo(null) }
      else if (k.startsWith('arrow') && sel.length) {
        e.preventDefault(); const p = e.shiftKey ? 10 : 1
        const dx = k === 'arrowleft' ? -p : k === 'arrowright' ? p : 0, dy = k === 'arrowup' ? -p : k === 'arrowdown' ? p : 0
        cambiarSel((x) => (x.bloqueado ? {} : { x: x.x + dx, y: x.y + dy }))
      } else if (!ctrl && ATAJO_HERR[k]) setHerr(ATAJO_HERR[k])
    }
    const pegar = (e) => {
      if (enCampo(e) || previa) return
      const files = [...(e.clipboardData?.files || [])]
      if (files.length) { e.preventDefault(); subirImagenes(files); return }
      if (copia.current?.length) {
        e.preventDefault()
        const nuevos = copia.current.map((x) => ({ ...clon(x), id: nuevoId(), x: x.x + 20, y: x.y + 20, bloqueado: false }))
        copia.current = nuevos.map(clon)
        cambiar((els) => [...els, ...nuevos]); setSel(nuevos.map((x) => x.id))
      }
    }
    window.addEventListener('keydown', tecla); window.addEventListener('paste', pegar)
    return () => { window.removeEventListener('keydown', tecla); window.removeEventListener('paste', pegar) }
  })

  // Zoom inicial: la página cabe a lo ancho
  useEffect(() => {
    if (!zonaRef.current || !d) return
    const ajustar = () => setZoom((z) => z ?? Math.max(0.25, Math.min(1.5, (zonaRef.current.clientWidth - 48) / W)))
    ajustar()
  }, [d, W])
  const ajustarAncho = () => setZoom(Math.max(0.25, Math.min(2, (zonaRef.current.clientWidth - 48) / W)))
  const ajustarPagina = () => setZoom(Math.max(0.2, Math.min((zonaRef.current.clientWidth - 48) / W, (zonaRef.current.clientHeight - 48) / H)))

  // Transformer sobre lo seleccionado (las líneas usan manijas propias)
  useEffect(() => {
    const tr = trRef.current, st = stageRef.current
    if (!tr || !st || !pag) return
    const nodos = sel.map((id) => pag.elementos.find((e) => e.id === id)).filter((e) => e && !LINEALES.includes(e.tipo) && !e.bloqueado)
      .map((e) => st.findOne('#' + e.id)).filter(Boolean)
    tr.nodes(edicion && herr === 'sel' ? nodos : []); tr.getLayer()?.batchDraw()
  }, [sel, pag, herr, edicion])

  // ---------- Páginas ----------
  const cambiarPagina = async (i) => { if (i === actual) return; await guardar(); setSel([]); setActual(i) }
  const agregarPagina = async (duplicar) => {
    await guardar()
    const base = duplicar ? pag : null
    const orden = Math.max(0, ...paginas.map((p) => p.orden)) + 1
    try {
      const [nueva] = await q(sb.from('op_paginas').insert({ documento_id: docId, orden, nombre: base ? `${base.nombre || 'Página'} (copia)` : `Página ${paginas.length + 1}`, formato: base?.formato || null,
        elementos: base ? base.elementos.map((e) => ({ ...clon(e), id: nuevoId() })) : [] }).select())
      const out = [...paginas.slice(0, actual + 1), nueva, ...paginas.slice(actual + 1)]
      await Promise.all(out.map((p, i) => (p.orden !== i + 1 ? q(sb.from('op_paginas').update({ orden: i + 1 }).eq('id', p.id)) : null)))
      setPaginas(out.map((p, i) => ({ ...p, orden: i + 1 }))); setActual(actual + 1); setSel([])
    } catch (e) { setError(e.message) }
  }
  const borrarPagina = async () => {
    if (paginas.length <= 1) { setError('La orden necesita al menos una página.'); return }
    if (!window.confirm(`¿Eliminar la página «${pag.nombre || actual + 1}» con todo su contenido? No se puede deshacer.`)) return
    try {
      sucias.current.delete(pag.id)
      await q(sb.from('op_paginas').delete().eq('id', pag.id))
      const out = paginas.filter((_, i) => i !== actual)
      pasado.current = pasado.current.filter((x) => x.id !== pag.id); futuro.current = futuro.current.filter((x) => x.id !== pag.id)
      setPaginas(out); setActual(Math.max(0, actual - 1)); setSel([])
    } catch (e) { setError(e.message) }
  }
  const moverPagina = async (dir) => {
    const j = actual + dir; if (j < 0 || j >= paginas.length) return
    const out = [...paginas]; [out[actual], out[j]] = [out[j], out[actual]]
    try { await Promise.all(out.map((p, i) => q(sb.from('op_paginas').update({ orden: i + 1 }).eq('id', p.id)))); setPaginas(out.map((p, i) => ({ ...p, orden: i + 1 }))); setActual(j) } catch (e) { setError(e.message) }
  }
  const renombrar = () => {
    const n = window.prompt('Nombre de la página', pag.nombre || ''); if (n === null) return
    setPaginas((ps) => { const out = ps.map((p, i) => (i === actual ? { ...p, nombre: n.trim() || null } : p)); pagRef.current = out; return out }); marcar([pag.id])
  }
  const cambiarFormato = (f) => { setPaginas((ps) => { const out = ps.map((p, i) => (i === actual ? { ...p, formato: f } : p)); pagRef.current = out; return out }); marcar([pag.id]); setZoom(null) }

  const cerrar = async () => {
    if (edicion && sucias.current.size) { const ok = await guardar(); if (!ok && !window.confirm('No se pudo guardar. ¿Cerrar de todos modos? Los cambios quedan en este navegador y se ofrecerán al volver a abrir.')) return }
    onClose()
  }

  const ctx = useMemo(() => ({ urls, cat: d?.cat || [], datos: vivo.datos, materiales: vivo.materiales, reglas: d ? reglasDoc(d.doc, d.plantilla) : { campos: [] } }), [urls, d, vivo])

  if (error && !d) return <div className="mesa-fondo"><div className="mesa-carga"><Aviso>{error}</Aviso><button className="btn" onClick={onClose}>Cerrar</button></div></div>
  if (d && modo && !pag) return <div className="mesa-fondo"><div className="mesa-carga"><p>{ocupadaPor ? `${ocupadaPor} tiene abierta esta orden en la mesa de trabajo. Inténtalo cuando la cierre.` : 'Esta orden aún no tiene páginas.'}</p><button className="btn" onClick={onClose}>Cerrar</button></div></div>
  if (!d || !modo) return <div className="mesa-fondo"><div className="mesa-carga"><Cargando texto="Abriendo la mesa de trabajo…" /></div></div>

  // ---------- Dibujo con el puntero ----------
  const puntero = () => stageRef.current.getRelativePointerPosition()
  const alPresionar = (e) => {
    if (!edicion) return
    const vacio = e.target === e.target.getStage() || e.target.name() === 'fondo'
    if (herr === 'sel') { if (vacio) setSel([]); return }
    const p = puntero()
    if (LINEALES.includes(herr)) { setDibujo({ x: Math.round(p.x), y: Math.round(p.y), dx: 0, dy: 0 }); return }
    const x = Math.round(p.x), y = Math.round(p.y)
    if (herr === 'texto') agregar({ id: nuevoId(), tipo: 'texto', x, y, ancho: 260, texto: 'Texto', tam: 18, color: '#111827', alinear: 'left', rot: 0 })
    if (herr === 'rect') agregar({ id: nuevoId(), tipo: 'rect', x, y, ancho: 180, alto: 110, color: '#dc2626', grosor: 3, relleno: '', rot: 0 })
    if (herr === 'elipse') agregar({ id: nuevoId(), tipo: 'elipse', x, y, ancho: 150, alto: 110, color: '#dc2626', grosor: 3, relleno: '', rot: 0 })
  }
  const alMover = () => { if (!dibujo) return; const p = puntero(); setDibujo((x) => ({ ...x, dx: Math.round(p.x - x.x), dy: Math.round(p.y - x.y) })) }
  const alSoltar = () => {
    if (!dibujo) return
    const { x, y } = dibujo; let { dx, dy } = dibujo
    if (Math.hypot(dx, dy) < 6) { dx = 160; dy = 0 }
    const base = { id: nuevoId(), tipo: herr, x, y, puntos: [0, 0, dx, dy], color: herr === 'cota' ? '#111827' : '#dc2626', grosor: herr === 'cota' ? 1.5 : 3, rot: 0 }
    agregar(herr === 'cota' ? { ...base, texto: '0 mm', tam: 13 } : base)
    setDibujo(null)
  }
  const rueda = (e) => {
    if (!e.evt.ctrlKey && !e.evt.metaKey) return
    e.evt.preventDefault()
    setZoom((z) => Math.max(0.2, Math.min(3, (z || 1) * (e.evt.deltaY < 0 ? 1.1 : 1 / 1.1))))
  }
  const z = zoom || 1
  const una = sel.length === 1 ? pag.elementos.find((e) => e.id === sel[0]) : null
  const seleccion = pag.elementos.filter((e) => sel.includes(e.id))

  return (
    <div className="mesa-fondo" onDragOver={(e) => { if (edicion) e.preventDefault() }}
      onDrop={(e) => { if (!edicion || !e.dataTransfer.files.length) return; e.preventDefault(); const r = stageRef.current?.container().getBoundingClientRect(); subirImagenes(e.dataTransfer.files, r ? { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z } : null) }}>
      <div className={`mesa${edicion ? '' : ' lectura'}`}>
        {/* Barra superior: proyecto, ítem, área, estado y acciones */}
        <div className="mesa-sup">
          <div className="mesa-tit"><b>OP {etiquetaOP(d.orden)} · Ítem {d.item.numero} · {nombreArea(d.doc.area)}</b><span>{d.item.descripcion} · {d.orden.cliente} · versión {d.doc.version}</span></div>
          {edicion && <div className="mesa-grupo"><button className="btn-mini" onClick={deshacer} disabled={!pasado.current.length} title="Deshacer (Ctrl+Z)">↶</button><button className="btn-mini" onClick={rehacer} disabled={!futuro.current.length} title="Rehacer (Ctrl+Y)">↷</button></div>}
          <div className="mesa-grupo">
            <button className="btn-mini" onClick={() => setZoom(Math.max(0.2, z / 1.2))} title="Alejar (Ctrl + rueda)">−</button>
            <span className="mesa-zoom">{Math.round(z * 100)} %</span>
            <button className="btn-mini" onClick={() => setZoom(Math.min(3, z * 1.2))} title="Acercar (Ctrl + rueda)">+</button>
            <button className="btn-mini" onClick={ajustarAncho} title="Ajustar al ancho">↔</button>
            <button className="btn-mini" onClick={ajustarPagina} title="Ver la página completa">⤢</button>
          </div>
          {edicion && <select value={fmt} onChange={(e) => cambiarFormato(e.target.value)} title="Formato de esta página">{Object.entries(NOMBRE_FORMATO).filter(([k]) => k === fmt || d.ajustes.formatos.includes(k)).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}
          <button className="btn btn-sm btn-sec" onClick={async () => { if (edicion) await guardar(); setPrevia(true) }} title="Ver todas las páginas como quedan impresas, descargar el PDF o imprimir">Vista previa / PDF</button>
          <span className={`mesa-estado ${edicion ? estadoG : ''}`}>{!edicion ? (ocupadaPor ? `Solo lectura: la está editando ${ocupadaPor}` : 'Solo lectura') : subiendo ? `Subiendo ${subiendo} imagen(es)…` : { guardado: '✓ Guardado', pendiente: 'Cambios sin guardar…', guardando: 'Guardando…', error: '⚠ Sin guardar' }[estadoG]}</span>
          <button className="btn btn-sm" onClick={cerrar}>Cerrar</button>
        </div>
        {error && <div className="mesa-error"><Aviso>{error}</Aviso><button className="btn-mini" onClick={() => setError('')}>×</button></div>}

        {/* Herramientas */}
        {edicion && (
          <div className="mesa-herr">
            {HERRAMIENTAS.map(([k, ic, t]) => <button key={k} className={herr === k ? 'sel' : ''} title={t} onClick={() => setHerr(k)}>{ic}</button>)}
            <button title="Imagen: cargar, arrastrar a la página o pegar con Ctrl+V" onClick={() => archivoRef.current?.click()}>🖼</button>
            <button title="Tabla de materiales (se actualiza sola con los datos de la orden)" onClick={() => agregar({ id: nuevoId(), tipo: 'tabla', fuente: 'materiales', x: MARGEN, y: MARGEN + ENCABEZADO + 30, ancho: W - 2 * MARGEN, tam: 11, rot: 0 })}>▦</button>
            <button title="Tabla de datos técnicos (se actualiza sola)" onClick={() => agregar({ id: nuevoId(), tipo: 'tabla', fuente: 'datos', x: MARGEN, y: MARGEN + ENCABEZADO + 30, ancho: 420, tam: 12, rot: 0 })}>≣</button>
            <input ref={archivoRef} type="file" accept="image/*" multiple hidden onChange={(e) => { subirImagenes(e.target.files); e.target.value = '' }} />
          </div>
        )}

        {/* Lienzo */}
        <div className="mesa-zona" ref={zonaRef}>
          <div className="mesa-hoja" style={{ width: W * z, height: H * z }}>
            <Stage ref={stageRef} width={W * z} height={H * z} scaleX={z} scaleY={z}
              onMouseDown={alPresionar} onTouchStart={alPresionar} onMouseMove={alMover} onMouseUp={alSoltar} onTouchEnd={alSoltar} onWheel={rueda}
              style={{ cursor: edicion && herr !== 'sel' ? 'crosshair' : 'default' }}>
              <Layer>
                <Rect name="fondo" width={W} height={H} fill="#ffffff" />
                <Encabezado W={W} info={{ orden: d.orden, item: d.item, doc: d.doc, pagina: actual + 1, paginas: paginas.length,
                  opPagina: (d.numOP.desde[docId] ?? 0) + actual + 1, opPaginas: d.numOP.total - d.propiasGuardadas + paginas.length }} />
                <Pie W={W} H={H} info={{ doc: d.doc }} pie={d.ajustes.pie} />
                {edicion && <Rect x={MARGEN} y={MARGEN} width={W - 2 * MARGEN} height={H - 2 * MARGEN} stroke="#e2e8f0" dash={[4, 6]} strokeWidth={1} listening={false} />}
                {pag.elementos.map((el) => (
                  <Elemento key={el.id} el={el} ctx={ctx} editable={edicion} herramienta={herr} seleccionado={sel.includes(el.id)}
                    onSel={(id, sumar) => setSel((s) => (sumar ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : (s.includes(id) && s.length > 1 ? s : [id])))}
                    onCambio={cambiarEl} />
                ))}
                {/* Manijas de los extremos de líneas, flechas y cotas */}
                {edicion && herr === 'sel' && seleccion.filter((e) => LINEALES.includes(e.tipo) && !e.bloqueado).map((e) => [0, 1].map((k) => (
                  <Circle key={e.id + k} x={e.x + e.puntos[k * 2]} y={e.y + e.puntos[k * 2 + 1]} radius={6 / z} fill="#ffffff" stroke="#2563eb" strokeWidth={2 / z} draggable
                    onMouseDown={(ev) => { ev.cancelBubble = true }}
                    onDragMove={(ev) => { const p = [...e.puntos]; p[k * 2] = Math.round(ev.target.x() - e.x); p[k * 2 + 1] = Math.round(ev.target.y() - e.y); cambiarEl(e.id, { puntos: p }) }} />
                ))).flat()}
                {dibujo && (herr === 'cota'
                  ? <Arrow x={dibujo.x} y={dibujo.y} points={[0, 0, dibujo.dx, dibujo.dy]} stroke="#111827" fill="#111827" pointerAtBeginning strokeWidth={1.5} />
                  : herr === 'flecha' ? <Arrow x={dibujo.x} y={dibujo.y} points={[0, 0, dibujo.dx, dibujo.dy]} stroke="#dc2626" fill="#dc2626" strokeWidth={3} />
                    : <Line x={dibujo.x} y={dibujo.y} points={[0, 0, dibujo.dx, dibujo.dy]} stroke="#dc2626" strokeWidth={3} />)}
                <Transformer ref={trRef} rotateEnabled keepRatio={false} ignoreStroke anchorSize={8}
                  enabledAnchors={una && ['texto', 'tabla'].includes(una.tipo) ? ['middle-left', 'middle-right'] : undefined}
                  boundBoxFunc={(viejo, nuevo) => (nuevo.width < 10 || nuevo.height < 6 ? viejo : nuevo)} />
              </Layer>
            </Stage>
          </div>
        </div>

        {/* Propiedades y datos */}
        {edicion && (
          <div className="mesa-der">
            <div className="segmentado"><button className={panel === 'props' ? 'sel' : ''} onClick={() => setPanel('props')}>Propiedades</button><button className={panel === 'datos' ? 'sel' : ''} onClick={() => setPanel('datos')}>Datos de la orden</button></div>
            {panel === 'datos' ? <PanelDatos ctx={ctx} /> : !seleccion.length ? (
              <div className="mesa-ayuda">
                <p><b>Selecciona</b> un elemento para ver sus propiedades (Mayús + clic para varios).</p>
                <p>Imágenes: botón 🖼, arrastrar a la página o <b>Ctrl+V</b> desde Illustrator, SketchUp o una captura. Se comprimen al subir.</p>
                <p>Líneas, flechas y cotas: elige la herramienta y arrastra sobre la página.</p>
                <p className="tenue pequeño">Atajos: Ctrl+Z / Ctrl+Y deshacer y rehacer · Supr borrar · Ctrl+D duplicar · Ctrl+C / Ctrl+V copiar y pegar · flechas mover (Mayús ×10) · Ctrl + rueda zoom · V T R E L A C herramientas.</p>
                <p className="tenue pequeño">Arriba va el encabezado automático (OP, ítem, área y página): lo pone el sistema, no se mueve ni se edita.</p>
              </div>
            ) : <Propiedades una={una} seleccion={seleccion} cambiarSel={cambiarSel} cambiarEl={cambiarEl} ordenar={ordenar} alinear={alinear} duplicar={duplicarSel} borrar={borrarSel} />}
          </div>
        )}

        {/* Páginas */}
        <div className="mesa-pags">
          {paginas.map((p, i) => (
            <button key={p.id} className={`mesa-pag${i === actual ? ' sel' : ''}`} onClick={() => cambiarPagina(i)} onDoubleClick={() => edicion && i === actual && renombrar()} title={edicion ? 'Doble clic para renombrar' : ''}>
              {p.miniatura ? <img src={p.miniatura} alt="" /> : <span className="mesa-pag-vacia">{(p.elementos || []).length} elem.</span>}
              <small>{i + 1}. {p.nombre || 'Página'}</small>
            </button>
          ))}
          {edicion && (
            <div className="mesa-pag-acc">
              <button className="btn-mini" onClick={() => agregarPagina(false)} title="Página nueva">+ Página</button>
              <button className="btn-mini" onClick={() => agregarPagina(true)} title="Duplicar esta página">Duplicar</button>
              <button className="btn-mini" onClick={() => moverPagina(-1)} disabled={actual === 0} title="Mover a la izquierda">◀</button>
              <button className="btn-mini" onClick={() => moverPagina(1)} disabled={actual === paginas.length - 1} title="Mover a la derecha">▶</button>
              <button className="btn-mini" onClick={renombrar}>Renombrar</button>
              <button className="btn-mini peligro-txt" onClick={borrarPagina}>Eliminar</button>
            </div>
          )}
        </div>
      </div>
      {previa && <Suspense fallback={<div className="mesa-fondo"><div className="mesa-carga"><Cargando texto="Preparando la vista previa…" /></div></div>}>
        <VistaPrevia docIds={[docId]} onClose={() => setPrevia(false)} />
      </Suspense>}
    </div>
  )
}

// ---------- Panel de propiedades ----------
function Colores({ valor, onChange, vacio }) {
  return (
    <div className="mesa-colores">
      {vacio && <button className={!valor ? 'sel' : ''} title="Sin relleno" onClick={() => onChange('')} style={{ background: 'repeating-linear-gradient(45deg,#fff,#fff 3px,#e5e7eb 3px,#e5e7eb 6px)' }} />}
      {COLORES.map((c) => <button key={c} className={valor === c ? 'sel' : ''} style={{ background: c }} title={c} onClick={() => onChange(c)} />)}
      <input type="color" value={valor || '#000000'} onChange={(e) => onChange(e.target.value)} title="Otro color" />
    </div>
  )
}
function Num({ etq, valor, onChange, min = -9999, max = 9999, paso = 1 }) {
  return <label className="mesa-num">{etq}<input type="number" value={valor ?? ''} min={min} max={max} step={paso} onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))} /></label>
}
function Propiedades({ una, seleccion, cambiarSel, cambiarEl, ordenar, alinear, duplicar, borrar }) {
  const bloqueado = seleccion.every((e) => e.bloqueado)
  const NOMBRE = { texto: 'Texto', rect: 'Rectángulo', elipse: 'Elipse', linea: 'Línea', flecha: 'Flecha', cota: 'Cota', imagen: 'Imagen', tabla: 'Tabla' }
  return (
    <div className="mesa-props">
      <h4>{una ? NOMBRE[una.tipo] : `${seleccion.length} elementos`}{bloqueado && ' 🔒'}</h4>
      {una && !bloqueado && (
        <>
          {una.tipo === 'texto' && <>
            <textarea rows={4} value={una.texto || ''} onChange={(e) => cambiarEl(una.id, { texto: e.target.value })} autoFocus />
            <div className="mesa-fila"><Num etq="Tamaño" valor={una.tam} min={6} max={120} onChange={(v) => cambiarEl(una.id, { tam: v })} />
              <label className="mesa-chk"><input type="checkbox" checked={!!una.negrita} onChange={(e) => cambiarEl(una.id, { negrita: e.target.checked })} /> Negrita</label></div>
            <div className="mesa-fila">{[['left', '⯇ Izq.'], ['center', 'Centro'], ['right', 'Der. ⯈']].map(([k, t]) => <button key={k} className={`btn-mini${(una.alinear || 'left') === k ? ' sel' : ''}`} onClick={() => cambiarEl(una.id, { alinear: k })}>{t}</button>)}</div>
            <span className="mesa-etq">Color</span><Colores valor={una.color} onChange={(c) => cambiarEl(una.id, { color: c })} />
            <span className="mesa-etq">Fondo</span><Colores valor={una.fondo} vacio onChange={(c) => cambiarEl(una.id, { fondo: c })} />
          </>}
          {['rect', 'elipse'].includes(una.tipo) && <>
            <span className="mesa-etq">Borde</span><Colores valor={una.color} onChange={(c) => cambiarEl(una.id, { color: c })} />
            <span className="mesa-etq">Relleno</span><Colores valor={una.relleno} vacio onChange={(c) => cambiarEl(una.id, { relleno: c })} />
            <div className="mesa-fila"><Num etq="Grosor" valor={una.grosor} min={0} max={30} onChange={(v) => cambiarEl(una.id, { grosor: v })} />{una.tipo === 'rect' && <Num etq="Esquinas" valor={una.redondeo || 0} min={0} max={200} onChange={(v) => cambiarEl(una.id, { redondeo: v })} />}</div>
          </>}
          {['linea', 'flecha', 'cota'].includes(una.tipo) && <>
            {una.tipo === 'cota' && <label className="mesa-campo">Medida que se muestra<input value={una.texto || ''} onChange={(e) => cambiarEl(una.id, { texto: e.target.value })} placeholder="Ej. 1.200 mm" autoFocus /></label>}
            <span className="mesa-etq">Color</span><Colores valor={una.color} onChange={(c) => cambiarEl(una.id, { color: c })} />
            <div className="mesa-fila"><Num etq="Grosor" valor={una.grosor} min={0.5} max={20} paso={0.5} onChange={(v) => cambiarEl(una.id, { grosor: v })} />
              {una.tipo === 'cota' && <Num etq="Letra" valor={una.tam || 13} min={6} max={60} onChange={(v) => cambiarEl(una.id, { tam: v })} />}
              {una.tipo === 'linea' && <label className="mesa-chk"><input type="checkbox" checked={!!una.punteada} onChange={(e) => cambiarEl(una.id, { punteada: e.target.checked })} /> Punteada</label>}</div>
          </>}
          {una.tipo === 'tabla' && <>
            <label className="mesa-campo">Contenido<select value={una.fuente} onChange={(e) => cambiarEl(una.id, { fuente: e.target.value })}><option value="materiales">Materiales, herrajes y acabados</option><option value="datos">Datos técnicos</option></select></label>
            <Num etq="Letra" valor={una.tam || 11} min={7} max={30} onChange={(v) => cambiarEl(una.id, { tam: v })} />
            <p className="tenue pequeño">La tabla toma los datos de la orden y cambia sola mientras la orden esté en edición.</p>
          </>}
          {una.tipo === 'imagen' && una.anchoOrig > 0 && <button className="btn-mini" onClick={() => cambiarEl(una.id, { alto: Math.round(una.ancho * una.altoOrig / una.anchoOrig) })} title="Mantiene el ancho y corrige el alto según la imagen original">Recuperar proporción</button>}
          <div className="mesa-fila"><Num etq="X" valor={una.x} onChange={(v) => cambiarEl(una.id, { x: v })} /><Num etq="Y" valor={una.y} onChange={(v) => cambiarEl(una.id, { y: v })} /></div>
          {!['linea', 'flecha', 'cota'].includes(una.tipo) && <div className="mesa-fila"><Num etq="Ancho" valor={una.ancho} min={10} onChange={(v) => cambiarEl(una.id, { ancho: v })} />
            {!['texto', 'tabla'].includes(una.tipo) && <Num etq="Alto" valor={una.alto} min={6} onChange={(v) => cambiarEl(una.id, { alto: v })} />}
            <Num etq="Giro °" valor={una.rot || 0} min={-360} max={360} onChange={(v) => cambiarEl(una.id, { rot: v })} /></div>}
        </>
      )}
      {!bloqueado && <>
        <span className="mesa-etq">Alinear {seleccion.length === 1 ? 'en la página' : 'entre sí'}</span>
        <div className="mesa-fila mesa-alin">{[['izq', '⫷', 'Izquierda'], ['cen', '⫼', 'Centro'], ['der', '⫸', 'Derecha'], ['arr', '⊤', 'Arriba'], ['med', '⊝', 'Medio'], ['aba', '⊥', 'Abajo']].map(([k, ic, t]) => <button key={k} className="btn-mini" title={t} onClick={() => alinear(k)}>{ic}</button>)}</div>
        <span className="mesa-etq">Capas</span>
        <div className="mesa-fila">{[['frente', 'Al frente'], ['adelante', 'Adelante'], ['atras', 'Atrás'], ['fondo', 'Al fondo']].map(([k, t]) => <button key={k} className="btn-mini" onClick={() => ordenar(k)}>{t}</button>)}</div>
      </>}
      <div className="mesa-fila" style={{ marginTop: 10 }}>
        <button className="btn-mini" onClick={() => cambiarSel({ bloqueado: !bloqueado })}>{bloqueado ? '🔓 Desbloquear' : '🔒 Bloquear'}</button>
        <button className="btn-mini" onClick={duplicar}>Duplicar</button>
        {!bloqueado && <button className="btn-mini peligro-txt" onClick={borrar}>Eliminar</button>}
      </div>
    </div>
  )
}
function PanelDatos({ ctx }) {
  return (
    <div className="mesa-props">
      <h4>Datos técnicos</h4>
      {!ctx.reglas.campos.length ? <p className="tenue pequeño">La plantilla no pide datos técnicos.</p>
        : <dl className="mesa-dl">{ctx.reglas.campos.map((c) => <div key={c.clave}><dt>{c.etiqueta}{c.regla === 'obligatorio' ? ' *' : ''}</dt><dd>{textoDato(c, ctx.datos[c.clave]) || <span className="tenue">—</span>}</dd></div>)}</dl>}
      <h4>Materiales ({ctx.materiales.length})</h4>
      {ctx.materiales.map((m) => <div key={m.id} className="pequeño">• {ctx.cat.find((c) => c.id === m.catalogo_id)?.nombre || m.descripcion || '—'}{m.cantidad ? ` × ${m.cantidad} ${m.unidad || ''}` : ''}</div>)}
      <p className="tenue pequeño" style={{ marginTop: 10 }}>Estos datos se cambian en la ventana de la orden (Datos técnicos y Materiales). Las tablas del lienzo se actualizan solas.</p>
    </div>
  )
}
