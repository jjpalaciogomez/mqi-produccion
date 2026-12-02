// ----- Página de una orden de producción (etapa 4) -----
// Encabezado corporativo automático, pie con el estado y la versión, marca de agua de borrador,
// numeración por ítem × área y por OP, y formatos de página administrables (ajustes · ordenes_op).
import { useEffect, useState } from 'react'
import { Rect, Text, Line, Group, Image as KImage } from 'react-konva'
import { sb } from '../../supabase.js'
import { nombreArea, etiquetaOP, ordenArea, ESTADO_DOC } from './OrdenesOP.jsx'

import { AJUSTES_OP_BASE } from './formatosOP.js'
export { FORMATO_PX, FORMATO_MM, NOMBRE_FORMATO, AJUSTES_OP_BASE } from './formatosOP.js'
export const MARGEN = 28
export const ENCABEZADO = 64   // alto del encabezado (más el espacio hasta el contenido)
export const PIE = 18          // franja del pie de página

// Ajustes de las órdenes (Configuración → Órdenes técnicas → Formatos y encabezado)
export async function cargarAjustesOP() {
  const { data } = await sb.from('ajustes').select('valor').eq('clave', 'ordenes_op').maybeSingle()
  return { ...AJUSTES_OP_BASE, ...(data?.valor || {}) }
}

// Imágenes con caché: la vista previa y el PDF esperan a que todas estén cargadas
const cache = new Map()
export function cargarImagen(url) {
  if (!url) return Promise.resolve(null)
  if (!cache.has(url)) {
    cache.set(url, new Promise((ok) => {
      const i = new window.Image(); i.crossOrigin = 'anonymous'
      i.onload = () => { i.listo = true; ok(i) }; i.onerror = () => ok(null); i.src = url
      cache.set(url + '#img', i)
    }))
  }
  return cache.get(url)
}
export function useImagen(url) {
  const previa = url ? cache.get(url + '#img') : null
  const [img, setImg] = useState(previa?.listo ? previa : null)
  useEffect(() => {
    let vivo = true
    if (!url) { setImg(null); return }
    cargarImagen(url).then((i) => { if (vivo) setImg(i) })
    return () => { vivo = false }
  }, [url])
  return img
}
export const LOGO = './logo-mqi.png'

// Numeración: las órdenes de la OP se ordenan por ítem y área; las páginas siguen ese orden
// docs: [{id, item_id, area}], items: [{id, numero}], paginasPorDoc: {docId: n}
export function numeracionOP(docs, items, paginasPorDoc) {
  const num = (id) => items.find((i) => i.id === id)?.numero ?? 999
  const orden = [...docs].sort((a, b) => num(a.item_id) - num(b.item_id) || ordenArea(a.area) - ordenArea(b.area))
  const desde = {}; let acc = 0
  for (const d of orden) { desde[d.id] = acc; acc += paginasPorDoc[d.id] || 0 }
  return { desde, total: acc }
}

const fechaCorta = (iso) => { const d = iso ? new Date(iso) : new Date(); return d.toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }) }

// Encabezado corporativo: lo genera el sistema con los datos de la OP, el ítem y el área (no se edita ni se mueve)
// info: { orden, item, doc, pagina, paginas, opPagina, opPaginas, titulo? }
export function Encabezado({ W, info }) {
  const logo = useImagen(LOGO)
  const { orden, item, doc } = info
  const x0 = MARGEN, y0 = MARGEN, w = W - 2 * MARGEN, h = ENCABEZADO - 10
  const cLogo = 86, cDer = 190, cArea = 230
  const cMed = w - cLogo - cArea - cDer
  const itemTxt = `ÍTEM ${String(item.numero).padStart(2, '0')} — ${(item.descripcion || '').toUpperCase()}`
  const area = info.titulo || `ÁREA: ${nombreArea(doc.area).toUpperCase()}`
  const fam = (doc.familias || []).map((f) => f.charAt(0) + f.slice(1).toLowerCase()).join(', ')
  const estado = ESTADO_DOC[doc.estado] || doc.estado
  const linea = '#111827'
  return (
    <Group listening={false}>
      <Rect x={x0} y={y0} width={w} height={h} stroke={linea} strokeWidth={1.2} fill="#ffffff" />
      {[cLogo, cLogo + cMed, cLogo + cMed + cArea].map((dx, i) => <Line key={i} points={[x0 + dx, y0, x0 + dx, y0 + h]} stroke={linea} strokeWidth={1} />)}
      {logo
        ? (() => { const k = Math.min((cLogo - 14) / logo.width, (h - 14) / logo.height); return <KImage image={logo} x={x0 + (cLogo - logo.width * k) / 2} y={y0 + (h - logo.height * k) / 2} width={logo.width * k} height={logo.height * k} /> })()
        : <Text x={x0} y={y0 + h / 2 - 8} width={cLogo} align="center" text="MQI" fontStyle="bold" fontSize={16} fill={linea} />}
      <Text x={x0 + cLogo + 8} y={y0 + 6} width={cMed - 16} text={`OP ${etiquetaOP(orden)} · ${(orden.proyecto || '').toUpperCase()}`} fontSize={14} fontStyle="bold" fill={linea} wrap="none" ellipsis />
      <Text x={x0 + cLogo + 8} y={y0 + 24} width={cMed - 16} text={itemTxt} fontSize={13} fontStyle="bold" fill={linea} wrap="none" ellipsis />
      <Text x={x0 + cLogo + 8} y={y0 + 41} width={cMed - 16} text={`${orden.cliente || ''} · Cantidad: ${String(item.cantidad ?? '').replace('.', ',')} und`} fontSize={10.5} fill="#4b5563" wrap="none" ellipsis />
      <Text x={x0 + cLogo + cMed + 8} y={y0 + 6} width={cArea - 16} text={area} fontSize={14} fontStyle="bold" fill={linea} wrap="none" ellipsis />
      <Text x={x0 + cLogo + cMed + 8} y={y0 + 25} width={cArea - 16} text={`Familia: ${fam || '—'}`} fontSize={10.5} fill="#4b5563" wrap="none" ellipsis />
      <Text x={x0 + cLogo + cMed + 8} y={y0 + 40} width={cArea - 16} text={`Versión ${doc.version} · ${estado}`} fontSize={10.5} fill="#4b5563" wrap="none" ellipsis />
      <Text x={x0 + cLogo + cMed + cArea + 8} y={y0 + 6} width={cDer - 16} text={info.remision ? 'REMISIÓN' : `PÁGINA ${info.pagina} DE ${info.paginas}`} fontSize={13} fontStyle="bold" fill={linea} wrap="none" ellipsis />
      <Text x={x0 + cLogo + cMed + cArea + 8} y={y0 + 24} width={cDer - 16} text={info.remision ? `N.º R-${etiquetaOP(orden)}-${String(item.numero).padStart(2, '0')}` : `— ${nombreArea(doc.area).toUpperCase()}`} fontSize={10.5} fontStyle="bold" fill={linea} wrap="none" ellipsis />
      <Text x={x0 + cLogo + cMed + cArea + 8} y={y0 + 40} width={cDer - 16} text={!info.remision && info.opPaginas ? `OP: pág. ${info.opPagina} de ${info.opPaginas}` : ''} fontSize={10.5} fill="#4b5563" wrap="none" ellipsis />
    </Group>
  )
}

// Pie: empresa, estado y versión vigente, fecha de generación
export function Pie({ W, H, info, pie }) {
  const { doc } = info
  const vigente = doc.version_liberada ? `Versión vigente en planta: ${doc.version_liberada}` : 'Sin versión liberada'
  return (
    <Group listening={false}>
      <Line points={[MARGEN, H - MARGEN - PIE + 4, W - MARGEN, H - MARGEN - PIE + 4]} stroke="#d1d5db" strokeWidth={0.8} />
      <Text x={MARGEN} y={H - MARGEN - PIE + 8} width={(W - 2 * MARGEN) / 2} text={pie || ''} fontSize={9} fill="#6b7280" wrap="none" ellipsis />
      <Text x={W / 2} y={H - MARGEN - PIE + 8} width={(W - 2 * MARGEN) / 2} align="right" fontSize={9} fill="#6b7280"
        text={`${ESTADO_DOC[doc.estado] || doc.estado} · ${vigente} · ${info.generado ? 'Generado' : 'Fecha'} ${fechaCorta()}`} wrap="none" ellipsis />
    </Group>
  )
}

// Marca de agua mientras la orden no está liberada (planta no debe fabricar con ella)
export function MarcaAgua({ W, H, doc }) {
  if (doc.estado === 'liberada') return null
  return <Text listening={false} x={W / 2} y={H / 2} text="BORRADOR — NO LIBERADA" fontSize={Math.round(W / 14)} fontStyle="bold" fill="#dc2626" opacity={0.08}
    rotation={-28} offsetX={W * 0.42} offsetY={W / 28} width={W * 0.84} align="center" />
}
