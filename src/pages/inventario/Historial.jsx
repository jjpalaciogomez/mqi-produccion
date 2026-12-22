// ----- Inventario · Etapa 2: existencias e historial de precios -----
import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Cargando } from '../../ui.jsx'
import { leerTodo, sinTildes } from './util.js'
import { Kardex } from './Movimientos.jsx'

const pesos = (n) => (n === null || n === undefined || n === '' ? '' : '$' + Math.round(Number(n)).toLocaleString('es-CO'))
const cant = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString('es-CO', { maximumFractionDigits: 3 }))
const fechaTxt = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const MAX = 300

// =================== Existencias ===================
export function Existencias({ d }) {
  const [ex, setEx] = useState(null)
  const [error, setError] = useState('')
  const [buscar, setBuscar] = useState('')
  const [bod, setBod] = useState('')
  const [cat, setCat] = useState('')
  const [bajo, setBajo] = useState(false)
  const cargar = useCallback(async () => {
    try { setEx(await leerTodo('inv_existencias', 'material_id, bodega, cantidad', 'material_id', 'bodega')); setError('') } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['inv_movimientos'], 120000)
  const mat = useMemo(() => Object.fromEntries(d.materiales.map((m) => [m.id, m])), [d.materiales])
  const uni = useMemo(() => Object.fromEntries(d.unidades.map((u) => [u.codigo, u.nombre])), [d.unidades])
  const bodN = useMemo(() => Object.fromEntries(d.bodegas.map((b) => [b.codigo, b.nombre])), [d.bodegas])
  const categorias = useMemo(() => [...new Set(d.materiales.map((m) => m.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')), [d.materiales])
  if (!ex) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>

  const totalMat = ex.reduce((t, e) => ((t[e.material_id] = (t[e.material_id] || 0) + Number(e.cantidad)), t), {})
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean)
  let lista
  if (bajo) {
    // Materiales activos con mínimo definido cuya existencia total (todas las bodegas) está por debajo
    lista = d.materiales.filter((m) => m.activo && m.minimo > 0 && (totalMat[m.id] || 0) < m.minimo).map((m) => ({ material_id: m.id, bodega: null, cantidad: totalMat[m.id] || 0 }))
  } else lista = ex.filter((e) => !bod || e.bodega === bod)
  lista = lista.filter((e) => {
    const m = mat[e.material_id]
    return m && (!cat || m.categoria === cat) && palabras.every((p) => sinTildes(`${m.codigo} ${m.nombre}`).includes(p))
  }).sort((a, b) => mat[a.material_id].nombre.localeCompare(mat[b.material_id].nombre, 'es') || String(a.bodega).localeCompare(String(b.bodega)))
  const valor = lista.reduce((s, e) => s + Number(e.cantidad) * (Number(mat[e.material_id].costo_promedio) || 0), 0)
  return (
    <div>
      <div className="titulo-pagina"><h1>Existencias</h1></div>
      <p className="tenue" style={{ marginTop: -4 }}>Cantidades por bodega, valoradas al costo promedio ponderado (sin IVA).</p>
      <Aviso>{error}</Aviso>
      <div className="filtros">
        <input className="buscar" placeholder="Buscar código o material…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <select value={bod} onChange={(e) => setBod(e.target.value)} disabled={bajo}><option value="">Todas las bodegas</option>{d.bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}</select>
        <select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas las categorías</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select>
        <label className="check pequeño"><input type="checkbox" checked={bajo} onChange={(e) => setBajo(e.target.checked)} /> Solo bajo el mínimo</label>
      </div>
      <p><b>{lista.length}</b> {bajo ? 'materiales bajo el mínimo' : 'saldos'} · valor <b>{pesos(valor)}</b></p>
      {lista.length === 0 ? <div className="vacio">{ex.length ? 'Nada coincide con los filtros.' : 'Aún no hay existencias. Se cargan con el historial del programa anterior (Configuración → Inventario y cotización → Importar).'}</div> : (
        <>
          <table className="tabla">
            <thead><tr><th>Código</th><th>Material</th><th>{bajo ? 'Mínimo' : 'Bodega'}</th><th className="num">Cantidad</th><th>Unidad</th><th className="num">Costo promedio</th><th className="num">Valor</th></tr></thead>
            <tbody>{lista.slice(0, MAX).map((e) => {
              const m = mat[e.material_id]
              return (
                <tr key={e.material_id + (e.bodega || '')}>
                  <td className="pequeño">{m.codigo}</td><td><b>{m.nombre}</b></td>
                  <td className="pequeño">{bajo ? cant(m.minimo) : bodN[e.bodega] || e.bodega}</td>
                  <td className={'num' + (Number(e.cantidad) < 0 ? ' t-mal' : '')}>{cant(e.cantidad)}</td>
                  <td className="pequeño">{uni[m.unidad] || m.unidad}</td>
                  <td className="num">{pesos(m.costo_promedio)}</td><td className="num">{pesos(Number(e.cantidad) * (Number(m.costo_promedio) || 0))}</td>
                </tr>
              )
            })}</tbody>
          </table>
          {lista.length > MAX && <p className="tenue pequeño">Mostrando {MAX} de {lista.length}. Usa el buscador o los filtros para ver los demás.</p>}
        </>
      )}
    </div>
  )
}

// =================== En la ficha del material ===================
export function ExistenciasYPrecios({ material, d }) {
  const [x, setX] = useState(null)
  const [kardex, setKardex] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([
      q(sb.from('inv_existencias').select('bodega, cantidad').eq('material_id', material.id)),
      q(sb.from('inv_precios').select('fecha, precio, cantidad, documento, tercero_id').eq('material_id', material.id).order('fecha', { ascending: false }).limit(15)),
    ]).then(([ex, pr]) => setX({ ex, pr })).catch((e) => setError(e.message))
  }, [material.id])
  const bodN = Object.fromEntries(d.bodegas.map((b) => [b.codigo, b.nombre]))
  const terN = Object.fromEntries(d.terceros.map((t) => [t.id, t.nombre]))
  if (error) return <Aviso>{error}</Aviso>
  if (!x) return <Cargando />
  const total = x.ex.reduce((s, e) => s + Number(e.cantidad), 0)
  return (
    <>
      <div className="bloque-sec">
        <h4>Existencias {x.ex.length > 0 && <span className="tenue pequeño">· total {cant(total)}{material.costo_promedio ? ` · ${pesos(total * material.costo_promedio)}` : ''}</span>}
          {' '}<button type="button" className="btn-link pequeño" onClick={() => setKardex(true)}>Ver kardex</button></h4>
        {kardex && <Kardex material={material} d={d} onClose={() => setKardex(false)} />}
        {x.ex.length === 0 ? <p className="tenue pequeño">Sin existencias.</p> : (
          <table className="tabla tabla-compacta"><tbody>{x.ex.map((e) => <tr key={e.bodega}><td>{bodN[e.bodega] || e.bodega}</td><td className="num">{cant(e.cantidad)}</td></tr>)}</tbody></table>
        )}
      </div>
      <div className="bloque-sec">
        <h4>Últimas compras</h4>
        {x.pr.length === 0 ? <p className="tenue pequeño">Sin compras registradas.</p> : (
          <table className="tabla tabla-compacta">
            <thead><tr><th>Fecha</th><th>Proveedor</th><th className="num">Cantidad</th><th className="num">Precio (sin IVA)</th><th>Documento</th></tr></thead>
            <tbody>{x.pr.map((p, i) => <tr key={i}><td>{fechaTxt(p.fecha)}</td><td>{terN[p.tercero_id] || ''}</td><td className="num">{cant(p.cantidad)}</td><td className="num">{pesos(p.precio)}</td><td className="pequeño">{p.documento}</td></tr>)}</tbody>
          </table>
        )}
      </div>
    </>
  )
}
