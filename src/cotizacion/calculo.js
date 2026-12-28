// ----- Cálculo de una cotización (función pura: no consulta la base de datos) -----
// Por ítem y área (todo por UNA unidad del ítem; el total del ítem es unitario × cantidad):
//   costo = material × (1 + desperdicio) + mano de obra × (1 + CIF)      mano de obra = horas × valor hora
//   venta = costo ÷ (1 − rentabilidad)
// Terceros funciona como un área con sus propios factores (sin horas).
// Instalación (del proyecto): instaladores × horas × valor hora de Instalación × recargo de ley × (1 + CIF)
//   + materiales × (1 + desperdicio) + dotación + tercero + alquiler de equipo,
//   × (1 + % por intervención × intervenciones adicionales), y luego ÷ (1 − rentabilidad de Instalación).
// Desperdicio, CIF y rentabilidad se guardan en porcentaje (10 = 10 %).

export const AREA_TERCEROS = 'TERCEROS'
export const AREA_INSTALACION = 'INSTALACION'

// Recargos de la instalación (factores de horas extra de Parámetros de nómina)
export const TIPOS_RECARGO = [
  ['ordinaria', 'En jornada', null],
  ['HED', 'Fuera de jornada (extra diurna)', 'HED'],
  ['HEN', 'Nocturna (extra nocturna)', 'HEN'],
  ['HEDF', 'Dominical / festiva diurna', 'HEDF'],
  ['HENF', 'Dominical / festiva nocturna', 'HENF'],
]
export const recargoDe = (tipo, recargos) => {
  const t = TIPOS_RECARGO.find((x) => x[0] === tipo)
  if (!t || !t[2]) return 1
  const v = Number(recargos?.[t[2]])
  return v > 0 ? v : 1
}

const n = (v) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? 0 : Number(v))
const pct = (v) => n(v) / 100
const r2 = (v) => Math.round(v * 100) / 100

// ¿Tiene el área todos sus factores? (se necesitan los cuatro, aunque alguno sea 0)
const FACTORES = [['valor_hora', 'valor hora'], ['factor_indirecto', 'CIF'], ['desperdicio', 'desperdicio'], ['rentabilidad', 'rentabilidad']]
export function faltantesArea(factores, area, sinHoras = false) {
  const f = factores?.areas?.[area] || {}
  return FACTORES.filter(([k]) => !(sinHoras && (k === 'valor_hora' || k === 'factor_indirecto')))
    .filter(([k]) => f[k] === null || f[k] === undefined || f[k] === '').map(([, t]) => t)
}

export const subtotalMateriales = (mats) => (mats || []).reduce((s, m) => s + n(m.cantidad) * n(m.precio), 0)

// Una parte (área de un ítem): devuelve costos y venta por unidad
export function calcularParte(area, horas, materiales, terceros, factores) {
  const f = factores?.areas?.[area] || {}
  const mat = subtotalMateriales(materiales)
  const ter = (terceros || []).reduce((s, t) => s + n(t.cantidad) * n(t.valor), 0)
  const mo = n(horas) * n(f.valor_hora)
  const matDesp = (mat + ter) * (1 + pct(f.desperdicio))
  const moCif = mo * (1 + pct(f.factor_indirecto))
  const costo = matDesp + moCif
  const rent = pct(f.rentabilidad)
  const venta = rent < 1 ? costo / (1 - rent) : 0
  return { area, horas: n(horas), material: mat, terceros: ter, manoObra: mo, materialConDesperdicio: matDesp, manoObraConCif: moCif,
    costo, venta, margen: venta - costo, faltan: faltantesArea(factores, area, area === AREA_TERCEROS) }
}

export function calcularItem(item, factores) {
  // a.factores: factores propios del área (cotizaciones del programa anterior, que guardaban los factores por área de cada ítem)
  const partes = (item.areas || []).map((a) => calcularParte(a.area, a.area === AREA_TERCEROS ? 0 : a.horas, a.materiales, a.terceros,
    a.factores ? { ...factores, areas: { ...factores?.areas, [a.area]: a.factores } } : factores))
  const unit = partes.reduce((s, p) => s + p.venta, 0)
  const costoUnit = partes.reduce((s, p) => s + p.costo, 0)
  const cant = n(item.cantidad) || 0
  return { partes, costoUnitario: costoUnit, unitario: Math.round(unit), cantidad: cant, total: Math.round(unit) * cant, costoTotal: costoUnit * cant,
    horas: partes.reduce((s, p) => s + p.horas, 0) * cant }
}

export function calcularInstalacion(inst, factores) {
  if (!inst || !inst.incluir) return null
  // Programa anterior: la instalación era un valor fijo, sin detalle
  if (inst.fijo != null) { const v = Math.round(n(inst.fijo)); return { lineas: [], manoObra: 0, material: 0, otros: v, base: v, factorIntervencion: 1, costo: v, venta: v, margen: 0, horas: 0, faltan: [], fijo: true } }
  const area = AREA_INSTALACION
  const f = factores?.areas?.[area] || {}
  const recargos = factores?.recargos || {}
  const lineas = (inst.lineas || []).map((l) => {
    const rec = recargoDe(l.tipo, recargos)
    const mo = n(l.instaladores) * n(l.horas) * n(f.valor_hora) * rec
    return { ...l, recargo: rec, manoObra: mo }
  })
  const mo = lineas.reduce((s, l) => s + l.manoObra, 0)
  const mat = subtotalMateriales(inst.materiales)
  const otros = n(inst.dotacion) + n(inst.tercero) + n(inst.alquiler)
  const base = mo * (1 + pct(f.factor_indirecto)) + mat * (1 + pct(f.desperdicio)) + otros
  const factorInterv = 1 + pct(factores?.pct_intervencion ?? 15) * n(inst.intervenciones)
  const costo = base * factorInterv
  const rent = pct(f.rentabilidad)
  const venta = rent < 1 ? costo / (1 - rent) : 0
  return { lineas, manoObra: mo, material: mat, otros, base, factorIntervencion: factorInterv, costo, venta: Math.round(venta), margen: venta - costo,
    horas: (inst.lineas || []).reduce((s, l) => s + n(l.instaladores) * n(l.horas), 0), faltan: faltantesArea(factores, area) }
}

// Cotización completa
export function calcularCotizacion(cot) {
  const factores = cot.factores || {}
  const items = (cot.items || []).map((it) => calcularItem(it, factores))
  const inst = calcularInstalacion(cot.instalacion, factores)
  const totalItems = items.reduce((s, i) => s + i.total, 0)
  const transporte = Math.round(n(cot.transporte)), diseno = Math.round(n(cot.diseno))
  const subtotal = totalItems + transporte + diseno + (inst?.venta || 0)
  const ivaPct = n(factores.iva ?? 19)
  const iva = Math.round(subtotal * ivaPct / 100)
  const costo = items.reduce((s, i) => s + i.costoTotal, 0) + (inst?.costo || 0)
  // Áreas sin factores completos que se están usando
  const faltan = {}
  items.forEach((i) => i.partes.forEach((p) => { if (p.faltan.length) faltan[p.area] = p.faltan }))
  if (inst?.faltan.length) faltan[AREA_INSTALACION] = inst.faltan
  // Horas presupuestadas por área (para la OP)
  const horasArea = {}
  items.forEach((i) => i.partes.forEach((p) => { if (p.horas) horasArea[p.area] = r2((horasArea[p.area] || 0) + p.horas * i.cantidad) }))
  if (inst?.horas) horasArea[AREA_INSTALACION] = r2((horasArea[AREA_INSTALACION] || 0) + inst.horas)
  return { items, instalacion: inst, totalItems, transporte, diseno, subtotal, ivaPct, iva, total: subtotal + iva,
    costo, margen: subtotal - transporte - diseno - costo, faltan, completa: Object.keys(faltan).length === 0, horasArea }
}
