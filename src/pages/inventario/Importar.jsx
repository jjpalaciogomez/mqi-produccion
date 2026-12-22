// ----- Importar del programa anterior (solo Administrador) -----
// Carga el archivo .json que se genera desde el respaldo (.bak) de la base del programa viejo.
// El archivo nunca se guarda en el repositorio: se sube aquí y se inserta con los permisos del usuario.
// Se puede repetir al hacer el cambio definitivo: por defecto solo agrega lo nuevo y no toca lo existente.
import { useEffect, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { Aviso } from '../../ui.jsx'
import { leerTodo, sinTildes } from './util.js'

const LOTE = 500
const partes = (a, n = LOTE) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
const normNombre = (s) => sinTildes(s).replace(/\b(s\.?a\.?s|sas|s\.?a|ltda|e\.?u)\b/g, '').replace(/[^a-z0-9]/g, '')

export default function Importar({ onListo }) {
  const [archivo, setArchivo] = useState(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const leer = async (e) => {
    setError(''); setArchivo(null)
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const j = JSON.parse(await file.text())
      if (!['mqi-importacion', 'mqi-historial'].includes(j.formato)) throw new Error('Este archivo no es una exportación del programa anterior.')
      setArchivo({ nombre: file.name, ...j })
    } catch (err) { setError(err.message.startsWith('Este') ? err.message : 'No se pudo leer el archivo: ' + err.message) }
  }
  return (
    <div>
      <p className="tenue" style={{ marginTop: -4 }}>Sube los archivos que se generan desde la copia de seguridad del programa anterior (no incluyen contraseñas):
        primero el de <b>clientes, proveedores y materiales</b> y después el de <b>historial</b> (saldos, precios de compra, cotizaciones y OP).
        Se pueden repetir cuando hagamos el cambio definitivo.</p>
      <div className="tarjeta" style={{ padding: 16, maxWidth: 760 }}>
        <input type="file" accept=".json,application/json" onChange={leer} disabled={ocupado} />
        <Aviso>{error}</Aviso>
        {archivo?.formato === 'mqi-importacion' && <ImportarBase key={archivo.nombre + archivo.generado} archivo={archivo} onListo={onListo} setOcupado={setOcupado} />}
        {archivo?.formato === 'mqi-historial' && <ImportarHistorial key={archivo.nombre + archivo.generado} archivo={archivo} onListo={onListo} setOcupado={setOcupado} />}
      </div>
    </div>
  )
}

// ---------- Archivo 1: clientes, proveedores y materiales ----------
function ImportarBase({ archivo, onListo, setOcupado }) {
  const [error, setError] = useState('')
  const [actualizar, setActualizar] = useState(false)
  const [avance, setAvance] = useState('')
  const [resumen, setResumen] = useState(null)
  const [trabajando, setTrab] = useState(false)
  const setTrabajando = (v) => { setTrab(v); setOcupado(v) }

  const importar = async () => {
    setError(''); setTrabajando(true); setResumen(null)
    const r = { tercerosNuevos: 0, tercerosAct: 0, contactos: 0, materialesNuevos: 0, materialesAct: 0, sedes: 0 }
    try {
      // 1) Terceros. Si alguien ya creó a mano un tercero con el mismo documento, se le asocia el código viejo en vez de duplicarlo
      setAvance('Revisando terceros existentes…')
      let existentes = await leerTodo('terceros', 'id, documento, codigo_anterior, nombre')
      const porCodigo = new Set(existentes.map((t) => t.codigo_anterior).filter(Boolean))
      const porDoc = Object.fromEntries(existentes.filter((t) => t.documento && !t.codigo_anterior).map((t) => [t.documento, t]))
      for (const t of archivo.terceros) {
        const m = !porCodigo.has(t.codigo_anterior) && t.documento && porDoc[t.documento]
        if (m) { await q(sb.from('terceros').update({ codigo_anterior: t.codigo_anterior }).eq('id', m.id)); porCodigo.add(t.codigo_anterior); delete porDoc[t.documento] }
      }
      const docsOcupados = new Set(existentes.map((t) => t.documento).filter(Boolean))
      const filasT = archivo.terceros.map(({ contacto, ...t }) => t)
      const nuevosT = filasT.filter((t) => !porCodigo.has(t.codigo_anterior)).map((t) => (t.documento && docsOcupados.has(t.documento) ? { ...t, documento: null } : t))
      let i = 0
      for (const lote of partes(nuevosT)) {
        setAvance(`Terceros nuevos: ${i} de ${nuevosT.length}…`)
        await q(sb.from('terceros').upsert(lote, { onConflict: 'codigo_anterior', ignoreDuplicates: true }))
        i += lote.length
      }
      r.tercerosNuevos = nuevosT.length
      if (actualizar) {
        const viejos = filasT.filter((t) => porCodigo.has(t.codigo_anterior)).map(({ documento, ...t }) => t) // el documento no se cambia
        i = 0
        for (const lote of partes(viejos)) {
          setAvance(`Actualizando terceros: ${i} de ${viejos.length}…`)
          await q(sb.from('terceros').upsert(lote, { onConflict: 'codigo_anterior' }))
          i += lote.length
        }
        r.tercerosAct = viejos.length
      }
      existentes = await leerTodo('terceros', 'id, codigo_anterior, nombre, nombre_comercial, es_cliente')
      const idDe = Object.fromEntries(existentes.filter((t) => t.codigo_anterior).map((t) => [t.codigo_anterior, t.id]))

      // 2) Contacto del programa viejo → contacto principal (solo a quien aún no tiene contactos)
      setAvance('Contactos…')
      const conContacto = new Set((await leerTodo('tercero_contactos', 'tercero_id, id', 'tercero_id')).map((c) => c.tercero_id))
      const contactos = archivo.terceros.filter((t) => t.contacto && idDe[t.codigo_anterior] && !conContacto.has(idDe[t.codigo_anterior]))
        .map((t) => ({ tercero_id: idDe[t.codigo_anterior], nombre: t.contacto.slice(0, 200), principal: true }))
      for (const lote of partes(contactos)) await q(sb.from('tercero_contactos').insert(lote))
      r.contactos = contactos.length

      // 3) Materiales (el proveedor habitual es el de la última entrada al inventario)
      const yaMat = new Set((await leerTodo('inv_materiales', 'id, codigo', 'codigo')).map((m) => m.codigo))
      const filasM = archivo.materiales.map(({ proveedor, ...m }) => ({ ...m, proveedor_id: (proveedor && idDe[proveedor]) || null }))
      const nuevosM = filasM.filter((m) => !yaMat.has(m.codigo))
      i = 0
      for (const lote of partes(nuevosM)) {
        setAvance(`Materiales nuevos: ${i} de ${nuevosM.length}…`)
        await q(sb.from('inv_materiales').upsert(lote, { onConflict: 'codigo', ignoreDuplicates: true }))
        i += lote.length
      }
      r.materialesNuevos = nuevosM.length
      if (actualizar) {
        const viejos = filasM.filter((m) => yaMat.has(m.codigo))
        i = 0
        for (const lote of partes(viejos)) {
          setAvance(`Actualizando materiales: ${i} de ${viejos.length}…`)
          await q(sb.from('inv_materiales').upsert(lote, { onConflict: 'codigo' }))
          i += lote.length
        }
        r.materialesAct = viejos.length
      }

      // 4) Sitios de Logística sin tercero: se vinculan solos cuando el nombre coincide exactamente con un solo tercero
      setAvance('Vinculando sitios de Logística…')
      const lugares = await q(sb.from('lugares').select('id, nombre, tercero_id'))
      const porNombre = {}
      for (const t of existentes) for (const n of new Set([t.nombre, t.nombre_comercial].filter(Boolean).map(normNombre))) (porNombre[n] = porNombre[n] || new Set()).add(t.id)
      const sinVincular = []
      for (const l of lugares.filter((x) => !x.tercero_id)) {
        const c = porNombre[normNombre(l.nombre)]
        if (c && c.size === 1) { await q(sb.from('lugares').update({ tercero_id: [...c][0] }).eq('id', l.id)); r.sedes++ } else sinVincular.push(l.nombre)
      }
      r.sinVincular = sinVincular
      setResumen(r); setAvance(''); onListo?.()
    } catch (err) { setError(err.message); setAvance('') }
    setTrabajando(false)
  }

  const t = archivo?.terceros || [], m = archivo?.materiales || []
  return (
    <div>
      <div>
        {archivo && (
          <div style={{ marginTop: 12 }}>
            <p><b>{archivo.nombre}</b> · generado el {archivo.generado}</p>
            <ul>
              <li>{t.length} terceros: {t.filter((x) => x.es_cliente).length} clientes, {t.filter((x) => x.es_proveedor).length} proveedores ({t.filter((x) => !x.activo).length} inactivos)</li>
              <li>{m.length} materiales ({m.filter((x) => !x.activo).length} inactivos, {m.filter((x) => x.proveedor).length} con proveedor habitual)</li>
            </ul>
            <label className="check"><input type="checkbox" checked={actualizar} onChange={(e) => setActualizar(e.target.checked)} disabled={trabajando} /> También actualizar los que ya existen con los datos del archivo (sobrescribe lo editado aquí)</label>
            <div className="acciones"><button className="btn" onClick={importar} disabled={trabajando}>{trabajando ? 'Importando…' : 'Importar'}</button></div>
          </div>
        )}
        {avance && <p className="tenue">{avance}</p>}
        <Aviso>{error}</Aviso>
        {resumen && (
          <Aviso tipo="ok">
            Listo: {resumen.tercerosNuevos} terceros nuevos{resumen.tercerosAct ? `, ${resumen.tercerosAct} actualizados` : ''}, {resumen.contactos} contactos,
            {' '}{resumen.materialesNuevos} materiales nuevos{resumen.materialesAct ? `, ${resumen.materialesAct} actualizados` : ''} y {resumen.sedes} sitios de Logística vinculados a su tercero.
            {resumen.sinVincular.length > 0 && <div className="pequeño" style={{ marginTop: 6 }}>Sitios de Logística sin vincular ({resumen.sinVincular.length}): {resumen.sinVincular.slice(0, 40).join(', ')}{resumen.sinVincular.length > 40 ? '…' : ''}. Puedes vincularlos desde la ficha de cada tercero → Sedes.</div>}
          </Aviso>
        )}
      </div>
    </div>
  )
}

// ---------- Archivo 2: historial (saldos, costo promedio, precios de compra, cotizaciones y OP) ----------
const fechaTxt = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }) : '')
const pesos = (n) => '$' + Math.round(n || 0).toLocaleString('es-CO')

function ImportarHistorial({ archivo, onListo, setOcupado }) {
  const [error, setError] = useState('')
  const [avance, setAvance] = useState('')
  const [resumen, setResumen] = useState(null)
  const [trabajando, setTrab] = useState(false)
  const [partes_, setPartes] = useState({ saldos: true, precios: true, cotizaciones: true })
  const [hay, setHay] = useState(null) // saldo inicial ya cargado
  const [reemplazar, setReemplazar] = useState(false)
  const setTrabajando = (v) => { setTrab(v); setOcupado(v) }
  useEffect(() => {
    sb.from('inv_movimientos').select('id', { count: 'exact', head: true }).eq('tipo', 'saldo_inicial').then(({ count }) => setHay(count || 0))
  }, [])
  const valor = archivo.saldos.reduce((s, x) => s + x.cantidad * (x.costo || 0), 0)

  const importar = async () => {
    setError(''); setResumen(null)
    if (partes_.saldos && hay > 0 && !reemplazar) return setError('Ya hay un saldo inicial cargado. Marca "Reemplazar el saldo inicial" para cargar el de este archivo, o desmarca Saldos.')
    setTrabajando(true)
    const r = { saldos: 0, costos: 0, precios: 0, cotizaciones: 0, ops: 0, sinMaterial: new Set() }
    try {
      setAvance('Leyendo materiales y terceros…')
      const mats = await leerTodo('inv_materiales', 'id, codigo', 'codigo')
      const idMat = Object.fromEntries(mats.map((m) => [m.codigo, m.id]))
      const ters = await leerTodo('terceros', 'id, codigo_anterior', 'codigo_anterior')
      const idTer = Object.fromEntries(ters.filter((t) => t.codigo_anterior).map((t) => [t.codigo_anterior, t.id]))

      if (partes_.saldos) {
        if (hay > 0) { setAvance('Quitando el saldo inicial anterior…'); await q(sb.from('inv_movimientos').delete().eq('tipo', 'saldo_inicial')) }
        const filas = archivo.saldos.filter((s) => idMat[s.codigo] || (r.sinMaterial.add(s.codigo), false)).map((s) => ({
          fecha: archivo.corte, tipo: 'saldo_inicial', material_id: idMat[s.codigo], bodega: s.bodega, cantidad: s.cantidad, costo_unitario: s.costo,
          documento: 'Saldo del programa anterior', origen: 'migracion' }))
        let i = 0
        for (const lote of partes(filas)) { setAvance(`Saldos: ${i} de ${filas.length}…`); await q(sb.from('inv_movimientos').insert(lote)); i += lote.length }
        r.saldos = filas.length
        i = 0
        for (const lote of partes(archivo.costos, 1000)) { setAvance(`Costo promedio: ${i} de ${archivo.costos.length}…`); r.costos += await q(sb.rpc('inv_fijar_costos', { datos: lote })); i += lote.length }
      }
      if (partes_.precios) {
        const filas = archivo.precios.filter((p) => idMat[p.codigo] || (r.sinMaterial.add(p.codigo), false)).map((p) => ({
          material_id: idMat[p.codigo], tercero_id: (p.proveedor && idTer[p.proveedor]) || null, fecha: p.fecha, precio: p.precio, cantidad: p.cantidad, documento: p.documento, clave: p.clave }))
        let i = 0
        for (const lote of partes(filas, 1000)) { setAvance(`Historial de precios: ${i} de ${filas.length}…`); await q(sb.from('inv_precios').upsert(lote, { onConflict: 'clave', ignoreDuplicates: true })); i += lote.length }
        r.precios = filas.length
      }
      if (partes_.cotizaciones) {
        const cots = archivo.cotizaciones.map(({ cliente, ...c }) => ({ ...c, cliente, tercero_id: (cliente && idTer[cliente]) || null }))
        let i = 0
        for (const lote of partes(cots, 100)) { setAvance(`Cotizaciones: ${i} de ${cots.length}…`); await q(sb.from('cot_anteriores').upsert(lote, { onConflict: 'numero,version' })); i += lote.length }
        r.cotizaciones = cots.length
        const ops = archivo.ops.map(({ cliente, ...o }) => ({ ...o, cliente, tercero_id: (cliente && idTer[cliente]) || null }))
        i = 0
        for (const lote of partes(ops, 300)) { setAvance(`OP: ${i} de ${ops.length}…`); await q(sb.from('op_anteriores').upsert(lote, { onConflict: 'numero' })); i += lote.length }
        r.ops = ops.length
      }
      setResumen(r); setAvance(''); setHay(partes_.saldos ? r.saldos : hay); setReemplazar(false); onListo?.()
    } catch (err) { setError(err.message); setAvance('') }
    setTrabajando(false)
  }

  const chk = (k, txt) => <label className="check"><input type="checkbox" checked={partes_[k]} onChange={(e) => setPartes({ ...partes_, [k]: e.target.checked })} disabled={trabajando} /> {txt}</label>
  return (
    <div style={{ marginTop: 12 }}>
      <p><b>{archivo.nombre}</b> · movimientos hasta el <b>{fechaTxt(archivo.corte)}</b></p>
      {chk('saldos', <>Saldos: {archivo.saldos.length} saldos por material y bodega, valorados en {pesos(valor)} al costo promedio ponderado</>)}
      {chk('precios', <>Historial de precios de compra: {archivo.precios.length} compras</>)}
      {chk('cotizaciones', <>Cotizaciones ({archivo.cotizaciones.length}) y OP ({archivo.ops.length}) anteriores, solo para consulta</>)}
      {archivo.negativos?.length > 0 && partes_.saldos && (
        <p className="tenue pequeño">No se cargan {archivo.negativos.length} saldos negativos del programa anterior (se debe revisar en físico):{' '}
          {archivo.negativos.map((n) => `${n.codigo} en ${n.bodega} (${n.cantidad})`).join(', ')}. Tampoco lo que estaba en la Bodega Cero (productos que no se usan).</p>
      )}
      {partes_.saldos && hay > 0 && (
        <label className="check" style={{ color: 'var(--mal, #b42318)' }}><input type="checkbox" checked={reemplazar} onChange={(e) => setReemplazar(e.target.checked)} disabled={trabajando} />
          {' '}Reemplazar el saldo inicial ({hay} saldos ya cargados): se quitan y se cargan los de este archivo. Los demás movimientos no se tocan.</label>
      )}
      <div className="acciones"><button className="btn" onClick={importar} disabled={trabajando || !Object.values(partes_).some(Boolean)}>{trabajando ? 'Importando…' : 'Importar'}</button></div>
      {avance && <p className="tenue">{avance}</p>}
      <Aviso>{error}</Aviso>
      {resumen && (
        <Aviso tipo="ok">
          Listo: {resumen.saldos} saldos, {resumen.costos} costos promedio, {resumen.precios} precios de compra, {resumen.cotizaciones} cotizaciones y {resumen.ops} OP anteriores.
          {resumen.sinMaterial.size > 0 && <div className="pequeño">No se encontraron {resumen.sinMaterial.size} materiales (primero hay que importar el archivo de clientes, proveedores y materiales): {[...resumen.sinMaterial].slice(0, 20).join(', ')}</div>}
        </Aviso>
      )}
    </div>
  )
}
