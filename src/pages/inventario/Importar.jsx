// ----- Importar del programa anterior (solo Administrador) -----
// Carga el archivo .json que se genera desde el respaldo (.bak) de la base del programa viejo.
// El archivo nunca se guarda en el repositorio: se sube aquí y se inserta con los permisos del usuario.
// Se puede repetir al hacer el cambio definitivo: por defecto solo agrega lo nuevo y no toca lo existente.
import { useState } from 'react'
import { sb, q } from '../../supabase.js'
import { Aviso } from '../../ui.jsx'
import { leerTodo, sinTildes } from './util.js'

const LOTE = 500
const partes = (a, n = LOTE) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
const normNombre = (s) => sinTildes(s).replace(/\b(s\.?a\.?s|sas|s\.?a|ltda|e\.?u)\b/g, '').replace(/[^a-z0-9]/g, '')

export default function Importar({ onListo }) {
  const [archivo, setArchivo] = useState(null)
  const [error, setError] = useState('')
  const [actualizar, setActualizar] = useState(false)
  const [avance, setAvance] = useState('')
  const [resumen, setResumen] = useState(null)
  const [trabajando, setTrabajando] = useState(false)

  const leer = async (e) => {
    setError(''); setResumen(null); setArchivo(null)
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const j = JSON.parse(await file.text())
      if (j.formato !== 'mqi-importacion') throw new Error('Este archivo no es una exportación del programa anterior.')
      setArchivo({ nombre: file.name, ...j })
    } catch (err) { setError(err.message.startsWith('Este') ? err.message : 'No se pudo leer el archivo: ' + err.message) }
  }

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
      <div className="titulo-pagina"><h1>Importar del programa anterior</h1></div>
      <p className="tenue" style={{ marginTop: -4 }}>Sube el archivo de clientes, proveedores y materiales que se genera desde la copia de seguridad del programa anterior. No incluye contraseñas.
        Puedes repetirlo cuando hagamos el cambio definitivo: por defecto solo agrega lo que no exista y no cambia lo que ya editaron aquí.</p>
      <div className="tarjeta" style={{ padding: 16, maxWidth: 720 }}>
        <input type="file" accept=".json,application/json" onChange={leer} disabled={trabajando} />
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
