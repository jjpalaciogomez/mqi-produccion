// ----- Configuración · Factores para cotizar (por área) -----
// Precio = [ material × (1 + desperdicio) + mano de obra × factor indirecto ] ÷ (1 − rentabilidad)
// Mano de obra = horas presupuestadas del área × valor hora del área. Los valores arrancan vacíos: los define Gerencia.
import { useCallback, useEffect, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { Aviso, Cargando } from '../../ui.jsx'
import { CONDICIONES_BASE, BANCO_BASE, EMPRESA_BASE, VIGENCIA_BASE, AREAS_NO_COTIZAN } from '../../cotizacion/textos.js'

const BASE = { areas: {}, pct_intervencion: 15, iva: 19, op_desde: 3953, cot_desde: 852 }
const COLS = [
  ['valor_hora', 'Valor hora', '$', 'Costo de una hora de mano de obra del área'],
  ['factor_indirecto', 'CIF', '%', 'Costos indirectos: se suman a la mano de obra. Ej.: 80 % → mano de obra × 1,80'],
  ['desperdicio', 'Desperdicio', '%', 'Porcentaje que se suma al material'],
  ['rentabilidad', 'Rentabilidad', '%', 'Margen sobre el precio de venta'],
]
const pesos = (n) => '$' + Math.round(n).toLocaleString('es-CO')
const vacio = (v) => v === null || v === undefined || v === ''

export default function FactoresCotizacion() {
  const [cfg, setCfg] = useState(null)
  const [areas, setAreas] = useState([])
  const [error, setError] = useState(''), [ok, setOk] = useState('')
  const [guardando, setGuardando] = useState(false)
  const cargar = useCallback(async () => {
    try {
      const [a, aj] = await Promise.all([q(sb.from('areas').select('codigo, nombre').order('nombre')), q(sb.from('ajustes').select('valor').eq('clave', 'cotizacion').maybeSingle())])
      setAreas(a.filter((x) => !AREAS_NO_COTIZAN.includes(x.codigo)))
      setCfg({ ...BASE, condiciones: CONDICIONES_BASE, banco: BANCO_BASE, empresa: EMPRESA_BASE, vigencia_dias: VIGENCIA_BASE, ...(aj?.valor || {}), areas: { ...(aj?.valor?.areas || {}) } })
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  if (!cfg) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>

  const setArea = (cod, k, v) => { setOk(''); setCfg({ ...cfg, areas: { ...cfg.areas, [cod]: { ...(cfg.areas[cod] || {}), [k]: v } } }) }
  const setGen = (k, v) => { setOk(''); setCfg({ ...cfg, [k]: v }) }
  const num = (v) => (vacio(v) ? null : Number(v))
  const guardar = async () => {
    setError(''); setOk('')
    for (const a of areas) {
      const r = num(cfg.areas[a.codigo]?.rentabilidad)
      if (r !== null && (r < 0 || r >= 100)) return setError(`La rentabilidad de ${a.nombre} debe estar entre 0 y 99 %.`)
    }
    const valor = { ...cfg, pct_intervencion: num(cfg.pct_intervencion) ?? 15, iva: num(cfg.iva) ?? 19, op_desde: num(cfg.op_desde) ?? 3953, cot_desde: num(cfg.cot_desde) ?? 852, vigencia_dias: num(cfg.vigencia_dias) ?? VIGENCIA_BASE,
      areas: Object.fromEntries(areas.map((a) => [a.codigo, Object.fromEntries(COLS.map(([k]) => [k, num(cfg.areas[a.codigo]?.[k])]))])) }
    setGuardando(true)
    try { await q(sb.from('ajustes').upsert({ clave: 'cotizacion', valor })); setOk('Guardado.') } catch (e) { setError(e.message) }
    setGuardando(false)
  }
  // Ejemplo con $100.000 de material y 1 hora del área
  const ejemplo = (a) => {
    const v = cfg.areas[a.codigo] || {}
    if (COLS.some(([k]) => vacio(v[k]))) return <span className="tenue">—</span>
    const precio = (100000 * (1 + Number(v.desperdicio) / 100) + Number(v.valor_hora) * (1 + Number(v.factor_indirecto) / 100)) / (1 - Number(v.rentabilidad) / 100)
    return pesos(precio)
  }
  return (
    <div className="pagos">
      <p className="tenue" style={{ marginTop: -4 }}>
        Precio de cada área = [ material × (1 + desperdicio) + mano de obra × (1 + CIF) ] ÷ (1 − rentabilidad). Horas y materiales se cotizan por una unidad del ítem.
        La mano de obra es horas presupuestadas × valor hora. Instalación y Terceros tienen sus propios factores. Los precios son sin IVA.
      </p>
      <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>
      <table className="tabla">
        <thead><tr><th>Área</th>{COLS.map(([k, t, u, ayuda]) => <th key={k} title={ayuda}>{t} <span className="tenue">({u})</span></th>)}<th className="num" title="Precio con $100.000 de material y 1 hora del área">Ejemplo</th></tr></thead>
        <tbody>{areas.map((a) => (
          <tr key={a.codigo}>
            <td><b>{a.nombre}</b></td>
            {COLS.map(([k]) => (
              <td key={k}><input type="number" min={0} step="any" value={cfg.areas[a.codigo]?.[k] ?? ''} onChange={(e) => setArea(a.codigo, k, e.target.value)} style={{ width: 110 }} placeholder="—" /></td>
            ))}
            <td className="num">{ejemplo(a)}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="tenue pequeño">Ejemplo: precio de un ítem con $100.000 de material y 1 hora del área, para revisar que los factores den lo esperado.</p>
      <h3>Generales</h3>
      <div className="form"><div className="fila-form">
        <label title="Cada intervención adicional de instalación suma este porcentaje al valor de la instalación">Intervención adicional de instalación<span className="con-unidad"><input type="number" min={0} step="any" value={cfg.pct_intervencion ?? ''} onChange={(e) => setGen('pct_intervencion', e.target.value)} style={{ width: 80 }} /> %</span></label>
        <label>IVA<span className="con-unidad"><input type="number" min={0} step="any" value={cfg.iva ?? ''} onChange={(e) => setGen('iva', e.target.value)} style={{ width: 70 }} /> %</span></label>
        <label title="Número con el que arrancan las cotizaciones nuevas (continúa el del programa anterior)">Primera cotización<input type="number" min={1} value={cfg.cot_desde ?? ''} onChange={(e) => setGen('cot_desde', e.target.value)} style={{ width: 100 }} /></label>
        <label title="Número de OP con el que arranca la numeración desde las cotizaciones (continúa la del programa anterior)">Primera OP desde cotización<input type="number" min={1} value={cfg.op_desde ?? ''} onChange={(e) => setGen('op_desde', e.target.value)} style={{ width: 100 }} /></label>
      </div></div>
      <p className="tenue pequeño">La instalación se cotiza con la hora del área Instalación × el recargo de ley que corresponda (los factores de horas extra de Parámetros de nómina: fuera de jornada, nocturna, dominical…), más el porcentaje de arriba por cada intervención adicional.</p>
      <h3>Informe al cliente</h3>
      <p className="tenue pequeño" style={{ marginTop: -4 }}>Se copian a cada cotización nueva y no se editan desde la cotización. En una cotización ya hecha se actualizan con "Actualizar factores".
        En las condiciones, una línea en MAYÚSCULAS sale como título centrado y "Etiqueta: valor" sale en dos columnas.</p>
      <div className="form">
        <label style={{ maxWidth: 220 }}>Vigencia predeterminada (días)<input type="number" min={1} value={cfg.vigencia_dias ?? ''} onChange={(e) => setGen('vigencia_dias', e.target.value)} /></label>
        <label>Condiciones (forma de pago, entrega, T&amp;C, garantía…)<textarea rows={16} value={cfg.condiciones ?? ''} onChange={(e) => setGen('condiciones', e.target.value)} /></label>
        <label>Franja de la cuenta bancaria<input value={cfg.banco ?? ''} onChange={(e) => setGen('banco', e.target.value)} /></label>
        <label>Datos de la empresa (pie del informe)<textarea rows={3} value={cfg.empresa ?? ''} onChange={(e) => setGen('empresa', e.target.value)} /></label>
      </div>
      <div className="acciones"><button className="btn" onClick={guardar} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button></div>
    </div>
  )
}
